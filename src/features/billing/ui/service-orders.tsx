import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { orderStage } from '@/core/domain/payment-rules';
import type { Appointment, ServiceOrder } from '@/core/domain/types';
import { fmtVND } from '@/core/utils/format';
import { useBillingAction } from '@/features/billing/hooks/use-billing';
import { ERROR_MESSAGE, ORDER_STAGE_META } from '@/shared/i18n/vi';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Chip } from '@/shared/ui/chip';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

type Step = { order: ServiceOrder; action: 'accept' | 'decline' | 'done' | 'undone' };

/** Services of one visit for the doctor and administrators, including the answer of a patient without a phone. */
export function StaffServiceOrders({ appointment, orders }: { appointment: Appointment; orders: readonly ServiceOrder[] }) {
  const theme = useTheme();
  const toast = useToast();
  const decide = useBillingAction('decideServices');
  const finish = useBillingAction('finishService');
  const [asking, setAsking] = useState<Step | null>(null);
  const busy = decide.busy || finish.busy;
  const open = appointment.status === 'confirmed';
  const emergency = appointment.priority === 'emergency';

  async function run({ order, action }: Step) {
    const result =
      action === 'done' || action === 'undone'
        ? await finish.run(order.id, action === 'done')
        : await decide.run(appointment.id, { accept: action === 'accept' ? [order.id] : [], decline: action === 'decline' ? [order.id] : [] });
    setAsking(null);
    if (!result.ok) toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
  }

  const text: Record<Step['action'], { title: string; message: (o: ServiceOrder) => string; confirm: string }> = {
    accept: {
      title: 'Bệnh nhân đồng ý làm?',
      message: (o) => `Chỉ xác nhận thay sau khi đã báo giá ${fmtVND(o.price)} và bệnh nhân đồng ý.`,
      confirm: 'Bệnh nhân đồng ý',
    },
    decline: { title: 'Không làm dịch vụ này?', message: (o) => `${o.name} sẽ được bỏ khỏi khoản cần trả.`, confirm: 'Không làm' },
    done: { title: 'Đã làm xong?', message: (o) => o.name, confirm: 'Đã làm' },
    undone: {
      title: 'Không thực hiện được?',
      message: (o) => (o.paid_at && o.price > 0 ? `Phòng khám sẽ hoàn ${fmtVND(o.price)} cho bệnh nhân.` : o.name),
      confirm: 'Không thực hiện được',
    },
  };

  return (
    <View style={styles.list}>
      {orders.map((order) => {
        const stage = orderStage(order);
        const button = (action: Step['action'], title: string, variant: 'soft' | 'secondary' | 'success' | 'ghost') => (
          <Button
            title={title}
            size="sm"
            variant={variant}
            disabled={busy}
            onPress={() => setAsking({ order, action })}
            accessibilityLabel={`${title}: ${order.name}`}
          />
        );
        return (
          <View key={order.id} style={[styles.item, { borderColor: theme.border }]}>
            <View style={styles.row}>
              <ThemedText type="smallBold" style={styles.flex}>
                {order.name}
              </ThemedText>
              <ThemedText type="smallBold">{order.price === 0 ? 'Miễn phí' : fmtVND(order.price)}</ThemedText>
            </View>
            <Chip {...ORDER_STAGE_META[stage]} />
            {open && ['waiting_answer', 'waiting_payment', 'ready'].includes(stage) ? (
              <View style={styles.actions}>
                {stage === 'waiting_answer' ? button('accept', 'Bệnh nhân đồng ý', 'soft') : null}
                {stage === 'ready' || (stage === 'waiting_payment' && emergency) ? button('done', 'Đã làm', 'success') : null}
                {stage === 'ready' ? button('undone', 'Không thực hiện được', 'secondary') : button('decline', 'Không làm', 'ghost')}
              </View>
            ) : null}
          </View>
        );
      })}
      {asking ? (
        <ConfirmDialog
          open
          title={text[asking.action].title}
          message={text[asking.action].message(asking.order)}
          confirmLabel={text[asking.action].confirm}
          tone={asking.action === 'decline' || asking.action === 'undone' ? 'danger' : 'primary'}
          loading={busy}
          onClose={() => setAsking(null)}
          onConfirm={() => run(asking)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.sm },
  item: { gap: Spacing.sm, padding: Spacing.md, borderWidth: 1, borderRadius: Radius.md, borderCurve: 'continuous' },
  row: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: Spacing.sm },
  flex: { flex: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
});
