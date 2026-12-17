import { Screen } from '@/components/Screen';
import { EmptyState } from '@/components/ui';

export default function LogScreen() {
  return (
    <Screen title="Log a meal">
      <EmptyState
        title="Nothing logged yet"
        message="Log a meal from your book or just type what you ate."
        actionLabel="Log a meal"
        onAction={() => {}}
      />
    </Screen>
  );
}
