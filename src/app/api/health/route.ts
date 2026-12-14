import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { getDb } from "@/db";
import { loadIssue } from "@/lib/load-issue";

/** Reports whether the app can reach its database. Shows no secrets: only which env vars are set and the error code. */
export async function GET(request: Request) {
  await connection();
  const token = new URL(request.url).searchParams.get("token");
  if (token) return checkIssue(token);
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

/** With ?token=, builds that reader's issue and reports its size, or the error that stopped it. */
async function checkIssue(token: string) {
  const started = Date.now();
  try {
    const issue = await loadIssue(getDb(), token);
    if (!issue) return Response.json({ issue: "not found" }, { status: 404 });
    return Response.json({
      issue: "ok",
      ms: Date.now() - started,
      number: issue.number,
      covered: issue.covered.length,
      nothingNew: issue.nothingNew.length,
      sections: Object.fromEntries(issue.sections.map((sec) => [sec.title, sec.items.length])),
      outNow: issue.outNow.length,
      radar: issue.radar.length,
      watch: issue.watch.length,
      picks: issue.picks.length,
      gaps: issue.gaps.length,
      gigs: { justAnnounced: issue.justAnnounced.length, comingUp: issue.comingUp.length },
    });
  } catch (e) {
    const err = ((e as { cause?: unknown }).cause ?? e) as { code?: string; name?: string; message?: string; stack?: string };
    return Response.json(
      {
        issue: "error",
        ms: Date.now() - started,
        reason: (err.code ?? err.name ?? "error") + ": " + (err.message ?? "").replace(/postgres(ql)?:\/\/\S+/g, "[url]").slice(0, 300),
        query: ((e as { message?: string }).message ?? "").slice(0, 300),
        stack: (err.stack ?? "").split("\n").slice(1, 6).join("\n"),
      },
      { status: 500 },
    );
  }
}
