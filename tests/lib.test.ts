import { describe, expect, it, vi } from "vitest";
import { cityByKey, matchCity } from "@/lib/cities";
import { genreFor, isKidsOrXmas, readerSections } from "@/lib/genre";
import { parseBandsintown } from "@/lib/gigs/bandsintown";
import { matchSkiddle } from "@/lib/gigs/skiddle";
import { parseTicketmaster } from "@/lib/gigs/ticketmaster";
import { albumImage, mergeTopArtists } from "@/lib/lastfm";
import { artistReleases, parseReleaseGroups } from "@/lib/musicbrainz";
import { cleanSummary, makeMatcher } from "@/lib/news";
import { ticketLink } from "@/lib/tickets";
import { artistKey } from "@/lib/text";

describe("artistKey", () => {
  it("ignores case, leading 'the', accents and punctuation", () => {
    expect(artistKey("The War on Drugs")).toBe(artistKey("war on drugs"));
    expect(artistKey("Björk")).toBe("bjork");
    expect(artistKey("King Gizzard & The Lizard Wizard")).toBe("king gizzard and the lizard wizard");
  });
  it("keeps names with no Latin letters, so those artists aren't dropped", () => {
    expect(artistKey("米津玄師")).toBe("米津玄師");
    expect(artistKey("아이유 (IU)")).toBe("iu"); // as before
    expect(artistKey("!!!")).toBe("");
  });
});

describe("mergeTopArtists", () => {
  it("weights the last 12 months most and rewards appearing in several lists", () => {
    const merged = mergeTopArtists({
      "12month": [
        { name: "Geese", playcount: 300, rank: 1 },
        { name: "Big Thief", playcount: 200, rank: 2 },
      ],
      overall: [
        { name: "Biffy Clyro", playcount: 900, rank: 1 },
        { name: "Big Thief", playcount: 800, rank: 2 },
      ],
    });
    expect(merged.map((a) => a.name)).toEqual(["Geese", "Big Thief", "Biffy Clyro"]);
  });

  it("keeps artists past the scoring depth as spares, without changing the scores above them", () => {
    const list = Array.from({ length: 200 }, (_, i) => ({ name: `Act ${i + 1}`, playcount: 200 - i, rank: i + 1 }));
    const merged = mergeTopArtists({ "12month": list });
    expect(merged).toHaveLength(200);
    expect(merged.slice(0, 100)).toEqual(mergeTopArtists({ "12month": list.slice(0, 100) }));
    expect(merged[100]).toMatchObject({ name: "Act 101", weight: 0 });
  });
});

describe("makeMatcher", () => {
  const match = makeMatcher([
    { key: "wednesday", name: "Wednesday" },
    { key: "geese", name: "Geese" },
    { key: "jid", name: "JID" },
    { key: "ab", name: "AB" },
  ]);
  it("matches capitalised whole words only", () => {
    expect(match("Wednesday Announce UK Tour")).toEqual(["wednesday"]);
    expect(match("New album out on wednesday")).toEqual([]);
    expect(match("Geeseville festival")).toEqual([]);
    expect(match("JID and Geese share a stage").sort()).toEqual(["geese", "jid"]);
  });
  it("finds a name however the outlet styles it", () => {
    const styled = makeMatcher(
      ["Queens of the Stone Age", "The Smashing Pumpkins", "Nick Cave & the Bad Seeds", "Guns N' Roses", "Beyoncé", "Tyler, The Creator", "MF DOOM", "boygenius", "The National", "CAN", "米津玄師"].map((name) => ({ key: name, name })),
    );
    expect(styled("Queens Of The Stone Age Share New Song")).toEqual(["Queens of the Stone Age"]);
    expect(styled("Smashing Pumpkins Play New Year’s Rockin’ Eve")).toEqual(["The Smashing Pumpkins"]);
    expect(styled("Nick Cave and The Bad Seeds - Full Performance (Live on KEXP)")).toEqual(["Nick Cave & the Bad Seeds"]);
    expect(styled("Guns N’ Roses, Beyonce and Tyler, the Creator to headline").sort()).toEqual(["Beyoncé", "Guns N' Roses", "Tyler, The Creator"]);
    expect(styled("MF Doom and Boygenius covered").sort()).toEqual(["MF DOOM", "boygenius"]);
    expect(styled("米津玄師 announces tour")).toEqual(["米津玄師"]);
    // Ordinary words that are also names.
    expect(styled("A National Tour You Can See")).toEqual([]);
  });
  it("skips names shorter than 3 letters", () => {
    expect(match("AB returns")).toEqual([]);
  });
});

