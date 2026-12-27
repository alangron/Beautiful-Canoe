import type { Metadata } from "next";
import Link from "next/link";
import { HOLD_HOURS } from "@/lib/confirm";

export const metadata: Metadata = { title: "Check your email · Beautiful Canoe", robots: { index: false } };

export default function CheckEmail() {
  return (
    <>
      <header className="band mast">
        <div className="wrap">
          <Link className="logo" href="/">
            BEAUTIFUL<span>/</span>CANOE
          </Link>
        </div>
      </header>
      <section className="band">
        <div className="wrap narrow">
          <h1 className="pitch">One more step: confirm your email.</h1>
          <p className="src">
            We&apos;ve sent you an email with a confirm button. Press it and we&apos;ll start on your first issue, which
            lands the morning after. Places are limited, so we&apos;ll hold yours for {HOLD_HOURS} hours.
          </p>
          <p className="src">
            Not there after a few minutes? Look in spam, or <Link href="/">sign up again</Link> to get another or fix a typo.
          </p>
        </div>
      </section>
    </>
  );
}
