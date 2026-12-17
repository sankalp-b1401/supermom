import { defineFunction } from '@aws-amplify/backend';

/** Creates the empty UserProfile when a user confirms their email or first signs in with Google. */
export const postConfirmation = defineFunction({
  name: 'post-confirmation',
  // Lives in the auth stack so auth -> function -> data does not form a circular dependency.
  resourceGroupName: 'auth',
  timeoutSeconds: 10,
});
