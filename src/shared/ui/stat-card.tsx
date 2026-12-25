import { StyleSheet, View } from 'react-native';

import { fmtPct } from '@/core/utils/format';
import { useResponsiveLayout } from '@/shared/hooks/use-responsive-layout';
import { Radius, Spacing, type ThemeColor } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Card } from '@/shared/ui/card';
import { Icon, type IconName } from '@/shared/ui/icon';
import { Skeleton } from '@/shared/ui/feedback';
import { ThemedText } from '@/shared/ui/themed-text';

/**
 * KPI tile (web `KpiCard`): label, big value, optional icon and trend vs. a previous period.
 * `goodWhenUp=false` flips the trend color (e.g. more cancellations is bad).
 */
export function StatCard({
  label,
  value,
  icon,
  tone = 'primary',
  hint,
  trend,
  goodWhenUp = true,
  loading,
}: {
  label: string;
  value: string | number;
  icon?: IconName;
  tone?: ThemeColor;
  hint?: string;
  /** Percent change, e.g. 12.5 → "+12,5%". */
  trend?: number;
  goodWhenUp?: boolean;
  loading?: boolean;
}) {
  const theme = useTheme();
  const { isDesktop } = useResponsiveLayout();
  const up = (trend ?? 0) > 0;
  const flat = !trend || Math.abs(trend) < 0.05;
  const good = flat ? null : up === goodWhenUp;
  return (
    <Card style={[styles.card, isDesktop ? styles.cardDesktop : styles.cardCompact]}>
      <View style={styles.head}>
        <ThemedText type="small" themeColor="textSecondary" style={styles.flex} numberOfLines={2}>
          {label}
        </ThemedText>
        {icon ? (
          <View style={[styles.icon, { backgroundColor: theme.backgroundElement }]}>
            <Icon name={icon} size={16} color={tone} />
          </View>
        ) : null}
      </View>
      {loading ? <Skeleton height={28} width="60%" /> : <ThemedText type="number">{value}</ThemedText>}
      {trend !== undefined && !loading ? (
        <View style={styles.trend}>
          <Icon
            name={flat ? 'remove' : up ? 'trending-up' : 'trending-down'}
            size={14}
            color={good === null ? 'textTertiary' : good ? 'success' : 'danger'}
          />
          <ThemedText type="smallBold" themeColor={good === null ? 'textTertiary' : good ? 'success' : 'danger'}>
            {(up ? '+' : '') + fmtPct((trend ?? 0) / 100)}
          </ThemedText>
          {hint ? (
            <ThemedText type="small" themeColor="textTertiary" numberOfLines={1} style={styles.flex}>
              {hint}
            </ThemedText>
          ) : null}
        </View>
      ) : hint ? (
        <ThemedText type="small" themeColor="textTertiary" numberOfLines={2}>
          {hint}
        </ThemedText>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { flexGrow: 1, gap: Spacing.xs },
  cardCompact: { flexBasis: '46%', minWidth: 150 },
  cardDesktop: { flexBasis: '22%', minWidth: 210 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two },
  flex: { flex: 1 },
  icon: { width: 30, height: 30, borderRadius: Radius.sm, alignItems: 'center', justifyContent: 'center' },
  trend: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
