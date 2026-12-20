import wada from "./wada.json";
import type { PosterStyle } from "./types";

/** Sanzo Wada's colours ([name, hex]) and his 348 combinations (indexes into the colours). */
export const WADA_COLORS = wada.colors as [string, string][];
export const WADA_COMBOS = wada.combinations as number[][];
export const SUNSET = ["#003f5c", "#7a5195", "#ef5675", "#ffa600", "#2a9d8f", "#bc5090"];

export const THEMES: Record<PosterStyle, { bg: string; ink: string; mut: string; grid: string }> = {
  paper: { bg: "#ffffff", ink: "#121212", mut: "#5e5e5e", grid: "#e6e6e6" },
  ivory: { bg: "#f4f0e8", ink: "#1a1814", mut: "#6a645a", grid: "#e3ddd1" },
  night: { bg: "#101012", ink: "#f4f4f4", mut: "#a3a3a8", grid: "#2e2e33" },
};

const isHex = (c: string | null | undefined): c is string => /^#[0-9a-f]{6}$/i.test(c ?? "");
export const rgb = (h: string) => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const lum = (h: string) => {
  const v = rgb(h).map((x) => {
    x /= 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
};
export const contrast = (a: string, b: string) => {
  const x = lum(a),
    y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
/** Black or white, whichever reads on `c`. */
export const inkOn = (c: string) => (lum(c) > 0.18 ? "#111111" : "#ffffff");
/** Perceptual-ish distance between two hex colours ("redmean"). */
export const colourDistance = (a: string, b: string) => {
  const [r1, g1, b1] = rgb(a),
    [r2, g2, b2] = rgb(b),
    rm = (r1 + r2) / 2;
  return Math.sqrt((2 + rm / 256) * (r1 - r2) ** 2 + 4 * (g1 - g2) ** 2 + (2 + (255 - rm) / 256) * (b1 - b2) ** 2);
};

/**
 * Combination `id` (1-348) as at least `n` colours. Wada's combinations hold 2-4 colours, so for more albums
 * it adds colours from combinations that share one with this one, each as different as possible from those chosen.
 */
export function wadaPalette(id: number, n: number): string[] {
  const own = WADA_COMBOS[id - 1] ?? WADA_COMBOS[0];
  const out = own.map((i) => WADA_COLORS[i][1]);
  if (n > out.length) {
    const pool: string[] = [];
    for (const k of WADA_COMBOS) {
      if (!k.some((i) => own.includes(i))) continue;
      for (const i of k) {
        const h = WADA_COLORS[i][1];
        if (!pool.includes(h) && !out.includes(h)) pool.push(h);
      }
    }
    while (out.length < n && pool.length) {
      const spread = (c: string) => Math.min(...out.map((o) => colourDistance(c, o)));
      pool.sort((a, b) => spread(b) - spread(a));
      out.push(pool.shift()!);
    }
  }
  while (out.length < n) out.push(SUNSET[out.length % SUNSET.length]);
  return out;
}

function permutations(a: number[]): number[][] {
  if (a.length < 2) return [a];
  return a.flatMap((x, i) => permutations([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p]));
}

/**
 * The Wada combination closest to the albums' cover colours that still stands out on the background,
 * and which of its colours goes to which album.
 */
export function bestWada(covers: (string | null)[], style: PosterStyle): { id: number; order: number[] } {
  const n = covers.length,
    bg = THEMES[style].bg,
    need = style === "night" ? 3 : 2.4;
  let best = { cost: Infinity, id: 1, order: [...Array(n).keys()] };
  WADA_COMBOS.forEach((k, ci) => {
    if (k.length < Math.min(n, 4)) return;
    const pal = wadaPalette(ci + 1, n);
    const penalty = pal.slice(0, n).reduce((a, c) => a + Math.max(0, need - contrast(c, bg)) * 3000, 0);
    let low = Infinity,
      lowOrder = best.order;
    for (const p of permutations([...Array(pal.length).keys()]).slice(0, 800)) {
      let c = 0;
      covers.forEach((w, i) => {
        if (isHex(w)) c += colourDistance(w, pal[p[i]]);
      });
      if (c < low) {
        low = c;
        lowOrder = p;
      }
    }
    if (low + penalty < best.cost) best = { cost: low + penalty, id: ci + 1, order: lowOrder.slice(0, n) };
  });
  return { id: best.id, order: best.order };
}

/** One colour per album: from Wada combination `id`, or the best match for the covers when `id` is 0. */
export function albumColours(covers: (string | null)[], style: PosterStyle, id = 0): { colours: string[]; id: number } {
  const n = covers.length;
  if (id) return { colours: wadaPalette(id, n).slice(0, n), id };
  const b = bestWada(covers, style),
    pal = wadaPalette(b.id, n);
  return { colours: covers.map((_, i) => pal[b.order[i] ?? i]), id: b.id };
}

/** The dominant, reasonably saturated colour of an image's pixels (RGBA bytes). */
export function dominantColour(px: Uint8ClampedArray | number[]): string | null {
  const buckets = new Map<string, { w: number; r: number; g: number; b: number }>();
  for (let i = 0; i + 2 < px.length; i += 16) {
    const r = px[i],
      g = px[i + 1],
      b = px[i + 2];
    const mx = Math.max(r, g, b) / 255,
      mn = Math.min(r, g, b) / 255,
      l = (mx + mn) / 2,
      d = mx - mn;
    const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
    let h = 0;
    if (d) {
      const R = r / 255,
        G = g / 255,
        B = b / 255;
      h = mx === R ? ((G - B) / d) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4;
      h = (h * 60 + 360) % 360;
    }
    const w = s * (1 - Math.abs(l - 0.5) * 2) + 0.04,
      key = `${Math.round(h / 24)}|${Math.round(l * 4)}`;
    const e = buckets.get(key) ?? { w: 0, r: 0, g: 0, b: 0 };
    e.w += w;
    e.r += r * w;
    e.g += g * w;
    e.b += b * w;
    buckets.set(key, e);
  }
  const top = [...buckets.values()].sort((a, b) => b.w - a.w)[0];
  if (!top) return null;
  return "#" + [top.r, top.g, top.b].map((x) => Math.round(x / top.w).toString(16).padStart(2, "0")).join("");
}
