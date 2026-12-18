/// <reference types="node" />
import { defineFunction } from '@aws-amplify/backend';
import { Duration } from 'aws-cdk-lib';
import { Code, Function, Runtime } from 'aws-cdk-lib/aws-lambda';

import { stageBundle } from '../compute-nutrition/resource';

/** F9 sharing (Python, services/sharing): the resolver for shareRecipe, getSharedRecipe and acceptShare. */
export const sharing = defineFunction(
  (scope) =>
    new Function(scope, 'sharing', {
      runtime: Runtime.PYTHON_3_12,
      handler: 'services.sharing.handler.handler',
      code: Code.fromAsset(stageBundle('sharing')),
      memorySize: 256,
      timeout: Duration.seconds(30),
      environment: { PYTHONUTF8: '1' },
    }),
  { resourceGroupName: 'data' },
);
