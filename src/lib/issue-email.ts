import { splitWiki } from "./highlights";
import { HOMEWORK_TITLE, homeworkAnchor } from "./homework";
import type { GigRow, Headline, Issue, ReleaseRow } from "./issue";
import { type RecItem, type RecText, recommendations } from "./recommendations";

type Links = { issueUrl: string; unsubscribeUrl: string; settingsUrl?: string; kofiUrl?: string; feedbackEmail?: string; first?: boolean };
type ScoreList = { source: string; text: string; url: string | null }[];

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const RED = "#d51007";
const SANS = "Arial,Helvetica,sans-serif";
const SERIF = "Georgia,'Times New Roman',serif";
const day = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const short = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const long = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

function h2(title: string) {
  return `<h2 style="font-family:Impact,'Anton',${SANS};font-size:26px;font-weight:normal;letter-spacing:.5px;margin:28px 0 8px;border-top:4px solid #111;padding-top:10px">${esc(title)}</h2>`;
}
function h3(title: string) {
  return `<h3 style="font-family:Impact,'Anton',${SANS};font-size:20px;font-weight:normal;letter-spacing:.3px;margin:22px 0 4px">${esc(title)}</h3>`;
}
function intro(text: string) {
  return `<p style="font-family:${SANS};font-size:13px;color:#666;margin:0 0 10px">${esc(text)}</p>`;
}
function who(text: string) {
  return `<div style="font-family:${SANS};font-size:12px;font-weight:bold;text-transform:uppercase;letter-spacing:.5px;color:${RED}">${esc(text)}</div>`;
}
function link(href: string, text: string, style = "color:#111") {
  return `<a href="${esc(href)}" style="${style}">${esc(text)}</a>`;
}
function scores(list: ScoreList, wikiUrl: string | null, label = "") {
  const { reviews, wiki } = splitWiki(list, wikiUrl);
  const parts = reviews.map((s) => (s.url ? link(s.url, `${s.source} ${s.text}`) : esc(`${s.source} ${s.text}`)));
  if (wiki) parts.push(`${esc(wiki.text)} (${link(wiki.url, "Wikipedia")})`);
  return parts.length ? `<div style="font-family:${SANS};font-size:13px;margin:2px 0">${label ? `<b style="color:#666">${label}</b> ` : ""}${parts.join(" · ")}</div>` : "";
}
function deezer(href: string, spotify: string) {
  return `<div style="font-family:${SANS};font-size:13px;font-weight:bold;margin:4px 0">${link(href, "Listen on Deezer ↗")} &nbsp;·&nbsp; ${link(spotify, "Listen on Spotify ↗")}</div>`;
}
function item(inner: string) {
  return `<div style="padding:10px 0;border-bottom:1px solid #ddd;overflow:hidden">${inner}</div>`;
}
function summary(s: string | null, size = 15) {
  return s ? `<div style="font-family:${SERIF};font-size:${size}px;line-height:1.45;color:#333;margin:2px 0 4px">${esc(s)}</div>` : "";
}
function also(h: Headline) {
  return h.also?.length ? ` · also ${h.also.map((a) => link(a.url, a.source, "color:#666")).join(", ")}` : "";
}
function pic(src: string | null | undefined, style: string) {
  return src ? `<img src="${esc(src)}" alt="" width="560" style="display:block;width:100%;height:auto;${style}">` : "";
}
function cover(src: string | null | undefined) {
  return src ? `<img src="${esc(src)}" alt="" width="80" height="80" style="float:right;width:80px;height:80px;margin:0 0 6px 10px">` : "";
}
function headline(h: Headline) {
  return item(
    `${pic(h.image, "max-height:300px;object-fit:cover;margin:0 0 6px")}${who(`${h.artists.join(" · ")} · ${short(h.date)}`)}<div style="font-family:${SERIF};font-size:18px;line-height:1.3;margin:2px 0">${link(h.url, h.title, "color:#111;text-decoration:none")}</div>${summary(h.summary)}<div style="font-family:${SANS};font-size:12px;color:#666">${esc(h.source)}${also(h)}</div>`,
  );
}
function release(r: ReleaseRow, withReviews: boolean) {
  const reviews = withReviews
    ? scores(r.scores, r.wikiUrl) || `<div style="font-family:${SANS};font-size:13px;color:#666">No review scores found yet.</div>`
    : "";
  return item(
    `${cover(r.cover)}${who(`${r.artist} · ${day(r.date)}`)}<div style="font-family:${SERIF};font-size:18px;margin:2px 0">${esc(r.title)}${r.type === "EP" ? " (EP)" : ""}</div>${reviews}${deezer(r.deezerUrl, r.spotifyUrl)}`,
  );
}
const plain = (t: RecText) => t.map((x) => (typeof x === "string" ? x : "b" in x ? x.b : x.i)).join("");
const rich = (t: RecText) =>
  t.map((x) => (typeof x === "string" ? esc(x) : "b" in x ? `<b style="color:${RED}">${esc(x.b)}</b>` : `<i>${esc(x.i)}</i>`)).join("");