describe("genres from listening", () => {
  it("files artists by their most useful tag, keeping genres outside the usual three", () => {
    expect(genreFor(["hip-hop", "rap"]).title).toBe("Hip-hop");
    expect(genreFor(["seen live", "metalcore"]).title).toBe("Heavy");
    expect(genreFor(["jazz", "spiritual jazz"]).title).toBe("Jazz");
    expect(genreFor(["indie pop", "pop"]).title).toBe("Indie & rock");
    expect(genreFor(["british", "soundtrack"]).title).toBe("Soundtrack");
    expect(genreFor([]).title).toBe("Other");
  });

  it("gives each reader their top genres by listening, the rest under More", () => {
    const g = (title: string) => ({ key: title, title });
    const { sections, keys } = readerSections([
      { genre: g("Jazz"), weight: 3 },
      { genre: g("Hip-hop"), weight: 1 },
      { genre: g("Jazz"), weight: 1 },
      ...["A", "B", "C", "D", "E", "F"].map((t, i) => ({ genre: g(t), weight: 0.5 - i * 0.01 })),
    ]);
    expect(sections.map((s) => s.title)).toEqual(["Jazz news", "Hip-hop news", "A news"]);
    expect(keys.has("B")).toBe(false);
  });
});

describe("isKidsOrXmas", () => {
  it("catches kids' and seasonal acts", () => {
    expect(isKidsOrXmas("HUNTR/X", [])).toBe(true);
    expect(isKidsOrXmas("Some Act", ["children's music"])).toBe(true);
    expect(isKidsOrXmas("Big Thief", ["indie folk"])).toBe(false);
  });
});

describe("ticketLink", () => {
  it("links tickets as the seller gave them, with no affiliate tag", () => {
    expect(ticketLink("https://www.skiddle.com/whats-on/x/")).toBe("https://www.skiddle.com/whats-on/x/");
    expect(ticketLink("https://www.seetickets.com/x")).toBe("https://www.seetickets.com/x");
  });
  it("drops resale sites and bad links", () => {
    expect(ticketLink("https://www.viagogo.co.uk/x")).toBeNull();
    expect(ticketLink("not a url")).toBeNull();
  });
});

describe("gig parsers", () => {
  it("reads Bandsintown events", () => {
    const [g] = parseBandsintown("Big Thief", [
      {
        datetime: "2027-06-04T19:30:00",
        lineup: ["Big Thief", "Lomelda"],
        venue: { name: "Albert Hall", city: "Manchester", country: "United Kingdom", latitude: "53.47", longitude: "-2.25" },
        offers: [{ type: "Tickets", url: "https://tix.example/1", status: "sold out" }],
      },
    ]);
    expect(g).toMatchObject({ artistKey: "big thief", date: "2027-06-04", lat: 53.47, lineup: ["Lomelda"], soldOut: true });
  });
  it("keeps Ticketmaster events only when the artist is billed", () => {
    const venue = { name: "Leadmill", city: { name: "Sheffield" }, country: { countryCode: "GB" } };
    const gigs = parseTicketmaster("Geese", [
      { url: "https://tm/1", dates: { start: { localDate: "2027-03-01" } }, _embedded: { venues: [venue], attractions: [{ name: "Geese" }] } },
      { url: "https://tm/2", dates: { start: { localDate: "2027-03-02" } }, _embedded: { venues: [venue], attractions: [{ name: "Geese Tribute" }] } },
      { url: "https://tm/3", dates: { start: { localDate: "2027-03-03" }, status: { code: "cancelled" } }, _embedded: { venues: [venue], attractions: [{ name: "Geese" }] } },
    ]);
    expect(gigs.map((g) => g.ticketUrl)).toEqual(["https://tm/1"]);
  });
});

