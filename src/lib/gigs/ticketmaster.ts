import type { City } from "../cities";
import { spacer } from "../pace";
import { artistKey } from "../text";
import { type FoundGig, num } from "./types";

export type TicketmasterEvent = {
  name?: string;
  url?: string;
  dates?: { start?: { localDate?: string }; status?: { code?: string } };
  _embedded?: {
    venues?: {
      name?: string;
      city?: { name?: string };
      country?: { countryCode?: string };
      location?: { latitude?: string; longitude?: string };
    }[];
    attractions?: { name?: string }[];
  };
};

const DAY = 86_400_000;
/** Ticketmaster allows five calls a second and 5,000 a day. */
const paced = spacer(250);
const PAGE = 200;
/** A search never returns more than its first 1,000 events, so the year is read in parts. */
const MAX_PAGES = 5;
const PART_DAYS = 61;

/**
 * Concerts within 20 miles of a city between two dates, for every act billed, from the Ticketmaster Discovery API.
 * It lists shows as far ahead as they're on sale, where JamBase's free plan stops at six months. Needs TICKETMASTER_API_KEY.
 */
export async function ticketmasterCityGigs(city: City, from: string, to: string, f: typeof fetch = fetch): Promise<FoundGig[]> {
  const apiKey = process.env.TICKETMASTER_API_KEY;
  if (!apiKey) return [];
  const out: FoundGig[] = [];
  const end = Date.parse(to);
  for (let start = Date.parse(from); start < end; start += PART_DAYS * DAY) {
    for (let page = 0; page < MAX_PAGES; page++) {
      const url = new URL("https://app.ticketmaster.com/discovery/v2/events.json");
      url.searchParams.set("apikey", apiKey);
      url.searchParams.set("geoPoint", geohash(city.lat, city.lon));
      url.searchParams.set("radius", "20");
      url.searchParams.set("unit", "miles");
      url.searchParams.set("classificationName", "music");
      url.searchParams.set("startDateTime", instant(start));
      url.searchParams.set("endDateTime", instant(Math.min(start + PART_DAYS * DAY, end)));
      url.searchParams.set("sort", "date,asc");
      url.searchParams.set("size", String(PAGE));
      url.searchParams.set("page", String(page));
      if (f === fetch) await paced();
      const res = await f(url);
      // Never the address: it holds the key.
      if (!res.ok) throw new Error(`Ticketmaster ${res.status}`);
      const body = await res.json();
      out.push(...parseTicketmaster(body?._embedded?.events ?? []));
      if (page + 1 >= Number(body?.page?.totalPages ?? 0)) break;
    }
  }
  return out;
}

const instant = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");

/** Every act billed on each event. Cancelled and postponed shows are left out. */
export function parseTicketmaster(events: TicketmasterEvent[]): FoundGig[] {
  const out: FoundGig[] = [];
  for (const e of events) {
    const status = e.dates?.status?.code;
    const v = e._embedded?.venues?.[0];
    const date = e.dates?.start?.localDate;
    if (status === "cancelled" || status === "postponed" || !v?.name || !v.city?.name || !date) continue;
    const acts = (e._embedded?.attractions ?? []).map((a) => a.name?.trim() ?? "").filter(Boolean);
    for (const act of acts) {
      const key = artistKey(act);
      if (!key) continue;
      out.push({
        artistKey: key,
        date,
        venue: v.name,
        city: v.city.name,
        country: v.country?.countryCode ?? "",
        lat: num(v.location?.latitude),
        lon: num(v.location?.longitude),
        lineup: acts.filter((a) => artistKey(a) !== key),
        eventName: e.name?.trim() || null,
        ticketUrl: e.url ?? null,
        soldOut: false,
        source: "ticketmaster",
        artistName: act,
      });
    }
  }
  return out;
}

/** A point as a geohash, which is how Ticketmaster takes one. Seven characters is within about 100 m. */
export function geohash(lat: number, lon: number, length = 7): string {
  const range = { lat: [-90, 90], lon: [-180, 180] };
  let hash = "";
  for (let i = 0, bits = 0; hash.length < length; i++) {
    const [r, v] = i % 2 ? [range.lat, lat] : [range.lon, lon];
    const mid = (r[0] + r[1]) / 2;
    bits = bits * 2 + Number(v >= mid);
    r[v >= mid ? 0 : 1] = mid;
    if (i % 5 === 4) {
      hash += "0123456789bcdefghjkmnpqrstuvwxyz"[bits];
      bits = 0;
    }
  }
  return hash;
}
