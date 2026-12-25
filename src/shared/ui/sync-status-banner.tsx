import { Pressable, StyleSheet, View } from 'react-native';

import { fmtDateTime } from '@/core/utils/format';
import { useOffline } from '@/shared/offline/offline-context';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

/**
 * Compact cross-platform banner displaying Online/Offline status, last sync timestamp,
 * pending/failed queue counts, manual retry button, and offline notice.
 */
export function SyncStatusBanner({ showOfflineToggle = true }: { showOfflineToggle?: boolean }) {
  const theme = useTheme();
  const { isOnline, simulatedOffline, setSimulatedOffline, syncing, lastSyncedAt, queue, syncNow } = useOffline();

  const pendingCount = queue.filter((q) => q.status === 'pending' || q.status === 'syncing').length;
  const failedCount = queue.filter((q) => q.status === 'failed').length;

  const statusColor = !isOnline ? theme.warning : failedCount > 0 ? theme.danger : theme.success;
  const bgColor = !isOnline ? theme.warningSoft : failedCount > 0 ? theme.dangerSoft : theme.surface;
  const borderColor = !isOnline ? theme.warning : failedCount > 0 ? theme.danger : theme.border;

  return (
    <View style={[styles.container, { backgroundColor: bgColor, borderColor }]}>
      <View style={styles.topRow}>
        <View style={styles.statusGroup}>
          <View style={[styles.dot, { backgroundColor: statusColor }]} />
          <ThemedText type="smallBold">
            {!isOnline ? 'Đang ngoại tuyến (Offline)' : syncing ? 'Đang đồng bộ…' : 'Trực tuyến'}
          </ThemedText>
        </View>
        <View style={styles.actions}>
          {showOfflineToggle ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={simulatedOffline ? 'Bật lại kết nối mạng' : 'Chuyển sang chế độ ngoại tuyến'}
              onPress={() => setSimulatedOffline(!simulatedOffline)}
              hitSlop={6}
              style={[styles.pill, { borderColor: theme.border, backgroundColor: theme.surface }]}>
              <Icon name={simulatedOffline ? 'cloud-offline-outline' : 'wifi-outline'} size={14} color="textSecondary" />
              <ThemedText type="caption" themeColor="textSecondary">
                {simulatedOffline ? 'Bật mạng' : 'Thử Offline'}
              </ThemedText>
            </Pressable>
          ) : null}
          {isOnline ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Đồng bộ lại dữ liệu"
              disabled={syncing}
              onPress={() => void syncNow(true)}
              hitSlop={6}
              style={[styles.pill, { borderColor: theme.primarySoft, backgroundColor: theme.primarySoft }]}>
              <Icon name="refresh-outline" size={14} color="primary" />
              <ThemedText type="caption" themeColor="primary">
                Đồng bộ
              </ThemedText>
            </Pressable>
          ) : null}
        </View>
      </View>

      <View style={styles.metaRow}>
        <ThemedText type="caption" themeColor="textSecondary">
          Cập nhật gần nhất: {lastSyncedAt ? fmtDateTime(lastSyncedAt) : 'Chưa đồng bộ'}
        </ThemedText>
        {pendingCount > 0 ? (
          <ThemedText type="caption" themeColor="warning">
            · {pendingCount} chờ đồng bộ
          </ThemedText>
        ) : null}
        {failedCount > 0 ? (
          <ThemedText type="caption" themeColor="danger">
            · {failedCount} lỗi
          </ThemedText>
        ) : null}
      </View>

      {!isOnline ? (
        <ThemedText type="caption" themeColor="textSecondary">
          Đang hiển thị dữ liệu đã lưu trên thiết bị. Check-in và đặt lịch cần máy chủ xác nhận khi có mạng trở lại.
        </ThemedText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderRadius: Radius.md,
    padding: Spacing.two + 2,
    gap: Spacing.one + 2,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    flexWrap: 'wrap',
  },
  statusGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one + 2,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: Spacing.two,
    paddingVertical: 6,
    borderRadius: Radius.full,
    borderWidth: 1,
    minHeight: 32,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.one,
  },
});
