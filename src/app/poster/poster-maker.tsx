"use client";

import { useEffect, useRef, useState } from "react";
import { albumColours, dominantColour, WADA_COLORS, WADA_COMBOS } from "@/lib/poster/palette";
import { POSTER_H, POSTER_W, posterSvgDocument, renderPoster, type RenderOptions } from "@/lib/poster/render";
import type { PosterAlbum, PosterStyle } from "@/lib/poster/types";
import s from "./poster.module.css";

type Label = { title: string; artist: string; thumb: string | null };
type Slot = { key: number; label: Label; data: PosterAlbum | null; status: "busy" | "ok" | "err"; msg: string; cc: string | null };
type Hit = { id: number; title: string; artist: string; cover: string | null; tracks: number; type: string };
type TitleKind = "none" | "stats" | "custom";
/** Which album the search box fills: a new one, or the one being changed. */
type Picking = null | "add" | number;

const MAX = 6;
let uid = 0;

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
  const [slots, setSlots] = useState<Slot[]>([]);
  const [picking, setPicking] = useState<Picking>(null);
  const [lfmUser, setLfmUser] = useState("");
  const [lfmBusy, setLfmBusy] = useState(false);
  const [lfmMsg, setLfmMsg] = useState("");
  const [style, setStyle] = useState<PosterStyle>("ivory");
  const [wada, setWada] = useState(0);
  const [titleKind, setTitleKind] = useState<TitleKind>("none");
  const [titleText, setTitleText] = useState("");
  const [exporting, setExporting] = useState("");
  const [note, setNote] = useState("");

  const patch = (key: number, p: Partial<Slot>) => setSlots((ss) => ss.map((x) => (x.key === key ? { ...x, ...p } : x)));

  /** Fetches the full poster data for one album and fills its slot. */
  async function load(key: number, query: string) {
    patch(key, { status: "busy", msg: "" });
    try {
      const res = await fetch(`/api/poster/album?${query}`);
      const body = await res.json();
      if (!res.ok) return patch(key, { status: "err", msg: body.error ?? "Couldn't load that album.", data: null });
      const data = body as PosterAlbum;
      const cc = data.cover ? await coverColour(data.cover) : null;
      patch(key, { status: "ok", msg: "", data, cc, label: { title: data.title, artist: data.artist, thumb: data.cover } });
    } catch {
      patch(key, { status: "err", msg: "Couldn't reach the server. Try again.", data: null });
    }
  }

  function choose(hit: Hit) {
    const label = { title: hit.title, artist: hit.artist, thumb: hit.cover };
    const query = `id=${hit.id}`;
    if (typeof picking === "number") {
      patch(picking, { label, data: null, cc: null });
      void load(picking, query);
    } else {
      const key = ++uid;
      setSlots((ss) => [...ss, { key, label, data: null, status: "busy" as const, msg: "", cc: null }].slice(0, MAX));
      void load(key, query);
    }
    setPicking(null);
  }

  async function fromLastfm() {
    const user = lfmUser.trim();
    if (!user) return;
    setLfmBusy(true);
    setLfmMsg("");
    try {
      const res = await fetch(`/api/poster/lastfm?user=${encodeURIComponent(user)}`);
      const body = await res.json();
      if (!res.ok) {
        setLfmMsg(body.error ?? "Couldn't read that Last.fm account.");
      } else {
        const top = (body as { artist: string; title: string }[]).slice(0, 4);
        const fresh: Slot[] = top.map((a) => ({ key: ++uid, label: { title: a.title, artist: a.artist, thumb: null }, data: null, status: "busy", msg: "", cc: null }));
        setSlots(fresh);
        setPicking(null);
        fresh.forEach((x) => void load(x.key, `artist=${encodeURIComponent(x.label.artist)}&album=${encodeURIComponent(x.label.title)}`));
      }
    } catch {
      setLfmMsg("Couldn't reach the server. Try again.");
    }
    setLfmBusy(false);
  }

  const ready = slots.filter((x) => x.data);
  const palette = coloursFor(
    ready.map((x) => x.cc),
    style,
    wada,
  );
  const opts: RenderOptions = {
    style,
    colours: palette.colours,
    title: titleKind === "custom" ? { kind: "custom", text: titleText } : titleKind === "stats" ? { kind: "stats" } : null,
  };
  const inner = renderPoster(
    ready.map((x) => x.data!),
    opts,
  );
  const colourOf = (x: Slot) => {
    const i = ready.indexOf(x);
    return i >= 0 ? palette.colours[i] : undefined;
  };
  const combo = WADA_COMBOS[palette.id - 1] ?? [];
  const noLyrics = ready.length > 0 && ready.every((x) => x.data!.words == null);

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
        {slots.map((x) => (
          <div key={x.key} className={s.album}>
            <span className={s.sw} style={{ background: colourOf(x) ?? "var(--muted)" }}>
              {/* Deezer's CDN or a data: URI from our own API; next/image would only add a hop. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {x.label.thumb ? <img src={x.label.thumb} alt="" /> : null}
            </span>
            <span className={s.meta}>
              <b>{x.label.title}</b>
              <span>
                {x.label.artist}
                {x.status === "busy" ? " · loading…" : x.data?.year ? ` · ${x.data.year}` : ""}
              </span>
              {x.msg ? <span className={s.err}>{x.msg}</span> : null}
            </span>
            <button type="button" className={s.small} aria-pressed={picking === x.key} onClick={() => setPicking(picking === x.key ? null : x.key)}>
              Change
            </button>
            <button
              type="button"
              className={s.x}
              aria-label={`Remove ${x.label.title}`}
              onClick={() => {
                setSlots((ss) => ss.filter((y) => y.key !== x.key));
                if (picking === x.key) setPicking(null);
              }}
            >
              ×
            </button>
            {picking === x.key ? <AlbumSearch replacing onPick={choose} onClose={() => setPicking(null)} /> : null}
          </div>
        ))}
        {picking === "add" ? (
          <AlbumSearch replacing={false} onPick={choose} onClose={() => setPicking(null)} />
        ) : slots.length < MAX ? (
          <button type="button" className={s.add} onClick={() => setPicking("add")}>
            + Add an album
          </button>
        ) : null}
        <ul className={s.tips}>
          <li>Four or more albums make the best poster.</li>
          <li>Pick albums that sound quite different from each other, so the charts have contrasts to show.</li>
        </ul>

        <h2 className={s.h}>Or use your Last.fm</h2>
        <form
          className={s.lfm}
          onSubmit={(e) => {
            e.preventDefault();
            void fromLastfm();
          }}
        >
          <input
            aria-label="Last.fm username"
            placeholder="Last.fm username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={lfmUser}
            onChange={(e) => setLfmUser(e.target.value)}
          />
          <button type="submit" className={s.small} disabled={lfmBusy || !lfmUser.trim()}>
            {lfmBusy ? "Reading…" : "Fill"}
          </button>
        </form>
        {lfmMsg ? <p className={`${s.note} ${s.err}`}>{lfmMsg}</p> : <p className={s.note}>Fills in your four most-played albums. You can change any of them after.</p>}
        {noLyrics ? <p className={s.note}>No lyrics found for these albums, so vocabulary and words per minute are left off.</p> : null}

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
          {(["ivory", "paper", "night"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={style === k} onClick={() => setStyle(k)}>
              {k === "ivory" ? "Off-white" : k === "paper" ? "White" : "Night"}
            </button>
          ))}
        </div>

        <h2 className={s.h}>Colours</h2>
        <div className={s.swatches} hidden={!ready.length}>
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
          Tracks, lengths, tempo, popularity and covers from Deezer, with extra tempo data from{" "}
          <a href="https://getsongbpm.com" target="_blank" rel="noopener">
            GetSongBPM
          </a>
          , and otherwise measured from Deezer previews; release years from MusicBrainz; lyrics from Genius and LRCLIB.
        </p>
      </section>
      <section className={s.stage} aria-label="Poster preview">
        {ready.length ? null : <p className={s.empty}>Add an album and your poster starts here.</p>}
        <div
          className={`${s.poster} ${ready.length ? "" : s.hidden}`}
          role="img"
          aria-label="Album comparison poster"
          dangerouslySetInnerHTML={{ __html: `<svg viewBox="0 0 ${POSTER_W} ${POSTER_H}" xmlns="http://www.w3.org/2000/svg">${inner}</svg>` }}
        />
      </section>
    </div>
  );
}

/** Search-as-you-type over Deezer albums. Results are big tap targets with covers, for phones. */
function AlbumSearch({ replacing, onPick, onClose }: { replacing: boolean; onPick: (h: Hit) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [state, setState] = useState<"idle" | "busy" | "err">("idle");
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  useEffect(() => {
    const term = q.trim();
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      if (term.length < 2) {
        setHits([]);
        setState("idle");
        return;
      }
      setState("busy");
      try {
        const res = await fetch(`/api/poster/search?q=${encodeURIComponent(term)}`, { signal: ctl.signal });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error);
        setHits(body as Hit[]);
        setState("idle");
      } catch {
        if (!ctl.signal.aborted) setState("err");
      }
    }, 250);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q]);

  return (
    <div className={s.search}>
      <div className={s.searchBar}>
        <input
          ref={input}
          type="search"
          enterKeyHint="search"
          aria-label={replacing ? "Search for the album to swap in" : "Search for an album"}
          placeholder="Album or artist"
          autoComplete="off"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            if (e.key === "Enter" && hits[0]) onPick(hits[0]);
          }}
        />
        <button type="button" className={s.small} onClick={onClose}>
          Cancel
        </button>
      </div>
      {state === "err" ? <p className={`${s.note} ${s.err}`}>Search isn&apos;t answering. Try again.</p> : null}
      {state === "busy" && !hits.length ? <p className={s.note}>Searching…</p> : null}
      {state === "idle" && q.trim().length >= 2 && !hits.length ? <p className={s.note}>No albums found.</p> : null}
      <ul className={s.hits}>
        {hits.map((h) => (
          <li key={h.id}>
            <button type="button" onClick={() => onPick(h)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {h.cover ? <img src={h.cover} alt="" loading="lazy" /> : <span />}
              <span>
                <b>{h.title}</b>
                <span>
                  {h.artist}
                  {h.type !== "album" ? ` · ${h.type}` : ""}
                  {h.tracks ? ` · ${h.tracks} tracks` : ""}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
