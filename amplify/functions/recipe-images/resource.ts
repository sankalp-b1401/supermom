/// <reference types="node" />
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineFunction } from '@aws-amplify/backend';
import { Duration } from 'aws-cdk-lib';
import { Architecture, Code, Function, Runtime } from 'aws-cdk-lib/aws-lambda';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/**
 * A picture for a recipe saved without a photo (Python, services/recipe_images). Reads the Recipe table's stream, so it only
 * ever sees saves that went through. Its zip also carries Pillow. Lives in the data
 * stack because it reads and writes the Recipe table.
 */
export const recipeImages = defineFunction(
  (scope) => {
    const zip = path.join(repoRoot, '.amplify', 'bundles', 'recipe-images.zip');
    const script = path.join(repoRoot, 'scripts', 'build_agent_bundle.py');
    execFileSync(process.env.PYTHON ?? 'python', [script, zip, '--images'], { stdio: 'inherit' });
    return new Function(scope, 'recipe-images', {
      runtime: Runtime.PYTHON_3_12,
      architecture: Architecture.X86_64, // Pillow is an x86_64 wheel
      handler: 'services.recipe_images.handler.handler',
      code: Code.fromAsset(zip),
      memorySize: 1024,
      timeout: Duration.minutes(5), // the model is given up to 75 s a try
      environment: { PYTHONUTF8: '1', PYTHONPATH: '/var/task/deps' },
    });
  },
  { resourceGroupName: 'data' },
);
