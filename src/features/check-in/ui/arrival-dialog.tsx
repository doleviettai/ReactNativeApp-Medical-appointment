import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { PriorityInput } from '@/core/data/check-in-repository';
import { slotInstant } from '@/core/domain/appointment-rules';
import { agePriority, isPrepaid, PREPAID_GRACE_MINUTES, PRIORITY_REASONS } from '@/core/domain/queue-rules';
import type { AppointmentView } from '@/core/domain/types';
import { ageOf, fmtDate, timeLabel } from '@/core/utils/format';
import { useCheckIn, useSetPriority } from '@/features/check-in/hooks/use-check-in';
import { ERROR_MESSAGE, PRIORITY_REASON_LABEL } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Spacing } from '@/shared/theme/theme';
import { FilterChip } from '@/shared/ui/chip';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { Notice } from '@/shared/ui/feedback';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

/** 75 → "1 giờ 15 phút". */
const duration = (minutes: number) =>
  minutes < 60 ? `${minutes} phút` : `${Math.floor(minutes / 60)} giờ${minutes % 60 ? ` ${minutes % 60} phút` : ''}`;

const same = (a: PriorityInput, b: PriorityInput) => a.priority === b.priority && a.reason === b.reason;

/**
 * Confirms who is standing at the desk before checking them in, or (`mode="priority"`) changes the
 * priority of someone already waiting. Mount with `key={appointment.id}` so each patient starts fresh.
 */
export function ArrivalDialog({
  view,
  mode,
  onClose,
}: {
  view: AppointmentView;
  mode: 'check-in' | 'priority';
  onClose: () => void;
}) {
  const { user } = useSession();
  const toast = useToast();
  const arrive = useCheckIn();
  const change = useSetPriority();
  const { appointment: a, patient, slot, doctor } = view;
  const byAge = agePriority(patient.date_of_birth);
  const [choice, setChoice] = useState<PriorityInput>(() =>
    mode === 'priority'
      ? { priority: a.priority ?? 'normal', reason: a.priority_reason ?? '' }
      : byAge
        ? { priority: 'priority', reason: byAge }
        : { priority: 'normal', reason: '' },
  );
  const [openedAt] = useState(() => Date.now());

  const checkingIn = mode === 'check-in';
  const age = ageOf(patient.date_of_birth);
  const lateMinutes = Math.floor((openedAt - slotInstant(slot)) / 60_000);
  const prepaid = isPrepaid(a, slotInstant(slot));
  const options: { label: string; value: PriorityInput }[] = [
    // The server gives young children and people from 75 their priority anyway.
    ...(checkingIn && byAge ? [] : [{ label: 'Không ưu tiên', value: { priority: 'normal', reason: '' } as const }]),
    { label: 'Cấp cứu', value: { priority: 'emergency', reason: '' } },
    ...PRIORITY_REASONS.map((reason) => ({ label: PRIORITY_REASON_LABEL[reason], value: { priority: 'priority', reason } as const })),
  ];

  async function submit() {
    if (!user) return;
    const result = await (checkingIn ? arrive : change).run(user.id, a.id, choice);
    if (!result.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
    toast({
      tone: 'success',
      title: checkingIn ? `Đã tiếp nhận ${patient.full_name}` : 'Đã đổi mức ưu tiên',
      description: checkingIn
        ? `${doctor.profile.full_name}${doctor.doctor.room ? ` · Phòng ${doctor.doctor.room}` : ''}`
        : patient.full_name,
    });
    onClose();
  }

  return (
    <ConfirmDialog
      open
      title={checkingIn ? 'Tiếp nhận bệnh nhân?' : 'Đổi mức ưu tiên'}
      confirmLabel={checkingIn ? 'Đã đến, tiếp nhận' : 'Lưu'}
      loading={arrive.busy || change.busy}
      onClose={onClose}
      onConfirm={submit}
      message={
        <View>
          <ThemedText type="heading">{patient.full_name || 'Chưa cập nhật họ tên'}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {[
              patient.date_of_birth ? `Sinh ${fmtDate(patient.date_of_birth)}${age === null ? '' : ` (${age} tuổi)`}` : null,
              patient.phone,
              `Mã #${a.id}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {timeLabel(slot.start_time)} · {doctor.profile.full_name}
          </ThemedText>
        </View>
      }>
      {checkingIn && lateMinutes > 0 ? (
        <Notice tone="warning">
          {prepaid && lateMinutes <= PREPAID_GRACE_MINUTES
            ? `Trễ ${duration(lateMinutes)}. Đã trả trước nên vẫn giữ lượt theo giờ hẹn.`
            : `Trễ ${duration(lateMinutes)}. Bệnh nhân sẽ xếp sau những người đã có mặt sắp tới lượt.`}
        </Notice>
      ) : null}
      <View style={styles.group}>
        <ThemedText type="label" themeColor="textSecondary">
          Mức ưu tiên
        </ThemedText>
        <View style={styles.chips}>
          {options.map((o) => (
            <FilterChip key={o.label} label={o.label} selected={same(o.value, choice)} onPress={() => setChoice(o.value)} />
          ))}
        </View>
      </View>
    </ConfirmDialog>
  );
}

const styles = StyleSheet.create({
  group: { gap: Spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
});
