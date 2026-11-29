import { artistKey } from "../text";
import { type FoundGig, num } from "./types";

type BitEvent = {
  datetime: string;
  url?: string;
  lineup?: string[];
  venue?: { name?: string; city?: string; country?: string; latitude?: string; longitude?: string };
  offers?: { type?: string; url?: string; status?: string }[];
};

/**
 * Upcoming events for one artist from Bandsintown. Needs BANDSINTOWN_APP_ID.
 * Check Bandsintown's terms allow this use before launch (see the plan).
 */
export async function bandsintownGigs(name: string, f: typeof fetch = fetch): Promise<FoundGig[]> {
  const appId = process.env.BANDSINTOWN_APP_ID;
  if (!appId) return [];
  const url = `https://rest.bandsintown.com/artists/${encodeURIComponent(name)}/events?app_id=${encodeURIComponent(appId)}&date=upcoming`;
  const res = await f(url);
  if (!res.ok) return [];
  const body = await res.json().catch(() => null);
  if (!Array.isArray(body)) return [];
  return parseBandsintown(name, body);
}

export function parseBandsintown(name: string, events: BitEvent[]): FoundGig[] {
  const key = artistKey(name);
  return events
    .filter((e) => e.datetime && e.venue?.name && e.venue.city)
    .map((e) => {
      const tickets = e.offers?.find((o) => o.type?.toLowerCase() === "tickets");
      return {
        artistKey: key,
        date: e.datetime.slice(0, 10),
        venue: e.venue!.name!,
        city: e.venue!.city!,
        country: e.venue!.country ?? "",
        lat: num(e.venue!.latitude),
        lon: num(e.venue!.longitude),
        lineup: (e.lineup ?? []).filter((n) => artistKey(n) !== key),
        ticketUrl: tickets?.url ?? e.url ?? null,
        soldOut: tickets?.status?.toLowerCase() === "sold out",
        source: "bandsintown" as const,
      };
    });
}
