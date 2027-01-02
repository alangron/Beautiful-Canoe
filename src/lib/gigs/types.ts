export type FoundGig = {
  artistKey: string;
  date: string; // YYYY-MM-DD
  venue: string;
  city: string;
  country: string;
  lat: number | null;
  lon: number | null;
  lineup: string[];
  /** The event's own name, e.g. a festival's. */
  eventName?: string | null;
  ticketUrl: string | null;
  soldOut: boolean;
  source: "bandsintown" | "ticketmaster" | "skiddle" | "jambase";
  /** The act's name as billed, when the artist may be new to us (hometown picks). */
  artistName?: string;
  /** A festival's first day, when this act plays a later one. The act may be saved under that day already. */
  festivalStart?: string;
};

export function gigId(g: Pick<FoundGig, "artistKey" | "date" | "city">): string {
  return `${g.artistKey}|${g.date}|${g.city.trim().toLowerCase()}`;
}

export function num(v: unknown): number | null {
  const n = typeof v === "string" ? Number.parseFloat(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
}
