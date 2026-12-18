/// <reference types="node" />
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineFunction } from '@aws-amplify/backend';
import { Duration } from 'aws-cdk-lib';
import { Architecture, Code, Function, Runtime } from 'aws-cdk-lib/aws-lambda';

import { stageBundle } from '../compute-nutrition/resource';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/**
 * F3 smart import (Python, services/importer). Two functions:
 * - startImport: the AppSync resolver for startImport (validates, rate-limits, creates the ImportJob and starts
 *   the ImportRecipe state machine), replyToImport (the cook's reply to the add-recipe agent) and answerDraft (the
 *   earlier version's questions).
 * - importStep: every task of the state machine (fetch, extract, save, notRecipe, fail). Extract runs the add-recipe
 *   agent (services/recipe_agent), so its zip also carries the agent packages (Strands) under deps/.
 * They are separate because the resolver needs the state machine's ARN and the state machine needs the task
 * function's ARN (one function would be a CloudFormation cycle). Both live in the data stack.
 */
export const startImport = defineFunction(
  (scope) =>
    new Function(scope, 'start-import', {
      runtime: Runtime.PYTHON_3_12,
      handler: 'services.importer.pipeline.resolve',
      code: Code.fromAsset(stageBundle('start-import')),
      memorySize: 512,
      timeout: Duration.seconds(30), // AppSync's limit for a resolver
      environment: { PYTHONUTF8: '1' },
    }),
  { resourceGroupName: 'data' },
);

export const importStep = defineFunction(
  (scope) => {
    const zip = path.join(repoRoot, '.amplify', 'bundles', 'import-step.zip');
    const script = path.join(repoRoot, 'scripts', 'build_agent_bundle.py');
    execFileSync(process.env.PYTHON ?? 'python', [script, zip, '--seed'], { stdio: 'inherit' });
    return new Function(scope, 'import-step', {
      runtime: Runtime.PYTHON_3_12,
      architecture: Architecture.X86_64, // the packages are x86_64 wheels
      handler: 'services.importer.pipeline.step',
      code: Code.fromAsset(zip),
      memorySize: 1024, // photos and voice notes are held in memory; also faster JSON and nutrition
      timeout: Duration.minutes(8), // a long video or Transcribe run, then the agent's own steps
      environment: { PYTHONUTF8: '1', PYTHONPATH: '/var/task/deps' },
    });
  },
  { resourceGroupName: 'data' },
);
