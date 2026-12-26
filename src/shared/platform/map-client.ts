import type { ImageSource } from 'expo-image';

/**
 * OpenStreetMap's servers refuse apps that keep their HTTP library's default name (Android sends
 * `okhttp/…`): map tiles come back as an "Access blocked" picture and address search answers 403.
 * Their policy asks for a distinct, stable name: https://operations.osmfoundation.org/policies/tiles/
 */
const MAP_CLIENT_NAME = 'ClinicMapClient/1.0';

/** Image source of one map tile. */
export function mapTileSource(url: string): ImageSource {
  return {
    uri: url,
    headers: { 'User-Agent': MAP_CLIENT_NAME },
    // Phones that opened the map before the name was sent still hold the "blocked" picture under the URL.
    cacheKey: `${MAP_CLIENT_NAME} ${url}`,
  };
}

/** `fetch` for map services (address search, routing) that says which app is asking. */
export const mapFetch: typeof fetch = (input, init) => {
  const headers = new Headers(init?.headers);
  headers.set('User-Agent', MAP_CLIENT_NAME);
  return fetch(input, { ...init, headers });
};
