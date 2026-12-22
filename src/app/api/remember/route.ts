import { cookies } from "next/headers";
import { getDb } from "@/db";
import { readerByToken } from "@/lib/bookmarks";
import { READER_COOKIE, READER_COOKIE_AGE } from "@/lib/reader-cookie";

/**
 * Remembers this browser's reader. Called by their own issue page. An existing valid reader is kept unless `replace`
 * is set, so opening someone else's private link doesn't send later bookmarks to them.
 */
export async function POST(request: Request) {
  // Only our own pages may call this: another site could otherwise point a visitor's bookmarks at its own reader.
  const from = request.headers.get("sec-fetch-site");
  if (from && from !== "same-origin") return new Response("Forbidden", { status: 403 });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return new Response("Bad request", { status: 400 });
  const body = (await request.json().catch(() => null)) as { token?: unknown; replace?: unknown } | null;
  if (typeof body?.token !== "string" || body.token.length > 100) return new Response("Bad request", { status: 400 });

  const db = getDb();
  if (!(await readerByToken(db, body.token))) return new Response("Not found", { status: 404 });
  const jar = await cookies();
  const current = jar.get(READER_COOKIE)?.value;
  if (current && current !== body.token && body.replace !== true && (await readerByToken(db, current))) {
    return new Response(null, { status: 204 });
  }
  jar.set(READER_COOKIE, body.token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: READER_COOKIE_AGE,
  });
  return new Response(null, { status: 204 });
}
