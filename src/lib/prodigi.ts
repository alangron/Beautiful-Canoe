type Fetch = typeof fetch;

/** Prodigi print-on-demand API. v5 keys carry a sandbox_/live_ prefix; older v4 keys don't. */
export function prodigiConfigured() {
  return !!process.env.PRODIGI_API_KEY;
}

function key() {
  return (process.env.PRODIGI_API_KEY ?? "").trim();
}

/** Where to send a call, by key type. v4 has separate sandbox and live hosts. */
export function prodigiBases(): string[] {
  const k = key();
  if (/^(sandbox|live)_/.test(k)) return ["https://api.prodigi.com/v5"];
  return ["https://api.prodigi.com/v4.0", "https://api.sandbox.prodigi.com/v4.0"];
}

export function prodigiKeyKind(): "sandbox" | "live" | "v4" | "none" {
  const k = key();
  if (!k) return "none";
  if (k.startsWith("sandbox_")) return "sandbox";
  if (k.startsWith("live_")) return "live";
  return "v4";
}

export type Cost = { amount: string; currency: string };

/** Raw call, for the check route: status and body as text. */
export async function prodigiRaw(base: string, path: string, body: unknown, f: Fetch = fetch) {
  const res = await f(`${base}${path}`, {
    method: "POST",
    headers: { "X-API-Key": key(), "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  return { status: res.status, text: await res.text() };
}

/** A quote request for one print. */
export function quoteBody(sku: string, country: string, currency: string, shippingMethod = "Standard") {
  return {
    destinationCountryCode: country,
    currencyCode: currency,
    shippingMethod,
    items: [{ sku, copies: 1, attributes: {}, assets: [{ printArea: "default" }] }],
  };
}
