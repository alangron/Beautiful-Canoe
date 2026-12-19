"""Builds data/acclaim-seed.json from two public datasets, keeping acclaimed albums only.

- Pitchfork: github.com/moussmo/pitchfork-album-reviews-dataset (26k reviews, 1999 to April 2024).
  Kept: Best New Music, or a score of 7.5 or more.
- The Needle Drop: github.com/jaxonmcneil/the-needledrop, all_needledrop_ratings.csv.
  Kept: a score of 8 or more, or CLASSIC.

Usage: python3 scripts/build-acclaim-seed.py PITCHFORK_CSV NEEDLEDROP_CSV
Each row: [artist, album, release year or null, outlet, score text, pick label or null].
"""
import csv, json, re, sys

# Compilations, live albums, box sets and soundtracks aren't an act's albums to start with.
NOT_ALBUM = re.compile(r"greatest hits|best of|\blive (at|in|from|[0-9])|\blive$|anthology|collection|sessions|volumes|box set|b-sides|rarities|demos|singles|soundtrack|\bost\b|remixe?s?\b|1[0-9]{3}\s*[-–]\s*[0-9]|[0-9]{2}\s*[-–]\s*[’']?[0-9]{2}", re.I)
# "Disintegration [Deluxe Edition]" is still Disintegration.
EDITION = re.compile(r"\s*[\[(:][^\])]*\b(edition|deluxe|reissue|anniversary|expanded|remaster(ed)?)\b[^\])]*[\])]?\s*$", re.I)


def album_title(t):
    return EDITION.sub("", t).strip()


pf_path, nd_path = sys.argv[1], sys.argv[2]
rows = []
for r in csv.DictReader(open(pf_path, encoding="utf-8")):
    try:
        score = float(r["score"])
    except ValueError:
        continue
    bnm = r["best_new_music"].strip() in ("1", "True", "true")
    if not (bnm or score >= 7.5):
        continue
    if r["artist"].strip().lower() == "various artists" or NOT_ALBUM.search(album_title(r["album_name"])):
        continue
    # The album's own release year, not the year Pitchfork reviewed it (reissues are reviewed decades later).
    year = (r.get("release_year") or "").split(".")[0] or r.get("review_date_year")
    rows.append([r["artist"].strip(), album_title(r["album_name"]), int(year) if year and year.isdigit() else None,
                 "Pitchfork", f"{score:.1f}", "Best New Music" if bnm else None])

lines = open(nd_path, encoding="utf-8").read().splitlines()
start = next(i for i, l in enumerate(lines) if l.startswith("ARTISTS,"))
for r in csv.reader(lines[start + 1:]):
    if len(r) < 3 or not r[0].strip() or not r[1].strip() or NOT_ALBUM.search(r[1]):
        continue
    s = r[2].strip().upper()
    if s == "CLASSIC":
        rows.append([r[0].strip(), r[1].strip(), None, "The Needle Drop", "classic", "Classic"])
        continue
    try:
        n = float(s)
    except ValueError:
        continue
    if n >= 8:
        rows.append([r[0].strip(), r[1].strip(), None, "The Needle Drop", f"{n:g}/10", None])

rows = [r for r in rows if len(r[0]) < 100 and len(r[1]) < 150]
# One row per album and outlet: the earliest year (the original, not a reissue) and the best score.
best = {}
for r in rows:
    k = (r[0].lower(), r[1].lower(), r[3])
    cur = best.get(k)
    if cur is None:
        best[k] = r
        continue
    years = [y for y in (cur[2], r[2]) if y]
    keep = r if (r[5] and not cur[5]) or r[4] > cur[4] else cur
    best[k] = [keep[0], keep[1], min(years) if years else None, keep[3], keep[4], keep[5] or cur[5] or r[5]]
rows = list(best.values())
json.dump(rows, open("data/acclaim-seed.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(len(rows), "albums;", sum(1 for r in rows if r[3] == "Pitchfork"), "Pitchfork,", sum(1 for r in rows if r[3] != "Pitchfork"), "Needle Drop")
