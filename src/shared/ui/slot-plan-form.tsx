import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { planSlots, SLOT_DURATIONS, SLOT_GAPS, type SlotPlanInput } from '@/core/domain/slot-rules';
import type { SlotDraft, TimeSlot } from '@/core/domain/types';
import { addDays, clinicDate, fmtDate, fmtShortDate, parseVNDate, timeLabel, weekdayOf } from '@/core/utils/format';
import { SLOT_PLAN_ERROR, WEEKDAY_MINI } from '@/shared/i18n/vi';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { FilterChip } from '@/shared/ui/chip';
import { Checkbox } from '@/shared/ui/checkbox';
import { Notice } from '@/shared/ui/feedback';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';

const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/**
 * Batch slot generator with live preview (web: admin `SlotGenerator`, doctor `SlotCreator`).
 * Dates are typed as dd/mm/yyyy and times as HH:mm (no native date/time picker is installed).
 * `variant="admin"` offers a break between slots; `variant="doctor"` offers a rest window.
 */
export function SlotPlanForm({
  existing,
  variant,
  busy,
  header,
  disabled,
  onSubmit,
  onCancel,
}: {
  /** Existing slots of the selected doctor (conflict detection). */
  existing: readonly TimeSlot[];
  variant: 'admin' | 'doctor';
  busy?: boolean;
  /** Extra fields above the form (admin: doctor picker). */
  header?: ReactNode;
  disabled?: boolean;
  onSubmit: (slots: SlotDraft[]) => void;
  onCancel: () => void;
}) {
  const theme = useTheme();
  const today = clinicDate();
  const [from, setFrom] = useState(fmtDate(variant === 'admin' ? addDays(today, 1) : today));
  const [to, setTo] = useState(fmtDate(addDays(today, 7)));
  const [weekdays, setWeekdays] = useState([1, 2, 3, 4, 5]);
  const [start, setStart] = useState('08:00');
  const [end, setEnd] = useState(variant === 'admin' ? '11:30' : '11:00');
  const [duration, setDuration] = useState(30);
  const [gap, setGap] = useState(0);
  const [rest, setRest] = useState(false);
  const [restStart, setRestStart] = useState('09:30');
  const [restEnd, setRestEnd] = useState('10:00');

  const input: SlotPlanInput = {
    from: parseVNDate(from) || '',
    to: parseVNDate(to) || '',
    weekdays,
    start,
    end,
    duration,
    gap: variant === 'admin' ? gap : 0,
    rest: variant === 'doctor' && rest ? { start: restStart, end: restEnd } : null,
  };
  const plan = planSlots(input, existing);
  const ok = plan.slots.filter((s) => !s.conflict);
  const conflicts = plan.slots.length - ok.length;
  const byDate = [...new Set(plan.slots.map((s) => s.slot_date))];

  return (
    <View style={styles.root}>
      <Card style={styles.gap}>
        {header}
        <View style={styles.row}>
          <View style={styles.flex}>
            <TextField label="Từ ngày" required value={from} onChangeText={setFrom} placeholder="dd/mm/yyyy" keyboardType="numbers-and-punctuation" maxLength={10} />
          </View>
          <View style={styles.flex}>
            <TextField label="Đến ngày" required value={to} onChangeText={setTo} placeholder="dd/mm/yyyy" keyboardType="numbers-and-punctuation" maxLength={10} />
          </View>
        </View>
        <View style={styles.gapSm}>
          <ThemedText type="label" themeColor="textSecondary">
            Ngày làm việc trong tuần
          </ThemedText>
          <View style={styles.wrap}>
            {WEEK_ORDER.map((d) => (
              <FilterChip
                key={d}
                label={WEEKDAY_MINI[d]}
                selected={weekdays.includes(d)}
                onPress={() => setWeekdays((w) => (w.includes(d) ? w.filter((x) => x !== d) : [...w, d]))}
              />
            ))}
          </View>
        </View>
        <View style={styles.row}>
          <View style={styles.flex}>
            <TextField label="Giờ bắt đầu" required value={start} onChangeText={setStart} placeholder="HH:mm" keyboardType="numbers-and-punctuation" maxLength={5} />
          </View>
          <View style={styles.flex}>
            <TextField label="Giờ kết thúc" required value={end} onChangeText={setEnd} placeholder="HH:mm" keyboardType="numbers-and-punctuation" maxLength={5} />
          </View>
        </View>
        <View style={styles.gapSm}>
          <ThemedText type="label" themeColor="textSecondary">
            Thời lượng mỗi khung
          </ThemedText>
          <View style={styles.wrap}>
            {SLOT_DURATIONS.map((n) => (
              <FilterChip key={n} label={`${n} phút`} selected={duration === n} onPress={() => setDuration(n)} />
            ))}
          </View>
        </View>
        {variant === 'admin' ? (
          <View style={styles.gapSm}>
            <ThemedText type="label" themeColor="textSecondary">
              Nghỉ giữa các khung
            </ThemedText>
            <View style={styles.wrap}>
              {SLOT_GAPS.map((n) => (
                <FilterChip key={n} label={n ? `${n} phút` : 'Không nghỉ'} selected={gap === n} onPress={() => setGap(n)} />
              ))}
            </View>
          </View>
        ) : (
          <>
            <Checkbox label="Có giờ nghỉ giữa buổi" checked={rest} onChange={setRest} />
            {rest ? (
              <View style={styles.row}>
                <View style={styles.flex}>
                  <TextField label="Nghỉ từ" value={restStart} onChangeText={setRestStart} placeholder="HH:mm" maxLength={5} />
                </View>
                <View style={styles.flex}>
                  <TextField label="Đến" value={restEnd} onChangeText={setRestEnd} placeholder="HH:mm" maxLength={5} />
                </View>
              </View>
            ) : null}
          </>
        )}
      </Card>

      <Card style={styles.gap}>
        <View style={styles.between}>
          <ThemedText type="heading">Xem trước</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {plan.slots.length} khung · {byDate.length} ngày
          </ThemedText>
        </View>
        {plan.error ? <Notice tone="warning">{SLOT_PLAN_ERROR[plan.error]}</Notice> : null}
        {conflicts ? (
          <Notice tone="warning">{`${conflicts} khung giờ chồng lấn hoặc trùng giờ bắt đầu với khung đã có và sẽ được bỏ qua.`}</Notice>
        ) : null}
        {plan.skippedPast ? (
          <ThemedText type="small" themeColor="textSecondary">
            Đã bỏ qua {plan.skippedPast} khung giờ trong quá khứ.
          </ThemedText>
        ) : null}
        {!plan.error && !plan.slots.length ? (
          <ThemedText type="small" themeColor="textSecondary">
            Chưa có khung giờ phù hợp. Chọn ngày hoặc thời gian khác.
          </ThemedText>
        ) : null}
        {byDate.slice(0, 14).map((d) => (
          <View key={d} style={styles.gapSm}>
            <ThemedText type="smallBold" themeColor="textSecondary">
              {WEEKDAY_MINI[weekdayOf(d)]} · {fmtShortDate(d)}
            </ThemedText>
            <View style={styles.wrap}>
              {plan.slots
                .filter((s) => s.slot_date === d)
                .map((s) => (
                  <View
                    key={s.start_time}
                    style={[
                      styles.pill,
                      {
                        backgroundColor: s.conflict ? theme.dangerSoft : theme.successSoft,
                        borderColor: s.conflict ? theme.danger : theme.success,
                      },
                    ]}>
                    <ThemedText
                      type="smallBold"
                      themeColor={s.conflict ? 'danger' : 'success'}
                      style={s.conflict ? styles.strike : undefined}>
                      {timeLabel(s.start_time)}–{timeLabel(s.end_time)}
                    </ThemedText>
                  </View>
                ))}
            </View>
          </View>
        ))}
        {byDate.length > 14 ? (
          <ThemedText type="small" themeColor="textSecondary">
            Và {byDate.length - 14} ngày tiếp theo.
          </ThemedText>
        ) : null}
      </Card>

      <View style={styles.row}>
        <Button title="Hủy bỏ" variant="secondary" onPress={onCancel} disabled={busy} style={styles.flex} />
        <Button
          title={`Tạo ${ok.length} khung giờ`}
          icon="add"
          loading={busy}
          disabled={disabled || !!plan.error || !ok.length}
          onPress={() => onSubmit(ok.map(({ slot_date, start_time, end_time }) => ({ slot_date, start_time, end_time })))}
          style={styles.flex}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: Spacing.three },
  gap: { gap: Spacing.three },
  gapSm: { gap: Spacing.two },
  row: { flexDirection: 'row', gap: Spacing.three - 4 },
  flex: { flex: 1 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  pill: { borderWidth: 1, borderRadius: Radius.sm, paddingHorizontal: Spacing.two, paddingVertical: 3 },
  strike: { textDecorationLine: 'line-through' },
});
