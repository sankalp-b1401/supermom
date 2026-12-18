/**
 * The code of a shared recipe whose link opened the app. Set by +native-intent before the app knows who is signed in;
 * the root layout opens it once they are. Kept apart from share.ts so reading a link doesn't load the whole backend client.
 */
let pending: string | null = null;
const listeners = new Set<() => void>();

export function setPendingShare(code: string | null) {
  pending = code;
  listeners.forEach((l) => l());
}
export const pendingShare = () => pending;
export function onPendingShare(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
