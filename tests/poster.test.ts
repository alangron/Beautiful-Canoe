import { getSongBpm } from "@/lib/getsongbpm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { albumLyricCounts, lyricWords, parseLyrics } from "@/lib/genius";
import { albumColours, contrast, dominantColour, THEMES, wadaPalette } from "@/lib/poster/palette";
import { fixTempos, lookupPosterAlbum, lookupPosterAlbumById, pickAlbum, searchAlbums } from "@/lib/poster/lookup";
import { POSTER_H, renderPoster, timelineScale } from "@/lib/poster/render";
import type { PosterAlbum } from "@/lib/poster/types";

const album = (title: string, year: number, extra: Partial<PosterAlbum> = {}): PosterAlbum => ({
  title,
  artist: "Artist",
  year,
  cover: null,
  tracks: [
    { title: "One", seconds: 200, popularity: 100, bpm: 120 },
    { title: "Two <b>", seconds: 300, popularity: 40, bpm: 90 },
  ],
  words: null,
  vocab: null,
  lyricsFound: 0,
  deezerUrl: null,
  ...extra,
});

describe("wadaPalette", () => {
  it("gives Wada's own colours, then related ones when there are more albums than colours", () => {
    const two = wadaPalette(1, 2);
    expect(two).toHaveLength(2);
    const six = wadaPalette(1, 6);
    expect(six.slice(0, 2)).toEqual(two);
    expect(new Set(six).size).toBe(6);
  });

  it("matches covers with colours that stand out on the background", () => {
    const { colours, id } = albumColours(["#d03030", "#2040a0", "#e0c020"], "paper");
    expect(id).toBeGreaterThan(0);
    expect(colours).toHaveLength(3);
    for (const c of colours) expect(contrast(c, THEMES.paper.bg)).toBeGreaterThan(1.5);
  });

  it("finds a cover's dominant colour", () => {
    const px: number[] = [];
    for (let i = 0; i < 400; i++) px.push(200, 30, 30, 255);
    expect(dominantColour(px)).toBe("#c81e1e");
  });
});

describe("timelineScale", () => {
  it("keeps close releases from filling the page and pads both ends", () => {
    expect(timelineScale(2012, 2015)).toEqual({ y0: 2008, y1: 2018, step: 1 });
    expect(timelineScale(1972, 2015)).toEqual({ y0: 1970, y1: 2020, step: 10 });
    expect(timelineScale(2001, 2013)).toEqual({ y0: 2000, y1: 2014, step: 2 });
  });
});

describe("renderPoster", () => {
  it("draws an A-series SVG with a section per available measure, escaping text", () => {
    const svg = renderPoster([album("First", 2012), album("Second", 2012)], { style: "paper", colours: ["#ff0000", "#0000ff"] });
    expect(svg).toContain(`height="${POSTER_H}"`);
    expect(svg).toContain("Track lengths");
    expect(svg).toContain("Song popularity");
    expect(svg).toContain("Tempo");
    expect(svg).not.toContain("Vocabulary"); // no lyrics yet
    expect(svg).toContain("Two &lt;b&gt;");
    expect(svg).not.toContain("<b>");
    // Two albums from 2012 share one split dot, labelled once.
    expect(svg.match(/>2012</g)).toHaveLength(1);
  });

  it("adds vocabulary and words per minute once lyrics are counted", () => {
    const svg = renderPoster([album("First", 1999, { words: 1000, vocab: 400, lyricsFound: 2 })], { style: "night", colours: ["#ffcc00"] });
    expect(svg).toContain("Vocabulary");
    expect(svg).toContain("Words per minute");
    expect(svg).toContain(">400<");
  });

  it("only embeds covers that are data URIs", () => {
    const svg = renderPoster([album("A", 2000, { cover: "https://evil.example/x.png" })], { style: "paper", colours: ["#123456"] });
    expect(svg).not.toContain("evil.example");
  });
});