describe("Skiddle", () => {
  const followed = new Map([["geese", "Geese"], ["armand hammer", "Armand Hammer"]]);
  const venue = { name: "Leadmill", town: "Sheffield", latitude: "53.37", longitude: "-1.46" };
  it("matches billed artists, or the headliner in the event name", () => {
    const gigs = matchSkiddle(
      [
        { eventname: "Geese", date: "2027-01-01", venue, artists: [{ name: "Geese" }, { name: "Support Act" }] },
        { eventname: "Armand Hammer + guests", date: "2027-01-02", venue },
        { eventname: "Geese tribute night", date: "2027-01-03", venue },
        { eventname: "Geese", date: "2027-01-04", venue, cancelled: "1", artists: [{ name: "Geese" }] },
      ],
      followed,
    );
    expect(gigs.map((g) => [g.artistKey, g.date, g.lineup])).toEqual([
      ["geese", "2027-01-01", ["Support Act"]],
      ["armand hammer", "2027-01-02", []],
    ]);
  });
});

describe("parseReleaseGroups", () => {
  it("keeps exact-dated albums and EPs credited to the artist", () => {
    const groups = [
      { id: "1", title: "New", "primary-type": "Album", "first-release-date": "2027-01-10", "artist-credit": [{ artist: { name: "Geese" } }] },
      { id: "2", title: "Live", "primary-type": "Album", "secondary-types": ["Live"], "first-release-date": "2027-01-10", "artist-credit": [{ artist: { name: "Geese" } }] },
      { id: "3", title: "Vague", "primary-type": "Album", "first-release-date": "2027", "artist-credit": [{ artist: { name: "Geese" } }] },
      { id: "4", title: "Other", "primary-type": "EP", "first-release-date": "2027-01-11", "artist-credit": [{ artist: { name: "Geese Tribute" } }] },
      { id: "5", title: "Single", "primary-type": "Single", "first-release-date": "2027-01-12", "artist-credit": [{ artist: { name: "Geese" } }] },
    ];
    expect(parseReleaseGroups("Geese", groups, "2026-12-01", "2027-03-01").map((r) => r.id)).toEqual(["1"]);
  });
});

describe("matchCity", () => {
  const cities = [cityByKey("sheffield")!, cityByKey("leeds")!];
  it("matches by distance, or by name without coordinates", () => {
    expect(matchCity({ lat: 53.38, lon: -1.47, city: "Sheffield" }, cities)?.key).toBe("sheffield");
    expect(matchCity({ lat: 51.5, lon: -0.12, city: "London" }, cities)).toBeUndefined();
    expect(matchCity({ lat: null, lon: null, city: "leeds" }, cities)?.key).toBe("leeds");
  });
});

describe("feed summaries", () => {
  it("strips tags, entities and feed boilerplate", () => {
    expect(cleanSummary("<p>Geese&#8217;s new album is &amp; loud.</p><p>The post Geese review appeared first on Stereogum.</p>")).toBe(
      "Geese\u2019s new album is & loud.",
    );
  });
  it("drops a summary that only repeats the headline", () => {
    expect(cleanSummary("Geese announce UK tour", "Geese announce UK tour")).toBeNull();
    expect(cleanSummary("   ")).toBeNull();
  });
  it("cuts long text at a word with an ellipsis", () => {
    const out = cleanSummary("word ".repeat(100))!;
    expect(out.length).toBeLessThanOrEqual(241);
    expect(out.endsWith("word\u2026")).toBe(true);
  });
});

