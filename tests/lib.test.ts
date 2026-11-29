import { describe, expect, it } from "vitest";
import { cityByKey, matchCity } from "@/lib/cities";
import { isKidsOrXmas, sectionFor } from "@/lib/genre";
import { parseBandsintown } from "@/lib/gigs/bandsintown";
import { parseTicketmaster } from "@/lib/gigs/ticketmaster";
import { mergeTopArtists } from "@/lib/lastfm";
import { makeMatcher } from "@/lib/news";
import { parseRules, ticketLink } from "@/lib/tickets";
import { artistKey } from "@/lib/text";

describe("artistKey", () => {
  it("ignores case, leading 'the', accents and punctuation", () => {
    expect(artistKey("The War on Drugs")).toBe(artistKey("war on drugs"));
    expect(artistKey("Björk")).toBe("bjork");
    expect(artistKey("King Gizzard & The Lizard Wizard")).toBe("king gizzard and the lizard wizard");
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
  it("skips names shorter than 3 letters", () => {
    expect(match("AB returns")).toEqual([]);
  });
});

describe("sectionFor", () => {
  it("files artists by their top tags", () => {
    expect(sectionFor(["hip-hop", "rap"])).toBe("hiphop");
    expect(sectionFor(["metalcore", "hardcore"])).toBe("heavy");
    expect(sectionFor(["indie rock", "folk"])).toBe("indie");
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
  const rules = parseRules(JSON.stringify([{ host: "ticketmaster.co.uk", template: "https://aff.example/c?u={url}" }]));
  it("wraps matching hosts with the referral template", () => {
    expect(ticketLink("https://www.ticketmaster.co.uk/event/1", rules)).toBe(
      "https://aff.example/c?u=https%3A%2F%2Fwww.ticketmaster.co.uk%2Fevent%2F1",
    );
  });
  it("leaves other links alone and drops resale sites", () => {
    expect(ticketLink("https://www.seetickets.com/x", rules)).toBe("https://www.seetickets.com/x");
    expect(ticketLink("https://www.viagogo.co.uk/x", rules)).toBeNull();
    expect(ticketLink("not a url", rules)).toBeNull();
  });
  it("ignores bad config", () => {
    expect(parseRules("{oops")).toEqual([]);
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

describe("matchCity", () => {
  const cities = [cityByKey("sheffield")!, cityByKey("leeds")!];
  it("matches by distance, or by name without coordinates", () => {
    expect(matchCity({ lat: 53.38, lon: -1.47, city: "Sheffield" }, cities)?.key).toBe("sheffield");
    expect(matchCity({ lat: 51.5, lon: -0.12, city: "London" }, cities)).toBeUndefined();
    expect(matchCity({ lat: null, lon: null, city: "leeds" }, cities)?.key).toBe("leeds");
  });
});
