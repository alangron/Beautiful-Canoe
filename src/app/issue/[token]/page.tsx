import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { getDb } from "@/db";
import { SECTION_TITLES, type Section } from "@/lib/genre";
import type { GigRow, Headline } from "@/lib/issue";
import { emailConfigured } from "@/lib/email";
import { loadIssue } from "@/lib/load-issue";
import { AutoRefresh } from "./auto-refresh";

export const metadata: Metadata = { title: "Your issue · Beautiful Canoe", robots: { index: false } };

const fmtDay = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const fmtLong = (d: Date) =>
  d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const fmtGigDate = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

function HeadlineItem({ h }: { h: Headline }) {
  return (
    <li>
      <div className="who">
        {h.artists.join(" · ")}
        <time>{fmtDay(h.date)}</time>
      </div>
      <a className="hl" href={h.url} rel="noopener">
        {h.title}
      </a>
      <div className="src">{h.source}</div>
    </li>
  );
}

function GigTable({ rows, empty }: { rows: GigRow[]; empty: string }) {
  if (!rows.length) return <p className="off">{empty}</p>;
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>Date</th>
            <th>Artist</th>
            <th>Venue</th>
            <th>Tickets</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.artist}-${r.date}-${r.venue}`}>
              <td className="d">{fmtGigDate(r.date)}</td>
              <td>
                <strong>{r.artist}</strong>
                {r.support.length > 0 && <span className="note">with {r.support.slice(0, 4).join(", ")}</span>}
              </td>
              <td>
                {r.venue}, {r.city}
              </td>
              <td>
                {r.link ? (
                  <a href={r.link} rel="noopener sponsored">
                    Tickets
                  </a>
                ) : (
                  <span className="muted">No link found</span>
                )}
                {r.soldOut && <span className="so">SOLD OUT</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function IssuePage(props: PageProps<"/issue/[token]">) {
  return (
    <Suspense fallback={<p className="band">Loading your issue…</p>}>
      <IssueContent {...props} />
    </Suspense>
  );
}

async function IssueContent({ params, searchParams }: PageProps<"/issue/[token]">) {
  await connection();
  const { token } = await params;
  const { new: isNew } = await searchParams;
  const issue = await loadIssue(getDb(), token);
  if (!issue) notFound();

  const { checked, total } = issue.progress;
  const building = checked < total;
  const sections = (Object.keys(SECTION_TITLES) as Section[]).filter((s) => issue.sections[s].length);
  const kofi = process.env.KOFI_URL;
  const cost = Number(process.env.MONTHLY_COST_GBP ?? 0);
  const covered = Number(process.env.MONTHLY_SUPPORT_GBP ?? 0);

  return (
    <>
      <header className="band mast">
        <div className="wrap">
          <div className="logo">
            BEAUTIFUL<span>/</span>CANOE
          </div>
          <div className="meta">
            Issue {issue.number} · Week of {fmtLong(issue.weekOf)}
          </div>
        </div>
      </header>
      <nav className="nav" aria-label="Sections">
        {sections.map((s) => (
          <a key={s} href={`#${s}`}>
            {SECTION_TITLES[s]}
          </a>
        ))}
        {issue.gaps.length > 0 && <a href="#gaps">Gaps</a>}
        <a href="#gigs">Gigs</a>
      </nav>

      {(isNew === "1" || building) && (
        <div className="band notice">
          <div className="wrap">
            {isNew === "1" && (
              <p>
                Welcome aboard.{" "}
                {emailConfigured()
                  ? "We've emailed you this link, so you can always find your way back."
                  : "Bookmark this page: it's your private issue link."}
              </p>
            )}
            {building && (
              <div className="building">
                <p>
                  <b>Your first issue is being built.</b> We&apos;ve looked up {checked} of {total} of your artists so
                  far. News, gigs and gaps appear as we go, and it should be complete by tomorrow morning.
                </p>
                <progress value={checked} max={total} aria-label="Artists looked up" />
                {isNew === "1" && <AutoRefresh />}
              </div>
            )}
          </div>
        </div>
      )}

      <section className="band cover" id="cover">
        <div className="wrap">
          <article>
            {issue.lead ? (
              <>
                <span className="tag">{issue.lead.artists[0]}</span>
                <h1>
                  <a href={issue.lead.url} rel="noopener">
                    {issue.lead.title}
                  </a>
                </h1>
                <div className="src">
                  {issue.lead.source} · {fmtDay(issue.lead.date)}
                </div>
              </>
            ) : (
              <h1>{building ? "Your first issue is on its way." : "A quiet week for your artists."}</h1>
            )}
          </article>
          <aside className="box" aria-label="Artists in this issue">
            <h3>In this issue</h3>
            <div className="big">
              {issue.covered.length}
              <small>of {issue.covered.length + issue.nothingNew.length} checked</small>
            </div>
            <ul className="chips">
              {issue.covered.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
            {!building && issue.nothingNew.length > 0 && <p className="off">Nothing new: {issue.nothingNew.join(" · ")}</p>}
          </aside>
        </div>
      </section>

      {sections.map((s, i) => (
        <section key={s} className={`band${i % 2 === 0 ? " alt" : ""}`} id={s}>
          <div className="wrap">
            <h2>{SECTION_TITLES[s]}</h2>
            <ul className="list">
              {issue.sections[s].map((h) => (
                <HeadlineItem key={h.url} h={h} />
              ))}
            </ul>
          </div>
        </section>
      ))}

      {issue.gaps.length > 0 && (
        <section className={`band${sections.length % 2 === 0 ? " alt" : ""}`} id="gaps">
          <div className="wrap">
            <h2>Gaps in your collection</h2>
            <p className="src intro">Well-reviewed albums by artists you play a lot, that you&apos;ve barely played.</p>
            <ul className="list">
              {issue.gaps.map((g) => (
                <li key={`${g.artist}-${g.title}`} className="gap">
                  <div className="who">
                    {g.artist}
                    {g.year && <time>{g.year}</time>}
                  </div>
                  <span className="hl">{g.title}</span>
                  <div className="plays">
                    <b>
                      {g.plays} {g.plays === 1 ? "play" : "plays"}
                    </b>{" "}
                    · you&apos;ve played <i>{g.favourite.title}</i> {g.favourite.plays} times
                  </div>
                  <div className="scores">
                    {g.scores.map((sc, i) => (
                      <span key={sc.source}>
                        {i > 0 && " · "}
                        {sc.url ? <a href={sc.url}>{`${sc.source} ${sc.text}`}</a> : `${sc.source} ${sc.text}`}
                      </span>
                    ))}
                    {g.wikiUrl && (
                      <>
                        {" · "}
                        <a href={`${g.wikiUrl}#Critical_reception`}>Reviews on Wikipedia</a>
                      </>
                    )}
                  </div>
                  <a className="dz" href={g.deezerUrl}>
                    Listen on Deezer ↗
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      <section className="band" id="gigs">
        <div className="wrap">
          <h2>Gigs</h2>
          <h3 className="sub">Just announced</h3>
          <GigTable rows={issue.justAnnounced} empty="Nothing newly announced in your cities this fortnight." />
          <h3 className="sub">Coming up (next 12 months)</h3>
          <GigTable rows={issue.comingUp} empty="No gigs found yet for your artists in your cities." />
          <p className="key">{issue.cities.map((c) => c.name).join(", ")} only.</p>
        </div>
      </section>

      <footer className="band foot">
        <div className="wrap">
          {kofi && (
            <p>
              {cost > 0
                ? `Beautiful Canoe costs £${cost} a month to run. Supporters cover ${Math.min(100, Math.round((covered / cost) * 100))}%. `
                : "Beautiful Canoe is free and ad-free. "}
              <a href={kofi}>Buy me a beer</a>
            </p>
          )}
          <p className="muted">
            Some ticket links may earn a small commission. Data from Last.fm, Bandsintown, Ticketmaster and Wikipedia
            (CC BY-SA).
          </p>
        </div>
      </footer>
    </>
  );
}
