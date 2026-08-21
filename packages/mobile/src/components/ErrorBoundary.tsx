import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

interface Props {
  readonly children: ReactNode;
  /** Hook for a crash reporter (Sentry, Crashlytics) once one is configured. */
  readonly onError?: (error: Error, info: ErrorInfo) => void;
}

interface State {
  readonly error: Error | null;
}

/**
 * Catches a render crash and offers a way out.
 *
 * Without this, one thrown render in React Native is a permanently blank screen
 * with no route back — the user's only recourse is force-quitting the app, and
 * you never hear about it. A visible reset is the minimum bar for shipping.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
    // Until a crash reporter is wired up, at least make it visible in logs.
    console.error('[BuySmart] render crash', error, info.componentStack);
  }

  private readonly reset = (): void => {
    this.setState({ error: null });
  };

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <View style={styles.wrap}>
        <Text style={styles.title}>Something broke</Text>
        <Text style={styles.body}>
          Buy Smart hit an unexpected error and stopped. Your watchlist is safe.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={this.reset}
          style={({ pressed }) => [styles.button, { opacity: pressed ? 0.8 : 1 }]}
        >
          <Text style={styles.buttonText}>Try again</Text>
        </Pressable>
        {__DEV__ ? <Text style={styles.detail}>{error.message}</Text> : null}
      </View>
    );
  }
}

const styles = StyleSheet.create({
  // Deliberately theme-free: the crash may have come from the theme itself.
  wrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 10, backgroundColor: '#f6f7fb' },
  title: { fontSize: 18, fontWeight: '700', color: '#12172b' },
  body: { fontSize: 14, color: '#5a6280', textAlign: 'center', lineHeight: 20 },
  button: { marginTop: 8, paddingHorizontal: 22, paddingVertical: 12, borderRadius: 10, backgroundColor: '#2f5bd7' },
  buttonText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  detail: { marginTop: 14, fontSize: 11, color: '#868da8', textAlign: 'center' },
});
