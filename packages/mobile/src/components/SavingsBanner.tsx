import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ComparisonDto } from '@buy-smart/client';
import { useTheme } from '../theme.ts';

/**
 * The headline.
 *
 * When nothing is genuinely cheaper this says so, rather than promoting a
 * variant or an out-of-stock listing to make the screen look useful.
 */
export function SavingsBanner({ comparison }: { comparison: ComparisonDto }): React.ReactElement {
  const t = useTheme();
  const saving = comparison.best && comparison.savings.minor > 0;

  if (!saving) {
    return (
      <View style={[styles.wrap, { backgroundColor: t.surface, borderColor: t.border }]}>
        <Text style={[styles.flat, { color: t.text }]}>
          {comparison.matches.length > 0 ? 'Already the best price' : 'No match found elsewhere'}
        </Text>
        <Text style={[styles.sub, { color: t.muted }]}>
          {comparison.matches.length > 0
            ? 'We checked the other shops that stock this. None of them beat it once delivery is counted.'
            : 'We could not find this exact product on another shop we cover.'}
        </Text>
      </View>
    );
  }

  const best = comparison.best!;
  return (
    <View style={[styles.wrap, { backgroundColor: t.goodSoft, borderColor: t.good }]}>
      <Text style={[styles.big, { color: t.good }]}>Save {comparison.savings.display}</Text>
      <Text style={[styles.sub, { color: t.text }]}>
        {best.offer.marketplaceName} has the same product for {best.landedPrice.display} delivered —{' '}
        {comparison.savingsPercent}% less than the link you shared.
      </Text>
      <Pressable
        accessibilityRole="link"
        onPress={() => { void Linking.openURL(best.buyUrl); }}
        style={({ pressed }) => [styles.cta, { backgroundColor: t.accent, opacity: pressed ? 0.85 : 1 }]}
      >
        <Text style={styles.ctaText}>Buy at {best.offer.marketplaceName}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderWidth: 1, borderRadius: 14, padding: 16, marginBottom: 16, gap: 6 },
  big: { fontSize: 26, fontWeight: '800', letterSpacing: -0.6 },
  flat: { fontSize: 18, fontWeight: '700' },
  sub: { fontSize: 13.5, lineHeight: 19 },
  cta: { marginTop: 8, paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  ctaText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
