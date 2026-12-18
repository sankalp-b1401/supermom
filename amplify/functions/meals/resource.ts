/// <reference types="node" />
import { defineFunction } from '@aws-amplify/backend';
import { Duration } from 'aws-cdk-lib';
import { Code, Function, Runtime } from 'aws-cdk-lib/aws-lambda';

import { stageBundle } from '../compute-nutrition/resource';

/**
 * F6 meal log (Python, services/meals):
 * - quickLog: the AppSync resolver for parseQuickLog ("2 rotis, dal" → items with nutrition; saves nothing).
 * - dailyTotals: reads the MealLog table's stream and recomputes DailyNutrition for each day that changed.
 * Both live in the data stack, like every function the schema refers to.
 */
export const quickLog = defineFunction(
  (scope) =>
    new Function(scope, 'quick-log', {
      runtime: Runtime.PYTHON_3_12,
      handler: 'services.meals.handler.handler',
      code: Code.fromAsset(stageBundle('quick-log')),
      memorySize: 512,
      timeout: Duration.seconds(30), // AppSync's limit for a resolver
      environment: { PYTHONUTF8: '1' },
    }),
  { resourceGroupName: 'data' },
);

export const dailyTotals = defineFunction(
  (scope) =>
    new Function(scope, 'daily-totals', {
      runtime: Runtime.PYTHON_3_12,
      handler: 'services.meals.daily.handler',
      code: Code.fromAsset(stageBundle('daily-totals')),
      memorySize: 256,
      timeout: Duration.minutes(1),
      environment: { PYTHONUTF8: '1' },
    }),
  { resourceGroupName: 'data' },
);
