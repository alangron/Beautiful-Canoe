import Parser from "rss-parser";
import { escapeRegExp, isTrackingPixel } from "./text";

export type Feed = { name: string; url: string };

/**
 * Outlets to read each week. RSS gives the original headline and URL, so the
 * magazine links straight to the real article. Feeds that fail are skipped.
 * TODO: confirm each URL still serves a feed before launch.
 */
export const FEEDS: Feed[] = [
  { name: "Stereogum", url: "https://stereogum.com/feed" },
  { name: "Pitchfork", url: "https://pitchfork.com/feed/feed-news/rss" },
  { name: "Pitchfork", url: "https://pitchfork.com/feed/feed-album-reviews/rss" },
  { name: "The Quietus", url: "https://thequietus.com/feed" },
  { name: "BrooklynVegan", url: "https://www.brooklynvegan.com/feed/" },
  { name: "The Line of Best Fit", url: "https://www.thelineofbestfit.com/feed" },
  { name: "Aquarium Drunkard", url: "https://aquariumdrunkard.com/feed/" },
  { name: "Bandcamp Daily", url: "https://daily.bandcamp.com/feed" },
  { name: "NPR Music", url: "https://feeds.npr.org/1039/rss.xml" },
  { name: "JamBase", url: "https://www.jambase.com/feed" },
  { name: "Passion of the Weiss", url: "https://www.passionweiss.com/feed/" },
  { name: "HipHopDX", url: "https://hiphopdx.com/rss/news.xml" },
  { name: "Heavy Blog Is Heavy", url: "https://www.heavyblogisheavy.com/feed/" },
  { name: "Invisible Oranges", url: "https://www.invisibleoranges.com/feed/" },
  { name: "Lambgoat", url: "https://lambgoat.com/rss/" },
  { name: "ThePRP", url: "https://www.theprp.com/feed/" },
  { name: "Kerrang!", url: "https://www.kerrang.com/feed.rss" },
];

/**
 * Live sessions, official-video and review channels, for the Watch section.
 * YouTube channel feeds need no key. Feeds that fail are skipped.
 */
