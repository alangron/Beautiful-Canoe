import { describe, expect, it } from "vitest";
import { albumAcclaim, citedUrl, meetsBar, parseAlbumPage, parseScore, plain, templateParams } from "@/lib/acclaim";
import { albumKey } from "@/lib/lastfm";

// Shaped like a real Wikipedia album page (trimmed).
const PAGE = `{{Short description|2007 studio album by LCD Soundsystem}}
{{Infobox album
| name       = Sound of Silver
| type       = studio
| artist     = [[LCD Soundsystem]]
| released   = {{Start date|2007|3|12|df=y}}
| label      = [[DFA Records|DFA]]
}}
'''''Sound of Silver''''' is the second studio album...

==Critical reception==
{{Music ratings
| MC = 86/100<ref>{{cite web |url=https://www.metacritic.com/music/sound-of-silver/lcd-soundsystem |title=Sound of Silver Reviews |website=[[Metacritic]]}}</ref>
| rev1 = [[AllMusic]]
| rev1score = {{Rating|4.5|5}}<ref>{{cite web |url=https://www.allmusic.com/album/x |title=Review}}</ref>
| rev2 = ''[[Pitchfork (website)|Pitchfork]]''
| rev2score = 9.2/10<ref>{{cite web |last=Reviewer |url=https://pitchfork.com/reviews/albums/10019-sound-of-silver/ |title=Sound of Silver}}</ref>
| rev3 = [[Sputnikmusic]]
| rev3score = 3.5/5<ref name="sput" />
| rev4 = ''[[Rolling Stone]]''
| rev4score = {{Rating|3.5|5}}
}}`;

describe("wikitext parsing", () => {
  it("splits params without breaking on pipes inside refs, links and templates", () => {
    const p = templateParams("x| a = [[b|c]] | d = {{e|f}}<ref>{{cite |url=u}}</ref> | g=h");
    expect(p).toEqual({ a: "[[b|c]]", d: "{{e|f}}<ref>{{cite |url=u}}</ref>", g: "h" });
  });
  it("cleans text and finds cited URLs", () => {
    expect(plain("''[[Pitchfork (website)|Pitchfork]]''")).toBe("Pitchfork");
    expect(citedUrl("9/10<ref>{{cite web |url=https://p.com/r |title=t}}</ref>")).toBe("https://p.com/r");
    expect(citedUrl("[https://x.com/r review]")).toBe("https://x.com/r");
  });
  it("reads scores in the common formats", () => {
    expect(parseScore("{{Rating|4.5|5}}")).toEqual({ value: 4.5, outOf: 5 });
    expect(parseScore("86/100<ref>x</ref>")).toEqual({ value: 86, outOf: 100 });
    expect(parseScore("A−")).toBeNull();
  });
});

describe("parseAlbumPage", () => {
  it("keeps only the scores that meet the bar, with review links", () => {
    const a = parseAlbumPage("Sound of Silver", PAGE, "LCD Soundsystem")!;
    expect(a).toMatchObject({ year: 2007, studio: true, acclaimed: true });
    expect(a.wikiUrl).toBe("https://en.wikipedia.org/wiki/Sound_of_Silver");
    expect(a.scores.map((s) => [s.source, s.text, s.url])).toEqual([
      ["Metacritic", "86/100", "https://www.metacritic.com/music/sound-of-silver/lcd-soundsystem"],
      ["Pitchfork", "9.2/10", "https://pitchfork.com/reviews/albums/10019-sound-of-silver/"],
    ]);
  });
  it("rejects a page for a different artist's album of the same name", () => {
    expect(parseAlbumPage("Sound of Silver", PAGE, "Someone Else")).toBeNull();
  });
  it("is not acclaimed when no score meets the bar", () => {
    const meh = PAGE.replace("86/100", "62/100").replace("9.2/10", "6.1/10");
    expect(parseAlbumPage("Sound of Silver", meh, "LCD Soundsystem")!.acclaimed).toBe(false);
  });
  it("applies the bars from the original magazine", () => {
    expect(meetsBar({ source: "Sputnikmusic", value: 4, outOf: 5 })).toBe(true);
    expect(meetsBar({ source: "Pitchfork", value: 7.4, outOf: 10 })).toBe(false);
    expect(meetsBar({ source: "AllMusic", value: 5, outOf: 5 })).toBe(false); // not one of the sources we use
  });
});

describe("albumKey", () => {
  it("merges editions of the same album", () => {
    expect(albumKey("Big Thief", "Capacity (Deluxe Edition)")).toBe(albumKey("Big Thief", "Capacity"));
    expect(albumKey("Big Thief", "Capacity [2023 Remaster]")).toBe("big thief|capacity");
  });
});

describe("finding an album's page", () => {
  const page = (title: string, index: number, artist: string) => ({
    title,
    index,
    revisions: [{ slots: { main: { content: `{{Infobox album\n| type = studio\n| artist = ${artist}\n| released = 2017\n}}\n{{Music ratings\n| MC = 80/100\n}}` } } }],
  });
  const wiki = (pages: unknown[]) => (async () => new Response(JSON.stringify(pages.length ? { query: { pages } } : { batchcomplete: true }))) as typeof fetch;

  it("reads the best match by this artist from one request", async () => {
    const f = wiki([page("Capacity (Big Thief album)", 2, "[[Big Thief]]"), page("Capacity (Someone album)", 1, "Someone"), page("Big Thief", 3, "Big Thief")]);
    expect(await albumAcclaim("Big Thief", "Capacity", f)).toMatchObject({ wikiTitle: "Capacity (Big Thief album)", acclaimed: true, year: 2017 });
    for (const title of ["Capacity (Deluxe Edition)", "Capacity [2019 Remaster]", "Capacity - Remastered Edition"])
      expect(await albumAcclaim("Big Thief", title, f)).toMatchObject({ acclaimed: true });
  });

  it("finds nothing when no page matches", async () => {
    expect(await albumAcclaim("Big Thief", "Capacity", wiki([]))).toBeNull();
    expect(await albumAcclaim("Big Thief", "Capacity", wiki([page("Capacity (Someone album)", 1, "Someone")]))).toBeNull();
  });
});
