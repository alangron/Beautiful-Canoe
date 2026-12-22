import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import type { AnyDb } from "@/jobs/weekly";

const { readers, readerShares, readerBookmarks } = schema;

/** Longest name a reader can put on their shared edition. */
export const NAME_MAX = 40;

export async function readerByToken(db: AnyDb, token: string): Promise<{ id: string } | null> {
  const [reader] = await db.select({ id: readers.id }).from(readers).where(eq(readers.token, token)).limit(1);
  return reader ?? null;
}

export type Share = { readerId: string; shareId: string; name: string };
const shareColumns = { readerId: readerShares.readerId, shareId: readerShares.shareId, name: readerShares.name };

/** A reader's own share link, or null when they aren't sharing. */
export async function shareOf(db: AnyDb, readerId: string): Promise<Share | null> {
  const [share] = await db.select(shareColumns).from(readerShares).where(eq(readerShares.readerId, readerId)).limit(1);
  return share ?? null;
}

/** The shared edition behind a link, or null for an unknown or ended one. */
export async function shareById(db: AnyDb, shareId: string): Promise<Share | null> {
  const [share] = await db.select(shareColumns).from(readerShares).where(eq(readerShares.shareId, shareId)).limit(1);
  return share ?? null;
}

/** Turns sharing on with a new link, or renames an existing share and keeps its link. */
export async function startSharing(db: AnyDb, readerId: string, name: string): Promise<void> {
  await db
    .insert(readerShares)
    .values({ readerId, shareId: randomBytes(18).toString("base64url"), name })
    .onConflictDoUpdate({ target: readerShares.readerId, set: { name } });
}

/** Turns sharing off. Bookmarks of it go too (cascade), so sharing again later starts afresh with a new link. */
export async function stopSharing(db: AnyDb, readerId: string): Promise<void> {
  await db.delete(readerShares).where(eq(readerShares.readerId, readerId));
}

/** The share id in a pasted link (or on its own), or null when it isn't one. */
export function shareIdFrom(link: string): string | null {
  const text = link.trim();
  return text.match(/\/edition\/([\w-]+)/)?.[1] ?? text.match(/^[\w-]{24}$/)?.[0] ?? null;
}

export async function addBookmark(db: AnyDb, readerId: string, shareId: string): Promise<"added" | "own" | "unknown"> {
  const share = await shareById(db, shareId);
  if (!share) return "unknown";
  if (share.readerId === readerId) return "own";
  await db.insert(readerBookmarks).values({ readerId, sharedReaderId: share.readerId }).onConflictDoNothing();
  return "added";
}

export async function removeBookmark(db: AnyDb, readerId: string, shareId: string): Promise<void> {
  const share = await shareById(db, shareId);
  if (!share) return;
  await db.delete(readerBookmarks).where(and(eq(readerBookmarks.readerId, readerId), eq(readerBookmarks.sharedReaderId, share.readerId)));
}

export async function isBookmarked(db: AnyDb, readerId: string, sharedReaderId: string): Promise<boolean> {
  const rows = await db
    .select({ id: readerBookmarks.readerId })
    .from(readerBookmarks)
    .where(and(eq(readerBookmarks.readerId, readerId), eq(readerBookmarks.sharedReaderId, sharedReaderId)));
  return rows.length > 0;
}

/** The editions a reader has bookmarked, A–Z by name. */
export async function bookmarksOf(db: AnyDb, readerId: string): Promise<{ shareId: string; name: string }[]> {
  const rows = await db
    .select({ shareId: readerShares.shareId, name: readerShares.name })
    .from(readerBookmarks)
    .innerJoin(readerShares, eq(readerBookmarks.sharedReaderId, readerShares.readerId))
    .where(eq(readerBookmarks.readerId, readerId));
  return rows.sort((a, b) => a.name.localeCompare(b.name, "en"));
}
