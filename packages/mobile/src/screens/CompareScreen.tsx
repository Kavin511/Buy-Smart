import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { ApiError, friendlyMessage, type ComparisonDto } from '@buy-smart/client';
import { extractUrlFromText, isSupportedUrl } from '@buy-smart/core';
import { getClient } from '../api.ts';
import { useTheme } from '../theme.ts';
import { SourceHeader } from '../components/SourceHeader.tsx';
import { SavingsBanner } from '../components/SavingsBanner.tsx';
import { OfferCard } from '../components/OfferCard.tsx';

type State =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; comparison: ComparisonDto }
  | { kind: 'error'; title: string; hint?: string };

export function CompareScreen({ pendingUrl }: { pendingUrl: string | null }): React.ReactElement {
  const t = useTheme();
  const [url, setUrl] = useState('');
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [clipboardHint, setClipboardHint] = useState<string | null>(null);
  const [target, setTarget] = useState('');
  const [watched, setWatched] = useState(false);
  const inFlight = useRef<AbortController | null>(null);

  const run = useCallback(async (value: string) => {
    const trimmed = value.trim();
    if (trimmed === '') return;

    // Supersede any earlier lookup so a slow one cannot overwrite a newer result.
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;

    setUrl(trimmed);
    setClipboardHint(null);
    setWatched(false);
    setState({ kind: 'loading' });
    try {
      const client = await getClient();
      const comparison = await client.compare(trimmed, controller.signal);
      if (controller.signal.aborted) return;
      setState({ kind: 'ready', comparison });
      const best = comparison.best?.landedPrice.minor ?? comparison.source.price.minor;
      setTarget(String(Math.max(1, Math.round((best / 100) * 0.95))));
    } catch (error) {
      if (controller.signal.aborted) return;
      const friendly = error instanceof ApiError
        ? friendlyMessage(error)
        : { title: 'Something went wrong', hint: 'Please try again.' };
      setState({ kind: 'error', title: friendly.title, ...(friendly.hint ? { hint: friendly.hint } : {}) });
    }
  }, []);

  // A URL arriving from a deep link or the share sheet compares immediately.
  useEffect(() => {
    if (pendingUrl) void run(pendingUrl);
  }, [pendingUrl, run]);

  /**
   * Offer whatever product link is on the clipboard.
   *
   * This is the fastest path on a phone by a wide margin: the shopper is
   * already in a shopping app, copies the link, switches over, and the work is
   * done. Only ever a suggestion — nothing is compared until they tap.
   */
  useEffect(() => {
    void (async () => {
      try {
        const text = await Clipboard.getStringAsync();
        const found = extractUrlFromText(text) ?? text.trim();
        if (found && isSupportedUrl(found) && found !== url) setClipboardHint(found);
      } catch {
        // Clipboard access can be denied; the manual field still works.
      }
    })();
  }, [url]);

  const watch = async (): Promise<void> => {
    const value = Number(target);
    if (!Number.isFinite(value) || value <= 0 || state.kind !== 'ready') return;
    try {
      const client = await getClient();
      await client.createAlert(state.comparison.source.url, value);
      setWatched(true);
    } catch {
      setWatched(false);
    }
  };

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      <TextInput
        style={[styles.input, { backgroundColor: t.surface, borderColor: t.border, color: t.text }]}
        placeholder="Paste a product link"
        placeholderTextColor={t.faint}
        value={url}
        onChangeText={setUrl}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        returnKeyType="search"
        onSubmitEditing={() => void run(url)}
      />

      <Pressable
        accessibilityRole="button"
        onPress={() => void run(url)}
        disabled={state.kind === 'loading'}
        style={({ pressed }) => [
          styles.primary,
          { backgroundColor: t.accent, opacity: state.kind === 'loading' || pressed ? 0.75 : 1 },
        ]}
      >
        <Text style={styles.primaryText}>
          {state.kind === 'loading' ? 'Checking shops…' : 'Find it cheaper'}
        </Text>
      </Pressable>

      {clipboardHint ? (
        <Pressable
          onPress={() => void run(clipboardHint)}
          style={[styles.hint, { backgroundColor: t.accentSoft, borderColor: t.border }]}
        >
          <Text style={[styles.hintTitle, { color: t.accent }]}>Compare the link you copied?</Text>
          <Text style={[styles.hintUrl, { color: t.muted }]} numberOfLines={1}>{clipboardHint}</Text>
        </Pressable>
      ) : null}

      {state.kind === 'loading' ? (
        <View style={styles.centre}><ActivityIndicator color={t.accent} /></View>
      ) : null}

      {state.kind === 'error' ? (
        <View style={[styles.notice, { backgroundColor: t.badSoft, borderColor: t.bad }]}>
          <Text style={[styles.noticeTitle, { color: t.text }]}>{state.title}</Text>
          {state.hint ? <Text style={[styles.noticeBody, { color: t.muted }]}>{state.hint}</Text> : null}
        </View>
      ) : null}

      {state.kind === 'idle' && !clipboardHint ? (
        <View style={styles.centre}>
          <Text style={[styles.emptyTitle, { color: t.text }]}>Share a product link</Text>
          <Text style={[styles.emptyBody, { color: t.muted }]}>
            Copy a link from Amazon, Flipkart, Myntra, AJIO, Croma, Nykaa, Tata CLiQ, JioMart,
            Reliance Digital or Vijay Sales — we'll check the rest.
          </Text>
        </View>
      ) : null}

      {state.kind === 'ready' ? (
        <>
          <SourceHeader comparison={state.comparison} />
          <SavingsBanner comparison={state.comparison} />

          {state.comparison.incompleteMarketplaces.length > 0 ? (
            <View style={[styles.notice, { backgroundColor: t.cautionSoft, borderColor: t.caution }]}>
              <Text style={[styles.noticeTitle, { color: t.text }]}>This list may be incomplete</Text>
              <Text style={[styles.noticeBody, { color: t.muted }]}>
                We could not reach {state.comparison.incompleteMarketplaces.join(', ')} just now.
              </Text>
            </View>
          ) : null}

          {(() => {
            const same = state.comparison.matches.filter((m) => m.verdict !== 'variant');
            const variants = state.comparison.matches.filter((m) => m.verdict === 'variant');
            return (
              <>
                {same.length > 0 ? (
                  <>
                    <Text style={[styles.sectionTitle, { color: t.text }]}>Same product elsewhere</Text>
                    {same.map((match) => (
                      <OfferCard
                        key={`${match.offer.marketplace}:${match.offer.productId}`}
                        match={match}
                        isBest={
                          state.comparison.best?.offer.marketplace === match.offer.marketplace &&
                          state.comparison.best?.offer.productId === match.offer.productId
                        }
                      />
                    ))}
                  </>
                ) : null}

                {variants.length > 0 ? (
                  <>
                    <Text style={[styles.sectionTitle, { color: t.text }]}>Other variants</Text>
                    <Text style={[styles.sectionNote, { color: t.faint }]}>
                      A different colour, size or pack — check before buying.
                    </Text>
                    {variants.map((match) => (
                      <OfferCard
                        key={`${match.offer.marketplace}:${match.offer.productId}`}
                        match={match}
                        isBest={false}
                      />
                    ))}
                  </>
                ) : null}
              </>
            );
          })()}

          <Text style={[styles.sectionTitle, { color: t.text }]}>Tell me when it drops</Text>
          <View style={[styles.watchRow, { backgroundColor: t.surface, borderColor: t.border }]}>
            <Text style={[styles.watchLabel, { color: t.muted }]}>Under ₹</Text>
            <TextInput
              style={[styles.watchInput, { borderColor: t.border, color: t.text }]}
              value={target}
              onChangeText={(value) => { setTarget(value); setWatched(false); }}
              keyboardType="number-pad"
            />
            <Pressable onPress={() => void watch()} style={[styles.chip, { borderColor: t.border }]}>
              <Text style={[styles.chipText, { color: t.accent }]}>{watched ? 'Watching' : 'Watch'}</Text>
            </Pressable>
          </View>

          <Text style={[styles.disclosure, { color: t.faint }]}>{state.comparison.disclosure}</Text>
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { padding: 16, paddingBottom: 48 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 15 },
  primary: { marginTop: 10, paddingVertical: 13, borderRadius: 10, alignItems: 'center' },
  primaryText: { color: '#fff', fontSize: 15.5, fontWeight: '700' },
  hint: { marginTop: 12, borderWidth: 1, borderRadius: 10, padding: 12, gap: 3 },
  hintTitle: { fontSize: 13.5, fontWeight: '700' },
  hintUrl: { fontSize: 11.5 },
  centre: { paddingVertical: 40, alignItems: 'center', gap: 6 },
  emptyTitle: { fontSize: 16, fontWeight: '700' },
  emptyBody: { fontSize: 13.5, textAlign: 'center', lineHeight: 19 },
  notice: { marginTop: 14, borderWidth: 1, borderRadius: 10, padding: 13, gap: 3 },
  noticeTitle: { fontSize: 14, fontWeight: '700' },
  noticeBody: { fontSize: 12.5, lineHeight: 17 },
  sectionTitle: { fontSize: 14.5, fontWeight: '700', marginTop: 18, marginBottom: 8 },
  sectionNote: { fontSize: 12, marginTop: -6, marginBottom: 8 },
  watchRow: { flexDirection: 'row', alignItems: 'center', gap: 9, borderWidth: 1, borderRadius: 10, padding: 12 },
  watchLabel: { fontSize: 13.5 },
  watchInput: { flex: 1, borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 14 },
  chip: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 15, paddingVertical: 8 },
  chipText: { fontSize: 13, fontWeight: '700' },
  disclosure: { fontSize: 11, marginTop: 20, lineHeight: 16 },
});
