import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ScrollView, StyleSheet } from 'react-native';

import { Page } from '@/components/Page';
import { Apron, Recovery, Text } from '@/components/ui';
import { colors } from '@/theme/tokens';

type State = { error: Error | null };

/** Catches render errors anywhere below it and shows a friendly retry screen instead of a white screen. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Hook for crash reporting later; console for now.
    console.error('[ErrorBoundary]', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return <TroublePage error={this.state.error} onRetry={() => this.setState({ error: null })} />;
  }
}

function TroublePage({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <Page contentStyle={styles.page}>
      <Apron width={54} />
      <Recovery
        art="handi"
        title="Something boiled over"
        message="That screen hit a problem. Try again, and if it keeps happening, restart the app."
        onRetry={onRetry}
      />
      {__DEV__ && (
        <ScrollView style={styles.devBox}>
          <Text variant="caption" color="warn">
            {String(error.message ?? error)}
          </Text>
        </ScrollView>
      )}
    </Page>
  );
}

const styles = StyleSheet.create({
  page: { justifyContent: 'center', alignItems: 'center' },
  devBox: { maxHeight: 120, alignSelf: 'stretch', backgroundColor: colors.cream2, borderRadius: 8, padding: 8, flexGrow: 0 },
});
