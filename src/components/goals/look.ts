import { Apple, Carrot, Citrus, Droplet, Droplets, Egg, Flame, Sun, Target, type LucideIcon } from 'lucide-react-native';

import type { Goal } from '@/lib/goals';

const ICONS: Record<string, LucideIcon> = {
  protein: Egg,
  calories: Flame,
  water: Droplets,
  fruit: Apple,
  veggies: Carrot,
  vitamin_c: Citrus,
  vitamin_d: Sun,
  iron: Droplet,
};
export const goalIcon = (templateId: Goal['templateId']): LucideIcon => ICONS[templateId ?? ''] ?? Target;
