import { useState } from 'react';
import { StyleSheet, Switch, View } from 'react-native';

import { onlinePaymentOn } from '@/core/domain/payment-rules';
import type { BankAccount, PaymentSettings } from '@/core/domain/types';
import { fmtDateTime } from '@/core/utils/format';
import { useBillingAction, usePaymentSettings } from '@/features/billing/hooks/use-billing';
import { BANKS } from '@/features/billing/model/banks';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { ConfirmDialog } from '@/shared/ui/confirm-dialog';
import { Notice } from '@/shared/ui/feedback';
import { PageHeader } from '@/shared/ui/page-header';
import { Screen, ScreenFallback } from '@/shared/ui/screen';
import { SelectField } from '@/shared/ui/select-field';
import { TextField } from '@/shared/ui/text-field';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

/** Clinic bank account shown to patients in the transfer QR code. */
export default function PaymentSettingsScreen() {
  const { data, error, reload } = usePaymentSettings();
  if (!data) return <ScreenFallback error={error} onRetry={reload} count={1} />;
  // Only the saved account restarts the form: a message from SePay must not erase what is being typed.
  const saved = JSON.stringify([data.bank_bin, data.bank_name, data.account_number, data.account_name]);
  return <SettingsForm key={saved} settings={data} reload={reload} />;
}

function SettingsForm({ settings, reload }: { settings: PaymentSettings; reload: () => void }) {
  const toast = useToast();
  const save = useBillingAction('adminSavePaymentSettings');
  const [bin, setBin] = useState(settings.bank_bin);
  const [account, setAccount] = useState(settings.account_number);
  const [owner, setOwner] = useState(settings.account_name);
  const [touched, setTouched] = useState(false);
  const [closing, setClosing] = useState(false);
  const on = onlinePaymentOn(settings);

  const known = BANKS.some((b) => b.bin === settings.bank_bin);
  const banks = [
    ...(settings.bank_bin && !known ? [{ value: settings.bank_bin, label: settings.bank_name }] : []),
    ...BANKS.map((b) => ({ value: b.bin, label: b.name })),
  ];
  const number = account.replace(/\s/g, '').toUpperCase();
  const errors = {
    bank: bin ? undefined : 'Chọn ngân hàng.',
    account: /^[A-Z0-9]{4,19}$/.test(number) ? undefined : 'Số tài khoản gồm 4 đến 19 chữ số hoặc chữ cái không dấu.',
    owner: owner.trim().length >= 2 ? undefined : 'Nhập tên chủ tài khoản.',
  };

  const moved = bin !== settings.bank_bin || number !== settings.account_number;

  async function store(next: BankAccount, title: string) {
    const result = await save.run(next);
    setClosing(false);
    if (result.ok) toast({ tone: 'success', title });
    else toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
  }

  function submit() {
    setTouched(true);
    if (errors.bank || errors.account || errors.owner) return;
    void store(
      { bank_bin: bin, bank_name: banks.find((b) => b.value === bin)?.label ?? '', account_number: number, account_name: owner.trim() },
      'Đã lưu tài khoản nhận tiền',
    );
  }

  return (
    <Screen scroll narrow>
      <PageHeader titleInBar title="Tài khoản nhận tiền" subtitle="Dùng để tạo mã QR chuyển khoản cho bệnh nhân" />
      <Notice tone={on ? 'success' : 'info'} title={on ? 'Đang nhận chuyển khoản trên ứng dụng' : 'Chưa nhận chuyển khoản trên ứng dụng'}>
        {on
          ? settings.auto_confirm
            ? 'App tự xác nhận khi tiền về. Khoản không khớp nằm ở mục Thu ngân.'
            : 'Kiểm tra sao kê và xác nhận từng khoản ở mục Thu ngân.'
          : 'Bệnh nhân chỉ trả tiền tại quầy cho đến khi có tài khoản nhận tiền.'}
      </Notice>
      <Card style={styles.gap}>
        <SelectField label="Ngân hàng" required searchable value={bin} options={banks} onChange={setBin} error={touched ? errors.bank : undefined} />
        <TextField
          label="Số tài khoản"
          required
          value={account}
          onChangeText={setAccount}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={25}
          error={touched ? errors.account : undefined}
        />
        <TextField
          label="Tên chủ tài khoản"
          required
          placeholder="Ví dụ: PHONG KHAM CLINICCARE"
          value={owner}
          onChangeText={setOwner}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={60}
          error={touched ? errors.owner : undefined}
        />
      </Card>
      <Notice tone="warning" title="Thử trước khi dùng">
        Sau khi lưu, hãy quét mã QR ở màn hình thanh toán bằng ứng dụng ngân hàng và kiểm tra tên chủ tài khoản.
        {on && moved && settings.gateway_last_at ? ' Đổi tài khoản sẽ tắt tự động xác nhận cho đến khi SePay báo về lần nữa.' : ''}
      </Notice>
      <View style={styles.actions}>
        <Button title="Lưu tài khoản" icon="checkmark" size="lg" loading={save.busy && !closing} onPress={submit} fullWidth />
        {on ? <Button title="Ngừng nhận chuyển khoản" variant="ghost" icon="close-circle-outline" onPress={() => setClosing(true)} fullWidth /> : null}
      </View>
      {on ? <AutoConfirmCard settings={settings} reload={reload} /> : null}
      <ConfirmDialog
        open={closing}
        tone="danger"
        title="Ngừng nhận chuyển khoản?"
        message="Bệnh nhân sẽ không trả trước được và chỉ thanh toán tại quầy. Khoản đang chờ kiểm tra vẫn được giữ lại."
        confirmLabel="Ngừng nhận"
        loading={save.busy}
        onClose={() => setClosing(false)}
        onConfirm={() => store({ bank_bin: '', bank_name: '', account_number: '', account_name: '' }, 'Đã ngừng nhận chuyển khoản')}
      />
    </Screen>
  );
}

