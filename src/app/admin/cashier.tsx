import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import { transferContent } from '@/core/domain/payment-rules';
import type { AppointmentView, BankTransaction, Payment } from '@/core/domain/types';
import { addDays, clinicDate, fmtClock, fmtDate, fmtDateTime, fmtVND, searchText, timeLabel } from '@/core/utils/format';
import { useAdminSnapshot } from '@/features/admin/hooks/use-admin';
import { bankReviews, cashbook, dueItems, refundsToPay, transfersToCheck } from '@/features/billing/model/billing';
import { BankSyncButton } from '@/features/billing/ui/bank-sync-button';
import { AcceptBankDialog, DismissBankDialog } from '@/features/billing/ui/bank-transaction-dialog';
import { CollectDialog, RefundDialog, TransferDialog, type CollectTarget } from '@/features/billing/ui/money-dialogs';
import { BANK_REVIEW_LABEL, PAYMENT_METHOD_LABEL, PAYMENT_TYPE_LABEL, REFUND_REASON_LABEL } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Chip, FilterChip } from '@/shared/ui/chip';
import { EmptyState } from '@/shared/ui/feedback';
import { Divider } from '@/shared/ui/misc';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen, ScreenFallback, useListContentStyle } from '@/shared/ui/screen';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';

type Tab = 'due' | 'transfers' | 'refunds' | 'book';
type Dialog =
  | { kind: 'collect'; target: CollectTarget }
  | { kind: 'transfer'; payment: Payment; view: AppointmentView; found: boolean }
  | { kind: 'bank'; transaction: BankTransaction; accept: boolean }
  | { kind: 'refund'; payment: Payment; view: AppointmentView };

interface Row {
  key: string;
  /** Missing for money that arrived without a usable payment code. */
  view?: AppointmentView;
  title?: string;
  /** Short warning tags above the title. */
  tags?: string[];
  amount: number;
  lines: string[];
  /** Extra text the search box looks at. */
  code?: string;
  actions?: ReactNode;
}

const EMPTY: Record<Tab, { title: string; description: string }> = {
  due: { title: 'Không còn khoản nào cần thu', description: 'Gồm bệnh nhân hôm nay đã đến và dịch vụ chưa trả tiền. Lịch ngày khác thu ở chi tiết lịch hẹn.' },
  transfers: { title: 'Không có chuyển khoản cần kiểm tra', description: 'Gồm tiền về app không tự khớp được, và khoản bệnh nhân báo đã chuyển.' },
  refunds: { title: 'Không có khoản nào cần hoàn', description: 'Khoản cần hoàn tự hiện khi lịch bị hủy hoặc dịch vụ không thực hiện.' },
  book: { title: 'Chưa có giao dịch trong ngày này', description: 'Chọn ngày khác để xem.' },
};

