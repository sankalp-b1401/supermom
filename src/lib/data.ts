import { generateClient } from 'aws-amplify/data';

import type { Schema } from '../../amplify/data/resource';

export type { Schema };

let client: ReturnType<typeof generateClient<Schema>> | null = null;

/** Typed AppSync client, created lazily so Amplify is configured first. */
export function db() {
  if (!client) client = generateClient<Schema>();
  return client;
}
