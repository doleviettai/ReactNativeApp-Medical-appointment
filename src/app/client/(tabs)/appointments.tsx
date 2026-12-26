import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import { feePaid, FREE_CANCEL_HOURS, refundsOnCancel } from '@/core/domain/payment-rules';
import type { AppointmentView } from '@/core/domain/types';
import { fmtDate, fmtVND, timeLabel } from '@/core/utils/format';
import { usePatientBilling } from '@/features/billing/hooks/use-billing';
import { VisitPayment } from '@/features/billing/ui/visit-payment';
import { useCancelAppointment, usePatientAppointments } from '@/features/patient/hooks/use-patient';
import { splitAppointments } from '@/features/patient/model/patient-selectors';
import { PatientAppointmentCard } from '@/features/patient/ui/appointment-card';
import { useColumns } from '@/shared/hooks/use-columns';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { useOffline } from '@/shared/offline/offline-context';
import { useSession } from '@/shared/session/session';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { EmptyState, ErrorState, Notice, SkeletonList } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen, useListContentStyle } from '@/shared/ui/screen';
import { Segmented } from '@/shared/ui/segmented';
import { SyncStatusBanner } from '@/shared/ui/sync-status-banner';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

type Group = 'upcoming' | 'past';

/**
 * FR-07: appointment history + cancel (web: /client/appointments).
 */
export default function MyAppointmentsScreen() {
  const { user } = useSession();
  const toast = useToast();
  const columns = useColumns(2);
  const contentStyle = useListContentStyle();
  const { data, loading, error, reload } = usePatientAppointments(user?.id);
  const { isOnline, patientBundle, enqueueMutation } = useOffline();
  const cancel = useCancelAppointment();
  const { data: billing } = usePatientBilling();
  const [group, setGroup] = useState<Group>('upcoming');
  const [cancelling, setCancelling] = useState<AppointmentView | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const sourceList = !isOnline && patientBundle ? patientBundle.upcomingAppointments : (data ?? []);
  const { upcoming, past } = splitAppointments(sourceList);
  const items = group === 'upcoming' ? upcoming : past;

  const paidFee = cancelling && billing ? feePaid(cancelling.appointment.id, billing.payments) : 0;
  const refunded = !!cancelling && refundsOnCancel(cancelling.appointment, cancelling.slot, true);

  async function confirmCancel() {
    if (!user || !cancelling) return;
    const reasonText = cancelReason.trim() || 'Bệnh nhân yêu cầu hủy lịch';
    if (!isOnline) {
      await enqueueMutation({
        idempotencyKey: `cancel-${user.id}-${cancelling.appointment.id}`,
        type: 'cancel_appointment',
        payload: { appointmentId: cancelling.appointment.id, reason: reasonText },
      });
      toast({
        tone: 'info',
        title: 'Đã lưu vào hàng đợi đồng bộ',
        description: 'Yêu cầu hủy lịch sẽ được gửi tới máy chủ ngay khi có Internet.',
      });
      setCancelling(null);
      setCancelReason('');
      return;
    }
    const result = await cancel.run(user.id, cancelling.appointment.id, reasonText);
    if (result.ok) {
      toast({
        tone: 'success',
        title: 'Đã hủy lịch hẹn',
        description:
          paidFee > 0 && refunded ? 'Mở mục Thanh toán để gửi tài khoản nhận tiền hoàn.' : 'Bạn có thể đặt lịch khác bất cứ lúc nào.',
      });
    } else {
      toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
    }
    setCancelling(null);
    setCancelReason('');
  }

  const header = (
    <View style={styles.header}>
      <SyncStatusBanner />
      <PageHeader
        titleInBar
        title="Lịch hẹn của tôi"
        subtitle="Theo dõi lịch khám sắp tới, mã check-in QR và lịch sử khám"
        action={
          <Button
            title="Đặt lịch khám mới"
            icon="add-circle-outline"
            variant="primary"
            onPress={() => router.navigate('/client/booking')}
          />
        }
      />
      <Segmented
        value={group}
        onChange={setGroup}
        options={[
          { id: 'upcoming', label: 'Sắp tới', count: upcoming.length },
          { id: 'past', label: 'Đã qua', count: past.length },
        ]}
      />
    </View>
  );

  const hasOfflineCache = !isOnline && !!patientBundle;

  return (
    <Screen>
      {loading && !data && !hasOfflineCache ? (
        <View style={contentStyle}>
          {header}
          <SkeletonList count={2} height={240} />
        </View>
      ) : error && !hasOfflineCache ? (
        <View style={contentStyle}>
          <ErrorState onRetry={reload} />
        </View>
      ) : (
        <FlatList
          key={`cols-${columns}`}
          data={items}
          numColumns={columns}
          keyExtractor={(v) => v.appointment.id}
          ListHeaderComponent={header}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={contentStyle}
          columnWrapperStyle={columns > 1 ? styles.columns : undefined}
          refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
          renderItem={({ item }) => (
            <View style={styles.cell}>
              <PatientAppointmentCard
                view={item}
                isOffline={!isOnline}
                onCancel={() => setCancelling(item)}
                payment={<VisitPayment view={item} billing={isOnline ? billing : undefined} />}
              />
            </View>
          )}
          ListEmptyComponent={
            <EmptyState
              icon="calendar-outline"
              title={group === 'upcoming' ? 'Bạn chưa có lịch khám nào sắp tới' : 'Chưa có lịch khám nào trước đây'}
              description={
                group === 'upcoming'
                  ? 'Chọn bác sĩ và khung giờ phù hợp để đặt lịch khám.'
                  : 'Các lịch khám đã hoàn thành hoặc đã hủy sẽ hiển thị tại đây.'
              }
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
        {paidFee > 0 ? (
          <Notice tone={refunded ? 'success' : 'danger'} title={refunded ? `Bạn được hoàn ${fmtVND(paidFee)}` : `Bạn không được hoàn ${fmtVND(paidFee)}`}>
            {refunded
              ? 'Phòng khám sẽ chuyển lại toàn bộ tiền khám đã trả.'
              : `Chỉ hoàn tiền khi hủy trước giờ khám ít nhất ${FREE_CANCEL_HOURS} giờ. Bạn có thể đổi giờ khám thay vì hủy.`}
          </Notice>
        ) : null}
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
  header: { gap: Spacing.md },
  columns: { gap: Spacing.lg },
  cell: { flex: 1 },
});