/** Cashier: collect, check transfers against the bank statement, refund, and the daily cash book. */
export default function CashierScreen() {
  const contentStyle = useListContentStyle();
  const { data, loading, error, reload } = useAdminSnapshot();
  const [picked, setPicked] = useState<Tab | null>(null);
  const [query, setQuery] = useState('');
  const [day, setDay] = useState(() => clinicDate());
  const [dialog, setDialog] = useState<Dialog | null>(null);

  if (!data) return <ScreenFallback error={error} onRetry={reload} />;
  const due = dueItems(data);
  const transfers = transfersToCheck(data);
  const arrived = bankReviews(data);
  const refunds = refundsToPay(data);
  const book = cashbook(data, day);
  const tab = picked ?? (transfers.length || arrived.length ? 'transfers' : 'due');
  const today = clinicDate();

  const rowsOf: Record<Tab, () => Row[]> = {
    due: () =>
      due.flatMap(({ view, fee, serviceCharge }) => [
        ...(fee > 0
          ? [
              {
                key: `fee-${view.appointment.id}`,
                view,
                amount: fee,
                lines: [PAYMENT_TYPE_LABEL.consultation],
                actions: <Button title="Thu tiền" icon="cash-outline" size="sm" onPress={() => setDialog({ kind: 'collect', target: { view, amount: fee } })} />,
              },
            ]
          : []),
        ...(serviceCharge
          ? [
              {
                key: `service-${serviceCharge.id}`,
                view,
                amount: serviceCharge.amount,
                lines: [
                  `${PAYMENT_TYPE_LABEL.service}: ${data.orders
                    .filter((o) => o.payment_id === serviceCharge.id && o.status !== 'declined' && o.status !== 'cancelled')
                    .map((o) => o.name)
                    .join(', ')}`,
                ],
                actions: (
                  <Button
                    title="Thu tiền"
                    icon="cash-outline"
                    size="sm"
                    onPress={() => setDialog({ kind: 'collect', target: { view, amount: serviceCharge.amount, charge: serviceCharge } })}
                  />
                ),
              },
            ]
          : []),
      ]),
    transfers: () => [
      ...arrived.map(({ transaction: t, item }): Row => ({
        key: `bank-${t.id}`,
        view: item?.view,
        title: 'Chưa rõ người chuyển',
        tags: [...(t.reason ? [BANK_REVIEW_LABEL[t.reason]] : []), ...(t.provider === 'sepay_test' ? ['Giao dịch thử'] : [])],
        amount: t.amount,
        code: `${t.content} ${t.reference_code}`,
        lines: [
          `Đã về ${[t.bank_name, t.account_number].filter(Boolean).join(' · ')} lúc ${fmtDateTime(t.transacted_at)}`,
          `Nội dung: ${t.content || 'không có'}`,
          ...(item ? [`Cần thu: ${PAYMENT_TYPE_LABEL[item.payment.payment_type]} ${fmtVND(item.payment.amount)}`] : []),
        ],
        actions: (
          <>
            <Button title="Đã xử lý" size="sm" variant="secondary" onPress={() => setDialog({ kind: 'bank', transaction: t, accept: false })} />
            <Button title="Ghi nhận cho khoản thu" size="sm" variant="success" icon="checkmark" onPress={() => setDialog({ kind: 'bank', transaction: t, accept: true })} />
          </>
        ),
      })),
      ...transfers.map(({ payment, view }): Row => ({
        key: payment.id,
        view,
        amount: payment.amount,
        code: transferContent(payment.id),
        lines: [
          `Nội dung chuyển khoản: ${transferContent(payment.id)}`,
          `${PAYMENT_TYPE_LABEL[payment.payment_type]} · Báo lúc ${fmtDateTime(payment.reported_at)}`,
        ],
        actions: (
          <>
            <Button title="Chưa thấy tiền" size="sm" variant="secondary" onPress={() => setDialog({ kind: 'transfer', payment, view, found: false })} />
            <Button title="Đã nhận tiền" size="sm" variant="success" icon="checkmark" onPress={() => setDialog({ kind: 'transfer', payment, view, found: true })} />
          </>
        ),
      })),
    ],
    refunds: () =>
      refunds.map(({ payment, view }) => ({
        key: payment.id,
        view,
        amount: payment.refund_due ?? 0,
        lines: [
          `${payment.refund_reason ? REFUND_REASON_LABEL[payment.refund_reason] : 'Hoàn tiền'} · Đã thu ${fmtVND(payment.amount)} (${PAYMENT_METHOD_LABEL[payment.method]})`,
          `Tài khoản nhận: ${payment.refund_account || 'bệnh nhân chưa gửi'}`,
        ],
        actions: <Button title="Hoàn tiền" size="sm" icon="return-down-back-outline" onPress={() => setDialog({ kind: 'refund', payment, view })} />,
      })),
    book: () =>
      book.entries.map(({ key, payment, view, amount, at }) => ({
        key,
        view,
        amount,
        lines: [`${amount < 0 ? 'Hoàn tiền' : PAYMENT_TYPE_LABEL[payment.payment_type]} · ${PAYMENT_METHOD_LABEL[payment.method]} · ${fmtClock(at)}`],
      })),
  };
  const q = searchText(query);
  const rows = rowsOf[tab]().filter(
    (r) => !q || searchText(`${r.view ? `${r.view.patient.full_name} ${r.view.patient.phone} #${r.view.appointment.id}` : ''} ${r.code ?? ''}`).includes(q),
  );

  return (
    <Screen>
      <FlatList
        data={rows}
        keyExtractor={(r) => r.key}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={contentStyle}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
        ListHeaderComponent={
          <View style={styles.header}>
            <PageHeader titleInBar title="Thu ngân" subtitle="Thu tiền tại quầy, kiểm tra chuyển khoản và hoàn tiền" />
            <View style={styles.tabs}>
              <FilterChip label="Cần thu" count={due.length} selected={tab === 'due'} onPress={() => setPicked('due')} />
              <FilterChip label="Chuyển khoản" count={arrived.length + transfers.length} selected={tab === 'transfers'} onPress={() => setPicked('transfers')} />
              <FilterChip label="Cần hoàn" count={refunds.length} selected={tab === 'refunds'} onPress={() => setPicked('refunds')} />
              <FilterChip label="Sổ thu" selected={tab === 'book'} onPress={() => setPicked('book')} />
            </View>
            {tab === 'book' ? (
              <Card style={styles.card}>
                <View style={styles.between}>
                  <Button title="Trước" icon="chevron-back" size="sm" variant="secondary" onPress={() => setDay(addDays(day, -1))} accessibilityLabel="Ngày trước" />
                  <ThemedText type="heading">{day === today ? 'Hôm nay' : fmtDate(day)}</ThemedText>
                  <Button
                    title="Sau"
                    iconRight="chevron-forward"
                    size="sm"
                    variant="secondary"
                    disabled={day >= today}
                    onPress={() => setDay(addDays(day, 1))}
                    accessibilityLabel="Ngày sau"
                  />
                </View>
                <Divider />
                <Total label="Tiền mặt" amount={book.cash} />
                <Total label="Chuyển khoản" amount={book.transfer} />
                {book.other > 0 ? <Total label="Thẻ và ví điện tử" amount={book.other} /> : null}
                {book.refunded > 0 ? <Total label="Đã hoàn" amount={-book.refunded} /> : null}
                <Divider />
                <Total label="Thực thu" amount={book.received - book.refunded} strong />
              </Card>
            ) : null}
            {tab === 'transfers' ? <BankSyncButton /> : null}
            <TextField icon="search-outline" placeholder="Tên, số điện thoại, mã lịch hoặc nội dung CK" value={query} onChangeText={setQuery} autoCorrect={false} />
          </View>
        }
        renderItem={({ item }) => <MoneyRow row={item} />}
        ListEmptyComponent={<EmptyState icon="wallet-outline" {...(q ? { title: 'Không tìm thấy khoản phù hợp' } : EMPTY[tab])} />}
      />
      {dialog?.kind === 'collect' ? <CollectDialog target={dialog.target} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === 'transfer' ? <TransferDialog {...dialog} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === 'bank' && dialog.accept ? <AcceptBankDialog transaction={dialog.transaction} source={data} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === 'bank' && !dialog.accept ? <DismissBankDialog transaction={dialog.transaction} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === 'refund' ? <RefundDialog payment={dialog.payment} view={dialog.view} onClose={() => setDialog(null)} /> : null}
    </Screen>
  );
}

function Total({ label, amount, strong }: { label: string; amount: number; strong?: boolean }) {
  return (
    <View style={styles.between}>
      <ThemedText type={strong ? 'heading' : 'small'} themeColor={strong ? 'text' : 'textSecondary'}>
        {label}
      </ThemedText>
      <ThemedText type={strong ? 'heading' : 'smallBold'} style={styles.tabular}>
        {fmtVND(amount)}
      </ThemedText>
    </View>
  );
}

function MoneyRow({ row: { view, title, tags, amount, lines, actions } }: { row: Row }) {
  const name = view ? view.patient.full_name || 'Chưa cập nhật họ tên' : title;
  return (
    <Card
      style={styles.card}
      onPress={view ? () => router.push({ pathname: '/admin/appointment/[id]', params: { id: view.appointment.id } }) : undefined}
      accessibilityLabel={`${name}, ${fmtVND(amount)}${view ? `, lịch hẹn ${view.appointment.id}` : ''}`}
      footer={actions ? <View style={styles.actions}>{actions}</View> : undefined}>
      {tags?.length ? (
        <View style={styles.tabs}>
          {tags.map((tag) => (
            <Chip key={tag} label={tag} tone="warning" />
          ))}
        </View>
      ) : null}
      <View style={styles.between}>
        <ThemedText type="heading" style={styles.flex}>
          {name}
        </ThemedText>
        <ThemedText type="heading" themeColor={amount < 0 ? 'danger' : 'primary'} style={styles.tabular}>
          {fmtVND(amount)}
        </ThemedText>
      </View>
      {view ? (
        <ThemedText type="small" themeColor="textSecondary">
          Lịch #{view.appointment.id} · {timeLabel(view.slot.start_time)} {fmtDate(view.slot.slot_date)}
          {view.patient.phone ? ` · ${view.patient.phone}` : ''}
        </ThemedText>
      ) : null}
      {lines.map((line) => (
        <ThemedText key={line} type="small">
          {line}
        </ThemedText>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  header: { gap: Spacing.md },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  card: { gap: Spacing.sm },
  flex: { flex: 1 },
  tabular: { fontVariant: ['tabular-nums'] },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: Spacing.sm },
});
