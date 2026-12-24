import { fulfilCheckout } from "@/lib/print/fulfil";
import { prodigiBases, prodigiConfigured, prodigiKeyKind, prodigiRaw, quoteBody } from "@/lib/prodigi";

export const maxDuration = 60;

const SKUS = ["GLOBAL-HGE-A4", "GLOBAL-HGE-A3", "GLOBAL-FAP-A4", "GLOBAL-FAP-A3"];
const DEST = [
  ["GB", "GBP"],
  ["US", "GBP"],
  ["DE", "GBP"],
  ["CA", "GBP"],
  ["AU", "GBP"],
  ["NZ", "GBP"],
] as const;

/**
 * GET /api/poster/print-check → Prodigi quotes for A4/A3 art prints to each region, in GBP, so prices can be set from real costs.
 * Reports which API host and key type answered. Never returns the key.
 */
export async function GET(request: Request) {
  if (!prodigiConfigured()) return Response.json({ error: "PRODIGI_API_KEY isn't set" }, { status: 503 });
  // ?session=cs_… retries the print order for one paid session and reports what happened.
  // Safe to repeat: fulfilment only acts on paid sessions and never orders twice.
  const session = new URL(request.url).searchParams.get("session");
  if (session) {
    if (!/^cs_[A-Za-z0-9_]+$/.test(session)) return Response.json({ error: "bad session id" }, { status: 400 });
    try {
      const r = await fulfilCheckout(session);
      return Response.json(r.status === "ordered" ? { status: r.status, orderId: r.orderId, already: r.already } : r);
    } catch (e) {
      return Response.json({ status: "failed", error: (e as Error).message.slice(0, 600) }, { status: 502 });
    }
  }
  const out: Record<string, unknown> = { keyKind: prodigiKeyKind() };
  // Find a host/path that accepts the key with one quote first.
  let base = "",
    path = "";
  const probes: string[] = [];
  for (const b of prodigiBases()) {
    for (const p of ["/quotes", "/Quotes"]) {
      const r = await prodigiRaw(b, p, quoteBody(SKUS[1], "GB", "GBP")).catch((e: Error) => ({ status: 0, text: e.message }));
      probes.push(`${b}${p}: HTTP ${r.status} ${r.text.slice(0, 300)}`);
      if (r.status >= 200 && r.status < 300) {
        base = b;
        path = p;
        break;
      }
    }
    if (base) break;
  }
  out.probes = probes;
  if (!base) return Response.json(out);
  out.host = `${base}${path}`;
  const rows: string[] = [];
  for (const sku of SKUS) {
    for (const [cc, cur] of DEST) {
      for (const method of ["Budget", "Standard"]) {
        const r = await prodigiRaw(base, path, quoteBody(sku, cc, cur, method)).catch((e: Error) => ({ status: 0, text: e.message }));
        let line = `${sku} ${cc} ${method}: HTTP ${r.status}`;
        try {
          const j = JSON.parse(r.text);
          const q = j.quotes?.[0];
          if (q) {
            const c = q.costSummary ?? {};
            const lab = q.shipments?.[0]?.fulfillmentLocation?.labCode ?? q.shipments?.[0]?.fulfillmentLocation?.countryCode ?? "";
            line += ` item ${c.items?.amount} + ship ${c.shipping?.amount} ${c.items?.currency ?? ""}${c.totalTax ? ` tax ${c.totalTax.amount}` : ""}${lab ? ` from ${lab}` : ""}`;
          } else line += ` ${r.text.slice(0, 160)}`;
        } catch {
          line += ` ${r.text.slice(0, 160)}`;
        }
        rows.push(line);
      }
    }
  }
  out.quotes = rows;
  return Response.json(out, { headers: { "Cache-Control": "no-store" } });
}
