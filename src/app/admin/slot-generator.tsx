import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { useAdminAction, useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { SelectField } from '@/shared/ui/select-field';
import { SlotPlanForm } from '@/shared/ui/slot-plan-form';
import { useToast } from '@/shared/ui/toast';

/** Web: admin SlotGenerator ("Tạo khung giờ hàng loạt"). */
export default function AdminSlotGeneratorScreen() {
  const params = useLocalSearchParams<{ doctorId?: string }>();
  const toast = useToast();
  const { data, error, reload } = useAdminSnapshot();
  const add = useAdminAction('adminAddSlots');
  const [doctorId, setDoctorId] = useState(params.doctorId ?? '');

  if (!data) return <ScreenFallback error={error} onRetry={reload} count={2} />;
  const current = doctorId || data.doctors.find((d) => d.doctor.is_active)?.doctor.id || '';

  return (
    <Screen scroll>
      <SlotPlanForm
        variant="admin"
        existing={data.slots.filter((s) => s.doctor_id === current)}
        busy={add.busy}
        disabled={!current}
        header={
          <SelectField
            label="Bác sĩ"
            required
            value={current}
            onChange={setDoctorId}
            searchable
            placeholder="Chọn bác sĩ…"
            options={data.doctors.map((d) => ({
              value: d.doctor.id,
              label: d.profile.full_name + (d.doctor.is_active ? '' : ' (ngừng hoạt động)'),
              description: d.specialty?.name,
            }))}
          />
        }
        onCancel={() => router.back()}
        onSubmit={async (slots) => {
          const r = await add.run(current, slots);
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
