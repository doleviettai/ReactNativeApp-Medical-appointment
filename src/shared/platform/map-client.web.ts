import type { ImageSource } from 'expo-image';

/** Browsers identify the site by themselves (`Referer`) and do not let a page rename them. */
export function mapTileSource(url: string): ImageSource {
  return { uri: url };
}

export const mapFetch: typeof fetch = (input, init) => fetch(input, init);
