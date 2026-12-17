import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Mascot } from '@/components/Mascot';
import { Button, Text } from '@/components/ui';
import { colors, spacing } from '@/theme/tokens';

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
    return (
      <View style={styles.wrap}>
        <Mascot size={110} />
        <Text variant="title" color="maroonInk" align="center">
          Oops, something boiled over
        </Text>
        <Text color="muted" align="center">
          That screen hit a problem. Try again, and if it keeps happening, restart the app.
        </Text>
        {__DEV__ && (
          <ScrollView style={styles.devBox}>
            <Text variant="caption" color="warn">
              {String(this.state.error?.message ?? this.state.error)}
            </Text>
          </ScrollView>
        )}
        <Button title="Try again" icon="refresh" onPress={() => this.setState({ error: null })} style={{ alignSelf: 'center' }} />
      </View>
    );
  }
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.xl,
    backgroundColor: colors.background,
  },
  devBox: { maxHeight: 120, alignSelf: 'stretch', backgroundColor: colors.cream2, borderRadius: 8, padding: spacing.sm },
});
