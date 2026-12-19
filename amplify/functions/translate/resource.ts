/// <reference types="node" />
import { defineFunction } from '@aws-amplify/backend';
import { Duration } from 'aws-cdk-lib';
import { Code, Function, Runtime } from 'aws-cdk-lib/aws-lambda';

import { stageBundle } from '../compute-nutrition/resource';

/**
 * Recipe translation (Python, services/translate). Reads the Recipe table's stream and translates each recipe once it is
 * saved; also the AppSync resolver for translateRecipe, for recipes without a translation yet. Lives in the data stack
 * because it reads and writes the Recipe table.
 */
export const translateRecipe = defineFunction(
  (scope) =>
    new Function(scope, 'translate-recipe', {
      runtime: Runtime.PYTHON_3_12,
      handler: 'services.translate.handler.handler',
      code: Code.fromAsset(stageBundle('translate-recipe')),
      memorySize: 512,
      timeout: Duration.minutes(5), // after a save it can wait out the AI's per-minute limit
      environment: { PYTHONUTF8: '1' },
    }),
  { resourceGroupName: 'data' },
);
