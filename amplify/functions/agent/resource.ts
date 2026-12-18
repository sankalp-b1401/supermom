/// <reference types="node" />
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineFunction } from '@aws-amplify/backend';
import { Duration, Stack } from 'aws-cdk-lib';
import { Architecture, Code, Function, LayerVersion, Runtime } from 'aws-cdk-lib/aws-lambda';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Lambda Web Adapter (awslabs/aws-lambda-web-adapter), published by AWS in every region. */
const WEB_ADAPTER_ACCOUNT = '753240598075';
const WEB_ADAPTER_VERSION = 30;

/**
 * F5 Supermom agent (Python, services/agent): FastAPI under uvicorn, behind the Lambda Web Adapter so a Function
 * URL can stream the reply (Python Lambdas can't stream on their own). The zip (services/ + data/seed + Linux wheels + run.sh)
 * is built by scripts/build_agent_bundle.py. The Function URL, env and grants are set in backend.ts. Lives in the
 * data stack because it reads and writes data models (avoids a data ↔ function cycle).
 */
export const agent = defineFunction(
  (scope) => {
    const zip = path.join(repoRoot, '.amplify', 'bundles', 'agent.zip');
    execFileSync(process.env.PYTHON ?? 'python', [path.join(repoRoot, 'scripts', 'build_agent_bundle.py'), zip, '--seed'], {
      stdio: 'inherit',
    });
    const region = Stack.of(scope).region;
    return new Function(scope, 'agent', {
      runtime: Runtime.PYTHON_3_12,
      architecture: Architecture.X86_64,
      handler: 'run.sh',
      code: Code.fromAsset(zip),
      layers: [
        LayerVersion.fromLayerVersionArn(
          scope,
          'WebAdapter',
          `arn:aws:lambda:${region}:${WEB_ADAPTER_ACCOUNT}:layer:LambdaAdapterLayerX86:${WEB_ADAPTER_VERSION}`,
        ),
      ],
      memorySize: 1024,
      timeout: Duration.minutes(2), // a turn with several tool calls; the app shows progress as it streams
      environment: {
        AWS_LAMBDA_EXEC_WRAPPER: '/opt/bootstrap',
        AWS_LWA_INVOKE_MODE: 'response_stream',
        AWS_LWA_READINESS_CHECK_PATH: '/health',
        PORT: '8080',
        PYTHONUTF8: '1',
      },
    });
  },
  { resourceGroupName: 'data' },
);