describe("MusicBrainz retries", () => {
  it("backs off and retries when MusicBrainz says 503", async () => {
    let calls = 0;
    const f = (async () => {
      calls++;
      return calls === 1
        ? new Response("slow down", { status: 503, headers: { "retry-after": "0.01" } })
        : Response.json({ "release-groups": [] });
    }) as unknown as typeof fetch;
    expect(await artistReleases(["Geese"], "2026-12-01", "2027-01-31", f, async () => {})).toEqual([]);
    expect(calls).toBe(2);
  });

  it("asks about many artists in one search, and splits them when there are too many results", async () => {
    const group = (name: string) => ({ id: `rg-${name}`, title: `${name} LP`, "primary-type": "Album", "first-release-date": "2027-01-10", "artist-credit": [{ artist: { id: `mb-${name}`, name } }] });
    const queries: string[] = [];
    let tooMany = false;
    const f = (async (url: string) => {
      const q = new URL(url).searchParams.get("query")!;
      queries.push(q);
      const named = ["Geese", "Low", "Low Roar"].filter((n) => q.includes(`"${n}"`) || n === "Low Roar");
      return Response.json({ count: tooMany && q.includes(" OR \"") ? 150 : named.length, "release-groups": named.map(group) });
    }) as unknown as typeof fetch;
    const ask = () => artistReleases(["Geese", "Low"], "2026-12-01", "2027-01-31", f, async () => {});
    const titles = ["Geese LP", "Low LP"]; // not Low Roar's, though the search matches it
    expect((await ask()).map((r) => r.title)).toEqual(titles);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain('artist:("Geese" OR "Low")');
    tooMany = true;
    expect((await ask()).map((r) => r.title)).toEqual(titles);
    expect(queries).toHaveLength(4);
  });

  it("does not take an unreadable reply for no releases", async () => {
    const f = (async () => new Response("<html>")) as unknown as typeof fetch;
    await expect(artistReleases(["Geese"], "2026-12-01", "2027-01-31", f, async () => {})).rejects.toThrow("unreadable");
  });
});

import { bestTicketUrl, matchJamBase } from "@/lib/gigs/jambase";

describe("matchJamBase", () => {
  const loc = { name: "Foundry", geo: { latitude: 53.38, longitude: -1.48 }, address: { addressLocality: "Sheffield", addressCountry: { identifier: "GB" } } };
  it("skips cancelled shows, matches followed acts, and adds everyone for hometown picks", () => {
    const events = [
      { startDate: "2027-01-29T19:00:00", eventStatus: "cancelled", location: loc, performer: [{ name: "Geese" }] },
      { startDate: "2027-01-30T19:00:00", eventStatus: "scheduled", location: loc, performer: [{ name: "Geese" }, { name: "Modern Woman" }] },
    ];
    const followed = new Map([["geese", "Geese"]]);
    expect(matchJamBase(events, followed).map((g) => g.artistKey)).toEqual(["geese"]);
    const all = matchJamBase(events, followed, "2027-02-01");
    expect(all).toHaveLength(2);
    expect(all[1].artistName).toBe("Modern Woman");
  });
  it("never links to resale sites", () => {
    expect(bestTicketUrl({ url: "https://www.jambase.com/show/x", offers: [{ url: "https://viagogo/x", category: "ticketingLinkPrimary", seller: { identifier: "viagogo" } }] })).toBe("https://www.jambase.com/show/x");
  });
});

import { notAnAlbum } from "@/lib/issue";

describe("notAnAlbum", () => {
  it("skips compilations, live albums and soundtracks but keeps real albums", () => {
    expect(notAnAlbum("Greatest Hits ’88 - ’16")).toBe(true);
    expect(notAnAlbum("Live at the Barbican")).toBe(true);
    expect(notAnAlbum("The BBC Sessions")).toBe(true);
    expect(notAnAlbum("Live the Storm")).toBe(false);
    expect(notAnAlbum("Moondance")).toBe(false);
    expect(notAnAlbum("Late Developers")).toBe(false);
  });
});

import { mergeSameStory } from "@/lib/issue";
import { feedImage } from "@/lib/news";
import { releaseCover } from "@/lib/cover-art";
import { deezerAlbum } from "@/lib/deezer";

describe("mergeSameStory", () => {
  const h = (title: string, source: string, day: number, summary: string | null = null) => ({
    artistKeys: ["converge"], artists: ["Converge"], title, url: `https://${source}/${day}`, source, date: new Date(Date.UTC(2026, 11, day)), summary,
  });
  it("merges the same story from two outlets and keeps different stories apart", () => {
    const out = mergeSameStory([
      h("Watch: Converge Rejoined By Numerous Ex-Members During Their 'Jane Doe' Set At Last Weekend's 'Saddest Day'", "ThePRP", 14),
      h("Converge Reunite With Former Members At Saddest Day 2026", "Stereogum", 14, "A summary"),
      h("Converge's Saddest Day Fest Wasn't Sad At All", "Stereogum", 16),
    ]);
    expect(out).toHaveLength(2);
    const merged = out.find((x) => x.also?.length)!;
    expect(merged.source).toBe("Stereogum"); // the one with a summary
    expect(merged.also).toEqual([{ source: "ThePRP", url: "https://ThePRP/14" }]);
  });
  it("merges near-identical headlines", () => {
    const a = { ...h("Modest Mouse's Isaac Brock Announces 2027 Solo Tour With Kevin Morby", "JamBase", 15), artistKeys: ["modest mouse"] };
    const b = { ...h("Modest Mouse's Isaac Brock Announces Solo Tour With Kevin Morby", "Pitchfork", 15), artistKeys: ["modest mouse"] };
    expect(mergeSameStory([a, b])).toHaveLength(1);
  });
});

