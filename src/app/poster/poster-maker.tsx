"use client";

import { useEffect, useState } from "react";
import { albumColours, dominantColour, WADA_COLORS, WADA_COMBOS } from "@/lib/poster/palette";
import { POSTER_H, POSTER_W, posterSvgDocument, renderPoster, type RenderOptions } from "@/lib/poster/render";
import type { PosterAlbum, PosterStyle } from "@/lib/poster/types";
import s from "./poster.module.css";

type Row = { id: number; artist: string; album: string; data: PosterAlbum | null; status: "idle" | "busy" | "ok" | "err"; msg: string; cc: string | null };
type TitleKind = "none" | "stats" | "custom";

const MAX = 6;
const START = [
  ["Kendrick Lamar", "good kid, m.A.A.d city"],
  ["NOFX", "Punk in Drublic"],
  ["Hot Chip", "In Our Heads"],
  ["Neil Young", "Harvest"],
];
let uid = 0;
const row = (artist = "", album = ""): Row => ({ id: ++uid, artist, album, data: null, status: "idle", msg: "", cc: null });

/** Matching covers to Wada's 348 combinations takes a moment, so each answer is kept. */
const paletteMemo = new Map<string, ReturnType<typeof albumColours>>();
function coloursFor(covers: (string | null)[], style: PosterStyle, id: number) {
  const key = JSON.stringify([covers, style, id]);
  let hit = paletteMemo.get(key);
  if (!hit) paletteMemo.set(key, (hit = albumColours(covers, style, id)));
  return hit;
}

