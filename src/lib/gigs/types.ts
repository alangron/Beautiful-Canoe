export type FoundGig = {
  artistKey: string;
  date: string; // YYYY-MM-DD
  venue: string;
  city: string;
  country: string;
  lat: number | null;
  lon: number | null;
  lineup: string[];
  ticketUrl: string | null;
  soldOut: boolean;
  source: "bandsintown" | "ticketmaster" | "skiddle";
};

export function gigId(g: Pick<FoundGig, "artistKey" | "date" | "city">): string {
  return `${g.artistKey}|${g.date}|${g.city.trim().toLowerCase()}`;
}

export function num(v: unknown): number | null {
  const n = typeof v === "string" ? Number.parseFloat(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
}
