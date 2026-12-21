import type Stripe from "stripe";
import { siteUrl } from "@/lib/email";
import { createPrintOrder } from "@/lib/prodigi";
import { DELIVERY, PRICE, SKU, isRegion } from "./catalogue";
import { designFromMetadata, signSession } from "./design";
import { stripe } from "./stripe";

export type FulfilResult =
  | { status: "unpaid" }
  | { status: "ordered"; orderId: string; already: boolean; session: Stripe.Checkout.Session };

/**
 * Sends a paid Checkout Session's print to Prodigi, once. Safe to call repeatedly and at the same time
 * (from the webhook and the thank-you page): the Prodigi order id is saved on the payment, and the
 * session id is Prodigi's idempotency key, so a race can't print twice.
 */
export async function fulfilCheckout(sessionId: string): Promise<FulfilResult> {
  const s = await stripe().checkout.sessions.retrieve(sessionId, { expand: ["payment_intent"] });
  if (s.payment_status === "unpaid") return { status: "unpaid" };
  const pi = s.payment_intent as Stripe.PaymentIntent | null;
  if (!pi) throw new Error(`session ${sessionId} has no payment`);
  if (pi.metadata?.prodigi_order) return { status: "ordered", orderId: pi.metadata.prodigi_order, already: true, session: s };

  const design = designFromMetadata(s.metadata);
  if (!design) throw new Error(`session ${sessionId} has no design`);
  // The session must charge what this design and region cost, so a mismatched session never prints.
  const region = s.metadata?.region;
  if (!isRegion(region) || s.currency !== "gbp" || s.amount_total !== PRICE[design.size] + DELIVERY[region]) {
    throw new Error(`session ${sessionId} amount doesn't match its design`);
  }
  const ship = s.collected_information?.shipping_details;
  if (!ship?.address?.country || !ship.address.line1) throw new Error(`session ${sessionId} has no shipping address`);
  const a = ship.address;

  const fileUrl = `${siteUrl()}/api/poster/print-file?s=${encodeURIComponent(sessionId)}&sig=${signSession(sessionId)}`;
  const orderId = await createPrintOrder({
    reference: sessionId,
    sku: SKU[design.size],
    fileUrl,
    recipient: {
      name: ship.name,
      email: s.customer_details?.email ?? null,
      address: {
        line1: a.line1 ?? "",
        line2: a.line2 ?? null,
        postalOrZipCode: a.postal_code ?? "",
        countryCode: a.country ?? "",
        townOrCity: a.city ?? "",
        stateOrCounty: a.state ?? null,
      },
    },
  });
  await stripe().paymentIntents.update(pi.id, { metadata: { prodigi_order: orderId } });
  return { status: "ordered", orderId, already: false, session: s };
}
