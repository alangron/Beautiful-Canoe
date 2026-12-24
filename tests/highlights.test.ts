import { describe, expect, it } from "vitest";
import { parseAlbumPage, savedScores } from "@/lib/acclaim";
import { albumHighlights, splitWiki } from "@/lib/highlights";

const page = (lead: string, rest: string) => `{{Infobox album
| name = Test
| type = studio
| artist = [[Someone]]
| released = {{Start date|2013|9|24}}
}}
${lead}

==Critical reception==
${rest}`;

const TABLE = `{| class="wikitable sortable plainrowheaders"
|+ Accolades
|-
! scope="col" | Publication
! scope="col" | Accolade
! scope="col" | Year
! scope="col" | Rank
! scope="col" class="unsortable" | {{Abbr|Ref.|Reference}}
|-
! scope="row" rowspan="2" | ''[[Rolling Stone]]''
| 50 Best Albums of 2013
| 2013
| style="text-align:center;" | 14
| <ref>{{cite web|url=https://rs.com/a|title=x}}</ref>
|-
| The 100 Best Albums of the 2010s
| 2019
| {{centre|22}}
| <ref name="b" />
|-
! scope="row" | ''[[NME]]''
| ''NME''{{'}}s 50 Best Songs of 2013 || 2013 || 1 || <ref name="c" />
|-
! scope="row" | Some Blog
| Best Albums of 2013 || 2013 || 9 || <ref name="d" />
|}`;

describe("albumHighlights", () => {
  it("takes the best critics' list placing, reading merged rows and skipping song lists and little-known outlets", () => {
    expect(albumHighlights(page("", TABLE))).toEqual(["No. 22 in Rolling Stone’s “100 Best Albums of the 2010s”"]);
  });
  it("finds a prize the album won, but not a nomination, a song's award or another record's win", () => {
    const h = (lead: string) => albumHighlights(page(lead, ""));
    expect(h("'''''Test''''' is an album. It won the 2013 [[Mercury Prize]].")).toEqual(["won the Mercury Prize"]);
    expect(h("It won the [[Grammy Award for Best Rap Album]] in 2014.")).toEqual(["won the Grammy Award for Best Rap Album"]);
    expect(h("It earned seven nominations, including a win for [[Grammy Award for Best Rap Album|Best Rap Album]].")).toEqual(["won the Grammy Award for Best Rap Album"]);
    expect(h("It was nominated for the [[Mercury Prize]].")).toEqual([]);
    expect(h("It follows her previous album, which won the [[Mercury Prize]].")).toEqual([]);
    expect(h("The song \"X\" won the [[Grammy Award for Best Rap Song]].")).toEqual([]);
  });
  it("names the other outlets that gave top marks, not the ones already listed", () => {
    const box = `{{Music ratings
| MC = 90/100
| rev1 = [[AllMusic]]
| rev1score = {{Rating|4.5|5}}
| rev2 = ''[[The Guardian]]''
| rev2score = {{Rating|5|5}}<ref name="g" />
| rev3 = ''[[NME]]''
| rev3score = 5/5
| rev4 = ''[[Pitchfork (website)|Pitchfork]]''
| rev4score = 10/10
}}`;
    expect(albumHighlights(page("", box))).toEqual(["5/5 from The Guardian and NME"]);
  });
  it("settles for four stars only when there is nothing better", () => {
    const box = (score: string) => `{{Music ratings\n| MC = 80/100\n| rev1 = [[AllMusic]]\n| rev1score = {{Rating|${score}|5}}\n}}`;
    expect(albumHighlights(page("", box("4")))).toEqual(["4/5 from AllMusic"]);
    expect(albumHighlights(page("", box("3.5")))).toEqual([]);
    expect(albumHighlights(page("", box("4") + "\n" + TABLE))).toEqual(["No. 22 in Rolling Stone’s “100 Best Albums of the 2010s”"]);
  });
  it("counts the critics when Metacritic called it universal acclaim", () => {
    const text = 'At [[Metacritic]], the album has a score of 88 based on 36 reviews, indicating "universal acclaim".<ref name="mc" />';
    expect(albumHighlights(page("", text))).toEqual(["“universal acclaim” from 36 critics on Metacritic"]);
  });
});

describe("saving and showing highlights", () => {
  const box = (mc: string) => `{{Music ratings\n| MC = ${mc}\n| rev1 = [[AllMusic]]\n| rev1score = {{Rating|5|5}}\n}}`;
  it("travels with the scores and is split out again for display", () => {
    const saved = savedScores(parseAlbumPage("Test", page("", box("88/100")), "Someone"));
    expect(saved.map((s) => [s.source, s.text])).toEqual([["Metacritic", "88/100"], ["Wikipedia", "5/5 from AllMusic"]]);
    const { reviews, wiki } = splitWiki(saved, "https://en.wikipedia.org/wiki/Test");
    expect(reviews.map((s) => s.source)).toEqual(["Metacritic"]);
    expect(wiki).toEqual({ url: "https://en.wikipedia.org/wiki/Test#Critical_reception", text: "5/5 from AllMusic" });
  });
  it("shows no Wikipedia line when there is nothing to quote", () => {
    expect(splitWiki([{ source: "Pitchfork", text: "8/10", url: null }], "https://en.wikipedia.org/wiki/Test").wiki).toBeNull();
  });
  it("adds nothing for an album that isn't acclaimed", () => {
    expect(savedScores(parseAlbumPage("Test", page("", box("60/100")), "Someone"))).toEqual([]);
  });
});
