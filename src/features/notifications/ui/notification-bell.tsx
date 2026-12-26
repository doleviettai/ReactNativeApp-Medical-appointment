import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { useUnreadCount } from '@/features/notifications/hooks/use-notifications';
import { Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

/** Header button with the number of unread notifications. */
export function NotificationBell({ href }: { href: Href }) {
  const theme = useTheme();
  const unread = useUnreadCount();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={unread ? `Thông báo, ${unread} chưa đọc` : 'Thông báo'}
      onPress={() => router.push(href)}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}>
      <Icon name="notifications-outline" size={24} color="text" />
      {unread ? (
        <View style={[styles.badge, { backgroundColor: theme.danger }]}>
          <ThemedText type="caption" themeColor="onPrimary" style={styles.count}>
            {unread > 9 ? '9+' : unread}
          </ThemedText>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: 48, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: Spacing.two },
  pressed: { opacity: 0.6 },
  badge: { position: 'absolute', top: 2, right: 2, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  count: { fontSize: 11, lineHeight: 14, fontWeight: '700' },
});
