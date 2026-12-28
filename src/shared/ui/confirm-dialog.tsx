import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { ThemedText } from '@/shared/ui/themed-text';

/**
 * Modal confirmation that works on iOS, Android AND web.
 * (`Alert.alert` is a no-op on web, so the web app's `<ConfirmDialog>` is rebuilt on top of `Modal`.)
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
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={() => { if (!loading) onClose(); }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
        <View style={[styles.backdrop, { backgroundColor: theme.overlay }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={loading ? undefined : onClose} accessibilityLabel="Đóng" />
          <View
            style={[styles.sheet, { backgroundColor: theme.surface }]}
            accessibilityViewIsModal
            accessibilityRole="alert">
            <ScrollView
              bounces={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.scrollContent}>
              <ThemedText type="subtitle">{title}</ThemedText>
              {typeof message === 'string' ? (
                <ThemedText themeColor="textSecondary">{message}</ThemedText>
              ) : (
                message
              )}
              {children}
            </ScrollView>
            <View style={styles.actions}>
              <Button title={cancelLabel} variant="secondary" onPress={onClose} disabled={loading} style={styles.flex} />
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
  backdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: Spacing.xxl },
  sheet: { width: '100%', maxWidth: 480, maxHeight: '90%', borderRadius: Radius.md, borderCurve: 'continuous', padding: Spacing.xxl, gap: Spacing.lg },
  scrollContent: { gap: Spacing.lg },
  actions: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.sm },
});
