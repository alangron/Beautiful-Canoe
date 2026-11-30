import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { getDb } from "@/db";

/** Reports whether the app can reach its database. Shows no secrets: only which env vars are set and the error code. */
export async function GET() {
  await connection();
  const env = {
    DATABASE_URL: Boolean(process.env.DATABASE_URL),
    LASTFM_API_KEY: Boolean(process.env.LASTFM_API_KEY),
    CRON_SECRET: Boolean(process.env.CRON_SECRET),
  };
  let port: string | null = null;
  try {
    port = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL).port || "5432" : null;
  } catch {
    port = "unparseable";
  }
  try {
    const started = Date.now();
    await getDb().execute(sql`select 1`);
    return Response.json({ db: "ok", ms: Date.now() - started, port, env });
  } catch (e) {
    const err = ((e as { cause?: unknown }).cause ?? e) as { code?: string; name?: string; message?: string };
    const reason = (err.code ?? err.name ?? "error") + ": " + (err.message ?? "").replace(/postgres(ql)?:\/\/\S+/g, "[url]").slice(0, 200);
    return Response.json({ db: "error", reason, port, env }, { status: 500 });
  }
}
