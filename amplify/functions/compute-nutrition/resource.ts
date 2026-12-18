/// <reference types="node" />
import { defineFunction } from '@aws-amplify/backend';
import { Duration } from 'aws-cdk-lib';
import { Code, Function, Runtime } from 'aws-cdk-lib/aws-lambda';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/**
 * Stages the Lambda's code at synth time, keeping the repo layout the Python code expects
 * (services/… and data/seed/…): only runtime code and the two seed files, no tests, seed builders or caches.
 */
export function stageBundle(name: string) {
  const out = path.join(repoRoot, '.amplify', 'bundles', name);
  fs.rmSync(out, { recursive: true, force: true });
  const skip = new Set(['tests', 'evals', 'seed', '__pycache__']);
  fs.cpSync(path.join(repoRoot, 'services'), path.join(out, 'services'), {
    recursive: true,
    filter: (src) => !skip.has(path.basename(src)) && !src.endsWith('.pyc'),
  });
  fs.mkdirSync(path.join(out, 'data', 'seed'), { recursive: true });
  for (const f of ['foods.json', 'food_vectors.json']) {
    fs.copyFileSync(path.join(repoRoot, 'data', 'seed', f), path.join(out, 'data', 'seed', f));
  }
  return out;
}

/**
 * F4 nutrition engine (Python, services/nutrition). Only the runtime `services/` code and the seeded food table
 * (data/seed/foods.json + food_vectors.json) are shipped; it needs no packages beyond the Lambda runtime's boto3.
 * Lives in the data stack because it reads and writes the Recipe table (avoids a data ↔ function cycle).
 */
export const computeNutrition = defineFunction(
  (scope) =>
    new Function(scope, 'compute-nutrition', {
      runtime: Runtime.PYTHON_3_12,
      handler: 'services.nutrition.handler.handler',
      code: Code.fromAsset(stageBundle('compute-nutrition')),
      memorySize: 512, // more memory also means more CPU for the food-table lookups
      timeout: Duration.seconds(60),
      environment: { PYTHONUTF8: '1' },
    }),
  { resourceGroupName: 'data' },
);

/**
 * Deploy-time seed: writes data/seed/foods.json into the FoodItem table. backend.ts runs it as a CDK trigger
 * whenever this function's code (which carries foods.json) changes, so the table follows the seed file.
 */
export const seedFoods = defineFunction(
  (scope) =>
    new Function(scope, 'seed-foods', {
      runtime: Runtime.PYTHON_3_12,
      handler: 'services.nutrition.food_table.handler',
      code: Code.fromAsset(stageBundle('seed-foods')),
      memorySize: 512,
      timeout: Duration.minutes(5),
      environment: { PYTHONUTF8: '1' },
    }),
  { resourceGroupName: 'data' },
);
