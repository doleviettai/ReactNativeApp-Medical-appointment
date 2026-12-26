import { CameraView, useCameraPermissions } from 'expo-camera';
import { useIsFocused } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Notice } from '@/shared/ui/feedback';
import { ThemedText } from '@/shared/ui/themed-text';

/** The camera reports a code many times per second; the same one counts again only after leaving the frame. */
const REPEAT_MS = 2500;

/**
 * Camera preview that reports each QR code once. The camera only runs while the screen is in front.
 * `purpose` says what the camera is for; `otherWay` says what to do when it cannot be used.
 */
export function QrScanner({
  paused,
  onCode,
  purpose,
  otherWay,
}: {
  paused: boolean;
  onCode: (code: string) => void;
  purpose: string;
  otherWay: string;
}) {
  const focused = useIsFocused();
  const [permission, request] = useCameraPermissions();
  const [failed, setFailed] = useState(false);
  const last = useRef({ code: '', at: 0 });

  if (!permission) return <ActivityIndicator />;
  if (!permission.granted) {
    const blocked = !permission.canAskAgain;
    return (
      <View style={styles.ask}>
        <Notice tone="info">
          {blocked
            ? `Quyền dùng máy ảnh đang bị tắt. Hãy bật lại trong phần cài đặt, hoặc ${otherWay}.`
            : `Cần quyền dùng máy ảnh để ${purpose}.`}
        </Notice>
        {!blocked ? (
          <Button title="Cho phép dùng máy ảnh" icon="camera-outline" onPress={request} />
        ) : Platform.OS !== 'web' ? (
          <Button title="Mở cài đặt" variant="secondary" onPress={() => Linking.openSettings()} />
        ) : null}
      </View>
    );
  }
  if (failed) return <Notice tone="warning">{`Không mở được máy ảnh. Bạn vẫn có thể ${otherWay}.`}</Notice>;

  function scanned(code: string) {
    const now = Date.now();
    const repeated = last.current.code === code && now - last.current.at < REPEAT_MS;
    last.current = { code, at: now };
    if (!paused && !repeated) onCode(code);
  }

  return (
    <View style={styles.frame}>
      {focused ? (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => scanned(data)}
          onMountError={() => setFailed(true)}
        />
      ) : null}
      <View style={styles.target} />
      <ThemedText type="small" style={styles.hint}>
        Đưa mã QR vào giữa khung hình
      </ThemedText>
    </View>
  );
}

const WHITE = '#FFFFFF'; // On top of the camera picture in both light and dark mode.

const styles = StyleSheet.create({
  ask: { gap: Spacing.md },
  frame: { height: 300, borderRadius: Radius.md, overflow: 'hidden', backgroundColor: '#000000', alignItems: 'center', justifyContent: 'center' },
  target: { width: 200, height: 200, borderRadius: Radius.md, borderWidth: 3, borderColor: WHITE },
  hint: { position: 'absolute', bottom: Spacing.sm, color: WHITE, textShadowColor: '#000000', textShadowRadius: 4 },
});