export const VIDEO_FEEDS: Feed[] = [
  { name: "KEXP", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC3I2GFN_F8WudD_2jUZbojA" },
  { name: "NPR Music (Tiny Desk)", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC4eYXhJI4-7wSWc8UNRwD4A" },
  { name: "COLORS", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC2Qw1dzXDBAZPwS7zm37g8g" },
  { name: "Audiotree", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCWjmAUHmajb1-eo5WKk_22A" },
  { name: "theneedledrop", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCt7fwAhXDy3oNFTAzF2o8Pw" },
  { name: "BBC Music", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCZtDUmC3W7j25XHZWFT_XgQ" },
  { name: "BBC Radio 1", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC-FQUIVQ-bZiefzBiQAa8Fw" },
  { name: "BBC Radio 6 Music", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCqV-eYI6gwAYxQowEWosBkA" },
  { name: "triple j", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCd2KNtfphz8HvYzM4pwtHmg" },
  { name: "Genius", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCyFZMEnm1il5Wv3a6tPscbA" },
  { name: "Pitchfork", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC7kI8WjpCfFoMSNDuRh_4lA" },
  { name: "Paste", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC_PscE_7n8SiMspieMGMK_A" },
  { name: "WFUV", url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCCpd6qvE03uwMqoHwMfulSg" },
];

export type FeedItem = {
  title: string;
  url: string;
  source: string;
  publishedAt: Date;
  kind?: "news" | "video";
  summary?: string | null;
  imageUrl?: string | null;
};

type MediaAttrs = { $?: { url?: string; medium?: string; type?: string; width?: string } };
type RawItem = {
  mediaGroup?: { "media:description"?: string[]; "media:thumbnail"?: MediaAttrs[] };
  mediaContent?: MediaAttrs | MediaAttrs[];
  mediaThumbnail?: MediaAttrs | MediaAttrs[];
  contentEncoded?: string;
  enclosure?: { url?: string; type?: string };
  content?: string;
};

/** The story's picture: media:content or media:thumbnail, an image enclosure, else the first <img> in the content. */
export function feedImage(i: RawItem): string | null {
  const list = (v?: MediaAttrs | MediaAttrs[]) => (Array.isArray(v) ? v : v ? [v] : []);
  const media = [...list(i.mediaContent), ...list(i.mediaThumbnail), ...(i.mediaGroup?.["media:thumbnail"] ?? [])]
    .map((m) => m.$)
    .filter((m) => m?.url && (!m.medium || m.medium === "image") && (!m.type || m.type.startsWith("image")));
  const pick = media.sort((a, b) => Number(b?.width ?? 0) - Number(a?.width ?? 0))[0]?.url;
  const enc = i.enclosure?.url && (!i.enclosure.type || i.enclosure.type.startsWith("image")) ? i.enclosure.url : undefined;
  const img = [...(i.contentEncoded ?? i.content ?? "").matchAll(/<img[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1]).find((u) => !isTrackingPixel(u));
  const url = pick ?? enc ?? img;
  return url && /^https:\/\//.test(url) ? url.replace(/&amp;/g, "&") : null;
}

const SUMMARY_MAX = 240;

/** Plain-text standfirst from a feed item: tags and entities stripped, cut at a word near SUMMARY_MAX. */
export function cleanSummary(raw: string | null | undefined, title = ""): string | null {
  if (!raw) return null;
  let t = raw
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#8217;|&rsquo;/g, "\u2019")
    .replace(/&#8216;|&lsquo;/g, "\u2018")
    .replace(/&#8220;|&ldquo;/g, "\u201c")
    .replace(/&#8221;|&rdquo;/g, "\u201d")
    .replace(/&#8211;|&ndash;/g, "\u2013")
    .replace(/&#8212;|&mdash;/g, "\u2014")
    .replace(/&#8230;|&hellip;/g, "\u2026")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  // Feeds often end with "The post X appeared first on Y" or "[…]" or "Continue reading".
  t = t.replace(/\s*(The post .* appeared first on .*|Continue reading.*|Read more.*|\[(…|\.\.\.)\])$/i, "").trim();
  if (!t || t.toLowerCase() === title.toLowerCase().trim()) return null;
  if (t.length > SUMMARY_MAX) {
    const cut = t.slice(0, SUMMARY_MAX);
    t = `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 160)).replace(/[\s,;:.\u2013\u2014-]+$/, "")}\u2026`;
  }
  return t;
}

export async function readFeed(feed: Feed, kind: "news" | "video" = "news"): Promise<FeedItem[]> {
  const parser: Parser<object, RawItem> = new Parser({
    timeout: 15000,
    headers: { "User-Agent": "BeautifulCanoe/0.1" },
    customFields: {
      item: [
        ["media:group", "mediaGroup"],
        ["media:content", "mediaContent", { keepArray: true }],
        ["media:thumbnail", "mediaThumbnail", { keepArray: true }],
        ["content:encoded", "contentEncoded"],
      ],
    },
  });
  const out = await parser.parseURL(feed.url);
  return out.items
    .filter((i) => i.title && i.link)
    // Shorts are mostly clips and chat, not sessions or reviews.
    .filter((i) => kind !== "video" || !i.link!.includes("/shorts/"))
    .map((i) => ({
      title: i.title!.trim(),
      url: i.link!,
      source: feed.name,
      publishedAt: new Date(i.isoDate ?? i.pubDate ?? Date.now()),
      kind,
      summary: cleanSummary(i.contentSnippet ?? i.summary ?? i.content ?? i.mediaGroup?.["media:description"]?.[0], i.title),
      imageUrl: feedImage(i),
    }));
}

export type ArtistName = { key: string; name: string };

/** Words outlets capitalise or not as their style goes ("Queens of the Stone Age", "Queens Of The Stone Age"). */
const SMALL = new Set("a an the of on in to for at by from with or".split(" "));

/** Accents and curly quotes differ between outlets and Last.fm, so neither counts. */
const fold = (t: string) =>
  t
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u201c\u201d]/g, '"');

const anyCase = (t: string) =>
  [...t].map((c) => (c.toLowerCase() !== c.toUpperCase() ? `[${c.toLowerCase()}${c.toUpperCase()}]` : escapeRegExp(c))).join("");

/** The ways an outlet may write an artist's name, as a regular expression. */
function namePattern(name: string): string {
  const words = fold(name).trim().split(/\s+/);
  const wordPattern = (w: string, i: number) => {
    if (/^(&|\+|and)$/i.test(w)) return "(?:&|\\+|[aA][nN][dD])";
    if (i > 0 && SMALL.has(w.toLowerCase())) return anyCase(w);
    const first = [...w][0];
    // One-word names written in capitals (CAN, HEALTH) or short ones in lower case are often ordinary words: exact only.
    if (words.length === 1 && (w === w.toUpperCase() || (first === first.toLowerCase() && w.length < 6))) return escapeRegExp(w);
    // A capital stays a capital, so "Wednesday" isn't found in "out on wednesday".
    const start = first === first.toLowerCase() ? anyCase(first) : escapeRegExp(first);
    return start + anyCase(w.slice(first.length));
  };
  const parts = words.map(wordPattern);
  // "Smashing Pumpkins" for The Smashing Pumpkins, but never "National" for The National.
  if (words.length > 2 && /^the$/i.test(words[0])) return `(?:${parts[0]}\\s+)?${parts.slice(1).join("\\s+")}`;
  return parts.join("\\s+");
}

/**
 * Build a matcher that finds which artists a headline mentions, allowing for
 * how outlets style names (see namePattern). Matching is on whole words and
 * minds capitals, because headlines capitalise names: "Wednesday Announce
 * Tour" matches the band, "out on wednesday" does not. Very short names
 * (under 3 letters) are skipped to avoid noise.
 */
export function makeMatcher(names: ArtistName[]) {
  const patterns = names
    .filter((a) => a.name.replace(/[^\p{L}\p{N}]/gu, "").length >= 3)
    .map((a) => ({
      key: a.key,
      re: new RegExp(`(^|[^\\p{L}\\p{N}])${namePattern(a.name)}($|[^\\p{L}\\p{N}])`, "u"),
    }));
  return (title: string): string[] => {
    const text = fold(title);
    const hits = new Set<string>();
    for (const p of patterns) if (p.re.test(text)) hits.add(p.key);
    return [...hits];
  };
}
