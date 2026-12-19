import '@aws-amplify/react-native';
import 'react-native-get-random-values';

import { module as amplifyBrowser } from '@aws-amplify/rtn-web-browser';
import { Amplify } from 'aws-amplify';
import { openAuthSessionAsync } from 'expo-web-browser';
import { Platform } from 'react-native';

import { setArriving } from '@/lib/arrival';
import { colors } from '@/theme/tokens';

// Written by `npx ampx sandbox` (or the branch deploy). Until the first deploy it is a stub with no backend.
import outputs from '../../amplify_outputs.json';

/**
 * Google sign-in (and the sign-out page after it) opens inside Supermom. Amplify's own opener starts the browser as a
 * separate app on Android, which leaves Supermom behind it; this one puts the page on top of our own screen, and it
 * goes away when sign-in is done. iOS already shows a sheet. (Google refuses sign-in in a plain WebView.)
 */
if (Platform.OS === 'android') {
  amplifyBrowser.openAuthSessionAsync = async (url, redirectUrls) => {
    const back = redirectUrls.find((u) => !/^https?:/.test(u));
    const result = await openAuthSessionAsync(url.replace('http://', 'https://'), back, {
      createTask: false,
      showTitle: true,
      toolbarColor: colors.background,
    });
    if (result.type !== 'success') return null; // closed without finishing
    if (url.includes('/oauth2/authorize')) setArriving(true); // not after the sign-out page
    return result.url;
  };
}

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
