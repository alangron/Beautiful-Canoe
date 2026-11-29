import { artistKey } from "../text";
import { type FoundGig, num } from "./types";

type TmEvent = {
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

/** Upcoming music events for one artist from the Ticketmaster Discovery API. Needs TICKETMASTER_API_KEY. */
export async function ticketmasterGigs(name: string, f: typeof fetch = fetch): Promise<FoundGig[]> {
  const apiKey = process.env.TICKETMASTER_API_KEY;
  if (!apiKey) return [];
  const url = new URL("https://app.ticketmaster.com/discovery/v2/events.json");
  url.searchParams.set("apikey", apiKey);
  url.searchParams.set("keyword", name);
  url.searchParams.set("classificationName", "music");
  url.searchParams.set("sort", "date,asc");
  url.searchParams.set("size", "100");
  const res = await f(url);
  if (!res.ok) return [];
  const body = await res.json().catch(() => null);
  return parseTicketmaster(name, body?._embedded?.events ?? []);
}

/** Keeps only events where the artist is a named act (keyword search also returns tribute acts etc.). */
export function parseTicketmaster(name: string, events: TmEvent[]): FoundGig[] {
  const key = artistKey(name);
  const out: FoundGig[] = [];
  for (const e of events) {
    const acts = (e._embedded?.attractions ?? []).map((a) => a.name ?? "");
    if (!acts.some((a) => artistKey(a) === key)) continue;
    const status = e.dates?.status?.code;
    if (status === "cancelled" || status === "postponed") continue;
    const v = e._embedded?.venues?.[0];
    const date = e.dates?.start?.localDate;
    if (!v?.name || !v.city?.name || !date) continue;
    out.push({
      artistKey: key,
      date,
      venue: v.name,
      city: v.city.name,
      country: v.country?.countryCode ?? "",
      lat: num(v.location?.latitude),
      lon: num(v.location?.longitude),
      lineup: acts.filter((a) => artistKey(a) !== key),
      ticketUrl: e.url ?? null,
      soldOut: false,
      source: "ticketmaster",
    });
  }
  return out;
}
