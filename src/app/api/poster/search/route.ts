import { cacheLife } from "next/cache";
import { searchAlbums } from "@/lib/poster/lookup";

async function cachedSearch(q: string) {
  "use cache";
  cacheLife("days");
  return searchAlbums(q);
}

/** GET /api/poster/search?q=… → up to 8 Deezer albums for the picker, with cover thumbnails. */
export async function GET(request: Request) {
  const q = (new URL(request.url).searchParams.get("q") ?? "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 100);
  if (q.length < 2) return Response.json([]);
  try {
    return Response.json(await cachedSearch(q));
  } catch (e) {
    console.error("poster search", e);
    return Response.json({ error: "Search isn't answering. Try again in a moment." }, { status: 502 });
  }
}
