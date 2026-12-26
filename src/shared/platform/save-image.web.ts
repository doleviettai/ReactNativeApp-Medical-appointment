import type { SaveImageResult } from './save-image';

interface DownloadHost {
  document?: {
    createElement(tag: string): { href: string; download: string; click(): void };
  };
}

/** Browsers have no photo library: the image goes to the downloads folder. */
export async function savePng(filename: string, bytes: Uint8Array): Promise<SaveImageResult> {
  const { document } = globalThis as unknown as DownloadHost;
  if (!document) return 'failed';
  try {
    const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return 'downloaded';
  } catch {
    return 'failed';
  }
}
