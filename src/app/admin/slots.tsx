import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { useAdminAction, useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { SelectField } from '@/shared/ui/select-field';
import { SlotBoard } from '@/shared/ui/slot-board';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

/** Web: /admin/slots. Booked slots are locked; free ones can be selected and deleted. */
export default function AdminSlotsScreen() {
  const toast = useToast();
  const { data, error, reload } = useAdminSnapshot();
  const remove = useAdminAction('adminDeleteSlots');
  const [doctorId, setDoctorId] = useState<string | null>(null);

  if (!data) return <ScreenFallback error={error} onRetry={reload} />;
  // Default to the first active doctor (like the web page) so the board stays readable.
  const current = doctorId ?? data.doctors.find((d) => d.doctor.is_active)?.doctor.id ?? '';
  const names = new Map(data.doctors.map((d) => [d.doctor.id, d.profile.full_name.split(' ').slice(-1)[0]]));

  return (
    <Screen scroll>
      <ThemedText type="small" themeColor="textSecondary">
        Quản lý khung giờ khám của bác sĩ. Khung giờ đã đặt bị khóa; khung trống có thể chọn để xóa.
      </ThemedText>
      <SelectField
        label="Bác sĩ"
        value={current === '' ? '__all' : current}
        onChange={(v) => setDoctorId(v === '__all' ? '' : v)}
        searchable
        options={[
          { value: '__all', label: 'Tất cả bác sĩ' },
          ...data.doctors.map((d) => ({
            value: d.doctor.id,
            label: d.profile.full_name + (d.doctor.is_active ? '' : ' (ngừng)'),
            description: d.specialty?.name,
          })),
        ]}
      />
      <SlotBoard
        key={current}
        slots={data.slots.filter((s) => !current || s.doctor_id === current)}
        appointments={data.appointments.filter((v) => !current || v.doctor.doctor.id === current)}
        doctorLabel={current ? undefined : (id) => names.get(id) ?? ''}
        defaultMode={current ? 'week' : 'day'}
        allowPastDelete
        onOpenAppointment={(id) => router.push({ pathname: '/admin/appointment/[id]', params: { id } })}
        info={(m) => toast({ tone: 'info', title: 'Khung giờ bị khóa', description: m })}
        onDelete={async (ids) => {
          const r = await remove.run(ids);
          if (!r.ok) {
            toast({ tone: 'error', ...ERROR_MESSAGE[r.code] });
            return false;
          }
          toast({
            tone: 'success',
            title: `Đã xóa ${r.value.deleted} khung giờ`,
            description: r.value.skipped ? `${r.value.skipped} khung giờ bị khóa được giữ lại.` : undefined,
          });
          return true;
        }}
        actions={
          <Button
            title="Tạo khung giờ"
            icon="add"
            size="sm"
            style={styles.btn}
            onPress={() => router.push({ pathname: '/admin/slot-generator', params: current ? { doctorId: current } : {} })}
          />
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  btn: { marginLeft: Spacing.one },
});
