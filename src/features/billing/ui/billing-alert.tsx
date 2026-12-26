import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { isHeld, isReported, sum } from '@/core/domain/payment-rules';
import { fmtVND } from '@/core/utils/format';
import { usePatientBilling } from '@/features/billing/hooks/use-billing';
import { Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Card } from '@/shared/ui/card';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

/** Patient home: the most urgent money matter, if any. */
export function BillingAlert() {
  const theme = useTheme();
  const { data } = usePatientBilling();
  if (!data) return null;

  const proposed = data.orders.filter((o) => o.status === 'proposed');
  const unpaid = data.payments.filter((p) => p.status === 'pending' && !isReported(p));
  const held = unpaid.find((p) => data.appointments.some((v) => v.appointment.id === p.appointment_id && isHeld(v.appointment)));
  const services = unpaid.find((p) => p.payment_type === 'service');

  let alert: { icon: IconName; title: string; text: string; open: () => void };
  if (held) {
    alert = {
      icon: 'time-outline',
      title: 'Lịch hẹn đang chờ thanh toán',
      text: `Thanh toán ${fmtVND(held.amount)} để giữ chỗ.`,
      open: () => router.push({ pathname: '/client/payment', params: { id: held.id } }),
    };
  } else if (proposed.length > 0) {
    const appointmentId = proposed[0].appointment_id;
    alert = {
      icon: 'flask-outline',
      title: 'Bác sĩ đề nghị làm thêm dịch vụ',
      text: `${proposed.length} dịch vụ, tổng ${fmtVND(sum(proposed.map((o) => o.price)))}. Chạm để xem và trả lời.`,
      open: () => router.push({ pathname: '/client/services', params: { id: appointmentId } }),
    };
  } else if (services) {
    alert = {
      icon: 'card-outline',
      title: 'Dịch vụ chờ thanh toán',
      text: `Trả ${fmtVND(services.amount)} để được làm dịch vụ.`,
      open: () => router.push({ pathname: '/client/services', params: { id: services.appointment_id } }),
    };
  } else return null;

  return (
    <Card accent={theme.warning} style={styles.card} onPress={alert.open} accessibilityLabel={`${alert.title}. ${alert.text}`}>
      <Icon name={alert.icon} size={24} color="warning" />
      <View style={styles.flex}>
        <ThemedText type="heading" themeColor="warningText">
          {alert.title}
        </ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {alert.text}
        </ThemedText>
      </View>
      <Icon name="chevron-forward" size={18} color="warning" />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  flex: { flex: 1, gap: 2 },
});
