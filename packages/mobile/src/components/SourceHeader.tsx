import { StyleSheet, Text, View } from 'react-native';
import { relativeTime, type ComparisonDto } from '@buy-smart/client';
import { useTheme } from '../theme.ts';

export function SourceHeader({ comparison }: { comparison: ComparisonDto }): React.ReactElement {
  const t = useTheme();
  const { source, priceHistory } = comparison;

  return (
    <View style={[styles.wrap, { backgroundColor: t.surface, borderColor: t.border }]}>
      <Text style={[styles.title, { color: t.text }]} numberOfLines={3}>{source.title}</Text>
      <Text style={[styles.meta, { color: t.muted }]}>
        {source.marketplaceName} · {source.price.display}
        {source.discountPercent ? ` · ${source.discountPercent}% off` : ''}
        {` · read ${relativeTime(source.fetchedAt)}`}
      </Text>
      {priceHistory ? (
        <View
          style={[
            styles.badge,
            {
              backgroundColor:
                priceHistory.verdict.tone === 'good' ? t.goodSoft
                : priceHistory.verdict.tone === 'bad' ? t.cautionSoft
                : t.bg,
            },
          ]}
        >
          <Text
            style={[
              styles.badgeText,
              {
                color:
                  priceHistory.verdict.tone === 'good' ? t.good
                  : priceHistory.verdict.tone === 'bad' ? t.caution
                  : t.muted,
              },
            ]}
          >
            {priceHistory.verdict.label}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderWidth: 1, borderRadius: 12, padding: 14, marginBottom: 14, gap: 5 },
  title: { fontSize: 15.5, fontWeight: '700', lineHeight: 21 },
  meta: { fontSize: 12.5 },
  badge: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3, marginTop: 3 },
  badgeText: { fontSize: 10.5, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.3 },
});
