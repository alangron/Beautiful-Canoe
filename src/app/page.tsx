import { Suspense } from "react";
import { CITIES } from "@/lib/cities";
import { emailConfigured } from "@/lib/email";
import { resendLink, signUp } from "./actions";

const ERRORS: Record<string, string> = {
  invalid: "Please check the form: a valid email, a Last.fm username and a home city are needed.",
  lastfm: "We couldn't find that Last.fm user. Check the spelling, and that your profile is public.",
  exists: "That email already has an issue.",
};

function CitySelect({ name, required }: { name: string; required?: boolean }) {
  return (
    <select name={name} required={required} defaultValue="">
      <option value="">{required ? "Choose a city" : "None"}</option>
      {CITIES.map((c) => (
        <option key={c.key} value={c.key}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

async function ErrorNote({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const { error, sent } = await searchParams;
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
          <div className="meta">Your personal music magazine, every week</div>
        </div>
      </header>
      <section className="band">
        <div className="wrap narrow">
          <h1 className="pitch">A music magazine written about the artists you actually listen to.</h1>
          <p className="src">
            Connect your Last.fm and every week you get your own issue: the news, reviews and interviews about your
            artists, the acclaimed albums you&apos;ve missed, and their gigs near you. Free, no ads.
          </p>
          <ul className="features">
            <li>
              <b>The news</b>Original headlines from Pitchfork, Stereogum, The Quietus, Kerrang! and more, linked to
              the real articles and sorted into hip-hop, heavy and indie.
            </li>
            <li>
              <b>Gaps in your collection</b>Critically acclaimed albums by artists you love that you&apos;ve barely
              played.
            </li>
            <li>
              <b>Gigs</b>Your artists playing your home city and two more, with ticket links.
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
        </div>
      </section>
    </>
  );
}
