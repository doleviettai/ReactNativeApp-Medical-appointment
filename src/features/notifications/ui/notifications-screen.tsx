import { router, type Href } from 'expo-router';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';

import type { AppNotification, NotificationCategory } from '@/core/domain/types';
import { fmtDateTime } from '@/core/utils/format';
import { useMarkNotificationsRead, useNotifications } from '@/features/notifications/hooks/use-notifications';
import { ERROR_MESSAGE } from '@/shared/i18n/vi';
import { useSession } from '@/shared/session/session';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { EmptyState, ErrorState, SkeletonList } from '@/shared/ui/feedback';
import { Icon, type IconName } from '@/shared/ui/icon';
import { Screen } from '@/shared/ui/screen';
import { ThemedText } from '@/shared/ui/themed-text';
import { useToast } from '@/shared/ui/toast';

const ICONS: Partial<Record<NotificationCategory, IconName>> = {
  appointment_booked: 'calendar-outline',
  appointment_confirmed: 'checkmark-circle-outline',
  appointment_cancelled: 'close-circle-outline',
  appointment_rescheduled: 'swap-horizontal-outline',
  reselect_required: 'alert-circle-outline',
  emergency_arrival: 'alert-circle-outline',
  doctor_absence: 'alert-circle-outline',
  prescription: 'medkit-outline',
  medication_reminder: 'medkit-outline',
  follow_up_reminder: 'calendar-outline',
  travel_reminder: 'navigate-outline',
  payment: 'card-outline',
  service_order: 'flask-outline',
};

/** Notification list, the same in the three portals. */
export function NotificationsScreen() {
  const theme = useTheme();
  const toast = useToast();
  const { user } = useSession();
  const { data, loading, error, reload } = useNotifications();
  const markRead = useMarkNotificationsRead();
  const unread = data?.some((n) => !n.read_at) ?? false;

  async function markAll() {
    if (!user) return;
    const result = await markRead.run(user.id);
    if (!result.ok) toast({ tone: 'error', ...ERROR_MESSAGE[result.code] });
  }

  function open(item: AppNotification) {
    if (user && !item.read_at) void markRead.run(user.id, [item.id]);
    const link = item.deep_link;
    if (link.startsWith('/') && !link.startsWith('//')) {
      const portalPrefix = user?.role === 'patient' ? '/client' : user?.role === 'doctor' ? '/doctor' : '/admin';
      if (link === portalPrefix || link.startsWith(`${portalPrefix}/`)) {
        router.push(link as Href);
      }
    }
  }

  return (
    <Screen>
      <FlatList
        data={data ?? []}
        keyExtractor={(n) => n.id}
        contentContainerStyle={styles.list}
        refreshing={loading && !!data}
        onRefresh={reload}
        ListHeaderComponent={
          unread ? (
            <Button title="Đánh dấu đã đọc tất cả" size="sm" variant="secondary" icon="checkmark-done-outline" loading={markRead.busy} onPress={markAll} />
          ) : undefined
        }
        ListEmptyComponent={
          error ? (
            <ErrorState onRetry={reload} description="Không tải được thông báo." />
          ) : loading ? (
            <SkeletonList count={4} height={84} />
          ) : (
            <EmptyState icon="notifications-outline" title="Chưa có thông báo" description="Tin về lịch hẹn và đơn thuốc sẽ hiện ở đây." />
          )
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${item.read_at ? '' : 'Chưa đọc. '}${item.title}. ${item.body}`}
            onPress={() => open(item)}
            style={({ pressed }) => [
              styles.item,
              { backgroundColor: item.read_at ? theme.surface : theme.primarySoft, borderColor: theme.border },
              pressed && styles.pressed,
            ]}>
            <Icon name={ICONS[item.category] ?? 'notifications-outline'} size={24} color="primary" />
            <View style={styles.body}>
              <ThemedText type="smallBold">{item.title}</ThemedText>
              <ThemedText type="small">{item.body}</ThemedText>
              <ThemedText type="caption" themeColor="textSecondary">
                {fmtDateTime(item.created_at)}
              </ThemedText>
            </View>
            {item.read_at ? null : <View style={[styles.dot, { backgroundColor: theme.primary }]} />}
          </Pressable>
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { gap: Spacing.two, padding: Spacing.three },
  item: { flexDirection: 'row', gap: Spacing.three, padding: Spacing.three, borderRadius: Radius.md, borderWidth: 1 },
  pressed: { opacity: 0.8 },
  body: { flex: 1, gap: 2 },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 6 },
});
