import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { REGIONS, isRegion, SIZE_LABEL } from "@/lib/print/catalogue";
import { fulfilCheckout } from "@/lib/print/fulfil";
import { stripeConfigured } from "@/lib/print/stripe";

export const metadata: Metadata = { title: "Thanks for your order · Beautiful Canoe", robots: { index: false } };

const money = (pence: number | null | undefined, cur = "gbp") =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: cur.toUpperCase() }).format((pence ?? 0) / 100);

/** Also triggers fulfilment, in case the webhook is slow; fulfilCheckout only ever orders once. */
async function Order({ searchParams }: { searchParams: PageProps<"/poster/thanks">["searchParams"] }) {
  const { session_id } = await searchParams;
  if (!stripeConfigured() || typeof session_id !== "string" || !/^cs_[A-Za-z0-9_]+$/.test(session_id)) {
    return <p className="error">We couldn&apos;t find that order. If you were charged, reply to your receipt email and we&apos;ll sort it out.</p>;
  }
  let r;
  try {
    r = await fulfilCheckout(session_id);
  } catch (e) {
    console.error("thanks page fulfilment", session_id, e);
    return (
      <p className="notice">
        Your payment went through. We&apos;re sending your print to the printer now; you&apos;ll get an email when it ships. If you don&apos;t hear from us
        within two days, reply to your receipt email.
      </p>
    );
  }
  if (r.status === "unpaid") return <p className="notice">Your payment is still being confirmed. We&apos;ll send your print to the printer as soon as it clears.</p>;
  const s = r.session;
  const size = s.metadata?.size === "a3" || s.metadata?.size === "a4" ? SIZE_LABEL[s.metadata.size] : "print";
  const region = isRegion(s.metadata?.region) ? REGIONS[s.metadata.region].label : "";
  return (
    <>
      <p className="lede">
        Your {size} infographic is with the printer. It&apos;s printed on 310gsm archival art paper and posted{region ? ` to you in ${region}` : ""}.
      </p>
      <p className="src">
        Order total {money(s.amount_total, s.currency ?? "gbp")}
        {s.customer_details?.email ? `. A receipt is on its way to ${s.customer_details.email}.` : "."}
      </p>
    </>
  );
}

export default function ThanksPage({ searchParams }: PageProps<"/poster/thanks">) {
  return (
    <>
      <header className="band mast">
        <div className="wrap">
          <div className="logo">
            BEAUTIFUL<span>/</span>CANOE
          </div>
          <div className="meta">Custom album infographic</div>
        </div>
      </header>
      <section className="band">
        <div className="wrap">
          <h1 className="pitch">Thank you.</h1>
          <Suspense fallback={<p className="src">Checking your order…</p>}>
            <Order searchParams={searchParams} />
          </Suspense>
          <p className="src">
            <Link href="/poster">Make another</Link>
          </p>
        </div>
      </section>
    </>
  );
}
