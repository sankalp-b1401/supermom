/// <reference types="node" />
import { defineFunction } from '@aws-amplify/backend';
import { Duration } from 'aws-cdk-lib';
import { Code, Function, Runtime } from 'aws-cdk-lib/aws-lambda';

import { stageBundle } from '../compute-nutrition/resource';

/**
 * F8 reminders (Python, services/reminders):
 * - reminderSync: the resolver for saveReminder, removeReminder, snoozeReminder and registerDevice.
 * - reminderDispatch: called by EventBridge Scheduler when a reminder is due; skips met goals, sends the push.
 */
const python = (name: string, handler: string) =>
  defineFunction(
    (scope) =>
      new Function(scope, name, {
        runtime: Runtime.PYTHON_3_12,
        handler,
        code: Code.fromAsset(stageBundle(name)),
        memorySize: 256,
        timeout: Duration.seconds(30),
        environment: { PYTHONUTF8: '1' },
      }),
    { resourceGroupName: 'data' },
  );

export const reminderSync = python('reminder-sync', 'services.reminders.handler.handler');
export const reminderDispatch = python('reminder-dispatch', 'services.reminders.dispatch.handler');
