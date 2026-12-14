/**
 * Broad genres an artist's Last.fm tags are filed under. Each reader's issue gets
 * sections for the genres they actually listen to, so nothing is filtered out:
 * a tag that fits none of these becomes its own genre (e.g. "Soundtrack").
 * For each tag, the first matching genre wins, so order matters (e.g. "indie pop"
 * is Indie & rock, not Pop).
 */
export const GENRES: { key: string; title: string; re: RegExp }[] = [
  { key: "hiphop", title: "Hip-hop", re: /hip[- ]?hop|\brap\b|trap|grime|drill|boom bap/ },
  { key: "heavy", title: "Heavy", re: /metal|core$|hardcore|sludge|\bdoom\b|grind|djent|screamo|stoner/ },
  { key: "jazz", title: "Jazz", re: /jazz|bebop|\bbop\b|big band|free improvisation/ },
  { key: "punk", title: "Punk", re: /^punk|punk rock|pop punk|skate punk|oi!|street punk/ },
  { key: "electronic", title: "Electronic", re: /electronic|electronica|techno|house|\bidm\b|ambient|drum and bass|dnb|dubstep|synthwave|downtempo|trip[- ]hop|\bedm\b|\bdance\b|breakbeat|jungle|garage house|uk garage/ },
  { key: "soul", title: "Soul & R&B", re: /soul|r&b|rnb|rhythm and blues|funk|gospel|disco|motown/ },
  { key: "folk", title: "Folk & country", re: /folk|country|americana|bluegrass|singer-songwriter|alt-country/ },
  { key: "classical", title: "Classical", re: /classical|minimalism|baroque|opera|orchestral|composer|chamber/ },
  { key: "experimental", title: "Experimental", re: /experimental|noise|avant-garde|drone|musique concrete/ },
  { key: "global", title: "Global", re: /afrobeat|reggae|dub$|latin|bossa nova|samba|world|cumbia|highlife|k-pop|j-pop/ },
  { key: "indie", title: "Indie & rock", re: /indie|alternative|rock|shoegaze|post-punk|new wave|dream pop|lo-fi|emo|grunge|psychedelic|garage|britpop|slowcore|math/ },
  { key: "pop", title: "Pop", re: /pop/ },
  { key: "blues", title: "Blues", re: /blues/ },
];

/** Tags that say nothing about the music: places, decades, "seen live", vocalists and the like. */
const NOISE =
  /seen live|favou?rites?|^\d0s$|^\d{4}s?$|vocalists?|^(british|american|english|uk|usa|canadian|australian|irish|scottish|welsh|german|french|swedish|japanese|sheffield|london|manchester|nyc|new york|los angeles|chicago)$|^(male|female)|beautiful|awesome|love|chill|mellow|under \d+ listeners|albums i own|spotify/;

const titleCase = (t: string) => t.replace(/\b\w/g, (c) => c.toUpperCase());

/** An artist's genre from their Last.fm tags (most-used first). Untagged artists get "Other". */
export function genreFor(tags: string[]): { key: string; title: string } {
  const useful = tags.map((t) => t.toLowerCase().trim()).filter((t) => t && !NOISE.test(t)).slice(0, 5);
  for (const tag of useful) {
    const g = GENRES.find((x) => x.re.test(tag));
    if (g) return { key: g.key, title: g.title };
  }
  return useful[0] ? { key: `tag:${useful[0]}`, title: titleCase(useful[0]) } : { key: "other", title: "Other" };
}

/** Sections a reader's issue shows: their top 3 genres by listening, the rest grouped as "More from your artists". */
export const MAX_SECTIONS = 3;
export const MORE_SECTION = { key: "more", title: "More news from your artists" };

export function readerSections(weights: { genre: { key: string; title: string }; weight: number }[]) {
  const total = new Map<string, { key: string; title: string; weight: number }>();
  for (const { genre, weight } of weights) {
    const cur = total.get(genre.key) ?? { ...genre, weight: 0 };
    cur.weight += weight;
    total.set(genre.key, cur);
  }
  const ranked = [...total.values()].sort((a, b) => b.weight - a.weight);
  const shown = ranked.slice(0, MAX_SECTIONS);
  return { sections: shown.map(({ key, title }) => ({ key, title: `${title} news` })), keys: new Set(shown.map((g) => g.key)) };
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
