import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { getDb } from "@/db";
import { setGoing } from "@/app/actions";
import type { GigRow, Headline, ReleaseRow } from "@/lib/issue";
import { emailConfigured } from "@/lib/email";
import { loadIssue } from "@/lib/load-issue";
import { listOf, newPlays } from "@/lib/text";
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

function Also({ h }: { h: Headline }) {
  if (!h.also?.length) return null;
  return (
    <>
      {" · also "}
      {h.also.map((a, i) => (
        <span key={a.url}>
          {i > 0 && ", "}
          <a href={a.url} rel="noopener">
            {a.source}
          </a>
        </span>
      ))}
    </>
  );
}

/** A picture from the outlet's or Deezer's own servers; never stored or resized by us. */
function Pic({ src, alt, className }: { src?: string | null; alt: string; className: string }) {
  if (!src) return null;
  // eslint-disable-next-line @next/next/no-img-element -- remote images from many hosts, shown as-is
  return <img className={className} src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" />;
}

function HeadlineItem({ h }: { h: Headline }) {
  return (
    <li className={h.image ? "withpic" : undefined}>
      <Pic src={h.image} alt="" className="newspic" />
      <div className="who">
        {h.artists.join(" · ")}
        <time>{fmtDay(h.date)}</time>
      </div>
      <a className="hl" href={h.url} rel="noopener">
        {h.title}
      </a>
      {h.summary && <p className="sum">{h.summary}</p>}
      <div className="src">
        {h.source}
        <Also h={h} />
      </div>
    </li>
  );
}

type ScoreList = { source: string; text: string; url: string | null }[];

/** The reviews behind an album's acclaim, one per line, as the personal issue shows them. */
function AcclaimedBy({ scores, wikiUrl }: { scores: ScoreList; wikiUrl: string | null }) {
  if (!scores.length && !wikiUrl) return null;
  return (
    <>
      <div className="lbl">Acclaimed by</div>
      <ul className="revs">
        {scores.map((sc) => (
          <li key={sc.source}>
            {sc.url ? <a href={sc.url}>{sc.source}</a> : sc.source}
            {sc.text && sc.text !== "review" ? ` · ${sc.text}` : " · review"}
          </li>
        ))}
        {wikiUrl && (
          <li>
            <a href={`${wikiUrl}#Critical_reception`}>Wikipedia</a> · reviews round-up
          </li>
        )}
      </ul>
    </>
  );
}

/** "I'm going" toggle. A plain form, so it works without JavaScript. */
function GoingButton({ token, gigId, going }: { token: string; gigId: string; going: boolean }) {
  return (
    <form action={setGoing} className="goingform">
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="gigId" value={gigId} />
      <input type="hidden" name="going" value={going ? "0" : "1"} />
      <button type="submit" className={going ? "going on" : "going"} aria-pressed={going}>
        {going ? "✓ Going" : "I'm going"}
      </button>
    </form>
  );
}

function ScoreLinks({ scores, wikiUrl }: { scores: ScoreList; wikiUrl: string | null }) {
  if (!scores.length && !wikiUrl) return null;
  return (
    <div className="scores">
      {scores.map((sc, i) => (
        <span key={sc.source}>
          {i > 0 && " · "}
          {sc.url ? <a href={sc.url}>{`${sc.source} ${sc.text}`}</a> : `${sc.source} ${sc.text}`}
        </span>
      ))}
      {wikiUrl && (
        <>
          {scores.length > 0 && " · "}
          <a href={`${wikiUrl}#Critical_reception`}>Reviews on Wikipedia</a>
        </>
      )}
    </div>
  );
}

function ReleaseItem({ r, reviews }: { r: ReleaseRow; reviews?: boolean }) {
  return (
    <li className="gap">
      <Pic src={r.cover} alt={`${r.title} cover`} className="cover-art" />
      <div className="who">
        {r.artist}
        <time>{fmtGigDate(r.date)}</time>
      </div>
      <span className="hl">
        {r.title}
        {r.type === "EP" && <small className="muted"> (EP)</small>}
      </span>
      {reviews &&
        (r.scores.length || r.wikiUrl ? (
          <ScoreLinks scores={r.scores} wikiUrl={r.wikiUrl} />
        ) : (
          <div className="scores muted">No review scores found yet.</div>
        ))}
      <span className="listen">
        <a className="dz" href={r.deezerUrl}>Listen on Deezer ↗</a>
        <a className="dz" href={r.spotifyUrl}>Listen on Spotify ↗</a>
      </span>
    </li>
  );
}

