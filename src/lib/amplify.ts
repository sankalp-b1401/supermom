import '@aws-amplify/react-native';
import 'react-native-get-random-values';

import { Amplify } from 'aws-amplify';

// Written by `npx ampx sandbox` (or the branch deploy). Until the first deploy it is a stub with no backend.
import outputs from '../../amplify_outputs.json';

let configured = false;

/** Call once at startup. Safe to call before the backend exists: it just reports that. */
export function configureAmplify(): { hasBackend: boolean } {
  const hasBackend = Boolean((outputs as { auth?: unknown }).auth);
  if (!configured) {
    Amplify.configure(outputs);
    configured = true;
  }
  return { hasBackend };
}
