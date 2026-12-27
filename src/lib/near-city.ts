import { sql } from "drizzle-orm";
import { gigs } from "@/db/schema";
import type { City } from "./cities";

/** Gigs in a box around a city: a rough cut in the database, a little wider than the exact distance matchCity applies. */
export const nearCity = (c: City) =>
  sql`(${gigs.lat} between ${c.lat - 0.4} and ${c.lat + 0.4} and ${gigs.lon} between ${c.lon - 0.7} and ${c.lon + 0.7})`;
