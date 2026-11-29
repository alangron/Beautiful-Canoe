export type Section = "hiphop" | "heavy" | "indie";

export const SECTION_TITLES: Record<Section, string> = {
  hiphop: "Hip-hop",
  heavy: "Heavy",
  indie: "Indie & beyond",
};

const HIPHOP = ["hip-hop", "hip hop", "rap", "trap", "grime", "drill", "abstract hip-hop", "underground hip-hop", "boom bap"];
const HEAVY = [
  "metal", "metalcore", "hardcore", "death metal", "black metal", "doom metal", "sludge",
  "mathcore", "grindcore", "post-metal", "thrash metal", "progressive metal", "deathcore",
  "hardcore punk", "screamo", "stoner rock", "djent", "post-hardcore",
];

/** Pick a section from an artist's Last.fm tags (most-used tags first). */
export function sectionFor(tags: string[]): Section {
  for (const tag of tags.slice(0, 5)) {
    if (HIPHOP.includes(tag)) return "hiphop";
    if (HEAVY.includes(tag) || /\bmetal\b|core$/.test(tag)) return "heavy";
  }
  return "indie";
}

const KIDS_TAGS = ["children's music", "childrens music", "kids", "children", "nursery rhymes", "disney", "kids music", "lullaby"];
const XMAS_TAGS = ["christmas", "christmas music", "xmas", "holiday"];
const KIDS_NAMES = [/kpop demon hunters/i, /huntr\/?x/i, /^bluey/i, /cocomelon/i, /pinkfong/i, /baby shark/i, /^disney/i, /encanto/i, /^frozen/i, /^moana/i];

/** Artists treated as children's or seasonal listening, hidden when a reader asks. */
export function isKidsOrXmas(name: string, tags: string[]): boolean {
  if (KIDS_NAMES.some((re) => re.test(name))) return true;
  const top = tags.slice(0, 3);
  return top.some((t) => KIDS_TAGS.includes(t) || XMAS_TAGS.includes(t));
}

/** Headlines about Christmas releases are skipped for readers who hide kids' and Christmas music. */
export function isXmasHeadline(title: string): boolean {
  return /\b(christmas|xmas|holiday (album|single|song))\b/i.test(title);
}
