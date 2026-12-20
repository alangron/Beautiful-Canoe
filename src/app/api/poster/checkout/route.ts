import { albumById } from "@/lib/poster/album-cache";
import { siteUrl } from "@/lib/email";
import { DELIVERY, isRegion, PRICE, REGIONS, SIZE_LABEL } from "@/lib/print/catalogue";
import { designToMetadata, parseDesign } from "@/lib/print/design";
import { stripe, stripeConfigured } from "@/lib/print/stripe";
import { prodigiConfigured } from "@/lib/prodigi";

export const maxDuration = 30;

/**
 * POST /api/poster/checkout { albums, colours, style, size, region } → { url } of a Stripe Checkout page.
 * Prices come from the server's catalogue, never the page. Stripe Tax works out tax from the delivery address.
 */
export async function POST(request: Request) {
  if (!stripeConfigured() || !prodigiConfigured()) return Response.json({ error: "Prints aren't on sale yet." }, { status: 503 });
  const body = await request.json().catch(() => null);
  const design = parseDesign(body);
  const region = body?.region;
  if (!design || !isRegion(region)) return Response.json({ error: "That design couldn't be read. Reload and try again." }, { status: 400 });

  // Every album must still look up, so the print file can be drawn after payment.
  const albums = await Promise.all(design.albums.map((id) => albumById(id).catch(() => null)));
  if (albums.some((a) => !a)) return Response.json({ error: "One of these albums couldn't be loaded. Try again in a minute." }, { status: 502 });
  const names = albums.map((a) => a!.title).join(", ");

  const origin = siteUrl(request.headers.get("host"));
  const session = await stripe().checkout.sessions.create({
    mode: "payment",
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "gbp",
          unit_amount: PRICE[design.size],
          tax_behavior: "inclusive",
          product_data: {
            name: `Custom album infographic, ${SIZE_LABEL[design.size]}`,
            description: `Archival art print of ${names}`.slice(0, 500),
            tax_code: "txcd_99999999",
          },
        },
      },
    ],
    shipping_address_collection: { allowed_countries: [...REGIONS[region].countries] },
    shipping_options: [
      {
        shipping_rate_data: {
          type: "fixed_amount",
          display_name: region === "uk" ? "Tracked delivery (included)" : `Delivery to ${REGIONS[region].label}`,
          fixed_amount: { amount: DELIVERY[region], currency: "gbp" },
          tax_behavior: "inclusive",
          tax_code: "txcd_92010001",
        },
      },
    ],
    automatic_tax: { enabled: true },
    phone_number_collection: { enabled: true },
    metadata: { ...designToMetadata(design), region },
    payment_intent_data: { metadata: { ...designToMetadata(design), region } },
    success_url: `${origin}/poster/thanks?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/poster`,
  });
  return Response.json({ url: session.url });
}