describe("feedImage", () => {
  it("prefers the widest media image, then enclosures, then the first img", () => {
    expect(feedImage({ mediaContent: [{ $: { url: "https://x/s.jpg", width: "300" } }, { $: { url: "https://x/l.jpg", width: "1200" } }] })).toBe("https://x/l.jpg");
    expect(feedImage({ enclosure: { url: "https://x/e.jpg", type: "image/jpeg" } })).toBe("https://x/e.jpg");
    expect(feedImage({ contentEncoded: '<p><img src="https://x/c.jpg?a=1&amp;b=2"></p>' })).toBe("https://x/c.jpg?a=1&b=2");
    expect(feedImage({ enclosure: { url: "https://x/a.mp3", type: "audio/mpeg" } })).toBeNull();
    expect(feedImage({ contentEncoded: '<img src="http://insecure/x.jpg">' })).toBeNull();
    const pixel = '<img src="https://media.npr.org/include/images/tracking/npr-rss-pixel.png?story=1">';
    expect(feedImage({ contentEncoded: pixel })).toBeNull();
    expect(feedImage({ contentEncoded: `${pixel}<img src="https://x/c.jpg">` })).toBe("https://x/c.jpg");
  });
});

describe("albumImage", () => {
  it("gives Last.fm's picture, but not its blank star or a missing album", async () => {
    vi.stubEnv("LASTFM_API_KEY", "k");
    const f = (body: unknown) => (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;
    const album = (url: string) => ({ album: { image: [{ size: "small", "#text": "https://x/s.jpg" }, { size: "extralarge", "#text": url }] } });
    expect(await albumImage("Ben UFO", "Fabriclive 67", f(album("https://x/300.jpg")))).toBe("https://x/300.jpg");
    expect(await albumImage("Ben UFO", "Fabriclive 67", f(album("https://x/2a96cbd8b46e442fc41c2b86b821562f.png")))).toBeNull();
    expect(await albumImage("Ben UFO", "Fabriclive 67", f(album("")))).toBeNull();
    expect(await albumImage("Nobody", "Nothing", f({ error: 6, message: "Album not found" }))).toBeNull();
    vi.unstubAllEnvs();
  });
});

describe("releaseCover", () => {
  it("gives the cover's address only when the archive has one", async () => {
    const f = (status: number) => (async () => new Response(null, { status })) as unknown as typeof fetch;
    expect(await releaseCover("rg1", f(307))).toBe("https://coverartarchive.org/release-group/rg1/front-250");
    expect(await releaseCover("rg1", f(404))).toBeNull();
    await expect(releaseCover("rg1", f(503))).rejects.toThrow("503");
  });
});

describe("deezerAlbum", () => {
  it("only accepts a hit whose artist and title match", async () => {
    const body = { data: [
      { title: "Johnny's Dreamworld (Tribute)", link: "https://www.deezer.com/album/1", cover_medium: "https://c/1.jpg", artist: { name: "Someone Else" } },
      { title: "Johnny’s Dreamworld", link: "https://www.deezer.com/album/2", cover_medium: "https://c/2.jpg", artist: { name: "Modern Woman" } },
    ] };
    const f = (async () => new Response(JSON.stringify(body))) as unknown as typeof fetch;
    expect(await deezerAlbum("Modern Woman", "Johnny's Dreamworld", f)).toEqual({ coverUrl: "https://c/2.jpg", deezerUrl: "https://www.deezer.com/album/2" });
    expect(await deezerAlbum("Modern Woman", "Other Album", f)).toEqual({ coverUrl: null, deezerUrl: null });
  });

  it("finds the cover of an album that isn't out yet, when Deezer only gives the picture's id", async () => {
    const hit = { title: "Next One", link: "https://www.deezer.com/album/3", cover_medium: null, artist: { name: "Geese" } };
    const f = (md5_image: string) => (async () => new Response(JSON.stringify({ data: [{ ...hit, md5_image }] }))) as unknown as typeof fetch;
    const id = "1cbb00435a17954b16fb3528fec7ec66";
    expect((await deezerAlbum("Geese", "Next One", f(id))).coverUrl).toBe(`https://cdn-images.dzcdn.net/images/cover/${id}/250x250-000000-80-0-0.jpg`);
    expect((await deezerAlbum("Geese", "Next One", f(""))).coverUrl).toBeNull();
  });

  it("finds albums Deezer's field search misses, and titles written a little differently", async () => {
    const list = (artist: string, title: string) => [{ title, link: "https://www.deezer.com/album/5", cover_medium: "https://c/5.jpg", artist: { name: artist } }];
    const only = (data: unknown[]) =>
      (async (url: string) => new Response(JSON.stringify({ data: String(url).includes(encodeURIComponent('album:"')) ? [] : data }))) as unknown as typeof fetch;
    const found = { coverUrl: "https://c/5.jpg", deezerUrl: "https://www.deezer.com/album/5" };
    expect(await deezerAlbum("Chuck Ragan", "Gold Country", only(list("Chuck Ragan", "Gold Country")))).toEqual(found);
    expect(await deezerAlbum("Little Simz", "Drop 7 EP", only(list("Little Simz", "Drop 7")))).toEqual(found);
    expect(await deezerAlbum("Scallops Hotel", "nose of (y)\u200bour face", only(list("Scallops Hotel", "Nose Of Your Face")))).toEqual(found);
    expect((await deezerAlbum("Little Simz", "Drop 7 EP", only(list("Little Simz", "Drop 6")))).coverUrl).toBeNull();
    expect((await deezerAlbum("Chuck Ragan", "Gold Country", only(list("Someone Else", "Gold Country")))).coverUrl).toBeNull();
  });

  it("gives an act's photo when no album is asked for, but not Deezer's blank one", async () => {
    const f = (picture_medium: string) =>
      (async () => new Response(JSON.stringify({ data: [{ name: "The Orb", link: "https://www.deezer.com/artist/7", picture_medium }] }))) as unknown as typeof fetch;
    expect(await deezerAlbum("The Orb", "", f("https://cdn/images/artist/ab/250x250.jpg"))).toEqual({ coverUrl: "https://cdn/images/artist/ab/250x250.jpg", deezerUrl: "https://www.deezer.com/artist/7" });
    expect((await deezerAlbum("The Orb", "", f("https://cdn/images/artist//250x250.jpg"))).coverUrl).toBeNull();
  });

  it("falls back to the artist's own page when the album isn't on Deezer", async () => {
    const artists = { data: [
      { name: "Fat Dog", link: "https://www.deezer.com/artist/2", nb_fan: 900 },
      { name: "Fat Dog", link: "https://www.deezer.com/artist/3", nb_fan: 4 },
      { name: "Kneecap", link: "https://www.deezer.com/artist/1", nb_fan: 5000 },
    ] };
    const f = (async (url: string) =>
      new Response(JSON.stringify(String(url).includes("/search/artist") ? artists : { data: [] }))) as unknown as typeof fetch;
    expect(await deezerAlbum("Fat Dog", "Woof.", f)).toEqual({ coverUrl: null, deezerUrl: "https://www.deezer.com/artist/2" });
    expect(await deezerAlbum("Fat Dog", "", f)).toEqual({ coverUrl: null, deezerUrl: "https://www.deezer.com/artist/2" });
    expect(await deezerAlbum("Nobody", "Nothing", f)).toEqual({ coverUrl: null, deezerUrl: null });
  });
});

describe("mergeSameStory short headlines", () => {
  it("merges a short headline into a longer one about the same thing", () => {
    const mk = (title: string, source: string) => ({ artistKeys: ["jid"], artists: ["JID"], title, url: `https://${source}`, source, date: new Date("2026-12-16"), summary: null });
    expect(mergeSameStory([mk("JID shares new single", "HipHopDX"), mk("JID Shares New Single With Child-Directed Video", "Pitchfork")])).toHaveLength(1);
  });
});
