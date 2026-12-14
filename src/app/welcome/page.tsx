import type { Metadata } from "next";

export const metadata: Metadata = { title: "You're in · Beautiful Canoe", robots: { index: false } };

export default function Welcome() {
  return (
    <>
      <header className="band mast">
        <div className="wrap">
          <div className="logo">
            BEAUTIFUL<span>/</span>CANOE
          </div>
          <div className="meta">Your personal music magazine, every week</div>
        </div>
      </header>
      <section className="band">
        <div className="wrap narrow">
          <h1 className="pitch">You&apos;re in. Your first issue lands in your inbox tomorrow morning.</h1>
          <p className="src">
            Tonight we read the news, reviews, new releases, live sessions and gig listings for the artists you listen
            to, and put your first issue together. After that, a fresh edition arrives every Saturday morning.
          </p>
          <ul className="features">
            <li>
              <b>Check your inbox</b>We&apos;ve sent a welcome email. If it isn&apos;t there, look in spam and mark it
              as not spam, so your issues get through.
            </li>
            <li>
              <b>Tomorrow morning</b>Your first issue: headlines about your artists, new albums and their reviews, gigs
              in your cities and albums you&apos;ve missed.
            </li>
            <li>
              <b>Every Saturday</b>A new edition. Each email links to the web version, and you can unsubscribe in one
              click.
            </li>
          </ul>
        </div>
      </section>
    </>
  );
}
