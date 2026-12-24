import { router } from 'expo-router';

import { useDoctorMutation, useDoctorWorkspace } from '@/features/doctor/hooks/use-doctor';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { SlotPlanForm } from '@/shared/ui/slot-plan-form';
import { useToast } from '@/shared/ui/toast';

/** Web: doctor ScheduleView SlotCreator ("Tạo khung giờ"). */
export default function DoctorSlotGeneratorScreen() {
  const { user } = useSession();
  const toast = useToast();
  const { data, error, reload } = useDoctorWorkspace(user?.id);
  const add = useDoctorMutation('doctorAddSlots');

  if (!data) return <ScreenFallback error={error} onRetry={reload} count={2} />;

  return (
    <Screen scroll>
      <SlotPlanForm
        variant="doctor"
        existing={data.slots}
        busy={add.busy}
        onCancel={() => router.back()}
        onSubmit={async (slots) => {
          const r = await add.run(slots);
          if (!r.ok) return toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
          toast({
            tone: 'success',
            title: `Đã tạo ${r.value.created} khung giờ`,
            description: r.value.skipped ? `Bỏ qua ${r.value.skipped} khung giờ trùng.` : undefined,
          });
          router.back();
        }}
      />
    </Screen>
  );
}
