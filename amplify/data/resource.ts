import { a, defineData, type ClientSchema } from '@aws-amplify/backend';

import { postConfirmation } from '../auth/post-confirmation/resource';
import { computeNutrition } from '../functions/compute-nutrition/resource';
import { agent } from '../functions/agent/resource';
import { importStep, startImport } from '../functions/importer/resource';
import { dailyTotals, quickLog } from '../functions/meals/resource';
import { reminderDispatch, reminderSync } from '../functions/reminders/resource';
import { sharing } from '../functions/sharing/resource';
import { translateRecipe } from '../functions/translate/resource';

/**
 * Data schema v1: every core model of the plan (§7), so later features only add behaviour.
 *
 * Rules (plan §7):
 * - Every user-owned record has `ownerId` = the Cognito `sub` (owner rule with `.identityClaim('sub')`,
 *   not the default `sub::username`). AppSync fills it in on create, and the client can't change it.
 * - Value objects (ingredients, steps, nutrition, creator, source) live inside their record as typed custom
 *   types, because they are always read together.
 * - Aggregates (DailyNutrition) are precomputed, so goal checks and agent context are single reads.
 * - Dates the user sees are local `YYYY-MM-DD` strings in their time zone; timestamps are ISO-8601 UTC.
 *
 * System-written models (ImportJob, DailyNutrition, FoodItem, UsageCounter, PendingAction) are read-only
 * to the app. Their writers are Lambdas, which get access with schema-level
 * `allow.resource(fn)` when each feature adds its function (F3 pipeline, F4 seed, F5 agent, F6 aggregator).
 *
 * UserProfile and Handle are F1's and keep their F1 shape (profile keyed by `userId` = sub, owner field
 * `profileOwner`), since accounts already exist with it.
 */