describe("lyrics", () => {
  const page = `<html><div data-lyrics-container="true"><div data-exclude-from-selection="true"><span>12 Contributors</span>Song Lyrics</div>[Verse 1]<br/>Don&#x27;t stop, <i>don't</i> stop<br><a href="#">the music</a></div><div class="x">not lyrics</div><div data-lyrics-container="true">[Chorus]<br>Stop &amp; go</div></html>`;

  it("takes only the lyrics blocks, without headings or page furniture", () => {
    expect(parseLyrics(page)).toBe("Don't stop, don't stop\nthe music\nStop & go");
  });

  it("counts words, keeping apostrophes inside them", () => {
    expect(lyricWords("Don't stop, don’t STOP")).toEqual(["don't", "stop", "don't", "stop"]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("scales the word count from the songs found by running time", async () => {
    vi.stubEnv("GENIUS_API_KEY", "t");
    const f = (async (url: string) => {
      if (url.startsWith("https://api.genius.com/search")) {
        const found = decodeURIComponent(url).includes("q=one ");
        return Response.json({
          response: { hits: found ? [{ result: { url: "https://genius.com/one", title: "One", primary_artist: { name: "Artist" } } }] : [] },
        });
      }
      return new Response(`<div data-lyrics-container="true">a b c a</div>`);
    }) as typeof fetch;
    const counts = await albumLyricCounts(
      "Artist",
      [
        { title: "One", seconds: 100 },
        { title: "Two", seconds: 100 },
      ],
      f,
    );
    expect(counts).toMatchObject({ words: 8, vocab: 3, found: 1 });
  });

  it("gives null when no source has lyrics (no Genius token, LRCLIB has none)", async () => {
    vi.stubEnv("GENIUS_API_KEY", "");
    const f = (async (input: string | URL) => {
      expect(String(input)).toContain("lrclib.net");
      return String(input).includes("/search") ? Response.json([]) : new Response("", { status: 404 });
    }) as typeof fetch;
    expect(await albumLyricCounts("A", [{ title: "x", seconds: 1 }], f, "Album")).toBeNull();
  });
});

describe("lyric failures", () => {
  it("counts a source that keeps failing as failed, not as a song without lyrics", async () => {
    vi.stubEnv("GENIUS_API_KEY", "");
    vi.useFakeTimers();
    const f = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    const p = albumLyricCounts("A", [{ title: "x", seconds: 60 }], f, "Album");
    await vi.runAllTimersAsync();
    expect(await p).toMatchObject({ found: 0, failed: 1 });
    vi.useRealTimers();
  });
});

describe("Deezer lookup", () => {
  it("prefers the plain edition by the right artist", () => {
    const hits = [
      { id: 1, title: "Harvest (50th Anniversary Edition)", record_type: "album", nb_tracks: 27, artist: { name: "Neil Young" } },
      { id: 2, title: "Harvest", record_type: "album", nb_tracks: 10, artist: { name: "Neil Young" } },
      { id: 3, title: "Harvest", record_type: "album", nb_tracks: 10, artist: { name: "Someone Else" } },
    ];
    expect(pickAlbum(hits, "neil young", "harvest")?.id).toBe(2);
    expect(pickAlbum(hits, "neil young", "harvest moon")).toBeNull();
  });

  it("halves tempos read at double time", () => {
    expect(fixTempos([120, 118, 240, 0, 122])).toEqual([120, 118, 120, 0, 122]);
  });

  it("builds poster data from Deezer, MusicBrainz and the cover", async () => {
    vi.stubEnv("GENIUS_API_KEY", "");
    const f = (async (input: string | URL) => {
      const url = String(input);
      if (url.includes("/search/album"))
        return Response.json({ data: [{ id: 7, title: "Punk In Drublic", record_type: "album", nb_tracks: 2, artist: { name: "NOFX" } }] });
      if (url.endsWith("/album/7"))
        return Response.json({
          title: "Punk In Drublic",
          artist: { name: "NOFX" },
          release_date: "2008-01-29",
          link: "https://www.deezer.com/album/7",
          cover_big: "https://cdn-images.dzcdn.net/c.jpg",
          tracks: { data: [{ id: 1, title_short: "Linoleum", duration: 130, rank: 800 }, { id: 2, title_short: "Leave It Alone", duration: 124, rank: 400 }] },
        });
      if (url.includes("/track/1")) return Response.json({ bpm: 197 });
      if (url.includes("/track/2")) return Response.json({ bpm: 0 });
      if (url.includes("musicbrainz"))
        return Response.json({ "release-groups": [{ title: "Punk in Drublic", "first-release-date": "1994-07-19", "artist-credit": [{ name: "NOFX" }] }] });
      if (url.includes("dzcdn")) return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } });
      throw new Error(`unexpected ${url}`);
    }) as typeof fetch;
    const a = await lookupPosterAlbum("NOFX", "Punk in Drublic", f);
    expect(a).toMatchObject({ title: "Punk In Drublic", artist: "NOFX", year: 1994, words: null, cover: "data:image/jpeg;base64,AQID" });
    expect(a?.tracks).toEqual([
      { title: "Linoleum", seconds: 130, popularity: 100, bpm: 197 },
      { title: "Leave It Alone", seconds: 124, popularity: 50, bpm: 0 },
    ]);
  });

  it("search returns one hit per album with its cover", async () => {
    const f = (async () =>
      Response.json({
        data: [
          { id: 2, title: "Harvest (Remastered)", record_type: "album", nb_tracks: 10, artist: { name: "Neil Young" }, cover_medium: "https://cdn-images.dzcdn.net/2.jpg" },
          { id: 4, title: "Harvest", record_type: "single", nb_tracks: 1, artist: { name: "Someone" }, cover_medium: "https://cdn-images.dzcdn.net/4.jpg" },
          { id: 1, title: "Harvest", record_type: "album", nb_tracks: 10, artist: { name: "Neil Young" }, cover_medium: "https://cdn-images.dzcdn.net/1.jpg" },
          { id: 2, title: "Harvest (Remastered)", record_type: "album", nb_tracks: 10, artist: { name: "Neil Young" }, cover_medium: "https://cdn-images.dzcdn.net/2.jpg" },
          { id: 3, title: "Harvest Moon", record_type: "album", nb_tracks: 10, artist: { name: "Neil Young" }, cover_medium: "javascript:alert(1)" },
        ],
      })) as unknown as typeof fetch;
    expect(await searchAlbums("harvest", f)).toEqual([
      { id: 1, title: "Harvest", artist: "Neil Young", cover: "https://cdn-images.dzcdn.net/1.jpg", tracks: 10, type: "album" },
      { id: 3, title: "Harvest Moon", artist: "Neil Young", cover: null, tracks: 10, type: "album" },
    ]);
  });

  it("looking up a missing album id gives null", async () => {
    const f = (async () => Response.json({ error: { type: "DataException", message: "no data", code: 800 } })) as unknown as typeof fetch;
    expect(await lookupPosterAlbumById(99, f)).toBeNull();
  });
});

