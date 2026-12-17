/// <reference types="node" />
import { defineFunction } from '@aws-amplify/backend';
import { Duration } from 'aws-cdk-lib';
import { Code, Function, Runtime } from 'aws-cdk-lib/aws-lambda';

import { stageBundle } from '../compute-nutrition/resource';

/**
 * F3 smart import (Python, services/importer). Two functions from the same bundle:
 * - startImport: the AppSync resolver for startImport (validates, rate-limits, creates the ImportJob and starts
 *   the ImportRecipe state machine) and answerDraft (applies the cook's answer to a draft's question).
 * - importStep: every task of the state machine (fetch, extract, save, notRecipe, fail).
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
  (scope) =>
    new Function(scope, 'import-step', {
      runtime: Runtime.PYTHON_3_12,
      handler: 'services.importer.pipeline.step',
      code: Code.fromAsset(stageBundle('import-step')),
      memorySize: 1024, // photos and voice notes are held in memory; also faster JSON and nutrition
      timeout: Duration.minutes(5), // a long video or Transcribe run
      environment: { PYTHONUTF8: '1' },
    }),
  { resourceGroupName: 'data' },
);
