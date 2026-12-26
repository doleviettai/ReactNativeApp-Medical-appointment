import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { bookingDays } from '@/core/domain/appointment-rules';
import type { TimeSlot } from '@/core/domain/types';
import { fmtShortDate, timeLabel } from '@/core/utils/format';
import { freeSlotsBySession, type DaySession } from '../model/patient-selectors';
import { WEEKDAY_LONG } from '@/shared/i18n/vi';
import { MinTouchTarget, Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

const STEPS = [
  { num: 1, short: 'Bác sĩ', full: 'Chọn bác sĩ' },
  { num: 2, short: 'Ngày & giờ', full: 'Chọn ngày và giờ khám' },
  { num: 3, short: 'Xác nhận', full: 'Kiểm tra và gửi đặt lịch' },
] as const;

/** Clear 3-step booking progress bar with numbered nodes and completed checkmarks. */
export function BookingStepper({ step }: { step: 1 | 2 | 3 }) {
  const theme = useTheme();
  const current = STEPS[step - 1];
  return (
    <View
      style={[styles.stepperCard, { backgroundColor: theme.surface, borderColor: theme.border }]}
      accessibilityRole="progressbar"
      accessibilityLabel={`Bước ${step} trên 3: ${current.full}`}>
      <View style={styles.stepNodes}>
        {STEPS.map((s, idx) => {
          const done = s.num < step;
          const active = s.num === step;
          return (
            <View key={s.num} style={styles.stepNodeWrap}>
              {idx > 0 ? (
                <View
                  style={[
                    styles.connector,
                    { backgroundColor: s.num <= step ? theme.primary : theme.border },
                  ]}
                />
              ) : null}
              <View style={styles.stepItem}>
                <View
                  style={[
                    styles.circle,
                    {
                      backgroundColor: done || active ? theme.primary : theme.backgroundElement,
                      borderColor: done || active ? theme.primary : theme.border,
                    },
                  ]}>
                  {done ? (
                    <Icon name="checkmark" size={14} color="onPrimary" />
                  ) : (
                    <ThemedText type="caption" themeColor={active ? 'onPrimary' : 'textSecondary'} style={styles.circleText}>
                      {s.num}
                    </ThemedText>
                  )}
                </View>
                <ThemedText
                  type="caption"
                  themeColor={active ? 'primary' : done ? 'text' : 'textTertiary'}
                  style={active ? styles.activeStepLabel : undefined}
                  numberOfLines={1}>
                  {s.short}
                </ThemedText>
              </View>
            </View>
          );
        })}
      </View>
      <ThemedText type="subtitle">{current.full}</ThemedText>
    </View>
  );
}

/** Horizontal 14-day picker with full weekday names ("Hôm nay", "Ngày mai", "Thứ Hai"…). */
export function DateStrip({ value, onChange }: { value: string; onChange: (date: string) => void }) {
  const theme = useTheme();
  const days = bookingDays();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
      {days.map((d) => {
        const selected = d.date === value;
        const caption = d.offset === 0 ? 'Hôm nay' : d.offset === 1 ? 'Ngày mai' : WEEKDAY_LONG[d.weekday];
        return (
          <Pressable
            key={d.date}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            accessibilityLabel={`${caption} ${fmtShortDate(d.date)}`}
            onPress={() => onChange(d.date)}
            style={({ pressed, hovered }) => [
              styles.day,
              Platform.OS === 'web' && styles.pointer,
              {
                borderColor: selected ? theme.primary : Platform.OS === 'web' && hovered ? theme.primary : theme.border,
                backgroundColor: selected ? theme.primary : Platform.OS === 'web' && hovered ? theme.surfaceSubtle : theme.surface,
                opacity: pressed ? 0.86 : 1,
              },
            ]}>
            <ThemedText type="caption" themeColor={selected ? 'onPrimary' : 'textSecondary'} style={styles.dayCaption}>
              {caption}
            </ThemedText>
            <ThemedText type="heading" themeColor={selected ? 'onPrimary' : 'text'} style={styles.tabular}>
              {fmtShortDate(d.date)}
            </ThemedText>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const SESSIONS: { id: DaySession; label: string; icon: IconName }[] = [
  { id: 'morning', label: 'Buổi sáng', icon: 'sunny-outline' },
  { id: 'afternoon', label: 'Buổi chiều', icon: 'partly-sunny-outline' },
  { id: 'evening', label: 'Buổi tối', icon: 'moon-outline' },
];

/**
 * Free times of one day grouped into morning / afternoon / evening. Booked and past slots are
 * hidden so every visible button can actually be chosen. Bounded per day, so a wrapped grid is fine (R8).
 */
export function SlotGrid({
  slots,
  selectedId,
  onSelect,
}: {
  slots: readonly TimeSlot[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  const theme = useTheme();
  const groups = freeSlotsBySession(slots);
  return (
    <View style={styles.sessions}>
      {SESSIONS.filter((s) => groups[s.id].length).map((session) => (
        <View key={session.id} style={styles.session}>
          <View style={styles.sessionHead}>
            <Icon name={session.icon} size={18} color="primary" />
            <ThemedText type="heading">{session.label}</ThemedText>
            <View style={[styles.countPill, { backgroundColor: theme.backgroundElement }]}>
              <ThemedText type="caption" themeColor="textSecondary" style={styles.tabular}>
                {groups[session.id].length} khung giờ
              </ThemedText>
            </View>
          </View>
          <View style={styles.grid}>
            {groups[session.id].map((s) => {
              const selected = s.id === selectedId;
              return (
                <Pressable
                  key={s.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`${timeLabel(s.start_time)} đến ${timeLabel(s.end_time)}`}
                  onPress={() => onSelect(s.id)}
                  style={({ pressed, hovered }) => [
                    styles.slot,
                    Platform.OS === 'web' && styles.pointer,
                    {
                      borderColor: selected ? theme.primary : Platform.OS === 'web' && hovered ? theme.primary : theme.border,
                      backgroundColor: selected ? theme.primary : Platform.OS === 'web' && hovered ? theme.surfaceSubtle : theme.surface,
                      borderWidth: selected ? 1.5 : 1,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}>
                  {selected ? <Icon name="checkmark-circle" size={18} color="onPrimary" /> : null}
                  <ThemedText type="heading" themeColor={selected ? 'onPrimary' : 'text'} style={styles.tabular}>
                    {timeLabel(s.start_time)}
                  </ThemedText>
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  stepperCard: {
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: 1,
    padding: Spacing.lg,
    gap: Spacing.md,
  },
  stepNodes: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  stepNodeWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  connector: {
    flex: 1,
    height: 2,
    borderRadius: 1,
    marginBottom: 20,
    marginHorizontal: Spacing.xs,
  },
  stepItem: {
    alignItems: 'center',
    gap: Spacing.xs,
  },
  circle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleText: { fontWeight: '700' },
  activeStepLabel: { fontWeight: '700' },
  strip: { gap: Spacing.sm, paddingVertical: Spacing.xs },
  day: {
    minWidth: 96,
    minHeight: 68,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    borderWidth: 1,
    gap: Spacing.xs,
  },
  dayCaption: { fontWeight: '600' },
  tabular: { fontVariant: ['tabular-nums'] },
  sessions: { gap: Spacing.lg },
  session: { gap: Spacing.sm + 2 },
  sessionHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  countPill: { borderRadius: Radius.full, paddingHorizontal: Spacing.sm, paddingVertical: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  slot: {
    flexBasis: '30%',
    flexGrow: 1,
    maxWidth: 168,
    minHeight: MinTouchTarget + 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
  },
  pointer: { cursor: 'pointer' },
});
