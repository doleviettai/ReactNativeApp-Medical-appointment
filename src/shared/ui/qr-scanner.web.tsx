import { CameraView, scanFromURLAsync, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { useIsFocused } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Button } from '@/shared/ui/button';
import { Notice } from '@/shared/ui/feedback';

/** SDK 58 handles browser barcode detection, including its bundled fallback decoder. */
export function QrScanner({ paused, onCode, purpose, otherWay }: {
  paused: boolean; onCode: (code: string) => void; purpose: string; otherWay: string;
}) {
  const focused = useIsFocused();
  const theme = useTheme();
  const [permission, request] = useCameraPermissions();
  const [failed, setFailed] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [hint, setHint] = useState('');
  const last = useRef({ code: '', at: 0 });
  function report(code: string) {
    const clean = code.trim();
    const now = Date.now();
    if (!clean || paused || !focused || (last.current.code === clean && now - last.current.at < 2500)) return;
    last.current = { code: clean, at: now };
    onCode(clean);
  }
  async function pickImage() {
    if (uploading || paused) return;
    setUploading(true); setHint('');
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
      if (picked.canceled || !picked.assets[0]?.uri) return;
      const results = await scanFromURLAsync(picked.assets[0].uri, ['qr']);
      if (results[0]?.data) report(results[0].data);
      else setHint('Không nhận diện được QR trong ảnh. Hãy chọn ảnh rõ nét, đủ viền trắng.');
    } catch {
      setHint('Không đọc được ảnh QR. Hãy thử lại hoặc nhập mã thủ công.');
    } finally { setUploading(false); }
  }
  return (
    <View style={styles.root}>
      {!permission ? <ActivityIndicator /> : !permission.granted ? (
        <>
          <Notice tone="info">{'Cần quyền máy ảnh để ' + purpose + '. Nếu trình duyệt chặn camera, hãy dùng HTTPS/localhost, cấp quyền camera trong cài đặt trang hoặc ' + otherWay + '.'}</Notice>
          {permission.canAskAgain ? <Button title="Cho phép dùng máy ảnh" icon="camera-outline" onPress={request} /> : null}
        </>
      ) : failed ? (
        <>
          <Notice tone="warning">{'Không mở được máy ảnh. Bạn có thể chọn ảnh QR hoặc ' + otherWay + '.'}</Notice>
          <Button title="Thử lại máy ảnh" variant="secondary" onPress={() => setFailed(false)} />
        </>
      ) : focused ? (
        <View style={[styles.frame, { backgroundColor: theme.surfaceSubtle }]}>
          <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={paused ? undefined : ({ data }) => report(data)} onMountError={() => setFailed(true)} />
          <View pointerEvents="none" style={[styles.target, { borderColor: theme.primary }]} />
        </View>
      ) : null}
      <Button title="Quét từ ảnh QR" icon="image-outline" variant="secondary" loading={uploading} disabled={paused} onPress={() => void pickImage()} />
      {hint ? <Notice tone="warning">{hint}</Notice> : null}
    </View>
  );
}
const styles = StyleSheet.create({
  root: { gap: Spacing.md },
  frame: { height: 300, borderRadius: Radius.md, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  target: { width: 200, height: 200, borderRadius: Radius.md, borderWidth: 3 },
});
