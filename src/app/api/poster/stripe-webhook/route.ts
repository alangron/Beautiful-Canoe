import type Stripe from "stripe";
import { fulfilCheckout } from "@/lib/print/fulfil";
import { stripe } from "@/lib/print/stripe";

export const maxDuration = 60;

/**
 * POST /api/poster/stripe-webhook: Stripe tells us a Checkout Session was paid; we send the print to Prodigi.
 * The signature is checked against STRIPE_WEBHOOK_SECRET. A failure returns 500 so Stripe retries.
 */
export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return new Response("webhook secret not set", { status: 503 });
  const payload = await request.text();
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(payload, request.headers.get("stripe-signature") ?? "", secret);
  } catch {
    return new Response("bad signature", { status: 400 });
  }
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    const session = event.data.object as Stripe.Checkout.Session;
    try {
      const r = await fulfilCheckout(session.id);
      console.log("print order", session.id, r.status, r.status === "ordered" ? r.orderId : "");
    } catch (e) {
      console.error("print fulfilment failed", session.id, e);
      return new Response("fulfilment failed", { status: 500 });
    }
  }
  return new Response("ok");
}
