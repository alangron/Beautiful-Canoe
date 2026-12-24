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

export type PrintRecipient = {
  name: string;
  email: string | null;
  address: { line1: string; line2: string | null; postalOrZipCode: string; countryCode: string; townOrCity: string; stateOrCounty: string | null };
};

/**
 * Places a print order. `reference` (the Checkout Session id) doubles as the idempotency key,
 * so a repeated call for the same payment can't print twice. Returns Prodigi's order id.
 */
export async function createPrintOrder(
  o: { reference: string; sku: string; fileUrl: string; recipient: PrintRecipient },
  f: Fetch = fetch,
): Promise<string> {
  const v5 = /^(sandbox|live)_/.test(key());
  const item = { sku: o.sku, sizing: "fillPrintArea", assets: [{ printArea: "default", url: o.fileUrl }] };
  const body = v5
    ? { submit: true, shippingMethod: "standard", merchantReference: o.reference, idempotencyKey: o.reference, recipient: o.recipient, items: [{ ...item, quantity: 1 }] }
    : { shippingMethod: "Standard", merchantReference: o.reference, idempotencyKey: o.reference, recipient: o.recipient, items: [{ ...item, copies: 1 }] };
  // A v4 key belongs to either the live or the sandbox host. The wrong host refuses it (401/403)
  // without creating anything, so try the next one.
  let text = "";
  for (const base of prodigiBases()) {
    const res = await f(`${base}/${v5 ? "orders" : "Orders"}`, {
      method: "POST",
      headers: { "X-API-Key": key(), "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    text = await res.text();
    if (res.status === 401 || res.status === 403) continue;
    if (!res.ok) throw new Error(`Prodigi order failed: HTTP ${res.status} ${text.slice(0, 400)}`);
    break;
  }
  if (!text.trim().startsWith("{")) throw new Error(`Prodigi order failed: ${text.slice(0, 400) || "key refused by every host"}`);
  const j = JSON.parse(text);
  if (j.statusCode === 401 || j.statusCode === 403) throw new Error(`Prodigi refused the key: ${text.slice(0, 200)}`);
  const id = j.order?.id ?? j.id;
  if (!id) throw new Error(`Prodigi order: no id in ${text.slice(0, 200)}`);
  return String(id);
}
