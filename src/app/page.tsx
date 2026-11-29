import { Suspense } from "react";
import { CITIES } from "@/lib/cities";
import { signUp } from "./actions";

const ERRORS: Record<string, string> = {
  invalid: "Please check the form: a valid email, a Last.fm username and a home city are needed.",
  lastfm: "We couldn't find that Last.fm user. Check the spelling, and that your profile is public.",
  exists: "That email already has an issue. Emailed issues are coming soon, with your link in each one.",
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
  const { error } = await searchParams;
  const message = typeof error === "string" ? ERRORS[error] : undefined;
  return message ? <p className="error">{message}</p> : null;
}

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <>
      <header className="band mast">
        <div className="wrap">
          <div className="logo">
            BEAUTIFUL<span>/</span>CANOE
          </div>
          <div className="meta">A weekly music paper made from your Last.fm</div>
        </div>
      </header>
      <section className="band">
        <div className="wrap narrow">
          <h1 className="pitch">News on the artists you actually play, and their gigs in your cities.</h1>
          <p className="src">
            Every week: original headlines from outlets like Stereogum, Pitchfork, The Quietus and Kerrang!, linked
            to the real articles, plus gigs in your home city and two more. Free, no ads.
          </p>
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
