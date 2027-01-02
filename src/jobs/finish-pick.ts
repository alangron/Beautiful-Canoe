import { eq } from "drizzle-orm";
import { covers } from "@/db/schema";
import { coverKey } from "@/lib/issue";
import { albumKey } from "@/lib/lastfm";
import { type AnyDb, refreshHighlights, type Sources } from "./weekly";

/**
 * Finds a new pick's cover and reads its reviews' highlights, so both are there before the emails go out.
 * The jobs that do this for everything else may already have run. Returns any errors.
 */
export async function finishPick(db: AnyDb, src: Sources, artist: string, title: string, now: Date): Promise<string[]> {
  if (src.cover) {
    const key = coverKey(artist, title);
    const [known] = await db.select({ key: covers.key }).from(covers).where(eq(covers.key, key));
    if (!known) await db.insert(covers).values({ key, ...(await src.cover(artist, title)), checkedAt: now }).onConflictDoNothing();
  }
  return (await refreshHighlights(db, src, [albumKey(artist, title)], now)).errors;
}
