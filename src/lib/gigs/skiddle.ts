import type { City } from "../cities";
import { artistKey } from "../text";
import { type FoundGig, num } from "./types";

export type SkiddleEvent = {
  eventname?: string;
  date?: string;
  link?: string;
  cancelled?: string | number | boolean;
  venue?: { name?: string; town?: string; country?: string; latitude?: string | number; longitude?: string | number };
  artists?: { name?: string }[];
};

/** Live music and festivals within ~20 miles of a city, from the Skiddle API (UK only). Needs SKIDDLE_API_KEY. */
export async function skiddleCityEvents(
  city: City,
  from: string,
  to: string,
  f: typeof fetch = fetch,
  maxPages = 20,
): Promise<SkiddleEvent[]> {
  const apiKey = process.env.SKIDDLE_API_KEY;
  if (!apiKey || city.country !== "GB") return [];
  const search = async (eventcode: string) => {
    const out: SkiddleEvent[] = [];
    for (let page = 0; page < maxPages; page++) {
      const url = new URL("https://www.skiddle.com/api/v1/events/search/");
      url.searchParams.set("api_key", apiKey);
      url.searchParams.set("latitude", String(city.lat));
      url.searchParams.set("longitude", String(city.lon));
      url.searchParams.set("radius", "20");
      url.searchParams.set("eventcode", eventcode);
      url.searchParams.set("minDate", from);
      url.searchParams.set("maxDate", to);
      url.searchParams.set("description", "1");
      url.searchParams.set("order", "date");
      url.searchParams.set("limit", "100");
      url.searchParams.set("offset", String(page * 100));
      const res = await f(url);
      if (!res.ok) throw new Error(`Skiddle ${res.status}`);
      const body = await res.json().catch(() => null);
      const results: SkiddleEvent[] = Array.isArray(body?.results) ? body.results : [];
      out.push(...results);
      const total = Number(body?.totalcount ?? 0);
      // A page can come back short with more to follow, so the total decides where to stop.
      if (!results.length || (total ? (page + 1) * 100 >= total : results.length < 100)) break;
    }
    return out;
  };
  const live = await search("LIVE");
  // The promoter picks one category per event, so an outdoor gig or all-dayer may be filed as a festival.
  return [...live, ...(await search("FEST").catch(() => []))];
}

/** The acts billed on an event: Skiddle's artist list, else the headliner taken from the event name. */
export function billedActs(e: SkiddleEvent): string[] {
  const listed = (e.artists ?? []).map((a) => a.name?.trim() ?? "").filter(Boolean);
  if (listed.length) return listed;
  const name = (e.eventname ?? "").trim();
  if (!name) return [];
  const headliner = name.split(/\s+(?:[-–—:|+]|w\/|with|plus|support|live at|live in)\s+/i)[0];
  return [headliner.replace(/\s+live$/i, "").trim()];
}

/**
 * Turns city events into gigs for the artists we follow (matched by normalised name).
 * With `allActsUntil`, events up to that date also yield every listed act, for hometown picks.
 */
export function matchSkiddle(events: SkiddleEvent[], followed: Map<string, string>, allActsUntil?: string): FoundGig[] {
  const out: FoundGig[] = [];
  for (const e of events) {
    const cancelled = e.cancelled === true || e.cancelled === 1 || e.cancelled === "1";
    if (cancelled || !e.date || !e.venue?.name || !e.venue.town) continue;
    const acts = billedActs(e);
    const listed = new Set((e.artists ?? []).map((a) => artistKey(a.name ?? "")));
    const everyone = !!allActsUntil && e.date.slice(0, 10) <= allActsUntil;
    for (const act of acts) {
      const key = artistKey(act);
      if (!key || (!followed.has(key) && !(everyone && listed.has(key)))) continue;
      out.push({
        artistKey: key,
        date: e.date.slice(0, 10),
        venue: e.venue.name,
        city: e.venue.town,
        country: "GB",
        lat: num(e.venue.latitude),
        lon: num(e.venue.longitude),
        lineup: acts.filter((a) => artistKey(a) !== key),
        eventName: e.eventname?.trim() || null,
        ticketUrl: e.link ?? null,
        soldOut: false,
        source: "skiddle",
        artistName: act,
      });
    }
  }
  return out;
}
