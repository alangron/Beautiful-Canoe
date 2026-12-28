import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { getDb, schema } from "@/db";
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
    SKIDDLE_API_KEY: Boolean(process.env.SKIDDLE_API_KEY),
    JAMBASE_API_KEY: Boolean(process.env.JAMBASE_API_KEY),
    RESEND_API_KEY: Boolean(process.env.RESEND_API_KEY),
    EMAIL_FROM: Boolean(process.env.EMAIL_FROM),
    RESEND_WEBHOOK_SECRET: Boolean(process.env.RESEND_WEBHOOK_SECRET),
    FEEDBACK_TO: Boolean(process.env.FEEDBACK_TO),
    SITE_URL: Boolean(process.env.SITE_URL),
    KOFI_URL: Boolean(process.env.KOFI_URL),
  };
  let port: string | null = null;
  try {
    port = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL).port || "5432" : null;
  } catch {
    port = "unparseable";
  }
  try {
    const started = Date.now();
    const db = getDb();
    await db.execute(sql`select 1`);
    const ms = Date.now() - started;
    // What the scheduled jobs last did, and how much data they have gathered. Counts only, nothing personal.
    const [jobs, counts] = await Promise.all([
      db.select().from(schema.jobRuns).catch(() => null),
      db
        .execute(
          sql`select
            (select count(*)::int from readers) as readers,
            (select count(*)::int from artists) as artists,
            (select count(*)::int from artists where gigs_at is not null) as artists_gig_checked,
            (select count(*)::int from artists where releases_at is not null) as artists_release_checked,
            (select count(*)::int from artist_families) as artists_family_checked,
            (select json_object_agg(kind, n) from (select kind, count(*)::int n from articles group by kind) a) as articles,
            (select json_object_agg(source, n) from (select source, count(*)::int n from gigs group by source) g) as gigs,
            (select count(*)::int from releases) as releases`,
        )
        .catch(() => null),
    ]);
    const row = counts ? (Array.isArray(counts) ? counts[0] : (counts as { rows?: unknown[] }).rows?.[0]) : null;
    return Response.json({
      db: "ok",
      ms,
      port,
      env,
      jobs: jobs ? Object.fromEntries(jobs.map((j) => [j.job, { ranAt: j.ranAt, ...j.report }])) : "job_runs table missing",
      data: row ?? "unavailable",
    });
  } catch (e) {
    const err = ((e as { cause?: unknown }).cause ?? e) as { code?: string; name?: string; message?: string };
    const reason = (err.code ?? err.name ?? "error") + ": " + (err.message ?? "").replace(/postgres(ql)?:\/\/\S+/g, "[url]").slice(0, 200);
    return Response.json({ db: "error", reason, port, env }, { status: 500 });
  }
}

/** With ?token=, builds that reader's issue and reports its size, or the error that stopped it. */
async function checkIssue(token: string) {
  const started = Date.now();
  // Diagnostics, each step on its own so one failure doesn't hide the rest. Nothing personal is returned.
  const probe: Record<string, unknown> = {};
  const step = async (name: string, run: () => Promise<unknown>) => {
    const t = Date.now();
    try {
      probe[name] = { ok: await run(), ms: Date.now() - t };
    } catch (e) {
      const err = ((e as { cause?: unknown }).cause ?? e) as { code?: string; message?: string };
      probe[name] = { error: `${err.code ?? ""} ${err.message ?? ""}`.trim().slice(0, 200), ms: Date.now() - t };
    }
  };
  const db = getDb();
  try {
    const u = new URL(process.env.DATABASE_URL ?? "");
    probe.url = { port: u.port, params: [...u.searchParams.keys()] };
  } catch {
    probe.url = "unparseable";
  }
  await step("settings", async () => {
    const r = (await db.execute(
      sql`select current_user as role, current_setting('statement_timeout') as statement_timeout, current_setting('lock_timeout') as lock_timeout`,
    )) as unknown as Record<string, unknown>[];
    return r[0];
  });
  await step("readerLookup", async () => {
    const r = (await db.execute(sql`select count(*)::int as n from readers where token = ${token}`)) as unknown as { n: number }[];
    return r[0]?.n;
  });
  try {
    const issue = await loadIssue(getDb(), token);
    if (!issue) return Response.json({ issue: "not found" }, { status: 404 });
    return Response.json({
      issue: "ok",
      ms: Date.now() - started,
      probe,
      number: issue.number,
      covered: issue.covered.length,
      nothingNew: issue.nothingNew.length,
      sections: Object.fromEntries(issue.sections.map((sec) => [sec.title, sec.items.length])),
      outNow: issue.outNow.length,
      radar: issue.radar.length,
      watch: issue.watch.length,
      picks: issue.picks.length,
      likePicks: issue.likePicks.length,
      familyTree: issue.familyTree.length,
      rediscover: issue.rediscover.length,
      yourTickets: issue.yourTickets.length,
      homework: issue.homework.map((w) => ({ festival: w.festival, acts: w.acts.length, others: w.others.length, pending: w.pending })),
      gaps: issue.gaps.length,
      gigs: { justAnnounced: issue.justAnnounced.length, comingUp: issue.comingUp.length },
    });
  } catch (e) {
    const err = ((e as { cause?: unknown }).cause ?? e) as { code?: string; name?: string; message?: string; stack?: string };
    return Response.json(
      {
        issue: "error",
        ms: Date.now() - started,
        probe,
        reason: (err.code ?? err.name ?? "error") + ": " + (err.message ?? "").replace(/postgres(ql)?:\/\/\S+/g, "[url]").slice(0, 300),
        query: ((e as { message?: string }).message ?? "").slice(0, 300),
        stack: (err.stack ?? "").split("\n").slice(1, 6).join("\n"),
      },
      // 200 so the error text can be read by tools that hide the body of failed responses.
      { status: 200 },
    );
  }
}