/** One album in any Recommendations subsection. */
function recommendation(r: RecItem) {
  const tickets = r.gig
    ? `<div style="font-family:${SANS};font-size:13px;font-weight:bold">${r.gig.link ? link(r.gig.link, "Tickets ↗") : ""}${r.gig.soldOut ? ` <span style="color:${RED}">SOLD OUT</span>` : ""}${r.gig.going ? ` <span style="color:${RED}">GOING</span>` : ""}</div>`
    : "";
  return item(
    `${cover(r.cover)}${who(`${r.artist}${r.when ? ` · ${r.when}` : ""}`)}<div style="font-family:${SERIF};font-size:18px;margin:2px 0">${esc(r.title)}</div>${r.why.length ? `<div style="font-family:${SANS};font-size:13px;margin:2px 0">${rich(r.why)}</div>` : ""}${scores(r.scores ?? [], r.wikiUrl ?? null, "Acclaimed by")}${deezer(r.deezerUrl, r.spotifyUrl)}${tickets}`,
  );
}
function gigTable(rows: GigRow[]) {
  const tr = rows
    .map(
      (r) =>
        `<tr><td style="padding:6px 8px 6px 0;white-space:nowrap;vertical-align:top;width:90px">${esc(day(r.date))}</td><td style="padding:6px 8px;vertical-align:top"><b>${esc(r.artist)}</b>${r.going ? ` <b style="color:${RED};font-size:11px">GOING</b>` : ""}<br><span style="color:#666">${esc(`${r.venue}, ${r.city}`)}</span>${r.soldOut ? ` <b style="color:${RED}">SOLD OUT</b>` : ""}</td><td style="padding:6px 0;vertical-align:top;white-space:nowrap">${r.link ? link(r.link, "Tickets") : ""}</td></tr>`,
    )
    .join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;font-family:${SANS};font-size:14px;border-collapse:collapse">${tr}</table>`;
}

