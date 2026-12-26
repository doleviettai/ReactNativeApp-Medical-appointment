/** Profile photo of the signed-in account (Supabase Storage bucket "avatars"; kept in memory with demo data). */
import { AppError } from '../errors';
import { isRemote, refreshRemote, remoteClient, toAppError } from './remote';
import { db, delay, emitChange, nowIso, uid } from './store';

const BUCKET = 'avatars';

const toBytes = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

/** Stores a square JPEG as the account's photo and deletes the previous one. */
export async function saveAvatar(userId: string, jpegBase64: string): Promise<void> {
  if (!isRemote()) return setAvatarUrl(userId, `data:image/jpeg;base64,${jpegBase64}`);
  const files = remoteClient().storage.from(BUCKET);
  const path = `${userId}/${uid()}${uid()}.jpg`;
  // A new name for every photo, so phones and browsers never show the old one from their cache.
  const { error } = await files.upload(path, toBytes(jpegBase64), { contentType: 'image/jpeg', cacheControl: '31536000' });
  if (error) throw new AppError(error.name === 'StorageUnknownError' ? 'NETWORK_ERROR' : 'PHOTO_FAILED');
  try {
    await setAvatarUrl(userId, files.getPublicUrl(path).data.publicUrl);
  } catch (err) {
    await files.remove([path]);
    throw err;
  }
}

export const removeAvatar = (userId: string) => setAvatarUrl(userId, '');

async function setAvatarUrl(userId: string, url: string): Promise<void> {
  if (!isRemote()) {
    await delay(300);
    const profile = db.profiles.find((p) => p.id === userId);
    if (!profile) throw new AppError('NOT_FOUND');
    Object.assign(profile, { avatar_url: url, updated_at: nowIso() });
    emitChange();
    return;
  }
  const profiles = () => remoteClient().from('profiles');
  const before = await profiles().select('avatar_url').eq('id', userId).maybeSingle();
  if (before.error) throw toAppError(before.error, before.status);
  const { data, error, status } = await profiles().update({ avatar_url: url || null }).eq('id', userId).select('id');
  if (error) throw toAppError(error, status);
  if (!data.length) throw new AppError('NOT_FOUND');
  // Photos set by the clinic may live elsewhere; only files in this account's folder are ours to delete.
  const oldPath = (before.data?.avatar_url as string | null)?.split(`/${BUCKET}/${userId}/`)[1];
  if (oldPath) await remoteClient().storage.from(BUCKET).remove([`${userId}/${oldPath}`]);
  refreshRemote();
}
