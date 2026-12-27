import { router, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, RefreshControl, StyleSheet, View } from 'react-native';

import { isDemoPayment, type PatientBilling } from '@/core/data/payment-repository';
import { isHeld, isReported, onlinePaymentOn } from '@/core/domain/payment-rules';
import type { AppointmentView, Payment } from '@/core/domain/types';
import { fmtDate, fmtVND, timeLabel } from '@/core/utils/format';
import { useBillingAction, useChargeWatch, useNow, usePatientBilling } from '@/features/billing/hooks/use-billing';
import { TransferPanel } from '@/features/billing/ui/transfer-panel';
import { ERROR_MESSAGE, PAYMENT_TYPE_LABEL } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { EmptyState, Notice } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const openAppointments = () => router.navigate('/client/appointments');

/** Bank transfer for one charge (`?id=` payment). Only the clinic, or SePay on its behalf, can mark it as received. */
export default function PaymentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, loading, error, reload } = usePatientBilling();
  if (!data) return <ScreenFallback error={error} onRetry={reload} count={2} />;
  const payment = data.payments.find((p) => p.id === id);
  const view = payment && data.appointments.find((v) => v.appointment.id === payment.appointment_id);
  if (!payment || !view) {
    return (
      <Screen scroll narrow>
        <EmptyState
          icon="card-outline"
          title="Không tìm thấy khoản thanh toán"
          action={<Button title="Xem lịch hẹn của tôi" variant="secondary" onPress={openAppointments} />}
        />
      </Screen>
    );
  }
  return (
    <Screen scroll narrow refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}>
      <PaymentBody key={`${payment.id}-${payment.status}`} payment={payment} view={view} settings={data.settings} />
    </Screen>
  );
}

