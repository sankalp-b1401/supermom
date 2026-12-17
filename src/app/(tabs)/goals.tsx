import { Screen } from '@/components/Screen';
import { EmptyState } from '@/components/ui';

export default function GoalsScreen() {
  return (
    <Screen title="Goals">
      <EmptyState
        pose="heart"
        title="No goals yet"
        message="Pick a goal like 60 g protein a day or 3 fruits a day, and I'll remind you."
        actionLabel="New goal"
        onAction={() => {}}
      />
    </Screen>
  );
}
