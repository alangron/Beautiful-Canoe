import type { City } from "../cities";
import { artistKey } from "../text";
import { type FoundGig, num } from "./types";

export type JamBaseOffer = {
  url?: string;
  category?: string;
  seller?: { identifier?: string; name?: string };
};

export type JamBaseEvent = {
  name?: string;
  url?: string;
  eventStatus?: string;
  startDate?: string;
  location?: {
    name?: string;
    geo?: { latitude?: number | string; longitude?: number | string };
    address?: { addressLocality?: string; addressCountry?: { identifier?: string } };
  };
  offers?: JamBaseOffer[];
  performer?: { name?: string; "x-isHeadliner"?: boolean }[];
};

const API = "https://api.data.jambase.com/v3/events";

/** Concerts within 20 miles of a city, from the JamBase Data API. Needs JAMBASE_API_KEY. */
export async function jambaseCityEvents(
  city: City,
  from: string,
  to: string,
  f: typeof fetch = fetch,
  maxPages = 25,
): Promise<JamBaseEvent[]> {
  const apiKey = process.env.JAMBASE_API_KEY;
  if (!apiKey) return [];
  const out: JamBaseEvent[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const url = new URL(API);
    url.searchParams.set("geoLatitude", String(city.lat));
    url.searchParams.set("geoLongitude", String(city.lon));
    url.searchParams.set("geoRadiusAmount", "20");
    url.searchParams.set("geoRadiusUnits", "mi");
    url.searchParams.set("eventDateFrom", from);
    url.searchParams.set("eventDateTo", to);
    url.searchParams.set("perPage", "100");
    url.searchParams.set("page", String(page));
    const res = await f(url, { headers: { Authorization: `Bearer ${apiKey}` } });
    if (!res.ok) throw new Error(`JamBase ${res.status}`);
    const body = await res.json().catch(() => null);
    const events: JamBaseEvent[] = Array.isArray(body?.events) ? body.events : [];
    out.push(...events);
    const pages = Number(body?.pagination?.totalPages ?? 0);
    if (!events.length || page >= pages) break;
  }
  return out;
}

/**
 * Sellers to link to, best first. Skiddle comes first because our own affiliate tag is added to it;
 * resale sites (viagogo, Vivid Seats, Gametime and so on) are never used.
 */
const SELLER_ORDER = ["skiddle", "dice", "see-tickets-uk", "ticketmaster-uk", "ticketmaster", "universe", "axs", "ticketweb", "eventbrite"];

export function bestTicketUrl(e: JamBaseEvent): string | null {
  const offers = (e.offers ?? []).filter((o) => o.url && o.category === "ticketingLinkPrimary");
  for (const seller of SELLER_ORDER) {
    const o = offers.find((x) => x.seller?.identifier === seller);
    if (o?.url) return o.url;
  }
  return e.url ?? null;
}

/**
 * Turns city events into gigs for the artists we follow (matched by normalised name).
 * With `allActsUntil`, events up to that date also yield every act, for hometown picks.
 */
export function matchJamBase(events: JamBaseEvent[], followed: Map<string, string>, allActsUntil?: string): FoundGig[] {
  const out: FoundGig[] = [];
  for (const e of events) {
    const date = e.startDate?.slice(0, 10);
    const loc = e.location;
    const town = loc?.address?.addressLocality?.trim();
    if (e.eventStatus === "cancelled" || !date || !loc?.name || !town) continue;
    const acts = (e.performer ?? []).map((p) => p.name?.trim() ?? "").filter(Boolean);
    const everyone = !!allActsUntil && date <= allActsUntil;
    for (const act of acts) {
      const key = artistKey(act);
      if (!key || (!followed.has(key) && !everyone)) continue;
      out.push({
        artistKey: key,
        date,
        venue: loc.name,
        city: town,
        country: loc.address?.addressCountry?.identifier ?? "GB",
        lat: num(loc.geo?.latitude),
        lon: num(loc.geo?.longitude),
        lineup: acts.filter((a) => artistKey(a) !== key),
        eventName: e.name?.trim() || null,
        ticketUrl: bestTicketUrl(e),
        soldOut: false,
        source: "jambase",
        artistName: act,
      });
    }
  }
  return out;
}
