import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { ApiError, friendlyMessage, type ComparisonDto } from '@buy-smart/client';
import { extractUrlFromText, isSupportedUrl } from '@buy-smart/core';
import { getClient } from '../api.ts';
import { pushStatusMessage, registerForPush } from '../notifications.ts';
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
  const [clipboardHasLink, setClipboardHasLink] = useState(false);
  const [clipboardError, setClipboardError] = useState<string | null>(null);
  const [target, setTarget] = useState('');
  const [watchState, setWatchState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [watchMessage, setWatchMessage] = useState<string | null>(null);
  const inFlight = useRef<AbortController | null>(null);

  const run = useCallback(async (value: string) => {
    const trimmed = value.trim();
    if (trimmed === '') return;

    // Supersede any earlier lookup so a slow one cannot overwrite a newer result.
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;

    setUrl(trimmed);
    setClipboardHasLink(false);
    setClipboardError(null);
    setWatchState('idle');
    setWatchMessage(null);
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
   * Offer to use a link from the clipboard — without reading it.
   *
   * `getStringAsync` was the original implementation and it was a mistake:
   * reading clipboard *content* on mount fires the iOS "pasted from Safari"
   * banner on every single launch, which is the behaviour that got several
   * large apps publicly named in 2020. It reads as surveillance.
   *
   * `hasUrlAsync` (iOS) and `hasStringAsync` (elsewhere) report only whether
   * something is there, with no banner and no content disclosed. The content is
   * read once, inside `pasteFromClipboard`, when the user actually taps — so
   * every read is a deliberate act.
   */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const present = Platform.OS === 'ios'
          ? await Clipboard.hasUrlAsync()
          : await Clipboard.hasStringAsync();
        if (!cancelled) setClipboardHasLink(present);
      } catch {
        // Clipboard inspection can be unavailable; the manual field still works.
        if (!cancelled) setClipboardHasLink(false);
      }
    })();
    return () => { cancelled = true; };
  }, [state.kind]);

  const pasteFromClipboard = useCallback(async () => {
    setClipboardError(null);
    try {
      const text = await Clipboard.getStringAsync();
      // iOS 16+ returns null/empty when the user declines the paste prompt, and
      // gives no way to tell that apart from an empty clipboard.
      if (!text) {
        setClipboardError('Nothing to paste, or paste access was declined.');
        return;
      }
      const found = extractUrlFromText(text) ?? text.trim();
      if (!isSupportedUrl(found)) {
        setClipboardError("That doesn't look like a link from a shop we cover.");
        return;
      }
      await run(found);
    } catch {
      setClipboardError('Could not read the clipboard.');
    }
  }, [run]);

  /**
   * Save a price alert, then register for delivery.
   *
   * Permission is requested here rather than at launch: asking in response to
   * "tell me when this drops" is a request the user has context for, and the
   * resulting message states plainly what will happen — including when nothing
   * will, so the button never promises a notification that cannot arrive.
   */
  const watch = useCallback(async (): Promise<void> => {
    const value = Number(target);
    if (!Number.isFinite(value) || value <= 0 || state.kind !== 'ready') return;

    setWatchState('saving');
    try {
      const client = await getClient();
      await client.createAlert(state.comparison.source.url, value);
    } catch {
      setWatchState('idle');
      setWatchMessage('Could not save that alert. Please try again.');
      return;
    }

    setWatchState('saved');
    const status = await registerForPush();
    setWatchMessage(pushStatusMessage(status));
  }, [state, target]);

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

      {clipboardHasLink && state.kind !== 'ready' ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => void pasteFromClipboard()}
          style={[styles.hint, { backgroundColor: t.accentSoft, borderColor: t.border }]}
        >
          <Text style={[styles.hintTitle, { color: t.accent }]}>Paste the link you copied</Text>
          <Text style={[styles.hintUrl, { color: t.muted }]}>
            We only read your clipboard when you tap this.
          </Text>
        </Pressable>
      ) : null}

      {clipboardError ? (
        <Text style={[styles.inlineError, { color: t.bad }]}>{clipboardError}</Text>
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

      {state.kind === 'idle' && !clipboardHasLink ? (
        <View style={styles.centre}>
          <Text style={[styles.emptyTitle, { color: t.text }]}>Share a product link</Text>
          <Text style={[styles.emptyBody, { color: t.muted }]}>
            Copy a link from Amazon, Flipkart, Myntra, AJIO, Croma, Nykaa, Tata CLiQ, JioMart,
            Reliance Digital or Vijay Sales — we'll check the rest.
          </Text>
        </View>
      ) : null}

      {state.kind === 'ready' && state.comparison.dataSource === 'fixture' ? (
        <View style={[styles.notice, { backgroundColor: t.cautionSoft, borderColor: t.caution }]}>
          <Text style={[styles.noticeTitle, { color: t.text }]}>Demo prices</Text>
          <Text style={[styles.noticeBody, { color: t.muted }]}>
            This app is pointed at a server with no live marketplace data, so these prices are
            sample data — not real offers. Don't buy from them.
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
              onChangeText={(value) => { setTarget(value); setWatchState('idle'); setWatchMessage(null); }}
              keyboardType="number-pad"
            />
            <Pressable
              accessibilityRole="button"
              disabled={watchState === 'saving'}
              onPress={() => void watch()}
              style={[styles.chip, { borderColor: t.border }]}
            >
              <Text style={[styles.chipText, { color: t.accent }]}>
                {watchState === 'saving' ? 'Saving…' : watchState === 'saved' ? 'Watching' : 'Watch'}
              </Text>
            </Pressable>
          </View>

          {watchMessage ? (
            <Text style={[styles.watchMessage, { color: t.muted }]}>{watchMessage}</Text>
          ) : null}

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
  watchMessage: { fontSize: 12.5, marginTop: 8, lineHeight: 18 },
  inlineError: { fontSize: 12.5, marginTop: 10 },
  disclosure: { fontSize: 11, marginTop: 20, lineHeight: 16 },
});
