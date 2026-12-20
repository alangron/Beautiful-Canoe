/** One track on a poster album. `popularity` is 0-100 relative to the album's most played track; 0 means unknown. */
export type PosterTrack = { title: string; seconds: number; popularity: number; bpm: number };

/** Everything the poster needs about one album. `words` and `vocab` are null until lyrics are counted. */
export type PosterAlbum = {
  title: string;
  artist: string;
  year: number | null;
  /** The cover as a data: URI, so exported SVG and PNG files carry it. */
  cover: string | null;
  tracks: PosterTrack[];
  /** Total words sung across the album, from Genius lyrics. */
  words: number | null;
  /** Unique words across the album, from Genius lyrics. */
  vocab: number | null;
  /** Tracks whose lyrics were found, out of `tracks.length`. */
  lyricsFound: number;
  /** True when a source failed (rather than having no data), so the album is only cached briefly and tried again. */
  partial?: boolean;
  deezerUrl: string | null;
};

export type PosterStyle = "paper" | "ivory" | "night";
