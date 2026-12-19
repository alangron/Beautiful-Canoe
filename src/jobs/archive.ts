import { eq } from "drizzle-orm";
import { schema } from "@/db";
import { ARCHIVE_YEARS, REVIEW_SOURCES, type ReviewItem, type ReviewSource, readReviewPage } from "@/lib/reviews";
import { artistKey } from "@/lib/text";
import type { AnyDb } from "./weekly";

const { reviews, reviewBackfill } = schema;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type ReadPage = (src: ReviewSource, page: number) => Promise<{ items: ReviewItem[]; oldest: Date | null } | null>;

/**
 * Nightly: read page 1 of every review source (new reviews), then walk each source's archive back
 * a few pages at a time until ARCHIVE_YEARS are covered, within a time budget.
 */
export async function runArchive(
  db: AnyDb,
  read: ReadPage = (s, p) => readReviewPage(s, p),
  now = new Date(),
  opts: { budgetMs?: number; pauseMs?: number; sources?: ReviewSource[] } = {},
) {
  const budget = opts.budgetMs ?? 230_000;
  const pause = opts.pauseMs ?? 1000;
  const sources = opts.sources ?? REVIEW_SOURCES;
  const started = Date.now();
  const cutoff = new Date(now.getTime() - ARCHIVE_YEARS * 365.25 * 86_400_000);
  const report = { saved: 0, pages: 0, sources: {} as Record<string, string>, errors: [] as string[] };

  const save = async (items: ReviewItem[]) => {
    for (const r of items) {
      const key = artistKey(r.artist);
      if (!key) continue;
      await db
        .insert(reviews)
        .values({ ...r, artistKey: key })
        .onConflictDoNothing();
      report.saved++;
    }
  };

  for (const src of sources) {
    try {
      const page = await read(src, 1);
      report.pages++;
      if (page) await save(page.items);
    } catch (e) {
      report.errors.push(`${src.id} page 1: ${(e as Error).message}`);
    }
    await sleep(pause);
  }

  // Share the time fairly, so one deep archive can't starve the rest: each unfinished source gets
  // an equal slice of what's left, and time a finished source doesn't use passes on to the next.
  const backfill = sources.filter((s) => s.archive);
  for (const [i, src] of backfill.entries()) {
    const sliceEnd = Date.now() + (budget - (Date.now() - started)) / (backfill.length - i);
    const [state] = await db.select().from(reviewBackfill).where(eq(reviewBackfill.source, src.id));
    if (state?.done) {
      report.sources[src.id] = "done";
      continue;
    }
    let next = state?.nextPage ?? 2;
    let oldest = state?.oldest ?? null;
    let done = false;
    let failed = false;
    while (Date.now() < sliceEnd && Date.now() - started < budget) {
      try {
        const page = await read(src, next);
        report.pages++;
        if (!page) {
          done = true;
          break;
        }
        await save(page.items.filter((i) => i.publishedAt >= cutoff));
        if (page.oldest && (!oldest || page.oldest < oldest)) oldest = page.oldest;
        next++;
        if (page.oldest && page.oldest < cutoff) {
          done = true;
          break;
        }
      } catch (e) {
        report.errors.push(`${src.id} page ${next}: ${(e as Error).message}`);
        failed = true;
        break;
      }
      await sleep(pause);
    }
    await db
      .insert(reviewBackfill)
      .values({ source: src.id, nextPage: next, done, oldest, updatedAt: now })
      .onConflictDoUpdate({ target: reviewBackfill.source, set: { nextPage: next, done, oldest, updatedAt: now } });
    report.sources[src.id] = done ? "done" : `${failed ? "error at" : "paused at"} page ${next}, back to ${oldest?.toISOString().slice(0, 10) ?? "?"}`;
    if (Date.now() - started >= budget) break;
  }
  return report;
}
