import { THEMES, inkOn } from "./palette";
import type { PosterAlbum, PosterStyle } from "./types";

/** A-series portrait (1:√2), so a poster prints edge to edge on A4 or A3. */
export const POSTER_W = 1200;
export const POSTER_H = 1697;

export type RenderOptions = {
  style: PosterStyle;
  /** One colour per album, in album order. */
  colours: string[];
  /** A big title above the key, or a small line of totals, or nothing. */
  title?: { kind: "custom"; text: string } | { kind: "stats" } | null;
  /** Tile a faint "beautifulcanoe.app" mark across the poster (free downloads; prints go without). */
  watermark?: boolean;
};

const W = POSTER_W,
  H = POSTER_H;
const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const f1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const fmt = (n: number) => Math.round(n).toLocaleString("en-GB");
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

type TextOpts = { display?: boolean; size?: number; weight?: number; fill?: string; anchor?: string; opacity?: number };
function text(x: number, y: number, s: unknown, o: TextOpts = {}) {
  return (
    `<text x="${f1(x)}" y="${f1(y)}" font-family="${o.display ? "Anton" : "Archivo"}" font-size="${o.size ?? 16}"` +
    (o.weight ? ` font-weight="${o.weight}"` : "") +
    ` fill="${o.fill ?? "var(--pi)"}"` +
    (o.anchor ? ` text-anchor="${o.anchor}"` : "") +
    (o.opacity ? ` opacity="${o.opacity}"` : "") +
    `>${esc(s)}</text>`
  );
}
const heading = (x: number, y: number, s: string) => text(x, y, s, { display: true, size: 30 });
function wrap(s: string, chars: number) {
  const out: string[] = [];
  let line = "";
  for (const w of s.split(/\s+/)) {
    if ((line + " " + w).trim().length > chars && line) {
      out.push(line);
      line = w;
    } else line = (line + " " + w).trim();
  }
  if (line) out.push(line);
  return out;
}
/** A point on a circle; angle in degrees clockwise from 12 o'clock. */
function pt(cx: number, cy: number, r: number, a: number): [number, number] {
  const t = ((a - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(t), cy + r * Math.sin(t)];
}
function arc(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number) {
  const large = a1 - a0 > 180 ? 1 : 0;
  const [x0, y0] = pt(cx, cy, r1, a0),
    [x1, y1] = pt(cx, cy, r1, a1),
    [x2, y2] = pt(cx, cy, r0, a1),
    [x3, y3] = pt(cx, cy, r0, a0);
  return `M${f1(x0)} ${f1(y0)}A${r1} ${r1} 0 ${large} 1 ${f1(x1)} ${f1(y1)}L${f1(x2)} ${f1(y2)}A${r0} ${r0} 0 ${large} 0 ${f1(x3)} ${f1(y3)}Z`;
}
/** Seeded random numbers, so a poster draws the same way every time. */
function rng(seed: string) {
  let a = 0;
  for (const c of seed) a = (a * 31 + c.charCodeAt(0)) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function albumStats(d: PosterAlbum) {
  const run = d.tracks.reduce((a, t) => a + t.seconds, 0);
  const tempos = d.tracks.map((t) => t.bpm).filter((v) => v > 0);
  return {
    run,
    n: d.tracks.length,
    bpm: tempos.length ? tempos.reduce((a, b) => a + b, 0) / tempos.length : 0,
    vocab: d.vocab,
    wpm: run && d.words != null ? d.words / (run / 60) : null,
  };
}

function statsLine(D: PosterAlbum[], St: ReturnType<typeof albumStats>[]) {
  const mins = Math.round(St.reduce((a, s) => a + s.run, 0) / 60),
    ys = D.map((d) => d.year).filter((y): y is number => !!y);
  const h = Math.floor(mins / 60),
    m = mins % 60,
    lo = Math.min(...ys),
    hi = Math.max(...ys);
  return (
    `${D.length} album${D.length > 1 ? "s" : ""} · ${St.reduce((a, s) => a + s.n, 0)} tracks · ${h ? h + " hr " : ""}${m} min` +
    (ys.length ? ` · ${lo}${hi !== lo ? " to " + hi : ""}` : "")
  );
}

/**
 * Draws the poster as the inside of an SVG (width POSTER_W, height POSTER_H). A pure function of its inputs,
 * so the browser preview, file downloads and any server-side print render all match.
 * Every string from the data is escaped.
 */
export function renderPoster(albums: PosterAlbum[], opts: RenderOptions): string {
  const P = THEMES[opts.style];
  const bg = `<style>svg{--pi:${P.ink};--pm:${P.mut}}</style><rect width="${W}" height="${H}" fill="${P.bg}"/>`;
  const D = albums.filter((a) => a.tracks.length);
  const C = albums.map((_, i) => opts.colours[i] ?? "#888888").filter((_, i) => albums[i].tracks.length);
  if (!D.length) return bg + text(W / 2, H / 2, "Add an album to make a poster", { anchor: "middle", size: 28, weight: 600 });
  const St = D.map(albumStats),
    n = D.length,
    L = 70,
    R = W - 70,
    FW = R - L;
  let o = "",
    y = 70;

  /* optional title */
  if (opts.title?.kind === "custom" && opts.title.text.trim()) {
    o += text(L, y + 78, cut(opts.title.text.trim(), 26), { display: true, size: 88 });
    y += 112;
  } else if (opts.title?.kind === "stats") {
    o += text(L, y + 22, statsLine(D, St), { size: 24, weight: 600 });
    y += 48;
  }

  /* artwork key across the full width: each cover framed in its album's colour */
  const g = 18,
    tw = Math.min((FW - g * (n - 1)) / n, 520),
    fr = Math.round(clamp(tw * 0.045, 8, 18)),
    iw = tw - fr * 2,
    fs = Math.round(clamp(tw * 0.072, 14, 24)),
    th = fr + iw + Math.round(fs * 2.7 + fr * 0.6),
    kx = L + (FW - (tw * n + g * (n - 1))) / 2;
  D.forEach((d, i) => {
    const x = kx + i * (tw + g),
      on = inkOn(C[i]),
      cw = Math.floor(iw / (fs * 0.55));
    o += `<rect x="${f1(x)}" y="${y}" width="${f1(tw)}" height="${f1(th)}" fill="${C[i]}"/>`;
    if (d.cover?.startsWith("data:image/")) {
      o += `<image href="${esc(d.cover)}" x="${f1(x + fr)}" y="${f1(y + fr)}" width="${f1(iw)}" height="${f1(iw)}" preserveAspectRatio="xMidYMid slice"/>`;
    } else {
      o += `<rect x="${f1(x + fr)}" y="${f1(y + fr)}" width="${f1(iw)}" height="${f1(iw)}" fill="${P.bg}" opacity=".92"/>`;
      const big = Math.round(clamp(iw * 0.13, 20, 48));
      wrap(d.title, Math.max(6, Math.floor(iw / (big * 0.5))))
        .slice(0, 4)
        .forEach((l, j) => (o += text(x + fr + big * 0.4, y + fr + big * 1.3 + j * big * 1.08, l, { display: true, size: big })));
    }
    o +=
      text(x + fr, y + fr + iw + fs * 1.25, cut(d.title, cw), { size: fs, weight: 800, fill: on }) +
      text(x + fr, y + fr + iw + fs * 2.3, `${cut(d.artist, cw - 6)}${d.year ? " · " + d.year : ""}`, {
        size: Math.round(fs * 0.82),
        fill: on,
        opacity: 0.88,
      });
  });
  y += th + 56;

  /* track lengths: one ring per album, a full turn rounded up to the next 10 minutes */
  const top = y,
    cx = L + 300,
    R1 = 262,
    cy = top + 58 + R1,
    R0 = 86,
    band = (R1 - R0) / n,
    span = Math.ceil((Math.max(...St.map((s) => s.run)) * 1.22) / 600) * 600;
  o += heading(L, top, "Track lengths");
  for (let m = 0; m * 60 <= span; m += 5) {
    const a = ((m * 60) / span) * 360;
    if (a >= 359) break;
    const [x0, y0] = pt(cx, cy, R1 + 6, a),
      [x1, y1] = pt(cx, cy, R1 + (m % 10 ? 12 : 18), a);
    o += `<line x1="${f1(x0)}" y1="${f1(y0)}" x2="${f1(x1)}" y2="${f1(y1)}" stroke="var(--pm)" stroke-width="${m % 10 ? 1 : 2}"/>`;
    if (m % 10 === 0 && m) {
      const [tx, ty] = pt(cx, cy, R1 + 36, a);
      o += text(tx, ty + 5, `${m}m`, { anchor: "middle", size: 14, fill: "var(--pm)" });
    }
  }
  D.forEach((d, i) => {
    const r1 = R1 - i * band,
      r0 = r1 - band * 0.8;
    let t = 0;
    o += `<circle cx="${cx}" cy="${cy}" r="${f1((r0 + r1) / 2)}" fill="none" stroke="${P.grid}" stroke-width="${f1(band * 0.8)}" opacity=".6"/>`;
    d.tracks.forEach((tr, k) => {
      const a0 = (t / span) * 360,
        a1 = ((t + tr.seconds) / span) * 360;
      t += tr.seconds;
      o += `<path d="${arc(cx, cy, r0, r1, a0 + 0.35, Math.max(a0 + 0.5, a1 - 0.35))}" fill="${C[i]}" opacity="${k % 2 ? 0.72 : 1}"><title>${esc(tr.title)} ${mmss(tr.seconds)}</title></path>`;
    });
  });
  o += `<line x1="${cx}" y1="${cy - R1 - 4}" x2="${cx}" y2="${f1(cy - R0 + band * 0.2)}" stroke="var(--pi)" stroke-width="2"/>`;

  /* right column */
  const mx = 780,
    mw = R - mx;
  let my = top;
  const sub = (t: string) => {
    o += heading(mx, my, t);
    my += 24;
  };

  /* song popularity: a joyplot, one ridge per album from first track to last, peak song marked */
  if (D.some((d) => d.tracks.some((t) => t.popularity > 0))) {
    sub("Song popularity");
    const sp = Math.min(60, 280 / n),
      A = sp * 1.6,
      steps = 160;
    my += A + 14;
    const ridges = D.map((d, i) => {
      const run = St[i].run;
      let t = 0;
      const ks = d.tracks.map((tr) => {
        const c = (t + tr.seconds / 2) / run,
          sg = Math.max((tr.seconds / run) * 0.45, 0.025);
        t += tr.seconds;
        return [c, sg, Math.max(0, tr.popularity)];
      });
      const ys: number[] = [];
      for (let j = 0; j <= steps; j++) {
        const xv = j / steps;
        // Each track is its own bump and the ridge follows the tallest one, so the highest point is always
        // the most popular track (adding bumps up let runs of neighbouring songs out-peak it).
        ys.push(ks.reduce((a, [c, sg, p]) => Math.max(a, p * Math.exp(-((xv - c) ** 2) / (2 * sg * sg))), 0));
      }
      const top = Math.max(...ys) || 1,
        hi = d.tracks.reduce((b, tr, k) => (tr.popularity > d.tracks[b].popularity ? k : b), 0);
      return { ys: ys.map((v) => v / top), hi, hc: ks[hi][0] };
    });
    ridges.forEach((r, i) => {
      const base = my + i * sp;
      let p = `M${mx} ${f1(base)}`;
      r.ys.forEach((v, j) => (p += `L${f1(mx + (j / steps) * mw)} ${f1(base - v * A)}`));
      p += `L${R} ${f1(base)}Z`;
      o += `<path d="${p}" fill="${C[i]}" fill-opacity=".15" stroke="${C[i]}" stroke-width="2.5" stroke-linejoin="round"/>`;
      o += `<line x1="${mx}" y1="${f1(base)}" x2="${R}" y2="${f1(base)}" stroke="var(--pi)" stroke-width="1" opacity=".5"/>`;
    });
    const ax = mx - 24;
    o +=
      `<line x1="${ax}" y1="${f1(my)}" x2="${ax}" y2="${f1(my - A + 6)}" stroke="var(--pm)" stroke-width="1.5"/>` +
      `<path d="M${ax - 4} ${f1(my - A + 10)}L${ax} ${f1(my - A + 2)}L${ax + 4} ${f1(my - A + 10)}" fill="none" stroke="var(--pm)" stroke-width="1.5"/>` +
      `<text transform="translate(${ax - 6} ${f1(my)}) rotate(-90)" font-family="Archivo" font-size="11" fill="var(--pm)">more plays</text>`;
    ridges.forEach((r, i) => {
      const base = my + i * sp,
        j = Math.round(r.hc * steps),
        x = mx + r.hc * mw,
        yv = base - r.ys[j] * A,
        lbl = cut(D[i].tracks[r.hi].title, 24),
        w = lbl.length * 7.2,
        left = x + 8 > R - w;
      o += `<circle cx="${f1(x)}" cy="${f1(yv)}" r="4.5" fill="${P.bg}" stroke="var(--pi)" stroke-width="2"/>`;
      o += `<text x="${f1(left ? x - 8 : x + 8)}" y="${f1(yv - 6)}" font-family="Archivo" font-size="13" font-weight="800" fill="var(--pi)" text-anchor="${left ? "end" : "start"}" stroke="${P.bg}" stroke-width="4" paint-order="stroke">${esc(lbl)}</text>`;
    });
    my += (n - 1) * sp + 18;
    o +=
      text(mx, my, "first track", { size: 12, fill: "var(--pm)" }) +
      text(R, my, "last track", { size: 12, anchor: "end", fill: "var(--pm)" });
    my += 58;
  }

  /* vocabulary: horizontal bars from zero, longer for more unique words, stacked down the column with the count first */
  if (St.some((s) => s.vocab != null)) {
    sub("Vocabulary");
    my += 6;
    const vv = St.map((s) => s.vocab ?? 0),
      vmax = Math.max(...vv, 1),
      rh = Math.min(38, 220 / n),
      nx = mx + 64,
      nw = R - nx;
    D.forEach((_, i) => {
      const yy = my + i * rh;
      o += text(mx, yy + rh * 0.68, St[i].vocab == null ? "?" : fmt(vv[i]), { display: true, size: Math.min(24, rh * 0.62), fill: C[i] });
      o += `<rect x="${nx}" y="${f1(yy + rh * 0.2)}" width="${f1(Math.max((vv[i] / vmax) * nw, 2))}" height="${f1(rh * 0.6)}" fill="${C[i]}"/>`;
    });
    o += `<line x1="${nx}" y1="${f1(my)}" x2="${nx}" y2="${f1(my + n * rh)}" stroke="var(--pi)" stroke-width="1.5"/>`;
    my += n * rh + 20;
  }

  /* tempo: each wave changes speed track by track; faint ticks mark where tracks change */
  y = Math.max(cy + R1 + 70, my + 30);
  if (St.some((s) => s.bpm > 0)) {
    o += heading(L, y, "Tempo");
    y += 30;
    const rowH = Math.min(34, 180 / n),
      x0 = L + 90,
      x1 = R;
    D.forEach((d, i) => {
      const yy = y + i * rowH + rowH / 2,
        amp = 3 + 0.6 * (rowH * 0.38),
        run = St[i].run,
        avg = St[i].bpm || 100;
      // Deezer has no tempo for some albums: say so rather than draw a made-up wave.
      if (!St[i].bpm) {
        o += `<line x1="${x0}" y1="${f1(yy)}" x2="${x1}" y2="${f1(yy)}" stroke="${C[i]}" stroke-width="1.5" stroke-dasharray="3 6" opacity=".7"/>`;
        o += text(L, yy + 4, "no data", { size: 12, fill: "var(--pm)" });
        return;
      }
      let t0 = 0;
      const bounds = d.tracks.map((tr) => {
        t0 += tr.seconds;
        return [t0 / run, tr.bpm > 0 ? tr.bpm : avg];
      });
      let p = "",
        ph = 0,
        k = 0;
      for (let x = x0; x <= x1; x += 2) {
        const tt = (x - x0) / (x1 - x0);
        while (k < bounds.length - 1 && tt > bounds[k][0]) k++;
        if (x > x0) ph += 2 * Math.PI * (bounds[k][1] / 4) * (2 / (x1 - x0));
        p += `${x === x0 ? "M" : "L"}${x} ${f1(yy - amp * Math.sin(ph))}`;
      }
      bounds.slice(0, -1).forEach(([f]) => {
        const bx = x0 + f * (x1 - x0);
        o += `<line x1="${f1(bx)}" y1="${f1(yy - amp - 4)}" x2="${f1(bx)}" y2="${f1(yy + amp + 4)}" stroke="var(--pm)" stroke-width="1" opacity=".45"/>`;
      });
      if (St[i].bpm)
        o += `<text x="${L}" y="${f1(yy + 5)}" font-family="Archivo" font-size="15" font-weight="800" fill="${C[i]}"><tspan font-size="11" font-weight="600" fill="var(--pm)">avg </tspan>${Math.round(St[i].bpm)}<tspan font-size="11" font-weight="600" fill="var(--pm)"> bpm</tspan></text>`;
      o += `<path d="${p}" fill="none" stroke="${C[i]}" stroke-width="2.5" stroke-linejoin="round"/>`;
    });
    y += n * rowH + 56;
  }

  /* words per minute: one line per word sung in an average minute */
  if (St.some((s) => s.wpm != null)) {
    o += heading(L, y, "Words per minute");
    y += 36;
    const bx = L + 80,
      bw = R - bx,
      rh = Math.min(54, 240 / n);
    D.forEach((d, i) => {
      const yy = y + i * rh,
        wpm = St[i].wpm,
        k = Math.round(wpm ?? 0),
        rand = rng(d.title + d.artist);
      o += text(L, yy + rh * 0.62, wpm == null ? "?" : String(k), { display: true, size: Math.min(34, rh * 0.7), fill: C[i] });
      o += `<line x1="${bx}" y1="${f1(yy + rh - 8)}" x2="${R}" y2="${f1(yy + rh - 8)}" stroke="${P.grid}"/>`;
      for (let j = 0; j < k; j++) {
        const x = bx + ((j + rand() * 0.9) / k) * bw;
        o += `<rect x="${f1(x)}" y="${f1(yy + 6)}" width="${f1(1.4 + rand() * 2.2)}" height="${f1(rh - 16)}" fill="${C[i]}"/>`;
      }
      if (wpm === 0) o += text(bx, yy + rh * 0.6, "Instrumental", { size: 14, fill: "var(--pm)" });
    });
    [0, 15, 30, 45, 60].forEach(
      (s) =>
        (o += text(bx + (s / 60) * bw, y + n * rh + 12, `${s}s`, {
          size: 12,
          anchor: s === 0 ? "start" : s === 60 ? "end" : "middle",
          fill: "var(--pm)",
        })),
    );
    y += n * rh + 56;
  }

  /* release date: one dot per year, split between albums that share it */
  o += heading(L, y, "Release date");
  const ys = D.map((d) => d.year ?? 2000),
    { y0, y1, step } = timelineScale(Math.min(...ys), Math.max(...ys)),
    tx = (v: number) => 90 + ((v - y0) / (y1 - y0)) * (W - 180),
    lineY = y + 96;
  o += `<line x1="${f1(tx(y0))}" y1="${lineY}" x2="${f1(tx(y1))}" y2="${lineY}" stroke="var(--pi)" stroke-width="2"/>`;
  // Ticks and their years sit under the line, both ends labelled; a year an album already shows above isn't repeated.
  for (let t = y0; t <= y1; t += step)
    o +=
      `<line x1="${f1(tx(t))}" y1="${lineY}" x2="${f1(tx(t))}" y2="${lineY + 7}" stroke="var(--pm)"/>` +
      (ys.includes(t) ? "" : text(tx(t), lineY + 24, String(t), { size: 12, anchor: "middle", fill: "var(--pm)" }));
  // Album years stack above the line, out of each other's way.
  const years = [...new Set(ys)].sort((a, b) => a - b),
    placed: { v: number; x: number; w: number }[] = [],
    LV = [1, 2, 3];
  years.forEach((yr) => {
    const x = tx(yr),
      lbl = String(yr),
      w = lbl.length * 8 + 14;
    const lv = LV.find((v) => !placed.some((p) => p.v === v && Math.abs(p.x - x) < (p.w + w) / 2)) ?? LV[placed.length % LV.length];
    placed.push({ v: lv, x, w });
    const yL = lineY - lv * 26 - 8;
    o +=
      `<line x1="${f1(x)}" y1="${lineY}" x2="${f1(x)}" y2="${f1(yL + 6)}" stroke="var(--pi)" stroke-width="1.5"/>` +
      text(clamp(x, 70 + w / 2, W - 70 - w / 2), yL, lbl, { size: 14, weight: 600, anchor: "middle" });
  });
  years.forEach((yr) => {
    const x = tx(yr),
      idx = ys.flatMap((v, i) => (v === yr ? [i] : [])),
      r = 12;
    if (idx.length === 1) o += `<circle cx="${f1(x)}" cy="${lineY}" r="${r}" fill="${C[idx[0]]}"/>`;
    else
      idx.forEach((i, k) => {
        const a0 = (k / idx.length) * 360,
          a1 = ((k + 1) / idx.length) * 360,
          [xa, ya] = pt(x, lineY, r, a0),
          [xb, yb] = pt(x, lineY, r, a1);
        o += `<path d="M${f1(x)} ${lineY}L${f1(xa)} ${f1(ya)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${f1(xb)} ${f1(yb)}Z" fill="${C[i]}"/>`;
      });
    o += `<circle cx="${f1(x)}" cy="${lineY}" r="${r + 1}" fill="none" stroke="${P.bg}" stroke-width="2"/>`;
  });

  /* fit the page: shrink everything evenly if the content runs taller than A-series */
  const natural = lineY + 62,
    sc = Math.min(1, H / natural);
  return (
    bg +
    `<g transform="translate(${f1((W - W * sc) / 2)} ${f1((H - natural * sc) / 2)}) scale(${sc.toFixed(4)})">${o}</g>` +
    credit() +
    (opts.watermark ? watermarkTiles() : "")
  );
}

/**
 * The timeline's range and tick spacing: at least eight years wide so close releases don't spread
 * across the whole page, padded by a tick each side, with ends on whole ticks.
 */
export function timelineScale(lo: number, hi: number): { y0: number; y1: number; step: number } {
  const MIN_SPAN = 8;
  if (hi - lo < MIN_SPAN) {
    const mid = (lo + hi) / 2;
    lo = Math.floor(mid - MIN_SPAN / 2);
    hi = lo + MIN_SPAN;
  }
  const span = hi - lo;
  const step = span <= 10 ? 1 : span <= 20 ? 2 : span <= 40 ? 5 : 10;
  const y0 = Math.floor(lo / step) * step - (lo % step === 0 ? step : 0);
  const y1 = Math.ceil(hi / step) * step + (hi % step === 0 ? step : 0);
  return { y0, y1, step };
}

/**
 * A readable vertical scale for counts: four to six ticks at 1, 2 or 5 times a power of ten,
 * padded a tick past the data, and at least a fifth of the top value tall so near-equal albums
 * aren't stretched to look far apart.
 */
export function niceScale(min: number, max: number): { lo: number; hi: number; step: number } {
  const span = Math.max(max - min, max * 0.2, 10);
  const raw = span / 4,
    pow = 10 ** Math.floor(Math.log10(raw)),
    step = [1, 2, 5, 10].map((m) => m * pow).find((x) => x >= raw) ?? 10 * pow;
  const mid = (min + max) / 2;
  let lo = Math.floor((Math.min(min, mid - span / 2) - step / 2) / step) * step,
    hi = Math.ceil((Math.max(max, mid + span / 2) + step / 2) / step) * step;
  if (lo < 0) {
    hi -= lo;
    lo = 0;
  }
  return { lo, hi, step };
}

/** Small corner credit on every poster, so a print on a wall points back to the site. */
function credit(): string {
  return `<text x="${W - 22}" y="${H - 18}" font-family="Archivo" font-size="12" fill="var(--pm)" text-anchor="end" letter-spacing=".3">powered by <tspan font-weight="800">beautifulcanoe.app</tspan></text>`;
}

/** Diagonal rows of a faint site mark across the whole page. */
function watermarkTiles(): string {
  let marks = "";
  for (let r = 0, y = -H * 0.6; y < H * 1.6; r++, y += 190) {
    for (let x = -W * 0.6 + (r % 2) * 230; x < W * 1.6; x += 460) marks += `<text x="${f1(x)}" y="${f1(y)}">beautifulcanoe.app</text>`;
  }
  return `<g transform="rotate(-30 ${W / 2} ${H / 2})" font-family="Anton" font-size="34" fill="var(--pi)" opacity=".07" pointer-events="none">${marks}</g>`;
}

/** A standalone SVG file. Pass @font-face CSS with embedded fonts so it renders the same anywhere. */
export function posterSvgDocument(inner: string, fontCss = ""): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${fontCss ? `<style>${fontCss}</style>` : ""}${inner}</svg>`;
}