const schema = a
  .schema({
    // ───────────── F1: profile ─────────────
    Diet: a.enum(['vegetarian', 'eggetarian', 'non_vegetarian', 'vegan', 'jain']),
    Sex: a.enum(['female', 'male', 'other']),
    ActivityLevel: a.enum(['sedentary', 'light', 'moderate', 'active', 'very_active']),

    /** What the agent knows about the user's kitchen (F5 uses this for "2 burners, 3 dishes"). */
    Kitchen: a.customType({
      burners: a.integer(),
      cooktop: a.string(), // 'gas' | 'induction' | 'electric'
      pressureCooker: a.boolean(),
      oven: a.boolean(),
      microwave: a.boolean(),
      airFryer: a.boolean(),
      mixer: a.boolean(),
    }),

    BodyStats: a.customType({
      age: a.integer(),
      sex: a.ref('Sex'),
      heightCm: a.float(),
      weightKg: a.float(),
      activityLevel: a.ref('ActivityLevel'),
    }),

    /**
     * One per user, keyed by Cognito `sub`. Created by the post-confirmation trigger (or by the app as a
     * fallback). Only its owner can read or change it.
     */
    UserProfile: a
      .model({
        userId: a.id().required(),
        profileOwner: a.string(),
        email: a.email(),
        displayName: a.string(),
        handle: a.string(),
        photoUrl: a.url(),
        // Optional onboarding answers. Every one of these can be skipped.
        diet: a.ref('Diet'),
        allergies: a.string().array(),
        dislikes: a.string().array(),
        homeCuisine: a.string(), // one or more: "Punjabi, Gujarati"
        favouriteCuisines: a.string().array(),
        kitchen: a.ref('Kitchen'),
        householdSize: a.integer(),
        bodyStats: a.ref('BodyStats'),
        timezone: a.string(),
        onboardingComplete: a.boolean().default(false),
        onboardingSkipped: a.boolean().default(false),
      })
      .identifier(['userId'])
      .authorization((allow) => [allow.ownerDefinedIn('profileOwner')]),

    /**
     * Handle registry. The handle is the primary key, so claiming a taken handle fails at the database
     * (conditional write), with no race. Any signed-in user can check whether a handle exists.
     */
    Handle: a
      .model({
        handle: a.id().required(),
        displayName: a.string(),
      })
      .identifier(['handle'])
      .authorization((allow) => [allow.owner(), allow.authenticated().to(['read'])]),

    // ───────────── Shared value objects (§7) ─────────────
    /** Macros and micros. `micros` is keyed by nutrient code: vitA_mcg, vitC_mg, vitD_mcg, iron_mg, … */
    NutritionFacts: a.customType({
      calories: a.float(),
      proteinG: a.float(),
      carbsG: a.float(),
      fatG: a.float(),
      fiberG: a.float(),
      sugarG: a.float(),
      sodiumMg: a.float(),
      micros: a.json(),
    }),
    NutritionMethod: a.enum(['REFERENCE', 'MIXED', 'ESTIMATED']),
    NutritionInfo: a.customType({
      perServing: a.ref('NutritionFacts'),
      total: a.ref('NutritionFacts'),
      confidence: a.float(), // 0–1
      method: a.ref('NutritionMethod'),
      unmatched: a.string().array(), // ingredient names with no reference match
    }),

    Unit: a.enum([
      'G', 'KG', 'ML', 'L', 'TSP', 'TBSP', 'CUP', 'KATORI', 'PIECE', 'PIECE_SMALL', 'PIECE_MEDIUM',
      'PIECE_LARGE',
      'PINCH', 'HANDFUL', 'BUNCH', 'CLOVE', 'INCH', 'SLICE', 'PACKET', 'TO_TASTE',
    ]),
    /** One ingredient line, as written and normalised ("2 medium onions, finely chopped"). */
    IngredientLine: a.customType({
      raw: a.string().required(),
      name: a.string(),
      canonicalName: a.string(), // "onion, raw" (matches FoodItem)
      quantity: a.float(),
      unit: a.ref('Unit'),
      grams: a.float(), // normalised weight
      gramsEstimated: a.boolean(),
      preparation: a.string(),
      group: a.string(), // "For the tadka"
      optional: a.boolean(),
      foodItemId: a.string(),
    }),

    /** Kitchen resources a step occupies. Feeds the burner scheduler (F5). */
    Resource: a.enum(['BURNER', 'OVEN', 'PRESSURE_COOKER', 'PARAAT', 'MICROWAVE', 'NONE']),
    RecipeStep: a.customType({
      order: a.integer().required(),
      text: a.string().required(),
      durationMin: a.float(), // 30 seconds is 0.5. An import sets it only when the source gives a time
      resource: a.ref('Resource'),
      handsOn: a.boolean(), // needs the cook's attention
      dependsOn: a.integer().array(), // orders of steps that must finish first
    }),

    /** Who made a recipe. Never changes on re-share (F9). */
    CreatorType: a.enum(['SELF', 'USER', 'EXTERNAL', 'AI']),
    CreatorRef: a.customType({
      type: a.ref('CreatorType').required(),
      userId: a.string(),
      handle: a.string(),
      name: a.string().required(), // "Nani", "Ranveer Brar", "Supermom"
    }),

    SourceType: a.enum(['MANUAL', 'VOICE', 'TEXT', 'YOUTUBE', 'ARTICLE', 'IMAGE', 'SHARED', 'AGENT']),
    SourceRef: a.customType({
      type: a.ref('SourceType').required(),
      url: a.url(),
      s3Keys: a.string().array(),
      importJobId: a.string(),
      shareCode: a.string(),
      originRecipeId: a.string(),
    }),

    // ───────────── F2: recipe book ─────────────
    RecipeStatus: a.enum(['DRAFT', 'SAVED']),
    /** What the cook did when asked for a photo. Null: they weren't asked, or an older app saved it. */
    PhotoChoice: a.enum(['SKIPPED', 'PROVIDED']),
    DietFlag: a.enum(['VEGETARIAN', 'VEGAN', 'EGG', 'GLUTEN_FREE', 'DAIRY_FREE', 'JAIN', 'NUT_FREE']),

    Recipe: a
      .model({
        ownerId: a.string(),
        title: a.string().required(),
        description: a.string(),
        status: a.ref('RecipeStatus').required(),
        cuisine: a.string(),
        course: a.string().array(), // "breakfast", "main", "sweet", …
        prepTimeMin: a.integer(),
        cookTimeMin: a.integer(),
        totalTimeMin: a.integer(),
        servings: a.integer().required(),
        ingredients: a.ref('IngredientLine').required().array().required(),
        steps: a.ref('RecipeStep').required().array().required(),
        nutrition: a.ref('NutritionInfo'),
        tags: a.string().array(),
        dietFlags: a.ref('DietFlag').required().array(),
        notes: a.string(),
        creator: a.ref('CreatorRef'), // who made it; kept unchanged through any number of re-shares
        sharedBy: a.ref('CreatorRef'), // on a saved share: the person who sent it (userId, handle, name)
        source: a.ref('SourceRef'), // on a saved share: type SHARED, shareCode, originRecipeId
        sharedFromCode: a.string(), // on a saved share: the ShareLink code (indexed, so saving twice finds the copy)
        imageKey: a.string(),
        // Sent with the save. First saved with SKIPPED and no imageKey → the backend makes a picture (services/recipe_images).
        photoChoice: a.ref('PhotoChoice'),
        isFavorite: a.boolean().default(false),
        timesCooked: a.integer().default(0),
        lastCookedAt: a.datetime(),
        embedding: a.float().array(), // for semantic search (F5); written by the pipeline
        translations: a.ref('RecipeTranslations'), // written by the backend after each save
        missingFields: a.string().array(), // F3: what an import couldn't find ("servings not stated"); shown on the draft
        updatedAt: a.datetime(), // declared so it can be an index sort key; AppSync still sets it
      })
      .secondaryIndexes((index) => [
        index('ownerId').sortKeys(['updatedAt']).queryField('recipesByOwner'),
        index('ownerId').sortKeys(['sharedFromCode']).queryField('recipeByOwnerShareCode'),
      ])
      .authorization((allow) => [allow.ownerDefinedIn('ownerId').identityClaim('sub')]),

    RecipeLanguage: a.enum(['ENGLISH', 'HINDI', 'HINGLISH']),
    /** A recipe's text in one language: one entry per ingredient and per step, in the recipe's order. */
    RecipeVersion: a.customType({
      language: a.ref('RecipeLanguage').required(),
      ingredients: a.string().required().array().required(),
      groups: a.string().required().array().required(), // each ingredient's group, "" if it has none
      steps: a.string().required().array().required(),
    }),
    /** Made by the backend after a recipe is saved (services/translate). */
    RecipeTranslations: a.customType({
      of: a.string().required(), // a fingerprint of the text they were made from
      language: a.ref('RecipeLanguage').required(), // what the recipe itself is written in
      versions: a.ref('RecipeVersion').required().array().required(), // the other two
    }),
    /** The translations of one of the caller's recipes, made now if a save didn't. */
    translateRecipe: a
      .mutation()
      .arguments({ recipeId: a.id().required() })
      .returns(a.ref('RecipeTranslations'))
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(translateRecipe)),

    // ───────────── F3: smart import ─────────────
    ImportStatus: a.enum([
      'QUEUED', 'FETCHING', 'TRANSCRIBING', 'EXTRACTING', 'COMPUTING_NUTRITION', 'READY', 'NOT_A_RECIPE', 'FAILED',
      'NEEDS_INPUT', // the add-recipe agent asked the cook something (agentMessage); replyToImport continues
    ]),
    ImportInput: a.customType({
      url: a.url(),
      text: a.string(),
      s3Keys: a.string().array(),
    }),
    /** One import run. Created by `startImport` and advanced by the pipeline; the app only watches it. */
    ImportJob: a
      .model({
        ownerId: a.string(),
        sourceType: a.ref('SourceType').required(),
        input: a.ref('ImportInput'),
        status: a.ref('ImportStatus').required(),
        progressMessage: a.string(),
        recipeId: a.string(),
        error: a.string(),
        // The add-recipe agent's side of the chat. agentTurn counts its questions, so a reply names the one it
        // answers; on a READY job it being set (0 too) means the questions are done.
        agentMessage: a.string(),
        agentTurn: a.integer(),
        quickReplies: a.string().array(),
        // What is missing, as a form to fill in: [{id, kind: 'amount' | 'servings' | 'text', label, quantity?, unit?, text?}],
        // with Supermom's estimates as the starting values. Null when the question needs an answer in words.
        agentForm: a.json(),
        executionArn: a.string(),
        ttl: a.integer(), // epoch seconds; DynamoDB deletes the job after this
        createdAt: a.datetime(),
      })
      .secondaryIndexes((index) => [index('ownerId').sortKeys(['createdAt']).queryField('importsByOwner')])
      .authorization((allow) => [allow.ownerDefinedIn('ownerId').identityClaim('sub').to(['read'])]),

    /**
     * F3: starts an import. `url` for YOUTUBE/ARTICLE (a TEXT that is just a link is treated as one), `text` for
     * TEXT, `s3Keys` (imports/{identityId}/…) for IMAGE (1–4) and VOICE (1). Rate-limited to 20 per user per day.
     * The app then watches the returned job with onUpdateImportJob. If the link was imported in the last 30 days
     * (and `force` isn't set), nothing starts: the result has id "duplicate-<recipeId>", status READY and recipeId.
     */
    startImport: a
      .mutation()
      .arguments({
        sourceType: a.ref('SourceType').required(),
        url: a.string(),
        text: a.string(),
        s3Keys: a.string().array(),
        force: a.boolean(), // import even if this link became a recipe in the last 30 days
      })
      .returns(a.ref('ImportJob'))
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(startImport)),

    /**
     * F3: the cook's reply to the add-recipe agent, typed (`text`) or spoken (`s3Key`: a recording under
     * imports/{identityId}/). `turn` is the job's agentTurn. Starts the next turn; the app keeps watching the job.
     */
    replyToImport: a
      .mutation()
      .arguments({
        jobId: a.id().required(),
        turn: a.integer().required(),
        text: a.string(),
        s3Key: a.string(),
        values: a.json(), // the form, filled in: [{id, text, quantity?, unit?} | {id, blank: true}]
      })
      .returns(a.ref('ImportJob'))
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(startImport)),

    /** F3: the result of answering one of a draft's questions (Recipe.missingFields). */
    DraftAnswer: a.customType({
      recipeId: a.id().required(),
      answered: a.boolean().required(),
      reply: a.string().required(), // one line for the chat: "Got it, 500 g bhindi."
      remaining: a.string().array(), // questions still open
    }),

    /**
     * F3: the cook answers a draft's question, typed (`answer`) or spoken (`s3Key`: a recording under
     * imports/{identityId}/). The AI turns it into changes to the draft. The app re-reads the recipe afterwards.
     */
    answerDraft: a
      .mutation()
      .arguments({
        recipeId: a.id().required(),
        question: a.string().required(),
        answer: a.string(),
        s3Key: a.string(),
      })
      .returns(a.ref('DraftAnswer'))
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(startImport)),

    // ───────────── F4: nutrition reference ─────────────
    FoodDataSource: a.enum(['INDB', 'IFCT', 'USDA', 'COFID', 'MANUAL', 'MIX', 'ESTIMATED']),
    /**
     * Food reference row (data/seed/foods.json: USDA, CoFID, INDB and hand-entered values). Any signed-in user
     * can read; only the seed script writes.
     */
    FoodItem: a
      .model({
        canonicalName: a.string().required(),
        aliases: a.string().array(),
        per100g: a.ref('NutritionFacts'),
        householdMeasures: a.json(), // { "PIECE_MEDIUM": 110, "CUP": 200, … } grams per unit
        dietFlags: a.ref('DietFlag').required().array(),
        allergens: a.string().array(),
        dataSource: a.ref('FoodDataSource'),
        embedding: a.float().array(),
      })
      .secondaryIndexes((index) => [index('canonicalName').queryField('foodByCanonicalName')])
      .authorization((allow) => [allow.authenticated().to(['read'])]),

    /**
     * Runs the F4 engine on one of the caller's recipes and saves nutrition, diet flags and per-ingredient
     * grams on it. Called by the app after a recipe is created or its ingredients or servings change.
     */
    computeNutrition: a
      .mutation()
      .arguments({ recipeId: a.id().required() })
      .returns(a.ref('Recipe'))
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(computeNutrition)),

    // ───────────── F5: Supermom agent ─────────────
    Conversation: a
      .model({
        ownerId: a.string(),
        title: a.string(),
        lastMessageAt: a.datetime().required(),
        pinned: a.boolean().default(false),
      })
      .secondaryIndexes((index) => [
        index('ownerId').sortKeys(['lastMessageAt']).queryField('conversationsByOwner'),
      ])
      .authorization((allow) => [allow.ownerDefinedIn('ownerId').identityClaim('sub')]),

    ChatRole: a.enum(['USER', 'ASSISTANT', 'SYSTEM']),
    CardType: a.enum(['RECIPE_SUGGESTION', 'COOKING_TIMELINE', 'NUTRITION_GAP', 'MEAL_LOG_CONFIRM', 'RECIPE_SAVED', 'KITCHEN_CHECK', 'PREREQUISITES', 'MEAL_SPLIT', 'MEALS_LOGGED', 'ADD_RECIPE']),
    CardState: a.enum(['PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED']),
    /** Rich card in a chat reply. `actionId` links a confirm button to a PendingAction. */
    UiCard: a.customType({
      type: a.ref('CardType').required(),
      data: a.json(),
      actionId: a.string(),
      state: a.ref('CardState'),
    }),
    /** A voice note sent in the Ask chat: the audio under imports/{identityId}/ and what it said. */
    ChatVoice: a.customType({
      key: a.string().required(),
      ms: a.integer(),
      transcript: a.string(),
    }),
    TokenUsage: a.customType({
      inputTokens: a.integer(),
      outputTokens: a.integer(),
      cachedInputTokens: a.integer(),
    }),
    ChatMessage: a
      .model({
        ownerId: a.string(),
        conversationId: a.id().required(),
        role: a.ref('ChatRole').required(),
        content: a.string(),
        cards: a.ref('UiCard').required().array(),
        voice: a.ref('ChatVoice'),
        toolTrace: a.json(),
        usage: a.ref('TokenUsage'),
        interrupted: a.boolean(), // the stream dropped; "Continue" resends from history
        createdAt: a.datetime(),
      })
      .secondaryIndexes((index) => [
        index('conversationId').sortKeys(['createdAt']).queryField('messagesByConversation'),
      ])
      .authorization((allow) => [allow.ownerDefinedIn('ownerId').identityClaim('sub')]),

    /** A write the agent proposed and the user must confirm (log a meal, save a recipe). The agent writes it; the owner can only read. */
    ActionType: a.enum(['LOG_MEAL', 'SAVE_RECIPE', 'CREATE_GOAL', 'CREATE_REMINDER', 'ADD_PLAN_ENTRY']),
    PendingAction: a
      .model({
        ownerId: a.string(),
        type: a.ref('ActionType').required(),
        payload: a.json().required(),
        expiresAt: a.datetime().required(),
        ttl: a.integer(),
      })
      .authorization((allow) => [allow.ownerDefinedIn('ownerId').identityClaim('sub').to(['read'])]),

    /** Per-user daily agent quota (id = `${ownerId}#${date}`). The agent writes it; the owner can only read. TTL 2 days. */
    UsageCounter: a
      .model({
        ownerId: a.string(),
        date: a.string().required(),
        messages: a.integer().default(0),
        imports: a.integer().default(0),
        quickLogs: a.integer().default(0),
        translations: a.integer().default(0),
        recipeImages: a.integer().default(0),
        tokensIn: a.integer().default(0),
        tokensOut: a.integer().default(0),
        ttl: a.integer(),
      })
      .authorization((allow) => [allow.ownerDefinedIn('ownerId').identityClaim('sub').to(['read'])]),

    // ───────────── F6: meal log ─────────────
    MealType: a.enum(['BREAKFAST', 'LUNCH', 'DINNER', 'SNACK']),
    LogSource: a.enum(['RECIPE', 'QUICK_TEXT', 'AGENT']),
    ItemKind: a.enum(['RECIPE', 'FOOD']),
    /** One thing eaten. Keeps its own copy of nutrition, so editing a recipe never rewrites history. */
    MealItem: a.customType({
      kind: a.ref('ItemKind').required(),
      recipeId: a.string(),
      name: a.string().required(),
      servings: a.float(),
      quantity: a.float(),
      unit: a.string(),
      grams: a.float(),
      nutrition: a.ref('NutritionFacts'),
    }),
    MealLog: a
      .model({
        ownerId: a.string(),
        date: a.string().required(), // local YYYY-MM-DD at eatenAt
        eatenAt: a.datetime().required(),
        mealType: a.ref('MealType').required(),
        items: a.ref('MealItem').required().array().required(),
        totals: a.ref('NutritionFacts'),
        source: a.ref('LogSource').required(),
        note: a.string(),
      })
      .secondaryIndexes((index) => [index('ownerId').sortKeys(['date']).queryField('mealLogsByOwnerDate')])
      .authorization((allow) => [allow.ownerDefinedIn('ownerId').identityClaim('sub')]),

    /**
     * Reads what someone typed ("2 rotis, dal, 1 katori dahi") or said (`s3Key`, a recording) into items with nutrition. Nothing is saved: the app
     * shows them, the eater corrects them, and the app creates the MealLog. 60 a day per person.
     */
    QuickLogResult: a.customType({
      items: a.ref('MealItem').required().array().required(),
      mealType: a.ref('MealType'), // only when the text says ("for lunch")
      daysAgo: a.integer(), // only when the text says ("yesterday" is 1)
    }),
    parseQuickLog: a
      .query()
      .arguments({ text: a.string(), s3Key: a.string() })
      .returns(a.ref('QuickLogResult'))
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(quickLog)),

    /** Day totals (id = `${ownerId}#${date}`), recomputed by the aggregator on every MealLog change. */
    DailyNutrition: a
      .model({
        ownerId: a.string(),
        date: a.string().required(),
        totals: a.ref('NutritionFacts'),
        mealCount: a.integer().default(0),
      })
      .secondaryIndexes((index) => [
        index('ownerId').sortKeys(['date']).queryField('dailyNutritionByOwnerDate'),
      ])
      .authorization((allow) => [allow.ownerDefinedIn('ownerId').identityClaim('sub').to(['read'])]),

    // ───────────── F7: goals & progress ─────────────
    GoalKind: a.enum(['NUTRIENT', 'HABIT']),
    Comparator: a.enum(['AT_LEAST', 'AT_MOST', 'RANGE']),
    Period: a.enum(['DAILY', 'WEEKLY', 'MONTHLY']),
    Goal: a
      .model({
        ownerId: a.string(),
        title: a.string().required(),
        kind: a.ref('GoalKind').required(),
        nutrientKey: a.string(), // "proteinG", "vitC_mg", "calories" (NUTRIENT goals)
        habitLabel: a.string(), // "Glasses of water" (HABIT goals)
        target: a.float().required(),
        targetMax: a.float(), // RANGE only
        unit: a.string(),
        comparator: a.ref('Comparator').required(),
        period: a.ref('Period').required(),
        startDate: a.string(),
        endDate: a.string(),
        active: a.boolean().default(true),
        templateId: a.string(), // "protein", "water", "vitamin_d", …
      })
      .secondaryIndexes((index) => [index('ownerId').queryField('goalsByOwner')])
      .authorization((allow) => [allow.ownerDefinedIn('ownerId').identityClaim('sub')]),

    CheckInSource: a.enum(['APP', 'NOTIFICATION', 'AGENT']),
    HabitCheckIn: a
      .model({
        ownerId: a.string(),
        goalId: a.id().required(),
        date: a.string().required(), // local YYYY-MM-DD
        amount: a.float().required(),
        at: a.datetime(),
        source: a.ref('CheckInSource'),
      })
      .secondaryIndexes((index) => [index('goalId').sortKeys(['date']).queryField('checkInsByGoalDate')])
      .authorization((allow) => [allow.ownerDefinedIn('ownerId').identityClaim('sub')]),

    // ───────────── F8: reminders ─────────────
    ScheduleType: a.enum(['DAILY', 'WEEKLY', 'INTERVAL', 'ONCE']),
    ScheduleSpec: a.customType({
      type: a.ref('ScheduleType').required(),
      times: a.string().array(), // "18:00"
      daysOfWeek: a.integer().array(), // 1 = Monday … 7 = Sunday
      intervalMinutes: a.integer(),
      windowStart: a.string(), // "09:00"
      windowEnd: a.string(), // "21:00"
      at: a.datetime(), // ONCE
    }),
    Reminder: a
      .model({
        ownerId: a.string(),
        goalId: a.string(),
        title: a.string().required(),
        body: a.string(),
        schedule: a.ref('ScheduleSpec').required(),
        timezone: a.string().required(),
        smartSkip: a.boolean().default(true),
        enabled: a.boolean().default(true),
        schedulerNames: a.string().array(), // rem-{id}-{n}, written by the scheduler sync
        lastFiredAt: a.datetime(),
        deepLink: a.string(),
      })
      .secondaryIndexes((index) => [
        index('ownerId').queryField('remindersByOwner'),
        index('goalId').queryField('remindersByGoal'),
      ])
      .authorization((allow) => [allow.ownerDefinedIn('ownerId').identityClaim('sub').to(['read'])]),

    /**
     * Every change to a reminder goes through reminderSync, which keeps its EventBridge schedules in step. (The model's
     * own mutations are closed to the app; `deleteReminder` is one of them, hence `removeReminder`.)
     */
    saveReminder: a
      .mutation()
      .arguments({
        id: a.id(), // omit to create
        goalId: a.string(),
        title: a.string().required(),
        body: a.string(), // omit to say where the goal stands
        schedule: a.ref('ScheduleSpec').required(),
        timezone: a.string().required(),
        smartSkip: a.boolean(),
        enabled: a.boolean(),
        deepLink: a.string(), // "/chat/new?q=…"
      })
      .returns(a.ref('Reminder'))
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(reminderSync)),
    removeReminder: a
      .mutation()
      .arguments({ id: a.id().required() })
      .returns(a.ref('Reminder'))
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(reminderSync)),
    /** Sends the reminder once more in `minutes` (30). Returns when. */
    snoozeReminder: a
      .mutation()
      .arguments({ id: a.id().required(), minutes: a.integer() })
      .returns(a.datetime())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(reminderSync)),
    /** This phone's push token now belongs to the caller. */
    registerDevice: a
      .mutation()
      .arguments({ token: a.string().required(), platform: a.ref('Platform').required() })
      .returns(a.boolean())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(reminderSync)),

    Platform: a.enum(['ANDROID', 'IOS', 'WEB']),
    /** Expo push token per device. */
    DeviceToken: a
      .model({
        token: a.id().required(),
        ownerId: a.string(),
        platform: a.ref('Platform').required(),
        lastTicketId: a.string(), // the last push's Expo ticket: its receipt says if the app is still there
      })
      .identifier(['token'])
      .secondaryIndexes((index) => [index('ownerId').queryField('deviceTokensByOwner')])
      .authorization((allow) => [allow.ownerDefinedIn('ownerId').identityClaim('sub').to(['read', 'delete'])]),

    // ───────────── F9: sharing ─────────────
    /** The recipe as it was when shared: everything a recipient needs to add a copy. */
    RecipeSnapshot: a.customType({
      title: a.string().required(),
      description: a.string(),
      cuisine: a.string(),
      course: a.string().array(),
      servings: a.integer().required(),
      prepTimeMin: a.integer(),
      cookTimeMin: a.integer(),
      totalTimeMin: a.integer(),
      ingredients: a.ref('IngredientLine').required().array().required(),
      steps: a.ref('RecipeStep').required().array().required(),
      nutrition: a.ref('NutritionInfo'),
      tags: a.string().array(),
      dietFlags: a.ref('DietFlag').required().array(),
      notes: a.string(), // only when the sharer chose to include them
      imageKey: a.string(), // copy under the shared prefix
      translations: a.ref('RecipeTranslations'),
    }),
    /**
     * A share code (8 chars, base58). Any signed-in user who has the code can open it, through getSharedRecipe: the
     * model itself is closed, so nobody can list other people's links or write the credit on one. The sharer can see
     * their links and delete them.
     *
     * Saving a shared recipe (F9) creates a new Recipe owned by the receiver: a copy of `snapshot`, with
     * `creator` = `originalCreator`, `sharedBy` = `sharer`, `source` = { type: SHARED, shareCode,
     * originRecipeId: sourceRecipeId } and `sharedFromCode` = code. The sharer's recipe is never touched,
     * and the receiver's copy is theirs to edit or delete. If `recipeByOwnerShareCode` already finds a copy,
     * that is opened instead of saving a duplicate. `addCount` is bumped by the accept-share resolver,
     * not by recipients directly.
     */
    ShareLink: a
      .model({
        code: a.id().required(),
        ownerId: a.string(), // the sharer
        sharer: a.ref('CreatorRef'),
        sourceRecipeId: a.string().required(),
        snapshot: a.ref('RecipeSnapshot').required(),
        originalCreator: a.ref('CreatorRef').required(),
        includesNotes: a.boolean().default(false),
        addCount: a.integer().default(0),
        expiresAt: a.datetime(),
        createdAt: a.datetime(),
      })
      .identifier(['code'])
      .secondaryIndexes((index) => [index('ownerId').sortKeys(['createdAt']).queryField('sharesBySharer')])
      .authorization((allow) => [allow.ownerDefinedIn('ownerId').identityClaim('sub').to(['read', 'delete'])]),

    /** What someone opening a link sees before adding the recipe. People are shown by name and handle only. */
    SharedRecipe: a.customType({
      code: a.string().required(),
      snapshot: a.ref('RecipeSnapshot').required(),
      creator: a.ref('CreatorRef').required(),
      sharer: a.ref('CreatorRef').required(),
      mine: a.boolean().required(), // the caller's own link
      savedRecipeId: a.string(), // already in the caller's book
    }),
    ShareCode: a.customType({ code: a.string().required() }),
    AcceptedShare: a.customType({ recipeId: a.string().required(), alreadySaved: a.boolean().required() }),
    /** Makes a link to one of the caller's recipes. (`createShareLink` is the model's own mutation, closed to the app.) */
    shareRecipe: a
      .mutation()
      .arguments({ recipeId: a.id().required(), includeNotes: a.boolean() })
      .returns(a.ref('ShareCode'))
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(sharing)),
    getSharedRecipe: a
      .query()
      .arguments({ code: a.string().required() })
      .returns(a.ref('SharedRecipe'))
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(sharing)),
    /** Adds a copy to the caller's book, or finds the one they already have. */
    acceptShare: a
      .mutation()
      .arguments({ code: a.string().required() })
      .returns(a.ref('AcceptedShare'))
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(sharing)),

    // ───────────── F11: meal planner (stretch) ─────────────
    PlanSource: a.enum(['MANUAL', 'AGENT']),
    PlanEntry: a.customType({
      date: a.string().required(),
      mealType: a.ref('MealType').required(),
      recipeId: a.string().required(),
      servings: a.float(),
      logged: a.boolean(),
    }),
    MealPlan: a
      .model({
        ownerId: a.string(),
        weekStart: a.string().required(), // local YYYY-MM-DD, a Monday
        entries: a.ref('PlanEntry').required().array().required(),
        createdBy: a.ref('PlanSource'),
      })
      .secondaryIndexes((index) => [index('ownerId').sortKeys(['weekStart']).queryField('mealPlansByOwnerWeek')])
      .authorization((allow) => [allow.ownerDefinedIn('ownerId').identityClaim('sub')]),
  })
  .authorization((allow) => [
    allow.resource(postConfirmation),
    allow.resource(startImport),
    allow.resource(importStep),
    allow.resource(agent),
    allow.resource(dailyTotals),
    allow.resource(reminderSync),
    allow.resource(reminderDispatch),
    allow.resource(sharing),
  ]);

export type Schema = ClientSchema<typeof schema>;

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'userPool',
  },
});
