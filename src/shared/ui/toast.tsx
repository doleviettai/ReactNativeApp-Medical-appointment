import { createContext, use, useCallback, useEffect, useState, type ReactNode } from 'react';
import { Animated, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

type Tone = 'success' | 'error' | 'info';
export interface ToastInput {
  tone: Tone;
  title: string;
  description?: string;
}

const ToastContext = createContext<((toast: ToastInput) => void) | null>(null);

/** Replacement for the web app's `useToast()` (overlay.tsx). One toast at a time, auto-hides after 3.5 s. */
export function useToast() {
  const show = use(ToastContext);
  if (!show) throw new Error('useToast must be used inside <ToastProvider>');
  return show;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<(ToastInput & { id: number }) | null>(null);
  const show = useCallback((input: ToastInput) => setToast({ ...input, id: Date.now() }), []);
  const hide = useCallback(() => setToast(null), []);
  return (
    <ToastContext value={show}>
      {children}
      {toast ? <ToastView key={toast.id} toast={toast} onDone={hide} /> : null}
    </ToastContext>
  );
}

function ToastView({ toast, onDone }: { toast: ToastInput; onDone: () => void }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [opacity] = useState(() => new Animated.Value(0));
  const native = Platform.OS !== 'web';

  useEffect(() => {
    Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: native }).start();
    const timer = setTimeout(
      () => Animated.timing(opacity, { toValue: 0, duration: 200, useNativeDriver: native }).start(onDone),
      3500,
    );
    return () => clearTimeout(timer);
  }, [opacity, native, onDone]);

  const color = toast.tone === 'success' ? theme.success : toast.tone === 'error' ? theme.danger : theme.primary;
  const icon = toast.tone === 'success' ? 'checkmark-circle' : toast.tone === 'error' ? 'alert-circle' : 'information-circle';

  return (
    <View pointerEvents="box-none" style={[styles.host, { top: insets.top + Spacing.two }]}>
      <Animated.View style={{ opacity, width: '100%', maxWidth: 480 }}>
        <Pressable
          onPress={onDone}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={[styles.toast, { backgroundColor: theme.surface, borderColor: theme.border, borderLeftColor: color }]}>
          <Icon name={icon} size={22} rawColor={color} />
          <View style={styles.body}>
            <ThemedText type="smallBold">{toast.title}</ThemedText>
            {toast.description ? (
              <ThemedText type="small" themeColor="textSecondary">
                {toast.description}
              </ThemedText>
            ) : null}
          </View>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: Spacing.three, right: Spacing.three, alignItems: 'center', zIndex: 1000 },
  toast: {
    flexDirection: 'row',
    gap: Spacing.two,
    padding: Spacing.three - 2,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderLeftWidth: 4,
    boxShadow: '0 8px 24px rgba(15, 23, 42, 0.16)',
  },
  body: { flex: 1, gap: 2 },
});