describe("GetSongBPM fallback", () => {
  it("returns the tempo of the matching song, and 0 without a key", async () => {
    const f = (async (input: string | URL) => {
      const url = String(input);
      expect(url).toContain("api_key=k");
      return Response.json({
        search: [
          { title: "Total Football", tempo: "156", artist: { name: "Someone Else" } },
          { title: "Total Football", tempo: "174", artist: { name: "Parquet Courts" } },
        ],
      });
    }) as typeof fetch;
    vi.stubEnv("GETSONGBPM_API_KEY", "");
    expect(await getSongBpm("Parquet Courts", "Total Football", f)).toBe(0);
    vi.stubEnv("GETSONGBPM_API_KEY", "k");
    expect(await getSongBpm("Parquet Courts", "Total Football", f)).toBe(174);
    vi.unstubAllEnvs();
  });
});

describe("estimateTempo", () => {
  const clicks = (bpm: number, sr = 22050, secs = 20) => {
    const x = new Float32Array(sr * secs);
    const every = (60 / bpm) * sr;
    for (let t = 0; t < x.length; t += every) for (let k = 0; k < 400; k++) x[Math.floor(t) + k] = Math.sin(k * 0.6) * Math.exp(-k / 80);
    return x;
  };
  it("finds the pulse of a click track", async () => {
    const { estimateTempo } = await import("../src/lib/preview-tempo");
    for (const bpm of [90, 124, 150]) expect(Math.abs(estimateTempo(clicks(bpm), 22050) - bpm)).toBeLessThanOrEqual(2);
  });
  it("returns 0 for silence", async () => {
    const { estimateTempo } = await import("../src/lib/preview-tempo");
    expect(estimateTempo(new Float32Array(22050 * 20), 22050)).toBe(0);
  });
});
