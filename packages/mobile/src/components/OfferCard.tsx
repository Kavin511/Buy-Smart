import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { deltaLabel, priceBreakdown, ratingLabel, verdictBadge, type MatchDto } from '@buy-smart/client';
import { useTheme } from '../theme.ts';

export function OfferCard({ match, isBest }: { match: MatchDto; isBest: boolean }): React.ReactElement {
  const t = useTheme();
  const badge = verdictBadge(match.verdict);
  const outOfStock = !match.offer.inStock;
  const rating = ratingLabel(match.offer);

  const badgeColors =
    badge.tone === 'strong'
      ? { bg: t.goodSoft, fg: t.good }
      : badge.tone === 'good'
        ? { bg: t.accentSoft, fg: t.accent }
        : { bg: t.cautionSoft, fg: t.caution };

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: isBest ? t.accentSoft : t.surface, borderColor: t.border },
        outOfStock && styles.dimmed,
      ]}
    >
      <View style={styles.headRow}>
        <Text style={[styles.shop, { color: t.text }]} numberOfLines={1}>
          {match.offer.marketplaceName}
        </Text>
        <View style={[styles.badge, { backgroundColor: badgeColors.bg }]}>
          <Text style={[styles.badgeText, { color: badgeColors.fg }]}>{badge.label}</Text>
        </View>
        {isBest ? (
          <View style={[styles.badge, { backgroundColor: t.accentSoft }]}>
            <Text style={[styles.badgeText, { color: t.accent }]}>Best value</Text>
          </View>
        ) : null}
        {outOfStock ? (
          <View style={[styles.badge, { backgroundColor: t.badSoft }]}>
            <Text style={[styles.badgeText, { color: t.bad }]}>Out of stock</Text>
          </View>
        ) : null}
      </View>

      <Text style={[styles.title, { color: t.muted }]} numberOfLines={2}>
        {match.offer.title}
      </Text>

      <Text style={[styles.note, { color: t.faint }]}>
        {priceBreakdown(match.offer)}
        {rating ? ` · ${rating}` : ''}
      </Text>

      <View style={styles.bottomRow}>
        <View>
          <Text style={[styles.price, { color: t.text }]}>{match.landedPrice.display}</Text>
          <Text style={[styles.delta, { color: match.cheaper ? t.good : t.faint }]}>{deltaLabel(match)}</Text>
        </View>
        <Pressable
          accessibilityRole="link"
          disabled={outOfStock}
          onPress={() => { void Linking.openURL(match.buyUrl); }}
          style={({ pressed }) => [
            styles.buy,
            { backgroundColor: outOfStock ? t.border : t.accent, opacity: pressed ? 0.8 : 1 },
          ]}
        >
          <Text style={[styles.buyText, { color: outOfStock ? t.faint : '#fff' }]}>
            {outOfStock ? 'Unavailable' : 'Buy'}
          </Text>
        </Pressable>
      </View>

      {match.reasons.length > 0 ? (
        <View style={styles.reasons}>
          {match.reasons.slice(0, 2).map((reason) => (
            <View key={reason} style={[styles.reason, { backgroundColor: t.bg }]}>
              <Text style={[styles.reasonText, { color: t.muted }]}>{reason}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 12, padding: 13, marginBottom: 10, gap: 4 },
  dimmed: { opacity: 0.62 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' },
  shop: { fontSize: 15, fontWeight: '700', flexShrink: 1 },
  badge: { borderRadius: 999, paddingHorizontal: 7, paddingVertical: 2 },
  badgeText: { fontSize: 10, fontWeight: '700', letterSpacing: 0.3, textTransform: 'uppercase' },
  title: { fontSize: 12.5, lineHeight: 17 },
  note: { fontSize: 11.5 },
  bottomRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 6 },
  price: { fontSize: 19, fontWeight: '800', letterSpacing: -0.4 },
  delta: { fontSize: 12, fontWeight: '600', marginTop: 1 },
  buy: { paddingHorizontal: 20, paddingVertical: 9, borderRadius: 999 },
  buyText: { fontSize: 14, fontWeight: '700' },
  reasons: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 6 },
  reason: { borderRadius: 5, paddingHorizontal: 6, paddingVertical: 2 },
  reasonText: { fontSize: 10.5 },
});
