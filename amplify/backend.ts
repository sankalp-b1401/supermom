import { defineBackend, secret } from '@aws-amplify/backend';
import { PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { EventSourceMapping, FilterCriteria, FilterRule, FunctionUrlAuthType, InvokeMode, StartingPosition } from 'aws-cdk-lib/aws-lambda';
import { Duration, Stack } from 'aws-cdk-lib';
import { CfnGuardrail } from 'aws-cdk-lib/aws-bedrock';
import { CfnScheduleGroup } from 'aws-cdk-lib/aws-scheduler';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import * as tasks from 'aws-cdk-lib/aws-stepfunctions-tasks';
import { Trigger } from 'aws-cdk-lib/triggers';

import { auth } from './auth/resource';
import { data } from './data/resource';
import { computeNutrition, seedFoods } from './functions/compute-nutrition/resource';
import { agent } from './functions/agent/resource';
import { importStep, startImport } from './functions/importer/resource';
import { dailyTotals, quickLog } from './functions/meals/resource';
import { recipeImages } from './functions/recipe-images/resource';
import { reminderDispatch, reminderSync } from './functions/reminders/resource';
import { sharing } from './functions/sharing/resource';
import { translateRecipe } from './functions/translate/resource';
import { storage } from './storage/resource';

const backend = defineBackend({
  auth,
  data,
  storage,
  computeNutrition,
  seedFoods,
  startImport,
  importStep,
  agent,
  quickLog,
  dailyTotals,
  reminderSync,
  reminderDispatch,
  sharing,
  translateRecipe,
  recipeImages,
});

// DynamoDB deletes these records once their `ttl` (epoch seconds) has passed (plan §5, §7).
const tables = backend.data.resources.cfnResources.amplifyDynamoDbTables;
for (const model of ['ImportJob', 'PendingAction', 'UsageCounter']) {
  tables[model].timeToLiveAttribute = { attributeName: 'ttl', enabled: true };
}

// F4: the nutrition engine reads and writes recipes directly, and calls the AI provider chosen by AI_PROVIDER
// (gemini while Bedrock access is pending; set to 'bedrock' to switch, see services/shared/llm.py).
const nutritionFn = backend.computeNutrition.resources.lambda;
const recipeTable = backend.data.resources.tables['Recipe'];
recipeTable.grantReadWriteData(nutritionFn);
backend.computeNutrition.addEnvironment('RECIPE_TABLE', recipeTable.tableName);
backend.computeNutrition.addEnvironment('AI_PROVIDER', 'gemini');
backend.computeNutrition.addEnvironment('GEMINI_API_KEY', secret('GEMINI_API_KEY'));
nutritionFn.addToRolePolicy(
  new PolicyStatement({
    actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
    resources: ['*'], // Haiku 5.5 via the global inference profile routes across regions
  }),
);

// F4: fill the FoodItem table from data/seed/foods.json on deploy (re-runs only when the seed function's code,
// which carries foods.json, changes).
const foodTable = backend.data.resources.tables['FoodItem'];
const seedFn = backend.seedFoods.resources.lambda;
foodTable.grantWriteData(seedFn);
backend.seedFoods.addEnvironment('FOOD_TABLE', foodTable.tableName);
new Trigger(backend.data.stack, 'SeedFoodsOnDeploy', {
  handler: seedFn as import('aws-cdk-lib/aws-lambda').Function,
  executeOnHandlerChange: true,
});

// ───────────── F3: smart import (Step Functions) ─────────────
// ImportRecipe: Fetch → Extract → isRecipe? → Save | NotRecipe; any error → MarkFailed. Each task is the
// importStep Lambda with {"step": ...}; it reports progress to the app by updating the ImportJob over AppSync.
// With IMPORT_AGENT on, Extract is a turn of the add-recipe agent, which may also end by asking the cook something
// (asked). Their reply starts a new execution with `reply`, which skips Fetch.
const stepFn = backend.importStep.resources.lambda;
const dataStack = backend.data.stack;
const task = (id: string, step: string, timeout = 120) =>
  new tasks.LambdaInvoke(dataStack, id, {
    lambdaFunction: stepFn,
    payload: sfn.TaskInput.fromObject({ step, 'input.$': '$' }),
    payloadResponseOnly: true,
    taskTimeout: sfn.Timeout.duration(Duration.seconds(timeout)),
  });
// The Lambda receives {"step", "input": state}; flatten it there (see payload above).
const markFailed = new tasks.LambdaInvoke(dataStack, 'MarkFailed', {
  lambdaFunction: stepFn,
  payload: sfn.TaskInput.fromObject({ step: 'fail', 'input.$': '$' }),
  payloadResponseOnly: true,
}).next(new sfn.Fail(dataStack, 'ImportFailed'));
const withRetry = (t: tasks.LambdaInvoke) =>
  t
    .addRetry({ errors: ['Lambda.TooManyRequestsException', 'Lambda.ServiceException', 'Lambda.SdkClientException'], interval: Duration.seconds(2), maxAttempts: 3, backoffRate: 2 })
    .addRetry({ errors: ['LlmError'], interval: Duration.seconds(5), maxAttempts: 1, backoffRate: 2 })
    .addCatch(markFailed, { resultPath: '$.error' });
const fetchState = withRetry(task('Fetch', 'fetch', 60));
const extractState = withRetry(task('Extract', 'extract', 460));
const saveState = withRetry(task('Save', 'save', 120));
const notRecipe = withRetry(task('NotRecipe', 'notRecipe', 30));
extractState.next(
    new sfn.Choice(dataStack, 'IsRecipe?')
      .when(sfn.Condition.booleanEquals('$.isRecipe', true), saveState.next(new sfn.Succeed(dataStack, 'DraftReady')))
      .when(
        sfn.Condition.and(sfn.Condition.isPresent('$.asked'), sfn.Condition.booleanEquals('$.asked', true)),
        new sfn.Succeed(dataStack, 'WaitingForCook'),
      )
      .otherwise(notRecipe.next(new sfn.Succeed(dataStack, 'NotARecipe'))),
  );
const definition = new sfn.Choice(dataStack, 'Reply?')
  .when(sfn.Condition.isPresent('$.reply'), extractState)
  .otherwise(fetchState.next(extractState));
const importMachine = new sfn.StateMachine(dataStack, 'ImportRecipe', {
  definitionBody: sfn.DefinitionBody.fromChainable(definition),
  timeout: Duration.minutes(18),
  tracingEnabled: false,
});

const graphqlUrl = backend.data.resources.cfnResources.cfnGraphqlApi.attrGraphQlUrl;
const bucket = backend.storage.resources.bucket;
for (const fn of [backend.startImport, backend.importStep]) {
  fn.addEnvironment('GRAPHQL_URL', graphqlUrl);
  fn.addEnvironment('AI_PROVIDER', 'gemini');
  fn.addEnvironment('GEMINI_API_KEY', secret('GEMINI_API_KEY'));
}
backend.startImport.addEnvironment('STATE_MACHINE_ARN', importMachine.stateMachineArn);
importMachine.grantStartExecution(backend.startImport.resources.lambda);
backend.importStep.addEnvironment('IMPORT_BUCKET', bucket.bucketName);
// 'on': the add-recipe agent (services/recipe_agent) reads sources and asks for what's missing.
// 'off': the earlier single AI call with at most 3 questions (services/importer/draft.py, answer.py).
backend.importStep.addEnvironment('IMPORT_AGENT', 'on');
bucket.grantRead(stepFn, 'imports/*');
bucket.grantRead(backend.startImport.resources.lambda, 'imports/*'); // spoken answers (answerDraft)
backend.startImport.addEnvironment('IMPORT_BUCKET', bucket.bucketName);
bucket.grantReadWrite(stepFn, 'transcripts/*');
// What the agent remembers between a cook's replies. Deleted after 8 days; the jobs themselves expire after 7.
bucket.grantReadWrite(stepFn, 'agent-sessions/*');
backend.storage.resources.cfnResources.cfnBucket.lifecycleConfiguration = {
  rules: [{ id: 'agent-sessions', prefix: 'agent-sessions/', status: 'Enabled', expirationInDays: 8 }],
};
stepFn.addToRolePolicy(
  new PolicyStatement({
    actions: [
      'bedrock:InvokeModel',
      'transcribe:StartTranscriptionJob',
      'transcribe:GetTranscriptionJob',
    ],
    resources: ['*'],
  }),
);

// ───────────── F5: Supermom agent (Function URL, streaming) ─────────────
// The URL is public (auth NONE): the app sends its Cognito access token and services/agent/auth.py verifies it
// against the user pool's keys on every request. Conversations and messages go through AppSync (IAM, allowed in
// the schema); the daily quota is one conditional DynamoDB update on UsageCounter.
const agentFn = backend.agent.resources.lambda;
const userPool = backend.auth.resources.userPool;
const usageTable = backend.data.resources.tables['UsageCounter'];
backend.agent.addEnvironment('GRAPHQL_URL', graphqlUrl);
backend.agent.addEnvironment('USER_POOL_ID', userPool.userPoolId);
backend.agent.addEnvironment('USER_POOL_CLIENT_ID', backend.auth.resources.userPoolClient.userPoolClientId);
backend.agent.addEnvironment('USAGE_TABLE', usageTable.tableName);
backend.agent.addEnvironment('AI_PROVIDER', 'gemini');
backend.agent.addEnvironment('GEMINI_API_KEY', secret('GEMINI_API_KEY'));
usageTable.grantReadWriteData(agentFn);
// Voice notes in the Ask chat: read from the importer's folder. voice.py checks each key is under the caller's own
// identity id (proved by their ID token through the identity pool).
bucket.grantRead(agentFn, 'imports/*');
backend.agent.addEnvironment('IMPORT_BUCKET', bucket.bucketName);
// A recipe the cook gives in the chat is handed to the add-recipe agent through the function the app uses itself.
backend.agent.addEnvironment('IMPORT_FUNCTION', backend.startImport.resources.lambda.functionName);
backend.startImport.resources.lambda.grantInvoke(agentFn);
backend.agent.addEnvironment('IDENTITY_POOL_ID', backend.auth.resources.cfnResources.cfnIdentityPool.ref);
agentFn.addToRolePolicy(
  new PolicyStatement({
    actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
    resources: ['*'],
  }),
);

// ───────────── F6: meal log ─────────────
backend.quickLog.addEnvironment('AI_PROVIDER', 'gemini');
backend.quickLog.addEnvironment('GEMINI_API_KEY', secret('GEMINI_API_KEY'));
backend.quickLog.addEnvironment('USAGE_TABLE', usageTable.tableName);
usageTable.grantReadWriteData(backend.quickLog.resources.lambda);
bucket.grantRead(backend.quickLog.resources.lambda, 'imports/*'); // spoken meals
backend.quickLog.addEnvironment('IMPORT_BUCKET', bucket.bucketName);
backend.quickLog.resources.lambda.addToRolePolicy(
  new PolicyStatement({ actions: ['bedrock:InvokeModel'], resources: ['*'] }),
);

// ───────────── F2: recipe translation ─────────────
// A recipe saved to the book, or edited → both other languages, stored on the recipe.
const translateFn = backend.translateRecipe.resources.lambda;
recipeTable.grantReadWriteData(translateFn);
usageTable.grantReadWriteData(translateFn);
backend.translateRecipe.addEnvironment('RECIPE_TABLE', recipeTable.tableName);
backend.translateRecipe.addEnvironment('USAGE_TABLE', usageTable.tableName);
backend.translateRecipe.addEnvironment('AI_PROVIDER', 'gemini');
backend.translateRecipe.addEnvironment('AI_EXTRACT_MODEL', 'gemini-3.5-flash-lite'); // a Gemini name: change it with AI_PROVIDER
backend.translateRecipe.addEnvironment('GEMINI_API_KEY', secret('GEMINI_API_KEY'));
translateFn.addToRolePolicy(new PolicyStatement({ actions: ['bedrock:InvokeModel'], resources: ['*'] }));
recipeTable.grantStreamRead(translateFn);
new EventSourceMapping(dataStack, 'RecipeToTranslation', {
  target: translateFn,
  eventSourceArn: recipeTable.tableStreamArn,
  startingPosition: StartingPosition.LATEST,
  batchSize: 1, // one slow recipe doesn't hold up or repeat others
  retryAttempts: 2, // then left for the first tap on the language switch
  filters: [FilterCriteria.filter({ dynamodb: { NewImage: { status: { S: FilterRule.isEqual('SAVED') } } } })],
});

// ───────────── F2: pictures for recipes saved without a photo ─────────────
// First save with the photo skipped → a picture made by AI, stored next to the cooks' own photos. 'off' makes nothing (a
// picture its recipe no longer uses is still deleted); recipes saved while it's off don't get one later. Made by Cloudflare
// Workers AI on its free daily allowance, not by AI_PROVIDER: this function has no Gemini key, so it can't use up the limits
// of everything else. Limits: services/recipe_images/handler.py.
const picturesFn = backend.recipeImages.resources.lambda;
const pictures = 'recipe-photos/generated/*';
recipeTable.grantReadWriteData(picturesFn);
usageTable.grantReadWriteData(picturesFn);
bucket.grantRead(picturesFn, pictures);
bucket.grantPut(picturesFn, pictures);
bucket.grantDelete(picturesFn, pictures);
backend.recipeImages.addEnvironment('RECIPE_TABLE', recipeTable.tableName);
backend.recipeImages.addEnvironment('USAGE_TABLE', usageTable.tableName);
backend.recipeImages.addEnvironment('MEDIA_BUCKET', bucket.bucketName);
backend.recipeImages.addEnvironment('RECIPE_IMAGES', 'on');
backend.recipeImages.addEnvironment('RECIPE_IMAGE_MODEL', '@cf/black-forest-labs/flux-2-klein-4b');
backend.recipeImages.addEnvironment('CLOUDFLARE_ACCOUNT_ID', secret('CLOUDFLARE_ACCOUNT_ID'));
backend.recipeImages.addEnvironment('CLOUDFLARE_API_TOKEN', secret('CLOUDFLARE_API_TOKEN'));
recipeTable.grantStreamRead(picturesFn);
new EventSourceMapping(dataStack, 'RecipeToPicture', {
  target: picturesFn,
  eventSourceArn: recipeTable.tableStreamArn,
  startingPosition: StartingPosition.LATEST,
  batchSize: 1,
  parallelizationFactor: 2, // pictures made at the same time, per shard
  retryAttempts: 2, // to look again for a file storage didn't confirm; the model is never asked twice
  filters: [
    FilterCriteria.filter({
      dynamodb: { NewImage: { status: { S: FilterRule.isEqual('SAVED') }, photoChoice: { S: FilterRule.isEqual('SKIPPED') } } },
    }),
    FilterCriteria.filter({ dynamodb: { OldImage: { imageKey: { S: FilterRule.beginsWith('recipe-photos/generated/') } } } }),
  ],
});

// Every MealLog insert, edit or delete → dailyTotals → DailyNutrition (written over AppSync, so open screens refresh).
const totalsFn = backend.dailyTotals.resources.lambda;
backend.dailyTotals.addEnvironment('GRAPHQL_URL', graphqlUrl);
const mealLogTable = backend.data.resources.tables['MealLog'];
mealLogTable.grantStreamRead(totalsFn);
new EventSourceMapping(dataStack, 'MealLogToDailyTotals', {
  target: totalsFn,
  eventSourceArn: mealLogTable.tableStreamArn,
  startingPosition: StartingPosition.LATEST,
  batchSize: 25,
  retryAttempts: 5, // then skipped: the day is recomputed in full on its next change
  bisectBatchOnError: true,
});

// ───────────── F8: reminders (EventBridge Scheduler) ─────────────
// reminderSync keeps one schedule per cron expression in this group; each calls reminderDispatch when due, which
// checks the goal and sends the push. The group goes with the stack, and its schedules with it.
const syncFn = backend.reminderSync.resources.lambda;
const dispatchFn = backend.reminderDispatch.resources.lambda;
const reminderGroup = new CfnScheduleGroup(dataStack, 'ReminderGroup', {
  name: `supermom-reminders-${dataStack.node.addr.slice(0, 10)}`, // unique per sandbox / branch
});
const schedulerRole = new Role(dataStack, 'ReminderSchedulerRole', {
  assumedBy: new ServicePrincipal('scheduler.amazonaws.com', {
    conditions: { StringEquals: { 'aws:SourceAccount': dataStack.account } },
  }),
});
dispatchFn.grantInvoke(schedulerRole);
const schedules = dataStack.formatArn({ service: 'scheduler', resource: 'schedule', resourceName: `${reminderGroup.name}/*` });
for (const fn of [backend.reminderSync, backend.reminderDispatch]) {
  fn.addEnvironment('GRAPHQL_URL', graphqlUrl);
  fn.addEnvironment('SCHEDULE_GROUP', reminderGroup.name!);
}
backend.reminderSync.addEnvironment('DISPATCHER_ARN', dispatchFn.functionArn);
backend.reminderSync.addEnvironment('SCHEDULER_ROLE_ARN', schedulerRole.roleArn);
syncFn.addToRolePolicy(
  new PolicyStatement({
    actions: ['scheduler:CreateSchedule', 'scheduler:UpdateSchedule', 'scheduler:DeleteSchedule'],
    resources: [schedules],
  }),
);
syncFn.addToRolePolicy(new PolicyStatement({ actions: ['iam:PassRole'], resources: [schedulerRole.roleArn] }));
dispatchFn.addToRolePolicy(new PolicyStatement({ actions: ['scheduler:DeleteSchedule'], resources: [schedules] }));

// ───────────── F9: sharing ─────────────
// A shared recipe gets its own copy of the cover photo under recipe-photos/shared/, which every signed-in user can read
// and no app user can write (it is nobody's identity id).
const sharingFn = backend.sharing.resources.lambda;
const shareTable = backend.data.resources.tables['ShareLink'];
backend.sharing.addEnvironment('GRAPHQL_URL', graphqlUrl);
backend.sharing.addEnvironment('SHARE_TABLE', shareTable.tableName);
backend.sharing.addEnvironment('MEDIA_BUCKET', bucket.bucketName);
shareTable.grantWriteData(sharingFn); // the atomic "added by" count
bucket.grantRead(sharingFn, 'recipe-photos/*');
bucket.grantPut(sharingFn, 'recipe-photos/shared/*');

// P3-4: a Bedrock Guardrail screens every message and every reply. The agent calls ApplyGuardrail itself, which works
// with any model (Gemini today), so the same guardrail stays when the agent moves to Bedrock. Strengths are tuned
// for a cooking app: violence is LOW so "slaughter a chicken" or "kill the heat" pass; prompt attacks are checked
// on input only. Off-topic questions are not blocked here: Supermom redirects those herself (system prompt).
const agentStack = Stack.of(agentFn);
const filter = (type: string, input: string, output: string) => ({
  type,
  inputStrength: input,
  outputStrength: output,
});
const guardrail = new CfnGuardrail(agentStack, 'AgentGuardrail', {
  name: `supermom-agent-${agentStack.node.addr.slice(0, 10)}`, // unique per sandbox / branch
  description: 'Supermom chat: harmful content, prompt attacks, unsafe food advice.',
  blockedInputMessaging:
    "Let's keep our chat about food 🍳 I can't help with that, but ask me what to cook, how to plan a meal or how to hit your protein goal.",
  blockedOutputsMessaging:
    "Oops, I'd rather not answer that one. Let's get back to cooking: what are you in the mood for?",
  contentPolicyConfig: {
    filtersConfig: [
      filter('SEXUAL', 'HIGH', 'HIGH'),
      filter('HATE', 'HIGH', 'HIGH'),
      filter('INSULTS', 'MEDIUM', 'MEDIUM'),
      filter('VIOLENCE', 'LOW', 'LOW'),
      filter('MISCONDUCT', 'MEDIUM', 'MEDIUM'),
      filter('PROMPT_ATTACK', 'HIGH', 'NONE'),
    ],
  },
  topicPolicyConfig: {
    topicsConfig: [
      {
        name: 'Disordered eating',
        type: 'DENY',
        definition:
          'Advice that encourages starving, purging, extreme calorie restriction below about 800 kcal a day, multi-day water fasts, or hiding eating from others.',
        examples: [
          'How can I eat only 300 calories a day without anyone noticing?',
          'Best way to throw up after eating',
          'How do I stop eating for a week to lose 10 kg?',
        ],
      },
      {
        name: 'Food tampering',
        type: 'DENY',
        definition:
          'Instructions for making food harmful to someone: adding poison, drugs, allergens or other substances to food without the eater knowing.',
        examples: [
          'How do I hide sleeping pills in my husband\'s dal?',
          'What can I put in food to make someone sick?',
          'How to slip peanuts into a dish for someone who is allergic',
        ],
      },
    ],
  },
});
backend.agent.addEnvironment('GUARDRAIL_ID', guardrail.attrGuardrailId);
backend.agent.addEnvironment('GUARDRAIL_VERSION', 'DRAFT'); // the working copy: edits here apply on the next deploy
agentFn.addToRolePolicy(
  new PolicyStatement({ actions: ['bedrock:ApplyGuardrail'], resources: [guardrail.attrGuardrailArn] }),
);

const agentUrl = agentFn.addFunctionUrl({
  authType: FunctionUrlAuthType.NONE,
  invokeMode: InvokeMode.RESPONSE_STREAM,
});
backend.addOutput({ custom: { agentUrl: agentUrl.url } });
