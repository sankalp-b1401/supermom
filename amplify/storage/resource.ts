import { defineStorage } from '@aws-amplify/backend';

/**
 * App media (plan §5). F3: photos and voice notes for import go to imports/{identityId}/…, writable only by
 * their owner; the import pipeline reads them with its own role (granted in backend.ts). Transcribe output
 * (Bedrock path only) goes to transcripts/, which the app can't reach. Recipe cover photos live under
 * recipe-photos/{identityId}/ and Recipe.imageKey holds that path.
 */
export const storage = defineStorage({
  name: 'supermomMedia',
  access: (allow) => ({
    'imports/{entity_id}/*': [allow.entity('identity').to(['read', 'write', 'delete'])],
    // Recipe cover photos: the owner manages them; any signed-in user can view (shared recipes, F9).
    'recipe-photos/{entity_id}/*': [
      allow.entity('identity').to(['read', 'write', 'delete']),
      allow.authenticated.to(['read']),
    ],
  }),
});
