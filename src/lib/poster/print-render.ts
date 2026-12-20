import path from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { THEMES } from "./palette";
import { posterSvgDocument, renderPoster, type RenderOptions } from "./render";
import type { PosterAlbum } from "./types";

/** Print sizes, as pixels wide at 300 dpi. The poster is A-series shaped, so height follows. */
export const PRINT_PX = { a4: 2480, a3: 3508 } as const;
export type PrintSize = keyof typeof PRINT_PX;

const FONT_DIR = path.join(process.cwd(), "src/lib/poster/fonts");
const FONT_FILES = ["Anton-Regular.ttf", "Archivo-400.ttf", "Archivo-600.ttf", "Archivo-800.ttf"];
// Font files by path: resvg-js 2.6 ignores fitTo when fonts are passed as buffers.
const fontFiles = FONT_FILES.map((f) => path.join(FONT_DIR, f));

/** The print file: the same drawing as the page (no watermark), rasterised on the server at 300 dpi. */
export function renderPrintPng(albums: PosterAlbum[], opts: RenderOptions, size: PrintSize): Buffer {
  // resvg doesn't read CSS custom properties, so spell out the theme's ink colours.
  const P = THEMES[opts.style];
  const svg = posterSvgDocument(renderPoster(albums, opts)).replaceAll("var(--pi)", P.ink).replaceAll("var(--pm)", P.mut);
  const r = new Resvg(svg, {
    fitTo: { mode: "width", value: PRINT_PX[size] },
    font: { fontFiles, loadSystemFonts: false, defaultFontFamily: "Archivo", serifFamily: "Archivo", sansSerifFamily: "Archivo" },
    imageRendering: 0,
    shapeRendering: 2,
    textRendering: 2,
  });
  return r.render().asPng();
}

