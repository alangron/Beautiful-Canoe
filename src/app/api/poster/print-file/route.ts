import { albumById } from "@/lib/poster/album-cache";
import { renderPrintPng } from "@/lib/poster/print-render";
import { checkSessionSig, designFromMetadata } from "@/lib/print/design";
import { stripe, stripeConfigured } from "@/lib/print/stripe";

export const maxDuration = 60;

/**
 * GET /api/poster/print-file?s=<checkout session>&sig=<hmac> → the 300 dpi PNG Prodigi prints.
 * Only for paid sessions, and only with the signed link we gave Prodigi.
 */
export async function GET(request: Request) {
  if (!stripeConfigured() || !process.env.STRIPE_WEBHOOK_SECRET) return new Response("not found", { status: 404 });
  const params = new URL(request.url).searchParams;
  const id = params.get("s") ?? "";
  const sig = params.get("sig") ?? "";
  if (!/^cs_[A-Za-z0-9_]+$/.test(id) || !checkSessionSig(id, sig)) return new Response("not found", { status: 404 });
  const s = await stripe().checkout.sessions.retrieve(id);
  if (s.payment_status === "unpaid") return new Response("not paid", { status: 402 });
  const design = designFromMetadata(s.metadata);
  if (!design) return new Response("no design", { status: 404 });
  const albums = await Promise.all(design.albums.map((a) => albumById(a)));
  if (albums.some((a) => !a)) return new Response("album lookup failed", { status: 502 });
  const png = renderPrintPng(
    albums.map((a) => a!),
    { style: design.style, colours: design.colours, title: null },
    design.size,
  );
  return new Response(new Uint8Array(png), {
    headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=86400", "Content-Disposition": `inline; filename="infographic-${design.size}.png"` },
  });
}
