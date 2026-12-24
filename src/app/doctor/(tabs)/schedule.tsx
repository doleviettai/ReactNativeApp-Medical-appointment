import { router } from 'expo-router';
import { useState } from 'react';

import type { TimeSlot } from '@/core/domain/types';
import { fmtDate, timeLabel } from '@/core/utils/format';
import { useDoctorMutation, useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Button } from '@/shared/ui/button';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { SlotBoard } from '@/shared/ui/slot-board';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

/** Web: doctor ScheduleView. The calendar grid becomes day sections of slot chips. */
export default function DoctorScheduleScreen() {
  const { user } = useSession();
  const toast = useToast();
  const { data, error, reload } = useDoctorWorkspace(user?.id);
  const remove = useDoctorMutation('doctorDeleteSlot');
  const [deleting, setDeleting] = useState<TimeSlot | null>(null);

  if (!data) return <ScreenFallback error={error} onRetry={reload} />;

  return (
    <Screen scroll>
      <ThemedText type="small" themeColor="textSecondary">
        Chạm vào khung giờ trống để xóa, chạm vào khung đã đặt để xem lịch hẹn.
      </ThemedText>
      <SlotBoard
        slots={data.slots}
        appointments={data.appointments}
        defaultMode="week"
        onOpenAppointment={(id) => router.push({ pathname: '/doctor/appointment/[id]', params: { id } })}
        onPressFree={setDeleting}
        info={(m) => toast({ tone: 'info', title: 'Khung giờ bị khóa', description: m })}
        actions={<Button title="Tạo khung giờ" icon="add" size="sm" onPress={() => router.push('/doctor/slot-generator')} />}
      />
      <ConfirmDialog
        open={!!deleting}
        tone="danger"
        title="Xóa khung giờ trống?"
        message={deleting ? `${timeLabel(deleting.start_time)}–${timeLabel(deleting.end_time)} · ${fmtDate(deleting.slot_date)}` : ''}
        confirmLabel="Xóa"
        loading={remove.busy}
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          const target = deleting;
          if (!target) return;
          const r = await remove.run(target.id);
          if (r.ok) toast({ tone: 'success', title: 'Đã xóa khung giờ' });
          else toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
          setDeleting(null);
        }}
      />
    </Screen>
  );
}
