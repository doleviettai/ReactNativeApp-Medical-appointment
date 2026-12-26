import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { HOLD_MINUTES } from '@/core/domain/payment-rules';
import type { PayChoice } from '@/core/domain/types';
import { fmtVND } from '@/core/utils/format';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Card } from '@/shared/ui/card';
import { Notice } from '@/shared/ui/feedback';
import { Icon } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

/** Booking, step 3: pay at the clinic (default) or now. Patients who often miss visits must pay a deposit or in full. */
export function PayChoiceCard({
  choices,
  value,
  onChange,
  fee,
  depositAmount,
  depositReason,
}: {
  choices: readonly PayChoice[];
  value: PayChoice | undefined;
  onChange: (choice: PayChoice) => void;
  fee: number;
  depositAmount: number;
  /** Set when a deposit is required. */
  depositReason?: string;
}) {
  const text: Record<PayChoice, { title: string; description: string }> = {
    later: { title: 'Trả tại phòng khám', description: 'Đặt lịch ngay, trả tiền khi đến khám.' },
    full: {
      title: `Trả trước ${fmtVND(fee)}`,
      description: `Chuyển khoản trong ${HOLD_MINUTES} phút. Lịch được xác nhận ngay khi phòng khám nhận được tiền.`,
    },
    deposit: {
      title: `Đặt cọc ${fmtVND(depositAmount)}`,
      description: `Được trừ vào phí khám. Còn ${fmtVND(fee - depositAmount)} trả khi đến khám.`,
    },
  };
  return (
    <Card style={styles.card}>
      <ThemedText type="heading">Cách thanh toán</ThemedText>
      {depositReason !== undefined ? (
        <Notice tone="warning" title="Lịch này cần đặt cọc">
          {depositReason || 'Bạn đã vắng mặt ở một số lịch hẹn trước, nên phòng khám cần đặt cọc để giữ chỗ.'}
        </Notice>
      ) : null}
      {choices.length === 0 ? (
        <Notice tone="danger" title="Chưa đặt được trên ứng dụng">
          Phòng khám chưa mở thanh toán trực tuyến. Vui lòng gọi hoặc đến quầy để đặt lịch.
        </Notice>
      ) : (
        <View accessibilityRole="radiogroup" style={styles.list}>
          {choices.map((choice) => (
            <Choice key={choice} {...text[choice]} selected={choice === value} onPress={() => onChange(choice)} />
          ))}
        </View>
      )}
      {choices.length > 0 && value !== 'later' ? (
        <ThemedText type="small" themeColor="textSecondary">
          Hủy trước 24 giờ được hoàn lại toàn bộ. Hủy muộn hơn hoặc không đến khám thì không được hoàn.
        </ThemedText>
      ) : null}
      <ThemedText type="small" themeColor="textSecondary">
        Nếu cần siêu âm, xét nghiệm hoặc dịch vụ khác, bác sĩ sẽ báo giá trước khi làm.
      </ThemedText>
    </Card>
  );
}

function Choice({ title, description, selected, onPress }: { title: string; description: string; selected: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={title}
      accessibilityHint={description}
      onPress={onPress}
      style={({ pressed }) => [
        styles.choice,
        Platform.OS === 'web' && styles.pointer,
        {
          borderColor: selected ? theme.primary : theme.border,
          backgroundColor: selected ? theme.primarySoft : theme.surface,
          opacity: pressed ? 0.85 : 1,
        },
      ]}>
      <Icon name={selected ? 'radio-button-on' : 'radio-button-off'} size={24} color={selected ? 'primary' : 'textTertiary'} />
      <View style={styles.flex}>
        <ThemedText type="heading">{title}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">
          {description}
        </ThemedText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { gap: Spacing.md },
  list: { gap: Spacing.sm },
  flex: { flex: 1, gap: 2 },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    minHeight: 64,
    padding: Spacing.md,
    borderWidth: 1.5,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
  },
  pointer: { cursor: 'pointer' },
});
