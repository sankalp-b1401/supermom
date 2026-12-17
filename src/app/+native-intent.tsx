/**
 * Rewrites incoming deep links before the router sees them.
 *
 * Google sign-in returns to `supermom://auth/?code=…` (sign-out to `supermom://auth/signout/`). Those are
 * not screens: Amplify reads the URL itself to finish signing in, and the session guard then shows the
 * right screen. Without this, the router tried to open a page called "auth" and showed "Unmatched route".
 *
 * Share → Supermom (expo-share-intent) arrives as `supermom://dataUrl=…`; the root layout opens the import
 * screen once the user is signed in, so here it only needs to not be treated as a page.
 */
export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string | null {
  try {
    const p = path.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '/').replace(/^\/+/, '/');
    if (p === '/auth' || p.startsWith('/auth/') || p.startsWith('/auth?')) {
      // Cold start from the redirect: open the app normally. Otherwise stay on the current screen.
      return initial ? '/' : null;
    }
    if (p.includes('dataUrl=')) return initial ? '/' : null;
    return path;
  } catch {
    return '/';
  }
}
