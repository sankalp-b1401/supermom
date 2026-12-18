import { useEffect, useRef } from 'react';

import { toast } from '@/components/ui';
import { loadGoals, useGoals } from '@/lib/goals';

/** Loads the goals for every tab, and cheers once when one is reached, wherever the meal or check-in was saved. */
export function useGoalCelebration() {
  const { items, status } = useGoals();
  const seen = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    void loadGoals();
  }, []);
  useEffect(() => {
    if (status !== 'ready') return;
    for (const { goal, progress: p } of items) {
      const before = seen.current.get(goal.id);
      const now = `${p.windowStart} ${p.status}`;
      seen.current.set(goal.id, now);
      // Only a change within the same day, week or month: not on opening the app with a goal already met.
      if (p.status === 'ACHIEVED' && before && before !== now && before.startsWith(p.windowStart)) {
        toast({ message: `${goal.title}: goal reached! 💗`, kind: 'success' });
      }
    }
  }, [items, status]);
}
