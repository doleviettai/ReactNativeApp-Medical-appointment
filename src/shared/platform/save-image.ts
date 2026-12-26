import { File, Paths } from 'expo-file-system';
import { Asset, requestPermissionsAsync } from 'expo-media-library';
import { Platform } from 'react-native';

export type SaveImageResult = 'saved' | 'downloaded' | 'denied' | 'failed';

/**
 * Android 11+ lets an app add its own photos without any permission. Asking anyway would request photo
 * location access and report "denied" for something the patient was never asked about.
 */
const NEEDS_PERMISSION = Platform.OS === 'ios' || Number(Platform.Version) < 30;

/** Saves a PNG to the photo library. Asks only for permission to add photos, never to read them. */
export async function savePng(filename: string, bytes: Uint8Array): Promise<SaveImageResult> {
  try {
    if (NEEDS_PERMISSION && !(await requestPermissionsAsync(true, [])).granted) return 'denied';
    const file = new File(Paths.cache, filename);
    await file.write(bytes);
    await Asset.create(file.uri);
    return 'saved';
  } catch {
    return 'failed';
  }
}
