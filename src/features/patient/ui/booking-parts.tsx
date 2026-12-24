import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { bookingDays } from '@/core/domain/appointment-rules';
import type { TimeSlot } from '@/core/domain/types';
import { fmtShortDate, timeLabel } from '@/core/utils/format';
import { freeSlotsBySession, type DaySession } from '../model/patient-selectors';
import { WEEKDAY_LONG } from '@/shared/i18n/vi';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

const STEP_LABELS = ['Chọn bác sĩ', 'Chọn ngày và giờ', 'Kiểm tra và gửi'] as const;

/** "Bước 2 / 3 — Chọn ngày và giờ" with a simple progress bar (easier to read than a 3-node stepper). */
export function BookingStepper({ step }: { step: 1 | 2 | 3 }) {
  const theme = useTheme();
  return (
    <View style={styles.stepper} accessibilityRole="progressbar" accessibilityLabel={`Bước ${step} trên 3: ${STEP_LABELS[step - 1]}`}>
      <ThemedText type="small" themeColor="textSecondary">
        Bước {step} / 3
      </ThemedText>
      <ThemedText type="subtitle">{STEP_LABELS[step - 1]}</ThemedText>
      <View style={styles.bars}>
        {[1, 2, 3].map((n) => (
          <View key={n} style={[styles.bar, { backgroundColor: n <= step ? theme.primary : theme.border }]} />
        ))}
      </View>
    </View>
  );
}

/** Horizontal 14-day picker with the full weekday name ("Hôm nay", "Ngày mai", "Thứ Hai"…). */
export function DateStrip({ value, onChange }: { value: string; onChange: (date: string) => void }) {
  const theme = useTheme();
  const days = bookingDays();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={styles.strip}>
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
            style={[
              styles.day,
              { borderColor: selected ? theme.primary : theme.border, backgroundColor: selected ? theme.primary : theme.surface },
            ]}>
            <ThemedText type="smallBold" themeColor={selected ? 'onPrimary' : 'textSecondary'}>
              {caption}
            </ThemedText>
            <ThemedText type="subtitle" themeColor={selected ? 'onPrimary' : 'text'}>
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
 * hidden (instead of shown greyed out) so every visible button can actually be chosen.
 * Bounded per day, so a wrapped grid is fine (R8).
 */
export function SlotGrid({ slots, selectedId, onSelect }: { slots: readonly TimeSlot[]; selectedId: string; onSelect: (id: string) => void }) {
  const theme = useTheme();
  const groups = freeSlotsBySession(slots);
  return (
    <View style={styles.sessions}>
      {SESSIONS.filter((s) => groups[s.id].length).map((session) => (
        <View key={session.id} style={styles.session}>
          <View style={styles.sessionHead}>
            <Icon name={session.icon} size={20} color="textSecondary" />
            <ThemedText type="heading">{session.label}</ThemedText>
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
                  style={[
                    styles.slot,
                    {
                      borderColor: selected ? theme.primary : theme.border,
                      backgroundColor: selected ? theme.primary : theme.surface,
                      borderWidth: selected ? 2 : 1.5,
                    },
                  ]}>
                  {selected ? <Icon name="checkmark-circle" size={20} color="onPrimary" /> : null}
                  <ThemedText type="subtitle" themeColor={selected ? 'onPrimary' : 'text'}>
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
  stepper: { gap: 4 },
  bars: { flexDirection: 'row', gap: 6, marginTop: 4 },
  bar: { flex: 1, height: 6, borderRadius: Radius.full },
  strip: { gap: Spacing.two, paddingVertical: Spacing.one, paddingBottom: Spacing.two },
  day: {
    minWidth: 104,
    minHeight: 72,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three - 4,
    borderRadius: Radius.md,
    borderWidth: 1.5,
    gap: 2,
  },
  sessions: { gap: Spacing.three },
  session: { gap: Spacing.two },
  sessionHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two + 2 },
  slot: {
    flexBasis: '30%',
    flexGrow: 1,
    maxWidth: 180,
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: Radius.md,
  },
});
