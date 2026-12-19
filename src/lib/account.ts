/**
 * Whose data the app is holding.
 *
 * Recipes, meals, goals and the rest are kept in memory so screens open at once, and that memory outlives a sign-out
 * (the app keeps running). So every such store registers how to empty itself here, and SessionProvider says who is
 * signed in: when that changes, every store is emptied before the next person sees a screen.
 */
let current: string | null = null;
let turn = 0;
const resets = new Set<() => void>();

/** Register how to empty a store. Any new store that keeps a person's data must call this. */
export function onAccountChange(reset: () => void) {
  resets.add(reset);
}

/** Who is signed in now, or null. Empties every store when it isn't the same person as before. */
export function setAccount(userId: string | null) {
  if (userId === current) return;
  current = userId;
  turn += 1;
  resets.forEach((reset) => reset());
}

/**
 * Call before waiting on the server; the function it returns says whether the same person is still signed in. An
 * answer that comes back after a switch belongs to the previous person and must be dropped.
 */
export function sameAccount() {
  const mine = turn;
  return () => mine === turn;
}
