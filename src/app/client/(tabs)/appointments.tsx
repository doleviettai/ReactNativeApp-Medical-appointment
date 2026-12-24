import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import type { AppointmentView } from '@/core/domain/types';
import { fmtDate, timeLabel } from '@/core/utils/format';
import { useCancelAppointment, usePatientAppointments } from '@/features/patient/hooks/use-patient';
import { splitAppointments } from '@/features/patient/model/patient-selectors';
import { PatientAppointmentCard } from '@/features/patient/ui/appointment-card';
import { useColumns } from '@/shared/hooks/use-columns';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState, ErrorState, SkeletonList } from '@/shared/ui/feedback';
import { listContentStyle, Screen } from '@/shared/ui/screen';
import { Segmented } from '@/shared/ui/segmented';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

type Group = 'upcoming' | 'past';

/**
 * FR-07: appointment history + cancel (web: /client/appointments). Two plain groups,
 * "Sắp tới" and "Đã qua", replace the web's five status filters; the status is on each card.
 */
export default function MyAppointmentsScreen() {
  const { user } = useSession();
  const toast = useToast();
  const columns = useColumns();
  const { data, loading, error, reload } = usePatientAppointments(user?.id);
  const cancel = useCancelAppointment();
  const [group, setGroup] = useState<Group>('upcoming');
  const [cancelling, setCancelling] = useState<AppointmentView | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const { upcoming, past } = splitAppointments(data ?? []);
  const items = group === 'upcoming' ? upcoming : past;

  async function confirmCancel() {
    if (!user || !cancelling) return;
    const result = await cancel.run(user.id, cancelling.appointment.id, cancelReason.trim() || 'Bệnh nhân yêu cầu hủy lịch');
    if (result.ok) {
      toast({ tone: 'success', title: 'Đã hủy lịch hẹn', description: 'Bạn có thể đặt lịch khác bất cứ lúc nào.' });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
    }
    setCancelling(null);
    setCancelReason('');
  }

  const header = (
    <View style={styles.header}>
      <Segmented
        value={group}
        onChange={setGroup}
        options={[
          { id: 'upcoming', label: 'Sắp tới', count: upcoming.length },
          { id: 'past', label: 'Đã qua', count: past.length },
        ]}
      />
      <Button title="Đặt lịch khám mới" icon="add-circle-outline" variant="secondary" onPress={() => router.navigate('/client/booking')} />
    </View>
  );

  return (
    <Screen>
      {loading && !data ? (
        <View style={listContentStyle}>
          {header}
          <SkeletonList count={2} height={260} />
        </View>
      ) : error ? (
        <View style={listContentStyle}>
          <ErrorState onRetry={reload} />
        </View>
      ) : (
        <FlatList
          key={`cols-${columns}`}
          data={items}
          numColumns={columns}
          keyExtractor={(v) => v.appointment.id}
          ListHeaderComponent={header}
          contentContainerStyle={listContentStyle}
          columnWrapperStyle={columns > 1 ? styles.columns : undefined}
          refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
          renderItem={({ item }) => (
            <View style={styles.cell}>
              <PatientAppointmentCard view={item} onCancel={() => setCancelling(item)} />
            </View>
          )}
          ListEmptyComponent={
            <EmptyState
              icon="calendar-outline"
              title={group === 'upcoming' ? 'Bạn chưa có lịch khám nào sắp tới' : 'Chưa có lịch khám nào trước đây'}
              action={
                group === 'upcoming' ? (
                  <Button title="Đặt lịch khám" size="lg" icon="add-circle" onPress={() => router.navigate('/client/booking')} />
                ) : undefined
              }
            />
          }
        />
      )}

      <ConfirmDialog
        open={!!cancelling}
        title="Hủy lịch hẹn này?"
        tone="danger"
        confirmLabel="Có, hủy lịch"
        cancelLabel="Không, giữ lại"
        loading={cancel.busy}
        onClose={() => {
          setCancelling(null);
          setCancelReason('');
        }}
        onConfirm={confirmCancel}
        message={
          cancelling ? (
            <ThemedText>
              Lịch khám với <ThemedText type="heading">{cancelling.doctor.profile.full_name}</ThemedText> lúc{' '}
              <ThemedText type="heading">{timeLabel(cancelling.slot.start_time)}</ThemedText> ngày{' '}
              <ThemedText type="heading">{fmtDate(cancelling.slot.slot_date)}</ThemedText> sẽ bị hủy.
            </ThemedText>
          ) : undefined
        }>
        <TextField
          label="Lý do (không bắt buộc)"
          placeholder="Ví dụ: Có việc bận, muốn đổi ngày khác"
          multiline
          value={cancelReason}
          onChangeText={setCancelReason}
          maxLength={1000}
        />
      </ConfirmDialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.three },
  columns: { gap: Spacing.three },
  cell: { flex: 1 },
});
