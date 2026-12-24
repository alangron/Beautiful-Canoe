import { findTemplate, parseScore, plain, templateParams } from "./acclaim";

/**
 * The most telling facts on an album's Wikipedia page beyond the scores we already list: prizes won, best placings
 * in critics' lists, top marks from other outlets and how many critics Metacritic counted. Short phrases built only
 * from figures and names on the page, strongest first. Anything ambiguous is left out.
 */
export function albumHighlights(wikitext: string): string[] {
  const text = wikitext.replace(/<!--[\s\S]*?-->/g, "");
  const best = [prize(text), listPlacing(text), topMarks(text, 0.9), criticCount(text)].filter((s): s is string => !!s).slice(0, 2);
  if (best.length) return best;
  const good = topMarks(text, 0.8);
  return good ? [good] : [];
}

/** How the Wikipedia highlights travel with an album's scores, so they need no column of their own. */
export const WIKI_SOURCE = "Wikipedia";

/** Splits an album's stored scores into the reviews and the Wikipedia highlights with their link. Null when the page gave nothing to quote. */
export function splitWiki<S extends { source: string; text: string; url: string | null }>(scores: S[], wikiUrl: string | null) {
  const text = scores.find((s) => s.source === WIKI_SOURCE)?.text;
  return {
    reviews: scores.filter((s) => s.source !== WIKI_SOURCE),
    wiki: wikiUrl && text ? { url: `${wikiUrl}#Critical_reception`, text } : null,
  };
}

/** Plain text of a table cell or sentence: refs gone, formatting templates unwrapped to their last value. */
function clean(s: string): string {
  let t = s.replace(/<ref[^>]*\/>/gi, "").replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, "").replace(/<br\s*\/?>/gi, " ");
  for (let i = 0; i < 4 && t.includes("{{"); i++) {
    t = t.replace(/\{\{([^{}]*)\}\}/g, (_, inner: string) => {
      const [name, ...args] = inner.split("|");
      if (/^\s*(nowrap|small|cent(?:er|re)|nobold|abbr|sort|nom|won|align|left|n\/a|dash)\s*$/i.test(name)) {
        const values = args.filter((a) => !/^\s*\w+\s*=/.test(a));
        return (/abbr/i.test(name) ? values[0] : values.at(-1)) ?? "";
      }
      return "";
    });
  }
  return plain(t).replace(/&nbsp;/g, " ").replace(/&ndash;/g, "–").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}

// ---------- prizes ----------

/** Prizes given to albums, so a song's award is never mistaken for the album's. */
const PRIZE = /\b(Mercury (?:Music )?Prize|Polaris Music Prize|Choice Music Prize|Scottish Album of the Year Award|Welsh Music Prize|Australian Music Prize|Pulitzer Prize for Music|Grammy Awards? for (?:Album of the Year|Best [A-Z][\w&/ -]*? Album))\b/;

function prize(text: string): string | null {
  const lead = clean(
    text
      .split(/^==[^=]/m)[0]
      .replace(/\{\{\s*Infobox[\s\S]*?\n\}\}/i, "")
      // "[[Grammy Award for Best Rap Album|Best Rap Album]]": the full name is the link's target.
      .replace(/\[\[(Grammy Award for [^|\]]+)\|[^\]]*\]\]/g, "$1"),
  );
  for (const sentence of lead.split(/(?<=[.;])\s+/)) {
    const m = new RegExp(`\\b(?:won|winning|win for|winner of|awarded)\\b([^.;]{0,60}?)${PRIZE.source}`).exec(sentence);
    if (!m) continue;
    // The page may be talking about a nomination, or another record's win.
    if (/nominat|shortlist|lost/i.test(m[1]) || /\b(not|never|previous|predecessor|earlier|first album to|song|single)\b/i.test(sentence)) continue;
    return `won the ${m[2].replace("Awards", "Award").replace("Music Prize", (x) => (m[2].startsWith("Mercury") ? "Prize" : x))}`;
  }
  return null;
}

// ---------- critics' lists ----------

type Cell = { text: string; span: number };

