import { useSyncExternalStore } from 'react';

/**
 * True from the moment Google hands the person back until they can see the dashboard. Signing in carries on behind the
 * flying Supermom screen (components/FlyingScreen), so nobody is left looking at the welcome page they came from.
 */
let arriving = false;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function setArriving(on: boolean) {
  if (arriving === on) return;
  arriving = on;
  listeners.forEach((l) => l());
}

export const useArriving = () => useSyncExternalStore(subscribe, () => arriving);
