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
  /** Festivals date each act. One whose day isn't settled yet is given the festival's first day. */
  performer?: { name?: string; "x-isHeadliner"?: boolean; "x-performanceDate"?: string }[];
};

const API = "https://api.data.jambase.com/v3/events";

/** How far ahead the free plan shows events. */
export const JAMBASE_DAYS = 182;

/** Most calls one city's search takes, at 100 events each. New York has about 3,000 events in range; the soonest come first. */
export const JAMBASE_MAX_PAGES = 40;

export type JamBaseQuota = { quota: number | null; usedCalls: number; remainingCalls: number | null; periodStart: string; periodEnd: string };

/** This month's use of the JamBase plan. Asking is free. */
export async function jambaseQuota(f: typeof fetch = fetch): Promise<JamBaseQuota> {
  const res = await f("https://api.data.jambase.com/v3/quota", { headers: { Authorization: `Bearer ${process.env.JAMBASE_API_KEY}` } });
  if (!res.ok) throw new Error(`JamBase quota ${res.status}`);
  const q = await res.json();
  if (typeof q?.usedCalls !== "number" || (q.quota !== null && typeof q.remainingCalls !== "number")) throw new Error("JamBase quota: unexpected reply");
  return q;
}

/** Calls always left unspent: JamBase charges for every call over the free quota. */
export const JAMBASE_RESERVE = 30;

/**
 * How many calls a search of one city may use now. The free plan doesn't stop at its 1,000 calls a month, it bills for
 * the rest, so nothing is searched once they're nearly gone. A city's first search may use whatever is left. Repeat
 * searches wait while the month's calls are being used faster than the month is passing, so with many cities each is
 * searched less often than weekly instead of running out halfway through.
 */
export function jambaseAllowance(q: JamBaseQuota, first: boolean, now: Date): number {
  if (q.quota === null) return JAMBASE_MAX_PAGES;
  const left = Math.max(0, Math.min(JAMBASE_MAX_PAGES, (q.remainingCalls ?? 0) - JAMBASE_RESERVE));
  if (first) return left;
  const start = Date.parse(q.periodStart);
  const passed = (now.getTime() - start) / (Date.parse(q.periodEnd) - start);
  return q.usedCalls <= q.quota * passed ? left : 0;
}

/**
 * Concerts within 20 miles of a city, soonest first, from the JamBase Data API. Needs JAMBASE_API_KEY.
 * With `changedSince`, only those added or changed since then, which takes far fewer calls than reading them all again.
 */
export async function jambaseCityEvents(
  city: City,
  from: string,
  to: string,
  f: typeof fetch = fetch,
  maxPages = JAMBASE_MAX_PAGES,
  changedSince?: Date,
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
    if (changedSince) url.searchParams.set("dateModifiedFrom", changedSince.toISOString().replace(/\.\d+Z$/, "Z"));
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
 * Sellers to link to, best first (primary sellers only);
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
    const start = e.startDate?.slice(0, 10);
    const loc = e.location;
    const town = loc?.address?.addressLocality?.trim();
    if (e.eventStatus === "cancelled" || !start || !loc?.name || !town) continue;
    const billed = (e.performer ?? [])
      .map((p) => ({ act: p.name?.trim() ?? "", date: p["x-performanceDate"]?.slice(0, 10) || start }))
      .filter((p) => p.act);
    for (const { act, date } of billed) {
      const everyone = !!allActsUntil && date <= allActsUntil;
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
        lineup: billed.filter((p) => p.date === date && artistKey(p.act) !== key).map((p) => p.act),
        eventName: e.name?.trim() || null,
        ticketUrl: bestTicketUrl(e),
        soldOut: false,
        source: "jambase",
        artistName: act,
        ...(date > start ? { festivalStart: start } : {}),
      });
    }
  }
  return out;
}
