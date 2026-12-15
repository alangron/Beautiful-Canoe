"""Builds data/acclaim-seed.json from two public datasets, keeping acclaimed albums only.

- Pitchfork: github.com/moussmo/pitchfork-album-reviews-dataset (26k reviews, 1999 to April 2024).
  Kept: Best New Music, or a score of 8.0 or more.
- The Needle Drop: github.com/jaxonmcneil/the-needledrop, all_needledrop_ratings.csv.
  Kept: a score of 8 or more, or CLASSIC.

Usage: python3 scripts/build-acclaim-seed.py PITCHFORK_CSV NEEDLEDROP_CSV
Each row: [artist, album, year or null, outlet, score text, pick label or null].
"""
import csv, json, sys

pf_path, nd_path = sys.argv[1], sys.argv[2]
rows = []
for r in csv.DictReader(open(pf_path, encoding="utf-8")):
    try:
        score = float(r["score"])
    except ValueError:
        continue
    bnm = r["best_new_music"].strip() in ("1", "True", "true")
    if not (bnm or score >= 8.0):
        continue
    year = r.get("review_date_year") or (r.get("release_year") or "").split(".")[0]
    rows.append([r["artist"].strip(), r["album_name"].strip(), int(year) if year and year.isdigit() else None,
                 "Pitchfork", f"{score:.1f}", "Best New Music" if bnm else None])

lines = open(nd_path, encoding="utf-8").read().splitlines()
start = next(i for i, l in enumerate(lines) if l.startswith("ARTISTS,"))
for r in csv.reader(lines[start + 1:]):
    if len(r) < 3 or not r[0].strip() or not r[1].strip():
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
json.dump(rows, open("data/acclaim-seed.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(len(rows), "albums;", sum(1 for r in rows if r[3] == "Pitchfork"), "Pitchfork,", sum(1 for r in rows if r[3] != "Pitchfork"), "Needle Drop")
