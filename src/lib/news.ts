import Parser from "rss-parser";
import { escapeRegExp } from "./text";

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
];

export type FeedItem = { title: string; url: string; source: string; publishedAt: Date; kind?: "news" | "video" };

export async function readFeed(feed: Feed, kind: "news" | "video" = "news"): Promise<FeedItem[]> {
  const parser = new Parser({ timeout: 15000, headers: { "User-Agent": "BeautifulCanoe/0.1" } });
  const out = await parser.parseURL(feed.url);
  return out.items
    .filter((i) => i.title && i.link)
    .map((i) => ({
      title: i.title!.trim(),
      url: i.link!,
      source: feed.name,
      publishedAt: new Date(i.isoDate ?? i.pubDate ?? Date.now()),
      kind,
    }));
}

export type ArtistName = { key: string; name: string };

/**
 * Build a matcher that finds which artists a headline mentions.
 * Matching is case-sensitive on whole words, because headlines capitalise
 * names: "Wednesday Announce Tour" matches the band, "out on wednesday" does
 * not. Very short names (under 3 letters) are skipped to avoid noise.
 */
export function makeMatcher(names: ArtistName[]) {
  const patterns = names
    .filter((a) => a.name.replace(/\W/g, "").length >= 3)
    .map((a) => ({
      key: a.key,
      re: new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(a.name)}($|[^\\p{L}\\p{N}])`, "u"),
    }));
  return (title: string): string[] => {
    const hits = new Set<string>();
    for (const p of patterns) if (p.re.test(title)) hits.add(p.key);
    return [...hits];
  };
}
