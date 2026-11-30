import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type Db = ReturnType<typeof makeDb>;

function makeDb(url: string) {
  // prepare: false works with Supabase's connection pooler (port 6543), which serverless hosts need.
  return drizzle(postgres(url, { max: 5, prepare: false, connect_timeout: 10, idle_timeout: 20 }), { schema });
}

let cached: Db | undefined;

/** The app's database. Needs DATABASE_URL (a Postgres connection string). */
export function getDb(): Db {
  if (!cached) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    cached = makeDb(url);
  }
  return cached;
}

export { schema };
