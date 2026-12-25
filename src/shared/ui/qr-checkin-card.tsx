import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import type { Appointment, TimeSlot } from '@/core/domain/types';
import { buildQrMatrix, evaluateCheckinQr } from '@/core/offline/sync-engine';
import { fmtDateTime } from '@/core/utils/format';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

/**
 * Displays a server-issued check-in QR code (rendered with pure RN Views for iOS/Android/Web).
 * Automatically marks expired or cancelled QR codes as invalid; never permits offline self-check-in.
 */
export function QrCheckinCard({
  appointment,
  slot,
  isOffline = false,
}: {
  appointment: Appointment;
  slot: TimeSlot;
  isOffline?: boolean;
}) {
  const theme = useTheme();
  const validity = useMemo(() => evaluateCheckinQr(appointment, slot), [appointment, slot]);
  const matrix = useMemo(
    () => (validity.valid ? buildQrMatrix(validity.token, 11) : []),
    [validity],
  );

  if (!validity.valid) {
    const msg =
      validity.reason === 'EXPIRED'
        ? 'Mã QR check-in đã hết hạn.'
        : validity.reason === 'CANCELLED_OR_DONE'
          ? 'Mã QR không còn hiệu lực do lịch khám đã kết thúc hoặc bị hủy.'
          : 'Chưa có mã QR được máy chủ cấp. Kết nối Internet để đồng bộ.';
    return (
      <View style={[styles.invalidBox, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Icon name="qr-code-outline" size={20} color="textTertiary" />
        <ThemedText type="small" themeColor="textSecondary" style={styles.flex}>
          {msg}
        </ThemedText>
      </View>
    );
  }

  return (
    <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
      <View style={styles.qrFrame}>
        {matrix.map((row, rIdx) => (
          <View key={rIdx} style={styles.qrRow}>
            {row.map((cell, cIdx) => (
              <View
                key={cIdx}
                style={[styles.qrCell, { backgroundColor: cell ? '#0F172A' : '#FFFFFF' }]}
              />
            ))}
          </View>
        ))}
      </View>
      <View style={styles.info}>
        <ThemedText type="smallBold">Mã QR Check-in</ThemedText>
        <ThemedText type="caption" themeColor="primary">
          {validity.token}
        </ThemedText>
        {validity.expiresAt ? (
          <ThemedText type="caption" themeColor="textSecondary">
            Hiệu lực đến: {fmtDateTime(validity.expiresAt)}
          </ThemedText>
        ) : null}
        <ThemedText type="caption" themeColor="textTertiary">
          {isOffline
            ? 'Bản lưu offline · Quầy lễ tân sẽ xác thực trên máy chủ.'
            : 'Xuất trình mã này tại quầy tiếp nhận khi đến khám.'}
        </ThemedText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
    padding: Spacing.two + 2,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  qrFrame: {
    padding: 6,
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.sm,
  },
  qrRow: {
    flexDirection: 'row',
  },
  qrCell: {
    width: 6,
    height: 6,
  },
  info: {
    flex: 1,
    gap: 2,
  },
  invalidBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    padding: Spacing.two + 2,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  flex: {
    flex: 1,
  },
});
