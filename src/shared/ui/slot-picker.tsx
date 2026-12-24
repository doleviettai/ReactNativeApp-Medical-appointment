import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { isSlotBookable } from '@/core/domain/appointment-rules';
import type { TimeSlot } from '@/core/domain/types';
import { fmtShortDate, timeLabel, weekdayOf } from '@/core/utils/format';
import { WEEKDAY_MINI } from '@/shared/i18n/vi';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { EmptyState } from '@/shared/ui/feedback';
import { ThemedText } from '@/shared/ui/themed-text';

/** Free future slots of `slots`, grouped by date and sorted. */
export function groupFreeSlots(slots: readonly TimeSlot[], excludeId?: string, now: Date = new Date()) {
  const map = new Map<string, TimeSlot[]>();
  [...slots]
    .filter((s) => s.id !== excludeId && isSlotBookable(s, now))
    .sort((a, b) => (a.slot_date + a.start_time).localeCompare(b.slot_date + b.start_time))
    .forEach((s) => map.set(s.slot_date, [...(map.get(s.slot_date) ?? []), s]));
  return [...map.entries()];
}

/**
 * Date strip + slot grid over a doctor's free future slots (web admin `SlotPicker`, doctor
 * reschedule select). Used by admin create/reschedule and doctor reschedule.
 */
export function SlotPicker({
  slots,
  value,
  onChange,
  excludeId,
  emptyDescription = 'Bác sĩ chưa có khung giờ trống sắp tới. Hãy tạo thêm ở mục Khung giờ.',
}: {
  slots: readonly TimeSlot[];
  value: string | null;
  onChange: (slotId: string) => void;
  excludeId?: string;
  emptyDescription?: string;
}) {
  const theme = useTheme();
  const groups = groupFreeSlots(slots, excludeId);
  const [date, setDate] = useState<string | null>(null);
  const active = groups.some(([d]) => d === date) ? date : groups[0]?.[0];

  if (!groups.length) {
    return <EmptyState icon="calendar-clear-outline" title="Không còn khung giờ trống" description={emptyDescription} />;
  }
  const day = groups.find(([d]) => d === active)?.[1] ?? [];
  return (
    <View style={styles.root}>
      <ThemedText type="label" themeColor="textSecondary">
        Chọn ngày
      </ThemedText>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
        {groups.map(([d, list]) => {
          const on = d === active;
          return (
            <Pressable
              key={d}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${WEEKDAY_MINI[weekdayOf(d)]} ${fmtShortDate(d)}, ${list.length} khung trống`}
              onPress={() => setDate(d)}
              style={[
                styles.date,
                { borderColor: on ? theme.primary : theme.border, backgroundColor: on ? theme.primarySoft : theme.surface },
              ]}>
              <ThemedText type="small" themeColor={on ? 'primary' : 'textSecondary'}>
                {WEEKDAY_MINI[weekdayOf(d)]}
              </ThemedText>
              <ThemedText type="heading" themeColor={on ? 'primary' : 'text'}>
                {fmtShortDate(d)}
              </ThemedText>
              <ThemedText type="small" themeColor="textTertiary" style={styles.tiny}>
                {list.length} trống
              </ThemedText>
            </Pressable>
          );
        })}
      </ScrollView>
      <ThemedText type="label" themeColor="textSecondary">
        Khung giờ trống
      </ThemedText>
      <View style={styles.grid}>
        {day.map((s) => {
          const on = value === s.id;
          return (
            <Pressable
              key={s.id}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => onChange(s.id)}
              style={[
                styles.slot,
                { borderColor: on ? theme.primary : theme.border, backgroundColor: on ? theme.primary : theme.surface },
              ]}>
              <ThemedText type="smallBold" themeColor={on ? 'onPrimary' : 'text'}>
                {timeLabel(s.start_time)}–{timeLabel(s.end_time)}
              </ThemedText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: Spacing.two + 2 },
  strip: { gap: Spacing.two, paddingVertical: 2 },
  date: { alignItems: 'center', minWidth: 76, borderWidth: 1, borderRadius: Radius.md, paddingVertical: Spacing.two, paddingHorizontal: Spacing.two + 2 },
  tiny: { fontSize: 11, lineHeight: 15 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  slot: { flexBasis: 100, flexGrow: 1, maxWidth: 160, minHeight: 44, borderWidth: 1, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
});
