import * as Clipboard from 'expo-clipboard';
import { useMemo, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { transferContent } from '@/core/domain/payment-rules';
import type { Payment, PaymentSettings } from '@/core/domain/types';
import { fmtVND } from '@/core/utils/format';
import { qrToPng } from '@/core/utils/png';
import { encodeQr } from '@/core/utils/qr';
import { vietQrPayload } from '@/core/utils/viet-qr';
import { savePng, type SaveImageResult } from '@/shared/platform/save-image';
import { Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Card } from '@/shared/ui/card';
import { Notice } from '@/shared/ui/feedback';
import { Divider } from '@/shared/ui/misc';
import { QrCode, qrCellSize } from '@/shared/ui/qr-code';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast, type ToastInput } from '@/shared/ui/toast';

const SAVE_MESSAGE: Record<SaveImageResult, ToastInput> = {
  saved: { tone: 'success', title: 'Đã lưu ảnh mã QR', description: 'Mở ứng dụng ngân hàng, chọn quét QR rồi chọn ảnh vừa lưu.' },
  downloaded: { tone: 'success', title: 'Đã tải ảnh mã QR', description: 'Ảnh nằm trong thư mục tải xuống.' },
  denied: { tone: 'error', title: 'Chưa có quyền lưu ảnh', description: 'Cho phép lưu ảnh trong Cài đặt, hoặc chép số tài khoản bên dưới.' },
  failed: { tone: 'error', title: 'Không lưu được ảnh', description: 'Bạn có thể chép số tài khoản và nội dung bên dưới.' },
};

/** QR code and account details for one transfer. The demo shows a code that no bank accepts. */
export function TransferPanel({ payment, settings, demo }: { payment: Payment; settings: PaymentSettings; demo: boolean }) {
  const toast = useToast();
  const { width } = useWindowDimensions();
  const [saving, setSaving] = useState(false);
  const content = transferContent(payment.id);
  const cells = useMemo(
    () =>
      encodeQr(
        demo
          ? `DEMO ${content} ${payment.amount}`
          : vietQrPayload({ bankBin: settings.bank_bin, accountNumber: settings.account_number, amount: payment.amount, content }),
      ) ?? [],
    [demo, content, payment.amount, settings.bank_bin, settings.account_number],
  );

  async function copy(label: string, value: string) {
    await Clipboard.setStringAsync(value);
    toast({ tone: 'success', title: `Đã sao chép ${label}` });
  }

  async function save() {
    setSaving(true);
    toast(SAVE_MESSAGE[await savePng(`thanh-toan-${content}.png`, qrToPng(cells))]);
    setSaving(false);
  }

  return (
    <Card style={styles.card}>
      {demo ? (
        <Notice tone="warning" title="Bản dùng thử">
          Mã này không phải mã ngân hàng. Đừng chuyển tiền thật.
        </Notice>
      ) : null}
      <QrCode cells={cells} cellSize={qrCellSize(cells, Math.min(width - 96, 300))} label="Mã QR chuyển khoản" />
      <Button title="Lưu ảnh QR" icon="download-outline" variant="secondary" loading={saving} onPress={save} fullWidth />
      <Divider />
      <Line label="Ngân hàng" value={settings.bank_name} />
      <Line label="Chủ tài khoản" value={settings.account_name} />
      <Line label="Số tài khoản" value={settings.account_number} onCopy={() => copy('số tài khoản', settings.account_number)} />
      <Line label="Số tiền" value={fmtVND(payment.amount)} onCopy={() => copy('số tiền', String(payment.amount))} />
      <Line label="Nội dung" value={content} onCopy={() => copy('nội dung', content)} />
      <ThemedText type="small" themeColor="textSecondary">
        Giữ nguyên nội dung chuyển khoản để phòng khám tìm thấy khoản tiền của bạn.
      </ThemedText>
    </Card>
  );
}

function Line({ label, value, onCopy }: { label: string; value: string; onCopy?: () => void }) {
  return (
    <View style={styles.line}>
      <View style={styles.flex}>
        <ThemedText type="small" themeColor="textSecondary">
          {label}
        </ThemedText>
        <ThemedText type="heading" selectable>
          {value}
        </ThemedText>
      </View>
      {onCopy ? (
        <Button title="Sao chép" icon="copy-outline" size="sm" variant="soft" onPress={onCopy} accessibilityLabel={`Sao chép ${label.toLowerCase()}`} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.md },
  line: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  flex: { flex: 1, gap: 2 },
});