/** The cover's dominant colour, read from its pixels in the browser. */
function coverColour(src: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = c.height = 96;
      const g = c.getContext("2d");
      if (!g) return resolve(null);
      g.drawImage(img, 0, 0, 96, 96);
      resolve(dominantColour(g.getImageData(0, 0, 96, 96).data));
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function fontCss(): Promise<string> {
  const load = async (file: string) => {
    const buf = new Uint8Array(await (await fetch(`/poster-fonts/${file}`)).arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(bin);
  };
  const [anton, archivo] = await Promise.all([load("anton.woff2"), load("archivo.woff2")]);
  return (
    `@font-face{font-family:'Anton';src:url(data:font/woff2;base64,${anton}) format('woff2')}` +
    `@font-face{font-family:'Archivo';font-weight:100 900;src:url(data:font/woff2;base64,${archivo}) format('woff2')}`
  );
}

function save(name: string, blob: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** Renders the poster SVG to a PNG `px` wide (A4 at 300 dpi is 2480, A3 is 3508). */
function toPng(svg: string, px: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    img.onload = () =>
      setTimeout(() => {
        const k = px / POSTER_W,
          c = document.createElement("canvas");
        c.width = Math.round(POSTER_W * k);
        c.height = Math.round(POSTER_H * k);
        const g = c.getContext("2d");
        if (!g) return reject(new Error("no canvas"));
        g.scale(k, k);
        g.drawImage(img, 0, 0);
        URL.revokeObjectURL(url);
        c.toBlob((b) => (b ? resolve(b) : reject(new Error("too large"))), "image/png");
      }, 100);
    img.onerror = () => reject(new Error("render failed"));
    img.src = url;
  });
}

export function PosterMaker() {
  const [rows, setRows] = useState<Row[]>(() => START.map(([a, b]) => row(a, b)));
  const [style, setStyle] = useState<PosterStyle>("paper");
  const [wada, setWada] = useState(0);
  const [titleKind, setTitleKind] = useState<TitleKind>("none");
  const [titleText, setTitleText] = useState("");
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState("");
  const [note, setNote] = useState("");

  const patch = (id: number, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...p } : r)));

  async function lookup(r: Row) {
    patch(r.id, { status: "busy", msg: "Looking it up…" });
    try {
      const res = await fetch(`/api/poster/album?artist=${encodeURIComponent(r.artist)}&album=${encodeURIComponent(r.album)}`);
      const body = await res.json();
      if (!res.ok) return patch(r.id, { status: "err", msg: body.error ?? "Couldn't look that up.", data: null });
      const data = body as PosterAlbum;
      const cc = data.cover ? await coverColour(data.cover) : null;
      patch(r.id, { status: "ok", msg: "", data, cc });
    } catch {
      patch(r.id, { status: "err", msg: "Couldn't reach the server. Try again.", data: null });
    }
  }

  async function make() {
    const todo = rows.filter((r) => r.artist.trim() && r.album.trim() && r.status !== "ok");
    if (!todo.length) return;
    setBusy(true);
    setNote("");
    await Promise.all(todo.map(lookup));
    setBusy(false);
  }

  // Look up the starting albums once, after the first render.
  useEffect(() => {
    let live = true;
    queueMicrotask(() => {
      if (live) void make();
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ready = rows.filter((r) => r.data);
  const palette = coloursFor(
    ready.map((r) => r.cc),
    style,
    wada,
  );
  const opts: RenderOptions = {
    style,
    colours: palette.colours,
    title: titleKind === "custom" ? { kind: "custom", text: titleText } : titleKind === "stats" ? { kind: "stats" } : null,
  };
  const inner = renderPoster(
    ready.map((r) => r.data!),
    opts,
  );
  const colourOf = (r: Row) => {
    const i = ready.indexOf(r);
    return i >= 0 ? palette.colours[i] : undefined;
  };
  const combo = WADA_COMBOS[palette.id - 1] ?? [];
  const noLyrics = ready.length > 0 && ready.every((r) => r.data!.words == null);

  async function download(kind: "svg" | "a4" | "a3") {
    setExporting(kind);
    try {
      const svg = posterSvgDocument(inner, await fontCss());
      if (kind === "svg") save("album-poster.svg", new Blob([svg], { type: "image/svg+xml" }));
      else save(`album-poster-${kind}.png`, await toPng(svg, kind === "a4" ? 2480 : 3508));
    } catch {
      setNote("Couldn't make that file. Try the SVG instead.");
    }
    setExporting("");
  }

  return (
    <div className={s.grid}>
      <section className={s.panel} aria-label="Poster settings">
        <h2 className={s.h}>Albums</h2>
        {rows.map((r, i) => (
          <div key={r.id} className={s.row}>
            <span className={s.sw} style={{ background: colourOf(r) ?? "transparent" }}>
              {/* A data: URI from our own API, so next/image has nothing to optimise. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {r.data?.cover ? <img src={r.data.cover} alt="" /> : null}
            </span>
            <input
              aria-label={`Artist ${i + 1}`}
              placeholder="Artist"
              value={r.artist}
              onChange={(e) => patch(r.id, { artist: e.target.value, status: "idle", data: null, msg: "" })}
              onKeyDown={(e) => e.key === "Enter" && make()}
            />
            <input
              aria-label={`Album ${i + 1}`}
              placeholder="Album"
              value={r.album}
              onChange={(e) => patch(r.id, { album: e.target.value, status: "idle", data: null, msg: "" })}
              onKeyDown={(e) => e.key === "Enter" && make()}
            />
            <button type="button" className={s.x} aria-label={`Remove album ${i + 1}`} onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))}>
              ×
            </button>
            {r.msg || r.data ? (
              <p className={`${s.st} ${r.status === "err" ? s.err : ""}`}>
                {r.msg ||
                  `${r.data!.title}${r.data!.year ? `, ${r.data!.year}` : ""} · ${r.data!.tracks.length} tracks${r.data!.words != null ? ` · lyrics for ${r.data!.lyricsFound}` : ""}`}
              </p>
            ) : null}
          </div>
        ))}
        <button type="button" className={s.btn} disabled={rows.length >= MAX} onClick={() => setRows((rs) => [...rs, row()])}>
          Add album
        </button>
        <button type="button" className={s.go} disabled={busy} onClick={make}>
          {busy ? "Looking up albums…" : "Make poster"}
        </button>
        {noLyrics ? <p className={s.note}>Vocabulary and words per minute appear once Genius lyrics are switched on.</p> : null}

        <h2 className={s.h}>Title</h2>
        <div className={s.seg}>
          {(["none", "stats", "custom"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={titleKind === k} onClick={() => setTitleKind(k)}>
              {k === "none" ? "None" : k === "stats" ? "Stats line" : "My own"}
            </button>
          ))}
        </div>
        {titleKind === "custom" ? (
          <input className={s.title} aria-label="Poster title" maxLength={26} value={titleText} onChange={(e) => setTitleText(e.target.value)} />
        ) : null}

        <h2 className={s.h}>Background</h2>
        <div className={s.seg}>
          {(["paper", "ivory", "night"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={style === k} onClick={() => setStyle(k)}>
              {k === "paper" ? "Paper" : k === "ivory" ? "Off-white" : "Night"}
            </button>
          ))}
        </div>

        <h2 className={s.h}>Colours</h2>
        <div className={s.swatches}>
          {palette.colours.map((c, i) => (
            <span key={i} style={{ background: c }} />
          ))}
        </div>
        <p className={s.note}>
          Sanzo Wada, combination {palette.id}
          {wada ? "" : " (closest to your covers)"}: {combo.map((i) => WADA_COLORS[i][0]).join(", ")}
        </p>
        <div className={s.seg}>
          <button type="button" aria-label="Previous combination" onClick={() => setWada(((palette.id + 346) % 348) + 1)}>
            ‹
          </button>
          <button type="button" aria-pressed={wada === 0} onClick={() => setWada(0)}>
            Match covers
          </button>
          <button type="button" onClick={() => setWada(1 + Math.floor(Math.random() * 348))}>
            Shuffle
          </button>
          <button type="button" aria-label="Next combination" onClick={() => setWada((palette.id % 348) + 1)}>
            ›
          </button>
        </div>

        <h2 className={s.h}>Download</h2>
        <div className={s.seg}>
          {(["a4", "a3", "svg"] as const).map((k) => (
            <button key={k} type="button" disabled={!ready.length || !!exporting} onClick={() => download(k)}>
              {exporting === k ? "Making…" : k === "svg" ? "SVG" : `${k.toUpperCase()} print`}
            </button>
          ))}
        </div>
        {note ? <p className={`${s.note} ${s.err}`}>{note}</p> : null}
        <p className={s.note}>
          Tracks, lengths, tempo, popularity and covers from Deezer; release years from MusicBrainz; lyrics from Genius.
        </p>
      </section>
      <section className={s.stage} aria-label="Poster preview">
        <div
          className={s.poster}
          role="img"
          aria-label="Album comparison poster"
          dangerouslySetInnerHTML={{ __html: `<svg viewBox="0 0 ${POSTER_W} ${POSTER_H}" xmlns="http://www.w3.org/2000/svg">${inner}</svg>` }}
        />
      </section>
    </div>
  );
}
