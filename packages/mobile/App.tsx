import { useEffect, useState } from 'react';
import { Pressable, SafeAreaView, StatusBar, StyleSheet, Text, View } from 'react-native';
import * as Linking from 'expo-linking';
import { extractUrlFromText, isSupportedUrl } from '@buy-smart/core';
import { useTheme } from './src/theme.ts';
import { ErrorBoundary } from './src/components/ErrorBoundary.tsx';
import { onNotificationOpened } from './src/notifications.ts';
import { CompareScreen } from './src/screens/CompareScreen.tsx';
import { WatchlistScreen } from './src/screens/WatchlistScreen.tsx';

type Tab = 'compare' | 'watchlist';

/**
 * Pull a product URL out of an incoming deep link.
 *
 * Accepts both `buysmart://compare?url=…` (what a share extension sends) and a
 * marketplace link opened directly, so the same handler serves the share sheet
 * and universal links.
 */
function productUrlFromLink(link: string): string | null {
  try {
    const parsed = Linking.parse(link);
    const fromQuery = parsed.queryParams?.['url'];
    const candidate = typeof fromQuery === 'string' ? decodeURIComponent(fromQuery) : null;
    if (candidate && isSupportedUrl(candidate)) return candidate;
  } catch {
    // Fall through to the raw-text scan below.
  }
  const found = extractUrlFromText(link);
  return found && isSupportedUrl(found) ? found : null;
}

export default function App(): React.ReactElement {
  return (
    <ErrorBoundary>
      <Shell />
    </ErrorBoundary>
  );
}

function Shell(): React.ReactElement {
  const t = useTheme();
  const [tab, setTab] = useState<Tab>('compare');
  const [pendingUrl, setPendingUrl] = useState<string | null>(null);

  useEffect(() => {
    // A link that launched the app from cold.
    void Linking.getInitialURL().then((link) => {
      const url = link ? productUrlFromLink(link) : null;
      if (url) { setPendingUrl(url); setTab('compare'); }
    });

    // And links that arrive while it is already running.
    const subscription = Linking.addEventListener('url', ({ url: link }) => {
      const url = productUrlFromLink(link);
      if (url) { setPendingUrl(url); setTab('compare'); }
    });

    // Tapping a price-drop notification opens straight to that product.
    const unsubscribeNotifications = onNotificationOpened((url) => {
      if (isSupportedUrl(url)) { setPendingUrl(url); setTab('compare'); }
    });

    return () => {
      subscription.remove();
      unsubscribeNotifications();
    };
  }, []);

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: t.bg }]}>
      <StatusBar barStyle={t.isDark ? 'light-content' : 'dark-content'} backgroundColor={t.bg} />

      <View style={[styles.header, { borderColor: t.border }]}>
        <Text style={[styles.wordmark, { color: t.text }]}>
          Buy<Text style={{ color: t.accent }}>Smart</Text>
        </Text>
        <View style={styles.tabs}>
          {(['compare', 'watchlist'] as const).map((name) => (
            <Pressable
              key={name}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === name }}
              onPress={() => setTab(name)}
              style={[
                styles.tab,
                { backgroundColor: tab === name ? t.accentSoft : 'transparent' },
              ]}
            >
              <Text style={[styles.tabText, { color: tab === name ? t.accent : t.muted }]}>
                {name === 'compare' ? 'Compare' : 'Watchlist'}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {tab === 'compare' ? (
        <CompareScreen pendingUrl={pendingUrl} />
      ) : (
        <WatchlistScreen
          onCompare={(url) => { setPendingUrl(url); setTab('compare'); }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1,
  },
  wordmark: { fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  tabs: { flexDirection: 'row', gap: 6 },
  tab: { paddingHorizontal: 13, paddingVertical: 7, borderRadius: 999 },
  tabText: { fontSize: 13, fontWeight: '700' },
});
