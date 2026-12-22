import { Suspense } from "react";
import { CitySelect } from "./city-select";
import { emailConfigured } from "@/lib/email";
import { resendLink, signUp } from "./actions";

const ERRORS: Record<string, string> = {
  invalid: "Please check the form: a valid email, a Last.fm username and a home city are needed.",
  lastfm: "We couldn't find that Last.fm user. Check the spelling, and that your profile is public.",
  exists: "That email already has an issue.",
  "confirm-limit": "We've already sent that address three confirmation emails. Open the latest one (check spam), or try again in a week.",
  "confirm-failed": "We couldn't send your confirmation email just now. Please try again in a few minutes.",
};

async function ErrorNote({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const { error, sent, deleted } = await searchParams;
  if (deleted === "1") return <p className="notice">Your account and everything we stored about you has been deleted.</p>;
  if (sent === "1") {
    return <p className="notice">If that email has an issue, we&apos;ve sent its link. Check your inbox, and your spam folder.</p>;
  }
  const message = typeof error === "string" ? ERRORS[error] : undefined;
  if (!message) return null;
  if (error !== "exists") return <p className="error">{message}</p>;
  return emailConfigured() ? (
    <form action={resendLink} className="error resend">
      <span>{message} Lost the link? We can email it to you.</span>
      <input type="email" name="email" required autoComplete="email" aria-label="Email" placeholder="Your email" />
      <button type="submit">Email me my link</button>
    </form>
  ) : (
    <p className="error">{message} Use the link you were given when you signed up.</p>
  );
}

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <>
      <header className="band mast">
        <div className="wrap">
          <div className="logo">
            BEAUTIFUL<span>/</span>CANOE
          </div>
          <div className="meta">Your personal music magazine, every Saturday</div>
        </div>
      </header>
      <section className="band">
        <div className="wrap narrow">
          <h1 className="pitch">A music magazine made for one reader: you.</h1>
          <p className="src lede">
            News, reviews, new albums and gigs for the artists you actually play, built from your Last.fm. When your
            listening changes, your magazine changes too. A fresh edition in your inbox every Saturday morning. Free, no
            ads.
          </p>
          <ul className="features">
            <li>
              <b>Built from your listening</b>Your most-played artists lead, and your top genres become the sections.
            </li>
            <li>
              <b>Keeps up with you</b>This month&apos;s obsession is in next Saturday&apos;s issue. Artists you&apos;ve
              moved on from fade out.
            </li>
            <li>
              <b>Every Saturday, by email</b>Your first issue arrives the morning after you confirm your email.
            </li>
          </ul>
          <ul className="features minor">
            <li>
              <b>The news</b>Real headlines from Pitchfork, Stereogum, The Quietus, Kerrang! and more.
            </li>
            <li>
              <b>Gaps in your collection</b>Acclaimed albums by artists you love but have barely played.
            </li>
            <li>
              <b>New to you</b>One artist a week you&apos;ve never played, picked from the ones you love.
            </li>
            <li>
              <b>Do your homework</b>Going to a gig? Albums by everyone on the bill, in the weeks before.
            </li>
            <li>
              <b>Gigs</b>Your artists in your home city and two more, plus acclaimed acts coming to town.
            </li>
          </ul>
          <Suspense>
            <ErrorNote searchParams={searchParams} />
          </Suspense>
          <form action={signUp} className="signup">
            <label>
              Email
              <input type="email" name="email" required autoComplete="email" />
            </label>
            <label>
              Last.fm username
              <input name="lastfmUser" required autoComplete="off" />
              <span className="hint">
                Use Spotify? Make a free <a href="https://www.last.fm/join">Last.fm account</a>, then connect Spotify in{" "}
                <a href="https://www.last.fm/settings/applications">Last.fm settings, under Applications</a>. Everything you
                play is recorded from then on. Your first issue fills out as your history builds.
              </span>
            </label>
            <label>
              Home city
              <CitySelect name="homeCity" required />
            </label>
            <label>
              Second city
              <CitySelect name="city2" />
            </label>
            <label>
              Third city
              <CitySelect name="city3" />
            </label>
            <label className="check">
              <input type="checkbox" name="hideKids" defaultChecked /> Hide kids&apos; and Christmas music
            </label>
            <button type="submit">Make my magazine</button>
          </form>
          <p className="src">
            <a href="/privacy">Privacy: what we store and how to delete it</a>
          </p>
        </div>
      </section>
    </>
  );
}