function GigTable({ rows, empty, token }: { rows: GigRow[]; empty: string; token: string }) {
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
            <tr key={`${r.artist}-${r.date}-${r.venue}`} className={r.going ? "mine" : undefined}>
              <td className="d">{fmtGigDate(r.date)}</td>
              <td>
                <strong>{r.artist}</strong>
                {r.going && <span className="have">GOING</span>}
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
                <GoingButton token={token} gigId={r.id} going={r.going} />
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
  // building: a new reader's first issue. filling: an existing reader's newly added artists still being looked up.
  const building = issue.progress.building;
  const filling = !building && checked < total;
  const sections = issue.sections;
  const sectionId = (key: string) => `s-${key.replace(/[^a-z0-9]+/gi, "-")}`;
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
          <a key={s.key} href={`#${sectionId(s.key)}`}>
            {s.title}
          </a>
        ))}
        {issue.outNow.length > 0 && <a href="#out-now">Out now</a>}
        {issue.gaps.length > 0 && <a href="#gaps">Gaps</a>}
        {issue.newToYou && <a href="#new-to-you">New to you</a>}
        {issue.rediscover.length > 0 && <a href="#rediscover">Rediscover</a>}
        {issue.radar.length > 0 && <a href="#radar">Radar</a>}
        {issue.watch.length > 0 && <a href="#watch">Watch</a>}
        <a href="#gigs">Gigs</a>
      </nav>

      {(isNew === "1" || building || filling) && (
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
            {(building || filling) && (
              <div className="building">
                {building ? (
                  <p>
                    <b>Your first issue is being built.</b> We&apos;ve looked up {checked} of {total} of your artists so
                    far. News, gigs and albums appear as we go, and it should be complete by tomorrow morning.
                  </p>
                ) : (
                  <p>
                    <b>We&apos;re adding more of your artists.</b> We&apos;ve looked up {checked} of {total} so far. Their
                    news, gigs and albums appear as we go, and it should be complete by tomorrow morning.
                  </p>
                )}
                <progress value={checked} max={total} aria-label="Artists looked up" />
                {isNew === "1" && <AutoRefresh />}
              </div>
            )}
          </div>
        </div>
      )}

      <section className={`band cover${issue.yourTickets.length ? "" : " solo"}`} id="cover">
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
                <Pic src={issue.lead.image} alt="" className="leadpic" />
                {issue.lead.summary && <p className="sum lead">{issue.lead.summary}</p>}
                <div className="src">
                  {issue.lead.source} · {fmtDay(issue.lead.date)}
                  <Also h={issue.lead} />
                </div>
              </>
            ) : (
              <h1>{building ? "Your first issue is on its way." : "A quiet week for your artists."}</h1>
            )}
          </article>
          {issue.yourTickets.length > 0 && (
            <aside className="box tickets" aria-label="Your tickets">
              <h3>Your tickets</h3>
              <ul className="stubs">
                {issue.yourTickets.map((t) => (
                  <li key={t.id}>
                    <span className="d">{fmtGigDate(t.date)}</span>
                    <span>
                      <b>{t.artist}</b> · {t.venue}, {t.city}
                    </span>
                  </li>
                ))}
              </ul>
            </aside>
          )}
        </div>
      </section>

      {sections.map((s, i) => (
        <section key={s.key} className={`band${i % 2 === 0 ? " alt" : ""}`} id={sectionId(s.key)}>
          <div className="wrap">
            <h2>{s.title}</h2>
            {i === 0 && (
              <p className="src intro">
                Headlines about your artists from the past fortnight. Each one links to the original article.
              </p>
            )}
            <ul className="list">
              {s.items.map((h) => (
                <HeadlineItem key={h.url} h={h} />
              ))}
            </ul>
          </div>
        </section>
      ))}

      {issue.outNow.length > 0 && (
        <section className="band" id="out-now">
          <div className="wrap">
            <h2>Out now</h2>
            <p className="src intro">New albums and EPs by your artists from the past fortnight, with their reviews so far.</p>
            <ul className="list">
              {issue.outNow.map((r) => (
                <ReleaseItem key={`${r.artist}-${r.title}`} r={r} reviews />
              ))}
            </ul>
          </div>
        </section>
      )}

      {issue.gaps.length > 0 && (
        <section className={`band${sections.length % 2 === 0 ? " alt" : ""}`} id="gaps">
          <div className="wrap">
            <h2>Gaps in your collection</h2>
            <p className="src intro">Well-reviewed albums by artists you play a lot, that you&apos;ve barely played.</p>
            <ul className="list">
              {issue.gaps.map((g) => (
                <li key={`${g.artist}-${g.title}`} className="gap">
                  <Pic src={g.cover} alt={`${g.title} cover`} className="cover-art" />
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
                  <AcclaimedBy scores={g.scores} wikiUrl={null} />
                  <span className="listen">
                    <a className="dz" href={g.deezerUrl}>Listen on Deezer ↗</a>
                    <a className="dz" href={g.spotifyUrl}>Listen on Spotify ↗</a>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {issue.newToYou && (
        <section className="band" id="new-to-you">
          <div className="wrap">
            <h2>New to you</h2>
            <p className="src intro">One artist a week you&apos;ve hardly played, if at all, chosen from the artists you do.</p>
            <ul className="list">
              <li className="gap">
                <Pic src={issue.newToYou.album.cover} alt={`${issue.newToYou.album.title} cover`} className="cover-art" />
                <div className="who">
                  {issue.newToYou.artist}
                  {issue.newToYou.album.year && <time>{issue.newToYou.album.year}</time>}
                </div>
                <span className="hl">{issue.newToYou.album.title}</span>
                <div className="plays">
                  Because you play <b>{listOf(issue.newToYou.because)}</b>. {newPlays(issue.newToYou.plays)}: start with this album.
                </div>
                <AcclaimedBy scores={issue.newToYou.album.scores} wikiUrl={issue.newToYou.album.wikiUrl} />
                <span className="listen">
                  <a className="dz" href={issue.newToYou.album.deezerUrl}>Listen on Deezer ↗</a>
                  <a className="dz" href={issue.newToYou.album.spotifyUrl}>Listen on Spotify ↗</a>
                </span>
              </li>
            </ul>
          </div>
        </section>
      )}

      {issue.rediscover.length > 0 && (
        <section className="band alt" id="rediscover">
          <div className="wrap">
            <h2>Loved, lately untouched</h2>
            <p className="src intro">Albums high in your all-time plays that you&apos;ve barely played in the past year.</p>
            <ul className="list">
              {issue.rediscover.map((r) => (
                <li key={`${r.artist}-${r.title}`} className="gap">
                  <Pic src={r.cover} alt={`${r.title} cover`} className="cover-art" />
                  <div className="who">{r.artist}</div>
                  <span className="hl">{r.title}</span>
                  <div className="plays">
                    <b>{r.plays} plays</b> all time · {r.recentPlays} in the past 12 months
                  </div>
                  <span className="listen">
                    <a className="dz" href={r.deezerUrl}>Listen on Deezer ↗</a>
                    <a className="dz" href={r.spotifyUrl}>Listen on Spotify ↗</a>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {issue.radar.length > 0 && (
        <section className="band" id="radar">
          <div className="wrap">
            <h2>Release radar</h2>
            <p className="src intro">Every upcoming album and EP by your artists with a confirmed release date.</p>
            <ul className="list">
              {issue.radar.map((r) => (
                <ReleaseItem key={`${r.artist}-${r.title}`} r={r} />
              ))}
            </ul>
          </div>
        </section>
      )}

      {issue.watch.length > 0 && (
        <section className="band alt" id="watch">
          <div className="wrap">
            <h2>Watch</h2>
            <p className="src intro">Live sessions, videos and video reviews from the past fortnight.</p>
            <ul className="list">
              {issue.watch.map((h) => (
                <HeadlineItem key={h.url} h={h} />
              ))}
            </ul>
          </div>
        </section>
      )}

      <section className="band" id="gigs">
        <div className="wrap">
          <h2>Gigs</h2>
          <h3 className="sub">Just announced</h3>
          <GigTable token={token} rows={issue.justAnnounced} empty="Nothing newly announced in your cities this fortnight." />
          <h3 className="sub">Coming up (next 12 months)</h3>
          <GigTable token={token} rows={issue.comingUp} empty="No gigs found yet for your artists in your cities." />
          <p className="key">{issue.cities.map((c) => c.name).join(", ")} only.</p>
          {issue.picks.length > 0 && (
            <>
              <h3 className="sub">{issue.cities[0]?.name} picks: acclaimed artists, playing soon</h3>
              <p className="src intro">
                Artists playing {issue.cities[0]?.name} in the next six months who have a critically acclaimed album.
              </p>
              <ul className="list">
                {issue.picks.map((p) => (
                  <li key={`${p.artist}-${p.date}`} className="gap">
                    <Pic src={p.album.cover} alt={`${p.album.title} cover`} className="cover-art" />
                    <div className="who">
                      {p.artist}
                      <time>
                        {fmtGigDate(p.date)} · {p.venue}
                      </time>
                    </div>
                    <span className="hl">
                      {p.album.title}
                      {p.album.year && <small className="muted"> ({p.album.year})</small>}
                    </span>
                    <div className="plays">
                      {p.albumPlays > 0
                        ? `You've played this album ${p.albumPlays} ${p.albumPlays === 1 ? "time" : "times"}`
                        : p.follows
                          ? "You haven't played this album yet"
                          : "New to you"}
                    </div>
                    <AcclaimedBy scores={p.album.scores} wikiUrl={p.album.wikiUrl} />
                    <span className="listen">
                      <a className="dz" href={p.album.deezerUrl}>Listen on Deezer ↗</a>
                      <a className="dz" href={p.album.spotifyUrl}>Listen on Spotify ↗</a>
                    </span>{" "}
                    {p.link ? (
                      <a className="dz" href={p.link} rel="noopener sponsored">
                        Tickets ↗
                      </a>
                    ) : null}
                    {p.soldOut && <span className="so">SOLD OUT</span>}
                    <GoingButton token={token} gigId={p.gigId} going={p.going} />
                  </li>
                ))}
              </ul>
            </>
          )}
          {issue.likePicks.length > 0 && (
            <>
              <h3 className="sub">If you like…</h3>
              <p className="src intro">
                Acts playing in {issue.cities[0]?.name} in the next six months that are similar to artists you love.
              </p>
              <ul className="list">
                {issue.likePicks.map((p) => (
                  <li key={`${p.artist}-${p.date}`} className="gap">
                    <div className="who">
                      {p.artist}
                      <time>
                        {fmtGigDate(p.date)} · {p.venue}
                      </time>
                    </div>
                    <span className="hl">If you like {p.because}</span>
                    <div className="plays">Recommended because you play a lot of {p.because}.</div>
                    <span className="listen">
                      <a className="dz" href={p.deezerUrl}>Listen on Deezer ↗</a>
                      <a className="dz" href={p.spotifyUrl}>Listen on Spotify ↗</a>
                    </span>{" "}
                    {p.link ? (
                      <a className="dz" href={p.link} rel="noopener sponsored">
                        Tickets ↗
                      </a>
                    ) : null}
                    {p.soldOut && <span className="so">SOLD OUT</span>}
                    <GoingButton token={token} gigId={p.gigId} going={p.going} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </section>

      {!building && (
        <section className="band">
          <div className="wrap">
            <details className="artists" id="artists">
              <summary>
                This issue covers {issue.covered.length} of the {issue.covered.length + issue.nothingNew.length} artists
                we checked for you
              </summary>
              {issue.covered.length > 0 && (
                <>
                  <h3 className="sub">In this issue</h3>
                  <ul className="chips">
                    {issue.covered.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </>
              )}
              {issue.nothingNew.length > 0 && <p className="off">Nothing new this week: {issue.nothingNew.join(" · ")}</p>}
            </details>
          </div>
        </section>
      )}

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
            Some ticket links may earn a small commission. Data from Last.fm, Skiddle, JamBase, MusicBrainz, Deezer, YouTube and Wikipedia
            (CC BY-SA).
          </p>
          <p className="muted">
            <a href={`/settings/${token}`}>Settings: cities, emails, delete account</a> · <a href="/privacy">Privacy</a>
          </p>
        </div>
      </footer>
    </>
  );
}
