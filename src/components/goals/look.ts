import { Apple, Carrot, Citrus, Droplet, Dumbbell, Flame, GlassWater, Sun, Target, type LucideIcon } from 'lucide-react-native';

import type { ProgressStatus } from '@/lib/goal-progress';
import type { Goal } from '@/lib/goals';
import type { ColorName } from '@/theme/tokens';

const ICONS: Record<string, LucideIcon> = {
  protein: Dumbbell,
  calories: Flame,
  water: GlassWater,
  fruit: Apple,
  veggies: Carrot,
  vitamin_c: Citrus,
  vitamin_d: Sun,
  iron: Droplet,
};
export const goalIcon = (templateId: Goal['templateId']): LucideIcon => ICONS[templateId ?? ''] ?? Target;

export const STATUS_COLOR: Record<ProgressStatus, ColorName> = { ACHIEVED: 'ok', ON_TRACK: 'orange', BEHIND: 'orange', OVER: 'warn' };
