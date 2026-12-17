import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime';
import { env } from '$amplify/env/post-confirmation';
import type { PostConfirmationTriggerHandler } from 'aws-lambda';
import { Amplify } from 'aws-amplify';
import { generateClient } from 'aws-amplify/data';

import type { Schema } from '../../data/resource';

const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(env);
Amplify.configure(resourceConfig, libraryOptions);
const client = generateClient<Schema>();

/**
 * Runs once per user: after the email code is confirmed, or on the first Google sign-in.
 * Never throws: a failure here must not block sign-up. The app creates the profile itself if it is missing.
 */
export const handler: PostConfirmationTriggerHandler = async (event) => {
  // Only on real confirmations, not on "forgot password" confirmations.
  if (event.triggerSource !== 'PostConfirmation_ConfirmSignUp') return event;

  const attrs = event.request.userAttributes;
  try {
    const { errors } = await client.models.UserProfile.create({
      userId: attrs.sub,
      profileOwner: `${attrs.sub}::${event.userName}`,
      email: attrs.email,
      displayName: attrs.name ?? null,
      photoUrl: attrs.picture ?? null,
      onboardingComplete: false,
    });
    if (errors?.length) console.error('UserProfile.create failed', JSON.stringify(errors));
  } catch (err) {
    console.error('post-confirmation error', err);
  }
  return event;
};
