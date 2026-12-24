import { createHmac, timingSafeEqual } from "node:crypto";
import type { PrintSize } from "@/lib/poster/print-render";
import type { PosterStyle } from "@/lib/poster/types";

/** Everything needed to redraw a buyer's infographic exactly: kept in the Checkout Session's metadata. */
export type Design = { albums: number[]; colours: string[]; style: PosterStyle; size: PrintSize };

const STYLES: PosterStyle[] = ["ivory", "paper", "night"];
const HEX = /^#[0-9a-f]{6}$/i;

/** Checks a design sent by the page. Returns null if anything is off. */
export function parseDesign(x: unknown): Design | null {
  if (!x || typeof x !== "object") return null;
  const d = x as Record<string, unknown>;
  const albums = Array.isArray(d.albums) ? d.albums.map(Number) : [];
  const colours = Array.isArray(d.colours) ? d.colours.map(String) : [];
  if (!albums.length || albums.length > 6 || !albums.every((n) => Number.isSafeInteger(n) && n > 0)) return null;
  if (colours.length !== albums.length || !colours.every((c) => HEX.test(c))) return null;
  if (!STYLES.includes(d.style as PosterStyle)) return null;
  if (d.size !== "a4" && d.size !== "a3") return null;
  return { albums, colours: colours.map((c) => c.toLowerCase()), style: d.style as PosterStyle, size: d.size };
}

export function designToMetadata(d: Design): Record<string, string> {
  return { albums: d.albums.join(","), colours: d.colours.join(","), style: d.style, size: d.size };
}

export function designFromMetadata(m: Record<string, string> | null | undefined): Design | null {
  if (!m) return null;
  return parseDesign({ albums: (m.albums ?? "").split(","), colours: (m.colours ?? "").split(","), style: m.style, size: m.size });
}

function secret() {
  const s = process.env.STRIPE_WEBHOOK_SECRET;
  if (!s) throw new Error("STRIPE_WEBHOOK_SECRET is not set");
  return s;
}

/** A signature for the print file link, so only we (and Prodigi, holding the link) can fetch a buyer's file. */
export function signSession(sessionId: string): string {
  return createHmac("sha256", secret()).update(`print-file:${sessionId}`).digest("base64url");
}

export function checkSessionSig(sessionId: string, sig: string): boolean {
  const want = Buffer.from(signSession(sessionId));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}
