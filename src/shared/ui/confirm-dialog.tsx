import { useCallback, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { useEscapeKey } from '@/shared/platform/escape-key';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Icon } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

/**
 * Modal confirmation that works on iOS, Android AND web.
 * Unmounts cleanly when `open` is false so overlays never persist after closing,
 * and supports Escape key dismissal on web.
 */
export function ConfirmDialog({
  open,
  title,
  message,
  children,
  confirmLabel = 'Xác nhận',
  cancelLabel = 'Quay lại',
  tone = 'primary',
  loading,
  confirmDisabled,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  message?: ReactNode;
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger' | 'success';
  loading?: boolean;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const theme = useTheme();
  const safeClose = useCallback(() => {
    if (!loading) onClose();
  }, [loading, onClose]);

  useEscapeKey(open, safeClose);

  if (!open) return null;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={safeClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
        <View style={[styles.backdrop, { backgroundColor: theme.overlay }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={safeClose} accessibilityLabel="Đóng" />
          <View
            style={[styles.sheet, { backgroundColor: theme.surface }]}
            accessibilityViewIsModal
            accessibilityRole="alert">
            <View style={styles.header}>
              <ThemedText type="subtitle" style={styles.flex}>
                {title}
              </ThemedText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Đóng hộp thoại"
                disabled={loading}
                onPress={safeClose}
                hitSlop={10}
                style={[styles.closeBtn, { backgroundColor: theme.backgroundElement }]}>
                <Icon name="close" size={18} color="textSecondary" />
              </Pressable>
            </View>
            <ScrollView
              bounces={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.scrollContent}>
              {typeof message === 'string' ? (
                <ThemedText themeColor="textSecondary">{message}</ThemedText>
              ) : (
                message
              )}
              {children}
            </ScrollView>
            <View style={styles.actions}>
              <Button title={cancelLabel} variant="secondary" onPress={safeClose} disabled={loading} style={styles.flex} />
              <Button
                title={confirmLabel}
                variant={tone}
                onPress={onConfirm}
                loading={loading}
                disabled={confirmDisabled}
                style={styles.flex}
              />
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: Spacing.lg },
  sheet: {
    width: '100%',
    maxWidth: 480,
    maxHeight: '90%',
    borderRadius: Radius.md,
    borderCurve: 'continuous',
    padding: Spacing.xl,
    gap: Spacing.md,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: { gap: Spacing.md },
  actions: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.xs },
});
