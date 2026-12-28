import { useCallback, useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, View } from 'react-native';

import { useEscapeKey } from '@/shared/platform/escape-key';
import { MinTouchTarget, Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon, type IconName } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

export interface ActionMenuItem {
  id: string;
  label: string;
  icon?: IconName;
  tone?: 'default' | 'danger' | 'primary';
  disabled?: boolean;
  onPress: () => void;
}

/**
 * Cross-platform three-dot overflow menu (`ellipsis-horizontal`) for secondary actions.
 * Keeps card & table toolbars uncluttered while guaranteeing >= 44pt touch targets on iOS, Android and Web.
 */
export function ActionMenu({
  items,
  title = 'Thao tác khác',
  accessibilityLabel = 'Mở menu thao tác',
  compact = false,
}: {
  items: ActionMenuItem[];
  title?: string;
  accessibilityLabel?: string;
  compact?: boolean;
}) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);

  const close = useCallback(() => setOpen(false), []);
  useEscapeKey(open, close);

  if (items.length === 0) return null;

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(true)}
        hitSlop={6}
        style={({ pressed, hovered }) => [
          styles.trigger,
          compact && styles.triggerCompact,
          Platform.OS === 'web' && styles.pointer,
          {
            backgroundColor:
              pressed || (Platform.OS === 'web' && hovered) ? theme.backgroundElement : theme.surface,
            borderColor: theme.border,
          },
        ]}>
        <Icon name="ellipsis-horizontal" size={18} color="text" />
      </Pressable>

      {open ? (
        <Modal visible transparent animationType="fade" onRequestClose={close}>
          <View style={[styles.backdrop, { backgroundColor: theme.overlay }]}>
            <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="Đóng menu" />
            <View
              accessibilityViewIsModal
              style={[styles.sheet, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <View style={[styles.header, { borderBottomColor: theme.borderSubtle }]}>
                <ThemedText type="smallBold" style={styles.flex} numberOfLines={1}>
                  {title}
                </ThemedText>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Đóng menu"
                  onPress={close}
                  hitSlop={10}
                  style={[styles.closeBtn, { backgroundColor: theme.backgroundElement }]}>
                  <Icon name="close" size={16} color="textSecondary" />
                </Pressable>
              </View>
              <View style={styles.list}>
                {items.map((item) => {
                  const colorKey =
                    item.tone === 'danger' ? 'danger' : item.tone === 'primary' ? 'primary' : 'text';
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: !!item.disabled }}
                      disabled={item.disabled}
                      onPress={() => {
                        close();
                        item.onPress();
                      }}
                      style={({ pressed, hovered }) => [
                        styles.row,
                        Platform.OS === 'web' && !item.disabled && styles.pointer,
                        {
                          backgroundColor:
                            pressed || (Platform.OS === 'web' && hovered && !item.disabled)
                              ? item.tone === 'danger'
                                ? theme.dangerSoft
                                : theme.backgroundElement
                              : 'transparent',
                        },
                        item.disabled && styles.disabled,
                      ]}>
                      {item.icon ? <Icon name={item.icon} size={18} color={colorKey} /> : null}
                      <ThemedText type="default" themeColor={colorKey} style={styles.flex}>
                        {item.label}
                      </ThemedText>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  trigger: {
    minWidth: MinTouchTarget,
    minHeight: MinTouchTarget,
    paddingHorizontal: Spacing.sm,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  triggerCompact: {
    minWidth: 38,
    minHeight: 38,
    paddingHorizontal: Spacing.xs,
  },
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.lg,
  },
  sheet: {
    width: '100%',
    maxWidth: 360,
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm + 2,
    borderBottomWidth: 1,
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: {
    padding: Spacing.xs + 2,
    gap: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    minHeight: MinTouchTarget,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.sm,
    borderCurve: 'continuous',
  },
  flex: { flex: 1 },
  disabled: { opacity: 0.45 },
  pointer: { cursor: 'pointer' },
});
