import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { initials } from '@/core/utils/format';
import { useTheme } from '@/shared/theme/use-theme';
import { ThemedText } from '@/shared/ui/themed-text';

/** Photo of a person, or their initials when there is no photo or it cannot be loaded. */
export function Avatar({ name, url, size = 48 }: { name: string; url?: string | null; size?: number }) {
  const theme = useTheme();
  const [failedUrl, setFailedUrl] = useState<string>();
  const box = { width: size, height: size, borderRadius: size / 2 };
  if (url && url !== failedUrl) {
    return (
      <Image
        source={{ uri: url }}
        style={box}
        accessibilityLabel={`Ảnh đại diện của ${name}`}
        contentFit="cover"
        onError={() => setFailedUrl(url)}
      />
    );
  }
  return (
    <View style={[styles.fallback, box, { backgroundColor: theme.primarySoft }]} accessibilityLabel={name}>
      <ThemedText themeColor="primary" style={{ fontSize: size * 0.36, fontWeight: '700' }}>
        {initials(name)}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  fallback: { alignItems: 'center', justifyContent: 'center' },
});
