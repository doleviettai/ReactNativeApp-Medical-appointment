import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { calendarDates, slotLock, type SlotLock } from '@/core/domain/slot-rules';
import type { AppointmentView, TimeSlot } from '@/core/domain/types';
import { addDays, clinicDate, fmtDate, fmtShortDate, timeLabel, weekdayOf } from '@/core/utils/format';
import { SLOT_LOCK_LABEL, WEEKDAY_MINI } from '@/shared/i18n/vi';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { Icon } from '@/shared/ui/icon';
import { Segmented } from '@/shared/ui/segmented';
import { ThemedText } from '@/shared/ui/themed-text';

type SlotState = 'booked' | 'history' | 'past' | 'free' | 'selected';

/**
 * Week/day board of time slots (web: admin `SlotBoard` + `TimeGridCalendar`, doctor `ScheduleView`).
 * A time grid does not fit a phone, so each day is a section of slot chips instead.
 * - booked slot → opens its appointment
 * - free slot → toggles selection for bulk delete (`onDelete`) or calls `onPressFree`
 */
export function SlotBoard({
  slots,
  appointments,
  doctorLabel,
  defaultMode = 'week',
  allowPastDelete,
  onOpenAppointment,
  onPressFree,
  onDelete,
  actions,
  info,
}: {
  slots: readonly TimeSlot[];
  appointments: readonly AppointmentView[];
  /** When the board mixes doctors, a short doctor name per slot. */
  doctorLabel?: (doctorId: string) => string;
  defaultMode?: 'week' | 'day';
  /** Admin may delete free slots in the past; doctors may not. */
  allowPastDelete?: boolean;
  onOpenAppointment: (appointmentId: string) => void;
  /** Single-slot action for free slots (doctor: delete one). Ignored when `onDelete` is set. */
  onPressFree?: (slot: TimeSlot) => void;
  /** Bulk delete of selected free slots. Resolve `true` to clear the selection. */
  onDelete?: (ids: string[]) => Promise<boolean>;
  actions?: ReactNode;
  /** Called with a lock reason when a locked slot is pressed (e.g. show a toast). */
  info?: (message: string) => void;
}) {
  const theme = useTheme();
  const today = clinicDate();
  const [mode, setMode] = useState<'week' | 'day'>(defaultMode);
  const [anchor, setAnchor] = useState(today);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const dates = calendarDates(anchor, mode);
  const live = useMemo(() => {
    const map = new Map<string, AppointmentView>();
    for (const v of appointments) if (v.appointment.status !== 'cancelled') map.set(v.appointment.slot_id, v);
    return map;
  }, [appointments]);
  const rawAppointments = useMemo(() => appointments.map((v) => v.appointment), [appointments]);
  const visible = slots.filter((s) => s.slot_date >= dates[0] && s.slot_date <= dates[dates.length - 1]);
  const booked = visible.filter((s) => s.is_booked).length;

  const lockOf = (s: TimeSlot): SlotLock | null => {
    const lock = slotLock(s, rawAppointments);
    return lock === 'PAST' && allowPastDelete ? null : lock;
  };
  const stateOf = (s: TimeSlot, lock: SlotLock | null): SlotState => {
    if (selected.has(s.id)) return 'selected';
    if (s.is_booked) return 'booked';
    if (lock === 'HAS_HISTORY') return 'history';
    if (lock === 'PAST') return 'past';
    return 'free';
  };
  const palette: Record<SlotState, { bg: string; border: string; fg: string; label: string }> = {
    booked: { bg: theme.primarySoft, border: theme.primarySoft, fg: theme.primary, label: 'Đã đặt' },
    history: { bg: theme.backgroundElement, border: theme.border, fg: theme.textSecondary, label: 'Đã có lịch sử' },
    past: { bg: theme.backgroundElement, border: theme.border, fg: theme.textTertiary, label: 'Đã qua' },
    free: { bg: theme.successSoft, border: theme.success, fg: theme.success, label: 'Còn trống' },
    selected: { bg: theme.dangerSoft, border: theme.danger, fg: theme.danger, label: 'Chọn để xóa' },
  };

  function press(s: TimeSlot) {
    const view = live.get(s.id);
    if (view) return onOpenAppointment(view.appointment.id);
    const lock = lockOf(s);
    if (lock) return info?.(SLOT_LOCK_LABEL[lock]);
    if (onDelete) {
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(s.id)) next.delete(s.id);
        else next.add(s.id);
        return next;
      });
    } else onPressFree?.(s);
  }

  const shift = (n: number) => setAnchor(addDays(anchor, mode === 'week' ? n * 7 : n));
  const rangeLabel =
    mode === 'week' ? `${fmtDate(dates[0])} – ${fmtDate(dates[6])}` : `${WEEKDAY_MINI[weekdayOf(anchor)]}, ${fmtDate(anchor)}`;

  return (
    <View style={styles.root}>
      <View style={styles.toolbar}>
        <View style={styles.segment}>
          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              { id: 'day', label: 'Ngày' },
              { id: 'week', label: 'Tuần' },
            ]}
          />
        </View>
        <View style={styles.nav}>
          <NavButton icon="chevron-back" label={mode === 'week' ? 'Tuần trước' : 'Ngày trước'} onPress={() => shift(-1)} />
          <ThemedText type="smallBold" style={styles.range} numberOfLines={1}>
            {rangeLabel}
          </ThemedText>
          <NavButton icon="chevron-forward" label={mode === 'week' ? 'Tuần sau' : 'Ngày sau'} onPress={() => shift(1)} />
          <Button title="Hôm nay" size="sm" variant="secondary" onPress={() => setAnchor(today)} />
        </View>
      </View>

      <View style={styles.summary}>
        <ThemedText type="small" themeColor="textSecondary">
          <ThemedText type="smallBold" themeColor="primary">
            {booked}
          </ThemedText>{' '}
          đã đặt ·{' '}
          <ThemedText type="smallBold" themeColor="success">
            {visible.length - booked}
          </ThemedText>{' '}
          trống
        </ThemedText>
        <View style={styles.actions}>
          {selected.size ? (
            <Button title={`Xóa ${selected.size}`} icon="trash-outline" size="sm" variant="danger" onPress={() => setConfirming(true)} />
          ) : null}
          {actions}
        </View>
      </View>

      <View style={styles.legend}>
        {(['free', 'booked', 'past'] as const).map((k) => (
          <View key={k} style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: palette[k].bg, borderColor: palette[k].border }]} />
            <ThemedText type="small" themeColor="textSecondary">
              {palette[k].label}
            </ThemedText>
          </View>
        ))}
      </View>

      {dates.map((date) => {
        const daySlots = visible
          .filter((s) => s.slot_date === date)
          .sort((a, b) => a.start_time.localeCompare(b.start_time) || a.doctor_id.localeCompare(b.doctor_id));
        return (
          <View
            key={date}
            style={[
              styles.day,
              { borderColor: date === today ? theme.primary : theme.border, backgroundColor: theme.surface },
            ]}>
            <View style={styles.dayHead}>
              <ThemedText type="smallBold" themeColor={date === today ? 'primary' : 'text'}>
                {WEEKDAY_MINI[weekdayOf(date)]} · {fmtShortDate(date)}
                {date === today ? ' · Hôm nay' : ''}
              </ThemedText>
              <ThemedText type="small" themeColor="textTertiary">
                {daySlots.length} khung giờ
              </ThemedText>
            </View>
            {daySlots.length ? (
              <View style={styles.chips}>
                {daySlots.map((s) => {
                  const lock = lockOf(s);
                  const state = stateOf(s, lock);
                  const p = palette[state];
                  const view = live.get(s.id);
                  const sub = view ? view.patient.full_name : p.label;
                  return (
                    <Pressable
                      key={s.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${timeLabel(s.start_time)} đến ${timeLabel(s.end_time)}, ${sub}`}
                      accessibilityState={{ selected: state === 'selected' }}
                      onPress={() => press(s)}
                      style={({ pressed }) => [
                        styles.chip,
                        {
                          backgroundColor: p.bg,
                          borderColor: p.border,
                          borderStyle: state === 'free' ? 'dashed' : 'solid',
                        },
                        pressed && styles.pressed,
                      ]}>
                      <ThemedText type="smallBold" style={{ color: p.fg }}>
                        {timeLabel(s.start_time)}–{timeLabel(s.end_time)}
                      </ThemedText>
                      <ThemedText type="small" numberOfLines={1} style={[styles.chipSub, { color: p.fg }]}>
                        {doctorLabel ? `${doctorLabel(s.doctor_id)} · ` : ''}
                        {sub}
                      </ThemedText>
                    </Pressable>
                  );
                })}
              </View>
            ) : (
              <ThemedText type="small" themeColor="textTertiary">
                Chưa có khung giờ
              </ThemedText>
            )}
          </View>
        );
      })}

      {onDelete ? (
        <ConfirmDialog
          open={confirming}
          tone="danger"
          title="Xóa khung giờ trống"
          message={`Xóa ${selected.size} khung giờ trống đã chọn? Bệnh nhân sẽ không thể đặt các khung giờ này.`}
          confirmLabel={`Xóa ${selected.size} khung giờ`}
          loading={busy}
          onClose={() => setConfirming(false)}
          onConfirm={async () => {
            setBusy(true);
            const ok = await onDelete([...selected]);
            setBusy(false);
            setConfirming(false);
            if (ok) setSelected(new Set());
          }}
        />
      ) : null}
    </View>
  );
}

function NavButton({ icon, label, onPress }: { icon: 'chevron-back' | 'chevron-forward'; label: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [styles.navBtn, { borderColor: theme.border, backgroundColor: pressed ? theme.backgroundElement : theme.surface }]}>
      <Icon name={icon} size={18} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { gap: Spacing.three - 4 },
  toolbar: { gap: Spacing.two },
  segment: { maxWidth: 240 },
  nav: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  range: { flex: 1, textAlign: 'center' },
  navBtn: { width: 38, height: 38, borderRadius: Radius.sm, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  summary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two, flexWrap: 'wrap' },
  actions: { flexDirection: 'row', gap: Spacing.two, flexWrap: 'wrap' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.three },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 12, height: 12, borderRadius: 3, borderWidth: 1 },
  day: { borderWidth: 1, borderRadius: Radius.lg, padding: Spacing.three - 4, gap: Spacing.two },
  dayHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: Spacing.two },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: { borderWidth: 1, borderRadius: Radius.sm, paddingHorizontal: Spacing.two, paddingVertical: 6, minWidth: 104, maxWidth: 170, minHeight: 44 },
  chipSub: { fontSize: 11, lineHeight: 15 },
  pressed: { opacity: 0.8 },
});
