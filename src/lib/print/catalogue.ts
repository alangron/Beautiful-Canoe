import type { PrintSize } from "@/lib/poster/print-render";

/** Where prints ship, and the countries Checkout accepts for each. */
export const REGIONS = {
  uk: { label: "UK", countries: ["GB"] },
  eu: {
    label: "Europe (EU)",
    countries: ["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE"],
  },
  us: { label: "United States", countries: ["US"] },
  ca: { label: "Canada", countries: ["CA"] },
  au: { label: "Australia", countries: ["AU"] },
  nz: { label: "New Zealand", countries: ["NZ"] },
} as const;
export type Region = keyof typeof REGIONS;

/**
 * Prices in pence (GBP), tax included. The print price includes UK delivery; other regions add a delivery charge.
 * Placeholders until the Prodigi quotes are in: see /api/poster/print-check.
 */
export const PRICE: Record<PrintSize, number> = { a4: 2500, a3: 3500 };
export const DELIVERY: Record<Region, number> = { uk: 0, eu: 600, us: 800, ca: 1000, au: 1200, nz: 1200 };

/** Prodigi product for each size: Hahnemühle German Etching, a 310gsm archival art paper. */
export const SKU: Record<PrintSize, string> = { a4: "GLOBAL-HGE-A4", a3: "GLOBAL-HGE-A3" };

export const SIZE_LABEL: Record<PrintSize, string> = { a4: "A4 (21 × 29.7 cm)", a3: "A3 (29.7 × 42 cm)" };

export const isRegion = (r: unknown): r is Region => typeof r === "string" && r in REGIONS;
export const isSize = (s: unknown): s is PrintSize => s === "a4" || s === "a3";
