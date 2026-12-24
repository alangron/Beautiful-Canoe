/** The Deezer album id in a deezer.com album link, or null. */
export function deezerIdOf(url: string | null): number | null {
  const m = url?.match(/deezer\.com\/(?:[a-z]{2}\/)?album\/(\d+)/);
  return m ? Number(m[1]) : null;
}