/** The weekly issue as an email: the same sections as the web page, linking to the full issue. */
export function renderIssueEmail(issue: Issue, links: Links): { subject: string; html: string; text: string } {
  const subject = links.first
    ? `Your first Beautiful Canoe${issue.lead ? `: ${issue.lead.title}` : ""}`
    : `Beautiful Canoe #${issue.number}: ${issue.lead ? issue.lead.title : "your week in music"}`;
  const body: string[] = [];
  const text: string[] = [`BEAUTIFUL/CANOE · Issue ${issue.number} · Week of ${long(issue.weekOf)}`, ""];
  if (links.first) {
    const welcome =
      "Welcome to your first issue, built from what you listen to on Last.fm. A new edition arrives every Saturday morning. Gaps in your collection and hometown picks fill out over your first week, as we look up reviews of your artists' albums.";
    body.push(`<p style="font-family:${SANS};font-size:14px;background:#f4f3f0;border-left:4px solid ${RED};padding:10px 12px;margin:0 0 18px">${esc(welcome)}</p>`);
    text.push(welcome, "");
  }

  if (issue.lead) {
    body.push(
      `${who(issue.lead.artists[0])}<h1 style="font-family:Impact,'Anton',${SANS};font-size:34px;line-height:1.05;font-weight:normal;margin:4px 0 6px">${link(issue.lead.url, issue.lead.title, "color:#111;text-decoration:none")}</h1>${pic(issue.lead.image, "max-height:360px;object-fit:cover;margin:4px 0 8px")}${summary(issue.lead.summary, 17)}<div style="font-family:${SANS};font-size:13px;color:#666">${esc(issue.lead.source)} · ${short(issue.lead.date)}${also(issue.lead)}</div>`,
    );
    text.push(`${issue.lead.title} (${issue.lead.source}) ${issue.lead.url}`, "");
  }

  if (issue.yourTickets.length) {
    // A reminder for anything in the coming week, so nobody forgets a show they bought months ago.
    const weekEnd = new Date(issue.weekOf.getTime() + 8 * 86_400_000).toISOString().slice(0, 10);
    // The albums fold out on the issue page; an email can't fold, so it links to them.
    const homework = (gigId: string) => {
      const h = issue.homework.find((x) => x.gigIds[0] === gigId && x.acts.length > 0);
      return h && { text: `${HOMEWORK_TITLE}: ${h.acts.length} ${h.acts.length === 1 ? "album" : "albums"} to play`, url: `${links.issueUrl}#${homeworkAnchor(h)}` };
    };
    const rows = issue.yourTickets
      .map((t) => {
        const soon = t.date < weekEnd;
        const hw = homework(t.id);
        return `<div style="margin:0 0 8px"><b>${esc(day(t.date))}</b>${soon ? ` <b style="color:${RED};font-size:11px">THIS WEEK</b>` : ""}<br>${esc(t.artist)} · ${esc(`${t.venue}, ${t.city}`)}${hw ? `<br>${link(hw.url, `${hw.text} →`)}` : ""}</div>`;
      })
      .join("");
    body.push(
      `<div style="font-family:${SANS};font-size:14px;background:#f4f3f0;border-top:5px solid ${RED};padding:12px 14px;margin:14px 0 4px"><div style="font-family:Impact,'Anton',${SANS};font-size:20px;margin:0 0 8px">Your tickets</div>${rows}</div>`,
    );
    text.push(
      "YOUR TICKETS",
      ...issue.yourTickets.flatMap((t) => {
        const hw = homework(t.id);
        return [`- ${t.date} ${t.artist} · ${t.venue}, ${t.city}${t.date < weekEnd ? " (THIS WEEK)" : ""}`, ...(hw ? [`  ${hw.text}: ${hw.url}`] : [])];
      }),
      "",
    );
  }

  issue.sections.forEach((s, i) => {
    body.push(h2(s.title));
    if (i === 0) body.push(intro("Headlines about your artists from the past fortnight. Each one links to the original article."));
    body.push(...s.items.map(headline));
    text.push(s.title.toUpperCase(), ...s.items.map((h) => `- ${h.artists.join(", ")}: ${h.title} (${h.source}) ${h.url}`), "");
  });
  if (issue.outNow.length) {
    body.push(h2("Out now"), intro("New albums and EPs from the past fortnight, with their reviews so far."), ...issue.outNow.map((r) => release(r, true)));
    text.push("OUT NOW", ...issue.outNow.map((r) => `- ${r.artist}: ${r.title} (${r.date}) ${r.deezerUrl}`), "");
  }
  const recs = recommendations(issue);
  if (recs.length) {
    body.push(h2("Recommendations"));
    text.push("RECOMMENDATIONS");
    for (const g of recs) {
      body.push(h3(g.title), intro(g.intro), ...g.items.map(recommendation));
      text.push(`${g.title}:`, ...g.items.map((r) => `- ${r.artist}: ${r.title}${r.when ? ` (${r.when})` : ""}${r.why.length ? ` · ${plain(r.why)}` : ""} ${r.gig?.link ?? r.deezerUrl}`));
      for (const n of g.notes) {
        body.push(`<p style="font-family:${SANS};font-size:13px">${link(`${links.issueUrl}#${g.id}`, `${n.summary} →`)}</p>`);
        text.push(`${n.summary}: ${links.issueUrl}#${g.id}`);
      }
      if (g.more.length) {
        const all = g.items.length + g.more.length;
        body.push(`<p style="font-family:${SANS};font-size:13px">${link(`${links.issueUrl}#${g.id}`, `See all ${all} →`)}</p>`);
        text.push(`See all ${all}: ${links.issueUrl}#${g.id}`);
      }
    }
    text.push("");
  }
  if (issue.radar.length) {
    body.push(h2("Release radar"), intro("Every upcoming album and EP with a confirmed release date."), ...issue.radar.map((r) => release(r, false)));
    text.push("RELEASE RADAR", ...issue.radar.map((r) => `- ${r.date} ${r.artist}: ${r.title}`), "");
  }
  if (issue.watch.length) {
    body.push(h2("Watch"), ...issue.watch.map(headline));
    text.push("WATCH", ...issue.watch.map((h) => `- ${h.title} (${h.source}) ${h.url}`), "");
  }

  const cities = issue.cities.map((c) => c.name).join(", ");
  body.push(h2("Gigs"));
  text.push(`GIGS (${cities})`);
  if (issue.justAnnounced.length) {
    body.push(intro("Just announced"), gigTable(issue.justAnnounced));
    text.push("Just announced:", ...issue.justAnnounced.map((g) => `- ${g.date} ${g.artist}, ${g.venue}, ${g.city} ${g.link ?? ""}`));
  }
  const coming = issue.comingUp.slice(0, 10);
  if (coming.length) {
    body.push(intro("Coming up"), gigTable(coming));
    if (issue.comingUp.length > coming.length) {
      body.push(`<p style="font-family:${SANS};font-size:13px">${link(`${links.issueUrl}#gigs`, `See all ${issue.comingUp.length} gigs →`)}</p>`);
    }
    text.push("Coming up:", ...coming.map((g) => `- ${g.date} ${g.artist}, ${g.venue}, ${g.city} ${g.link ?? ""}`));
  }
  if (!issue.justAnnounced.length && !coming.length) {
    body.push(intro(`No gigs found for your artists in ${cities} yet.`));
  }
  const checkedCount = issue.covered.length + issue.nothingNew.length;
  body.push(
    `<p style="font-family:${SANS};font-size:13px;color:#666;margin:24px 0 0">This issue covers ${issue.covered.length} of the ${checkedCount} artists we checked for you. ${link(`${links.issueUrl}#artists`, "See which", "color:#666")}</p>`,
  );
  text.push("", `This issue covers ${issue.covered.length} of the ${checkedCount} artists we checked for you.`);
  text.push("", `Full issue: ${links.issueUrl}`, ...(links.settingsUrl ? [`Share your edition: ${links.settingsUrl}#share`, `Settings: ${links.settingsUrl}`] : []), `Unsubscribe: ${links.unsubscribeUrl}`);

  // A fresh message, because a reply quotes the whole issue and its many links get it filed as spam.
  const feedback = links.feedbackEmail && `mailto:${links.feedbackEmail}?subject=${encodeURIComponent("Beautiful Canoe feedback")}`;
  if (feedback) text.push(`Spotted a mistake, or have an idea? Write to ${links.feedbackEmail}`);

  const html = `<!doctype html><html><body style="margin:0;background:#f4f3f0"><div style="max-width:620px;margin:0 auto;background:#fff;padding:24px 22px;color:#111">
<div style="font-family:Impact,'Anton',${SANS};font-size:44px;line-height:1;letter-spacing:1px">BEAUTIFUL<span style="color:${RED}">/</span>CANOE</div>
<div style="font-family:${SANS};font-size:13px;font-weight:bold;border-bottom:6px solid #111;padding:6px 0 10px;margin-bottom:16px">Issue ${issue.number} · Week of ${esc(long(issue.weekOf))} · ${link(links.issueUrl, "Read on the web")}</div>
${body.join("\n")}
<div style="margin-top:28px;border-top:4px solid #111;padding-top:12px;font-family:${SANS};font-size:12px;color:#666;line-height:1.6">
<p style="margin:0 0 6px">${link(links.issueUrl, "Read the full issue on the web", "color:#111;font-weight:bold")}</p>
${links.settingsUrl ? `<p style="margin:0 0 6px">Know someone who'd like this? ${link(`${links.settingsUrl}#share`, "Share your edition", "color:#111;font-weight:bold")}</p>` : ""}
${feedback ? `<p style="margin:0 0 6px">Spotted a mistake, or have an idea? ${link(feedback, "Send feedback", "color:#111;font-weight:bold")}</p>` : ""}
${links.kofiUrl ? `<p style="margin:0 0 6px">Beautiful Canoe is free and ad-free. ${link(links.kofiUrl, "Buy me a beer")} to help keep it afloat.</p>` : ""}
<p style="margin:0 0 6px">Data from Last.fm, Skiddle, JamBase, MusicBrainz, Deezer and Wikipedia (CC BY-SA). Pictures belong to their publishers.</p>
<p style="margin:0">You get this because you signed up at Beautiful Canoe. ${links.settingsUrl ? `${link(links.settingsUrl, "Settings", "color:#666")} · ` : ""}${link(links.unsubscribeUrl, "Unsubscribe", "color:#666")}</p>
</div></div></body></html>`;
  return { subject, html, text: text.join("\n") };
}
