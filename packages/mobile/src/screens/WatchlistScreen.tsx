import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { relativeTime, type AlertDto } from '@buy-smart/client';
import { getClient } from '../api.ts';
import { useTheme } from '../theme.ts';

export function WatchlistScreen({ onCompare }: { onCompare: (url: string) => void }): React.ReactElement {
  const t = useTheme();
  const [alerts, setAlerts] = useState<AlertDto[] | null>(null);

  const load = useCallback(async () => {
    try {
      const client = await getClient();
      setAlerts((await client.listAlerts()).alerts);
    } catch {
      setAlerts([]);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const remove = async (id: string): Promise<void> => {
    // Optimistic removal; reload restores the row if the call failed.
    setAlerts((current) => (current ?? []).filter((a) => a.id !== id));
    try {
      const client = await getClient();
      await client.deleteAlert(id);
    } catch {
      await load();
    }
  };

  /**
   * Erase everything held for this install.
   *
   * Confirmed first because it cannot be undone, and reachable from inside the
   * app because that is what the stores require — there is no account to sign
   * into and no support address to email.
   */
  const deleteEverything = (): void => {
    Alert.alert(
      'Delete your data?',
      'This removes your watchlist and stops all price alerts. It cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                const client = await getClient();
                await client.deleteMyData();
                setAlerts([]);
              } catch {
                await load();
              }
            })();
          },
        },
      ],
    );
  };

  if (alerts === null) {
    return (
      <View style={styles.centre}>
        <ActivityIndicator color={t.accent} />
      </View>
    );
  }

  if (alerts.length === 0) {
    return (
      <View style={styles.centre}>
        <Text style={[styles.emptyTitle, { color: t.text }]}>Nothing on your watchlist</Text>
        <Text style={[styles.emptyBody, { color: t.muted }]}>
          Compare a product, then set a target price. We'll tell you when it drops.
        </Text>
      </View>
    );
  }

  return (
    <FlatList
      data={alerts}
      keyExtractor={(item) => item.id}
      contentContainerStyle={{ padding: 16 }}
      ListFooterComponent={
        <Pressable
          accessibilityRole="button"
          onPress={deleteEverything}
          style={[styles.deleteRow, { borderColor: t.border }]}
        >
          <Text style={[styles.deleteText, { color: t.bad }]}>Delete my data</Text>
        </Pressable>
      }
      renderItem={({ item }) => (
        <View style={[styles.row, { backgroundColor: t.surface, borderColor: t.border }]}>
          <Text style={[styles.rowTitle, { color: t.text }]} numberOfLines={2}>{item.productTitle}</Text>
          <Text style={[styles.rowMeta, { color: t.muted }]}>
            Under {item.targetPrice.display} · added {relativeTime(item.createdAt)}
            {item.lastSeenPrice ? ` · last seen ${item.lastSeenPrice.display}` : ''}
          </Text>
          <View style={styles.rowActions}>
            <Pressable onPress={() => onCompare(item.url)} style={[styles.chip, { borderColor: t.border }]}>
              <Text style={[styles.chipText, { color: t.accent }]}>Compare</Text>
            </Pressable>
            <Pressable onPress={() => void remove(item.id)} style={[styles.chip, { borderColor: t.border }]}>
              <Text style={[styles.chipText, { color: t.muted }]}>Remove</Text>
            </Pressable>
          </View>
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 6 },
  emptyTitle: { fontSize: 16, fontWeight: '700' },
  emptyBody: { fontSize: 13.5, textAlign: 'center', lineHeight: 19 },
  row: { borderWidth: 1, borderRadius: 12, padding: 13, marginBottom: 10, gap: 5 },
  rowTitle: { fontSize: 14, fontWeight: '650' as never, lineHeight: 19 },
  rowMeta: { fontSize: 12 },
  rowActions: { flexDirection: 'row', gap: 8, marginTop: 4 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 13, paddingVertical: 6 },
  chipText: { fontSize: 12.5, fontWeight: '600' },
  deleteRow: { marginTop: 18, borderWidth: 1, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  deleteText: { fontSize: 13, fontWeight: '600' },
});
