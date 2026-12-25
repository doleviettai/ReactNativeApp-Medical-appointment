import { Share } from 'react-native';

/** Shares CSV content via native OS share sheet on iOS/Android. */
export async function exportCsvFile(filename: string, csvContent: string): Promise<'shared' | 'downloaded' | 'fallback'> {
  try {
    await Share.share({ title: filename, message: csvContent });
    return 'shared';
  } catch {
    return 'fallback';
  }
}
