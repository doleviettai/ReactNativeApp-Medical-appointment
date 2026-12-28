import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Radius, Spacing } from '@/shared/theme/theme';
import { Button } from '@/shared/ui/button';
import { Notice } from '@/shared/ui/feedback';
import { ThemedText } from '@/shared/ui/themed-text';

const REPEAT_MS = 2500;

interface WebBarcodeResult {
  rawValue?: string;
}

interface WebBarcodeDetector {
  detect(source: unknown): Promise<WebBarcodeResult[]>;
}

interface WebGlobals {
  isSecureContext?: boolean;
  BarcodeDetector?: new (opts?: { formats?: string[] }) => WebBarcodeDetector;
  navigator?: {
    mediaDevices?: {
      getUserMedia(constraints: unknown): Promise<{
        getTracks(): { stop(): void }[];
      }>;
    };
  };
  createImageBitmap?: (blob: Blob) => Promise<unknown>;
}

/**
 * Web QR scanner with real browser QR decoding:
 * 1. Checks HTTPS/secure context (camera requires HTTPS or localhost on Chrome, Safari, Cốc Cốc).
 * 2. Uses native `BarcodeDetector` on live video / uploaded QR image (Chrome, Edge, Cốc Cốc, Android WebView).
 * 3. Provides image upload fallback + clear guidance when camera or BarcodeDetector is unavailable (e.g. Safari desktop).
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
  const [uploading, setUploading] = useState(false);
  const [scanHint, setScanHint] = useState('');
  const last = useRef({ code: '', at: 0 });
  const web = globalThis as unknown as WebGlobals;
  const isSecure = web.isSecureContext !== false;
  const hasBarcodeDetector = typeof web.BarcodeDetector === 'function';

  const onCodeRef = useRef(onCode);
  useEffect(() => {
    onCodeRef.current = onCode;
  }, [onCode]);

  function reportCode(code: string) {
    const clean = code.trim();
    if (!clean) return;
    const now = Date.now();
    const repeated = last.current.code === clean && now - last.current.at < REPEAT_MS;
    last.current = { code: clean, at: now };
    if (!paused && !repeated) onCodeRef.current(clean);
  }

  // On web, expo-camera's CameraView does not fire onBarcodeScanned in most browsers;
  // poll the active video element (if present) using native BarcodeDetector when supported.
  useEffect(() => {
    if (!focused || paused || !permission?.granted || !hasBarcodeDetector) return;
    const Detector = (globalThis as unknown as WebGlobals).BarcodeDetector;
    if (!Detector) return;
    let active = true;
    let detector: WebBarcodeDetector | null = null;
    try {
      detector = new Detector({ formats: ['qr_code'] });
    } catch {
      return;
    }

    const timer = setInterval(async () => {
      if (!active || !detector) return;
      const doc = (globalThis as unknown as { document?: { querySelectorAll(s: string): ArrayLike<{ readyState?: number }> } }).document;
      if (!doc) return;
      const videos = doc.querySelectorAll('video');
      for (let i = 0; i < videos.length; i++) {
        const video = videos[i];
        if (!video || (video.readyState ?? 0) < 2) continue;
        try {
          const found = await detector.detect(video);
          if (found?.[0]?.rawValue) {
            const clean = found[0].rawValue.trim();
            const now = Date.now();
            const repeated = last.current.code === clean && now - last.current.at < REPEAT_MS;
            last.current = { code: clean, at: now };
            if (!repeated) onCodeRef.current(clean);
            return;
          }
        } catch {
          // Ignore transient frame decode errors
        }
      }
    }, 450);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [focused, paused, permission?.granted, hasBarcodeDetector]);

  async function handlePickQrImage() {
    if (uploading) return;
    setUploading(true);
    setScanHint('');
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 1,
      });
      if (picked.canceled || !picked.assets?.[0]?.uri) return;
      if (!web.BarcodeDetector || !web.createImageBitmap) {
        setScanHint('Trình duyệt hiện tại chưa hỗ trợ giải mã ảnh QR trực tiếp. Hãy dùng Chrome/Cốc Cốc mới nhất hoặc dán mã token bên dưới.');
        return;
      }
      const res = await fetch(picked.assets[0].uri);
      const blob = await res.blob();
      const bitmap = await web.createImageBitmap(blob);
      const detector = new web.BarcodeDetector({ formats: ['qr_code'] });
      const codes = await detector.detect(bitmap);
      if (codes?.[0]?.rawValue) {
        reportCode(codes[0].rawValue);
      } else {
        setScanHint('Không nhận diện được mã QR trong ảnh đã chọn. Hãy chọn ảnh rõ nét và đủ viền trắng.');
      }
    } catch {
      setScanHint('Không thể đọc ảnh QR. Hãy thử lại hoặc nhập mã QR thủ công.');
    } finally {
      setUploading(false);
    }
  }

  if (!isSecure) {
    return (
      <View style={styles.ask}>
        <Notice tone="warning">
          {`Trình duyệt yêu cầu kết nối HTTPS (hoặc localhost) để mở máy ảnh quét QR. Bạn vẫn có thể chọn ảnh QR hoặc ${otherWay}.`}
        </Notice>
        <Button
          title="Quét từ ảnh mã QR"
          icon="image-outline"
          variant="secondary"
          loading={uploading}
          onPress={() => void handlePickQrImage()}
        />
        {scanHint ? <Notice tone="info">{scanHint}</Notice> : null}
      </View>
    );
  }

  if (!permission) return <ActivityIndicator />;

  if (!permission.granted) {
    const blocked = !permission.canAskAgain;
    return (
      <View style={styles.ask}>
        <Notice tone="info">
          {blocked
            ? `Quyền dùng máy ảnh đang bị chặn trên trình duyệt. Hãy bật lại quyền Camera trong cài đặt trang web (biểu tượng ổ khóa trên thanh địa chỉ), hoặc ${otherWay}.`
            : `Cần quyền dùng máy ảnh để ${purpose}.`}
        </Notice>
        <View style={styles.row}>
          {!blocked ? (
            <Button title="Cho phép dùng máy ảnh" icon="camera-outline" onPress={request} />
          ) : null}
          <Button
            title="Quét từ ảnh mã QR"
            icon="image-outline"
            variant="secondary"
            loading={uploading}
            onPress={() => void handlePickQrImage()}
          />
        </View>
        {scanHint ? <Notice tone="info">{scanHint}</Notice> : null}
      </View>
    );
  }

  if (failed) {
    return (
      <View style={styles.ask}>
        <Notice tone="warning">{`Không mở được máy ảnh trình duyệt. Bạn vẫn có thể quét từ ảnh QR hoặc ${otherWay}.`}</Notice>
        <View style={styles.row}>
          <Button title="Thử mở lại máy ảnh" variant="secondary" onPress={() => setFailed(false)} />
          <Button
            title="Quét từ ảnh mã QR"
            icon="image-outline"
            variant="secondary"
            loading={uploading}
            onPress={() => void handlePickQrImage()}
          />
        </View>
        {scanHint ? <Notice tone="info">{scanHint}</Notice> : null}
      </View>
    );
  }

  return (
    <View style={styles.ask}>
      <View style={styles.frame}>
        {focused ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => reportCode(data)}
            onMountError={() => setFailed(true)}
          />
        ) : null}
        <View style={styles.target} />
        <ThemedText type="small" style={styles.hint}>
          {hasBarcodeDetector
            ? 'Đưa mã QR vào giữa khung hình'
            : 'Trình duyệt này chưa hỗ trợ quét trực tiếp — hãy dùng nút chọn ảnh hoặc nhập mã'}
        </ThemedText>
      </View>
      <Button
        title="Hoặc chọn ảnh QR có sẵn"
        icon="image-outline"
        size="sm"
        variant="secondary"
        loading={uploading}
        onPress={() => void handlePickQrImage()}
      />
      {scanHint ? <Notice tone="info">{scanHint}</Notice> : null}
    </View>
  );
}

const WHITE = '#FFFFFF';

const styles = StyleSheet.create({
  ask: { gap: Spacing.md },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  frame: {
    height: 300,
    borderRadius: Radius.md,
    overflow: 'hidden',
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  target: { width: 200, height: 200, borderRadius: Radius.md, borderWidth: 3, borderColor: WHITE },
  hint: {
    position: 'absolute',
    bottom: Spacing.sm,
    color: WHITE,
    textAlign: 'center',
    paddingHorizontal: Spacing.sm,
    textShadowColor: '#000000',
    textShadowRadius: 4,
  },
});