/** Splits a wikitable row line into cells, ignoring separators inside links and templates. */
function rowCells(line: string): Cell[] {
  const mark = line[0];
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 1; i < line.length; i++) {
    const two = line.slice(i, i + 2);
    if (two === "[[" || two === "{{") depth++;
    if (two === "]]" || two === "}}") depth--;
    if (depth === 0 && (two === "||" || (mark === "!" && two === "!!"))) {
      out.push(cur);
      cur = "";
      i++;
    } else if (two === "[[" || two === "{{" || two === "]]" || two === "}}") {
      cur += two;
      i++;
    } else cur += line[i];
  }
  out.push(cur);
  return out.map((raw) => {
    const attrs = /^[^|[{]*=[^|[{]*\|(?!\|)/.exec(raw)?.[0] ?? "";
    return { text: clean(raw.slice(attrs.length)), span: Number(/rowspan\s*=\s*"?\s*(\d+)/i.exec(attrs)?.[1]) || 1 };
  });
}

/** A wikitable as a grid of plain text, with rowspans filled in. */
export function tableRows(table: string): string[][] {
  const body = table.replace(/<ref[^>]*\/>/gi, "").replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, "");
  const carry = new Map<number, { text: string; left: number }>();
  const rows: string[][] = [];
  for (const chunk of body.split(/\n\s*\|-[^\n]*/)) {
    const cells = chunk
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => /^[|!]/.test(l) && !/^\|[}+]/.test(l))
      .flatMap(rowCells);
    if (!cells.length) continue;
    const row: string[] = [];
    let next = 0;
    for (let col = 0; next < cells.length || carry.has(col); col++) {
      const above = carry.get(col);
      if (above) {
        row.push(above.text);
        if (--above.left === 0) carry.delete(col);
        continue;
      }
      const c = cells[next++];
      row.push(c.text);
      if (c.span > 1) carry.set(col, { text: c.text, left: c.span - 1 });
    }
    rows.push(row);
  }
  return rows;
}

const KNOWN = /^(the )?(guardian|observer|nme|pitchfork|rolling stone|stereogum|quietus|mojo|uncut|q|the wire|wire|spin|paste|consequence( of sound)?|time|new york times|billboard|decibel|kerrang!?|metal hammer|revolver|npr( music)?|fader|complex|xxl|hiphopdx|line of best fit|crack( magazine)?|loud and quiet|drowned in sound|bbc( radio 6 music)?|popmatters|slant( magazine)?|a\.?v\.? club|under the radar|rough trade|clash|diy|exclaim!?|treble|tiny mix tapes|gorilla vs\.? bear|resident advisor|fact|independent|times|sunday times|entertainment weekly|vulture|los angeles times|brooklynvegan)$/i;
const BROAD = /all[- ]time|of the (decade|century|millennium)|greatest|\b\d{4}s\b|(19|20)\d{2}\s*[–-]\s*(19|20)?\d{2}|before you die/i;

function listPlacing(text: string): string | null {
  const found: { text: string; weight: number }[] = [];
  for (const [table] of text.matchAll(/^\{\|[\s\S]*?^\|\}/gm)) {
    const [head, ...rows] = tableRows(table);
    if (!head) continue;
    const col = (re: RegExp) => head.findIndex((h) => re.test(h));
    const by = col(/^(publication|publisher|critic|source|organi[sz]ation|outlet)/i);
    const accolade = col(/^(accolade|list)/i);
    const list = accolade >= 0 ? accolade : col(/^(work|title)/i);
    const rank = col(/^(rank|position|pos\.?$|placing)/i);
    if (by < 0 || list < 0 || rank < 0) continue;
    for (const r of rows) {
      if (r.length !== head.length) continue; // a merged or malformed row: columns can't be trusted
      const place = /^(?:no\. ?|#)?(\d{1,3})(?:st|nd|rd|th)?$/i.exec(r[rank]);
      const outlet = r[by];
      // Only lists of albums: tables like these also rank songs, covers and artists.
      if (!place || !outlet || outlet.length > 40 || !/album|record|LP/i.test(r[list]) || /song|track|single|cover|artwork/i.test(r[list])) continue;
      const n = Number(place[1]);
      const weight = (n / (BROAD.test(r[list]) ? 10 : 1)) * (KNOWN.test(outlet) ? 1 : 3);
      if (n < 1 || weight > 20) continue;
      found.push({ text: placing(n, outlet, r[list]), weight });
    }
  }
  return found.sort((a, b) => a.weight - b.weight)[0]?.text ?? null;
}

function placing(n: number, outlet: string, list: string): string {
  const esc = outlet.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const name = list
    .replace(/^["“]|["”]$/g, "")
    .replace(new RegExp(`^(?:the )?${esc}(?:['’]s?)?\\s*:?\\s+`, "i"), "")
    .replace(/^the\s+/i, "")
    .replace(/\s+list$/i, "");
  return `No. ${n} in ${outlet}${/s$/i.test(outlet) ? "’" : "’s"} “${name}”`;
}

// ---------- ratings box and Metacritic ----------

/** Listed on their own line already when they meet the bar. */
const ALREADY_LISTED = /^(metacritic|album of the year|aoty|pitchfork|sputnikmusic)/i;
const and = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);

/** The highest mark given by other outlets, if it is at least this share of full marks, naming up to three of them. */
function topMarks(text: string, atLeast: number): string | null {
  const box = findTemplate(text, ["Music ratings", "Album ratings", "Album reviews"]);
  if (!box) return null;
  const p = templateParams(box);
  const marks = new Map<string, { share: number; names: string[] }>();
  for (let i = 1; i <= 30; i++) {
    const name = clean(p[`rev${i}`] ?? "");
    const sc = parseScore(p[`rev${i}score`] ?? "");
    if (!name || ALREADY_LISTED.test(name) || !sc || !(sc.outOf > 0) || sc.value > sc.outOf || sc.value / sc.outOf < atLeast) continue;
    const label = `${sc.value}/${sc.outOf}`;
    const cur = marks.get(label) ?? { share: sc.value / sc.outOf, names: [] };
    cur.names.push(name);
    marks.set(label, cur);
  }
  const best = [...marks].sort(([, a], [, b]) => b.share - a.share || b.names.length - a.names.length)[0];
  return best ? `${best[0]} from ${and(best[1].names.slice(0, 3))}` : null;
}

/** "“universal acclaim” from 36 critics", where the page quotes Metacritic saying so. */
function criticCount(text: string): string | null {
  for (const para of text.split(/\n+/)) {
    if (!/metacritic/i.test(para)) continue;
    const t = clean(para);
    const n = /\b(?:based on|from) (\d{1,3}) (?:\w+ )?(?:reviews|critics)\b/i.exec(t);
    if (n && /["“]universal acclaim["”]/i.test(t)) return `“universal acclaim” from ${n[1]} critics on Metacritic`;
  }
  return null;
}
