import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { launchImageLibraryAsync } from 'expo-image-picker';

const SIZE = 512;

/**
 * Opens the system photo picker (no permission needed) and returns the chosen photo as a square JPEG in
 * base64, or null when nothing was chosen. Saving it again also drops the place and time stored in the original.
 */
export async function pickSquarePhoto(): Promise<string | null> {
  const picked = await launchImageLibraryAsync({ mediaTypes: 'images', allowsEditing: true, aspect: [1, 1], quality: 1 });
  if (picked.canceled) return null;
  // Render first: only then are width and height those of the upright photo.
  const photo = await ImageManipulator.manipulate(picked.assets[0].uri).renderAsync();
  const side = Math.min(photo.width, photo.height);
  const square = await ImageManipulator.manipulate(photo)
    .crop({ originX: Math.floor((photo.width - side) / 2), originY: Math.floor((photo.height - side) / 2), width: side, height: side })
    .resize({ width: SIZE, height: SIZE })
    .renderAsync();
  const { base64 } = await square.saveAsync({ format: SaveFormat.JPEG, compress: 0.8, base64: true });
  if (!base64) throw new Error('The photo could not be read');
  return base64.replace(/^data:[^,]*,/, '');
}