/** SePay tells the app when money arrives. The switch needs one message from SePay first, so patients never wait for nothing. */
function AutoConfirmCard({ settings, reload }: { settings: PaymentSettings; reload: () => void }) {
  const theme = useTheme();
  const toast = useToast();
  const change = useBillingAction('adminSetAutoConfirm');
  const connected = !!settings.gateway_last_at;

  async function set(on: boolean) {
    const result = await change.run(on);
    if (result.ok) toast({ tone: 'success', title: on ? 'Đã bật tự động xác nhận' : 'Đã tắt tự động xác nhận' });
    else toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
  }

  return (
    <Card style={styles.gap}>
      <View style={styles.row}>
        <View style={styles.flex}>
          <ThemedText type="heading">Tự động xác nhận (SePay)</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            Khi bật, bệnh nhân chỉ cần quét mã và chờ. Khi tắt, bệnh nhân bấm “Tôi đã chuyển khoản” sau khi chuyển.
          </ThemedText>
        </View>
        <Switch
          accessibilityLabel="Tự động xác nhận"
          value={settings.auto_confirm}
          disabled={change.busy || (!connected && !settings.auto_confirm)}
          onValueChange={set}
          trackColor={{ true: theme.success, false: theme.backgroundSelected }}
        />
      </View>
      {connected ? (
        <>
          <ThemedText type="small">Nhận tín hiệu gần nhất lúc {fmtDateTime(settings.gateway_last_at)}</ThemedText>
          {settings.gateway_test ? (
            <Notice tone="warning" title="Đang dùng tiền giả của SePay">
              Giao dịch thử vẫn xác nhận lịch hẹn thật. Trước khi nhận bệnh nhân, hãy xóa khóa thử trong Supabase và nối tài khoản thật.
            </Notice>
          ) : null}
        </>
      ) : (
        <>
          <Notice tone="info" title="Chưa nhận được tín hiệu từ SePay">
            Kết nối SePay với tài khoản này, gửi thử một giao dịch rồi bấm “Kiểm tra lại”. Nếu đã gửi, hãy xem số tài khoản ở trên có giống
            trên SePay không.
          </Notice>
          <Button title="Kiểm tra lại" icon="refresh" variant="secondary" onPress={reload} fullWidth />
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  gap: { gap: Spacing.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  flex: { flex: 1, gap: 2 },
  actions: { gap: Spacing.sm },
});