function PaymentBody({
  payment: p,
  view,
  settings,
}: {
  payment: Payment;
  view: AppointmentView;
  settings: PatientBilling['settings'];
}) {
  const theme = useTheme();
  const toast = useToast();
  const report = useBillingAction('reportTransfer');
  const simulate = useBillingAction('simulateReceived');
  const { appointment: a, slot, doctor } = view;
  const demo = isDemoPayment();
  const reported = isReported(p);
  const held = isHeld(a) && !reported;
  const deadline = held ? Date.parse(a.hold_expires_at!) : 0;
  const now = useNow(held);
  const left = Math.max(0, Math.ceil((deadline - now) / 1000));
  const expired = held && left === 0;
  const auto = settings.auto_confirm;
  // Also shows when the server gives the slot back, a little after the deadline.
  useChargeWatch(p);

  async function run(action: Promise<{ ok: true; value: unknown } | { ok: false; code: keyof typeof ERROR_MESSAGE }>, title: string) {
    const result = await action;
    if (result.ok) toast({ tone: 'success', title });
    else toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
  }
  const reportButton = (
    <Button
      title={auto ? 'Đã chuyển, chưa thấy xác nhận' : 'Tôi đã chuyển khoản'}
      icon={auto ? 'help-circle-outline' : 'checkmark-circle-outline'}
      variant={auto ? 'secondary' : 'primary'}
      size="lg"
      loading={report.busy}
      onPress={() => run(report.run(p.id), 'Đã báo cho phòng khám kiểm tra')}
      fullWidth
    />
  );
  const simulateButton = demo ? (
    <Button
      title="Giả lập: phòng khám đã nhận tiền"
      icon="flask-outline"
      variant="soft"
      loading={simulate.busy}
      onPress={() => run(simulate.run(p.id), 'Đã nhận tiền (giả lập)')}
      fullWidth
    />
  ) : null;

  const summary = (
    <Card style={styles.summary}>
      <ThemedText type="small" themeColor="textSecondary">
        {PAYMENT_TYPE_LABEL[p.payment_type]} · Lịch hẹn #{a.id}
      </ThemedText>
      <ThemedText type="title" themeColor="primary">
        {fmtVND(p.amount)}
      </ThemedText>
      <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
        {doctor.profile.full_name} · {timeLabel(slot.start_time)} ngày {fmtDate(slot.slot_date)}
      </ThemedText>
    </Card>
  );

  if (p.status === 'paid' || p.status === 'refunded') {
    const refunding = (p.refund_due ?? 0) > 0;
    return (
      <>
        <View style={styles.result}>
          <Icon name="checkmark-circle" size={72} color="success" />
          <ThemedText type="title" style={styles.center}>
            {p.status === 'refunded' ? 'Đã hoàn tiền' : 'Phòng khám đã nhận tiền'}
          </ThemedText>
          <ThemedText themeColor="textSecondary" style={styles.center}>
            {refunding
              ? `Phòng khám sẽ hoàn lại ${fmtVND(p.refund_due)}. Mở mục Thanh toán để gửi tài khoản nhận tiền.`
              : p.status === 'refunded'
                ? `Phòng khám đã hoàn ${fmtVND(p.refunded_amount)}.`
                : p.payment_type === 'service'
                  ? 'Bạn có thể đến phòng dịch vụ theo hướng dẫn của bác sĩ.'
                  : a.status === 'confirmed'
                    ? 'Lịch hẹn đã được xác nhận. Vui lòng đến trước giờ hẹn 15 phút.'
                    : 'Cảm ơn bạn.'}
          </ThemedText>
        </View>
        {summary}
        <Button title="Xem lịch hẹn của tôi" icon="calendar" size="lg" onPress={openAppointments} fullWidth />
        {refunding ? <Button title="Mở mục Thanh toán" variant="secondary" size="lg" onPress={() => router.push('/client/payments')} fullWidth /> : null}
      </>
    );
  }

  if (reported) {
    return (
      <>
        <View style={styles.result}>
          <Icon name="hourglass-outline" size={64} color="primary" />
          <ThemedText type="title" style={styles.center}>
            Đang kiểm tra chuyển khoản
          </ThemedText>
          <ThemedText themeColor="textSecondary" style={styles.center}>
            Phòng khám sẽ gửi thông báo khi nhận được tiền. {isHeld(a) ? 'Chỗ của bạn vẫn được giữ.' : ''}
          </ThemedText>
        </View>
        {summary}
        {simulateButton}
        <Button title="Xem lịch hẹn của tôi" icon="calendar-outline" variant="secondary" size="lg" onPress={openAppointments} fullWidth />
      </>
    );
  }

  if (p.status === 'failed') {
    return (
      <>
        {summary}
        <Notice tone="warning" title="Khoản thanh toán này đã đóng">
          {a.status === 'cancelled' && a.cancel_reason ? `Lịch hẹn đã hủy: ${a.cancel_reason}.` : 'Lịch hẹn không còn cần khoản tiền này.'}
        </Notice>
        <Button title="Đặt lịch khác" icon="add-circle-outline" size="lg" onPress={() => router.navigate('/client/booking')} fullWidth />
        <ThemedText type="small" themeColor="textSecondary">
          Nếu bạn đã chuyển tiền, hãy báo để phòng khám kiểm tra và hoàn lại.
        </ThemedText>
        <Button
          title="Tôi đã chuyển khoản"
          variant="secondary"
          loading={report.busy}
          onPress={() => run(report.run(p.id), 'Đã báo cho phòng khám kiểm tra')}
          fullWidth
        />
      </>
    );
  }

  return (
    <>
      {summary}
      {held && !expired ? (
        <View style={[styles.countdown, { backgroundColor: theme.warningSoft }]} accessibilityLiveRegion="none">
          <ThemedText type="small" themeColor="warningText">
            Giữ chỗ còn
          </ThemedText>
          <ThemedText type="number" themeColor="warningText" style={styles.tabular}>
            {String(Math.floor(left / 60)).padStart(2, '0')}:{String(left % 60).padStart(2, '0')}
          </ThemedText>
        </View>
      ) : null}
      {expired ? (
        <>
          <Notice tone="danger" title="Đã hết giờ, đừng chuyển tiền nữa">
            {auto
              ? 'Nếu bạn vừa chuyển, vui lòng chờ ở màn hình này. App tự cập nhật khi tiền về.'
              : 'Nếu bạn đã chuyển, hãy bấm “Tôi đã chuyển khoản” để phòng khám kiểm tra.'}
          </Notice>
          {reportButton}
          {simulateButton}
        </>
      ) : onlinePaymentOn(settings) ? (
        <>
          <ThemedText>
            {auto
              ? 'Quét mã bằng ứng dụng ngân hàng để thanh toán. App tự xác nhận sau khi bạn chuyển tiền.'
              : 'Quét mã bằng ứng dụng ngân hàng, hoặc chép thông tin bên dưới. Chuyển xong, bấm “Tôi đã chuyển khoản”.'}
          </ThemedText>
          {auto ? (
            <View style={styles.waiting} accessibilityLiveRegion="polite">
              <ActivityIndicator size="small" color={theme.primary} />
              <ThemedText type="smallBold" themeColor="primary">
                Đang chờ tiền về…
              </ThemedText>
            </View>
          ) : null}
          <TransferPanel payment={p} settings={settings} demo={demo} />
          {reportButton}
          {simulateButton}
          {held ? null : (
            <ThemedText type="small" themeColor="textSecondary" style={styles.center}>
              Bạn cũng có thể trả tại quầy của phòng khám.
            </ThemedText>
          )}
        </>
      ) : (
        <Notice tone="info" title="Trả tại quầy">
          Phòng khám chưa nhận chuyển khoản trên ứng dụng. Vui lòng trả tiền tại quầy.
        </Notice>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  center: { textAlign: 'center' },
  summary: { alignItems: 'center', gap: Spacing.xs },
  result: { alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.lg },
  countdown: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
    borderRadius: Spacing.md,
    padding: Spacing.md,
  },
  waiting: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.sm },
  tabular: { fontVariant: ['tabular-nums'] },
});
