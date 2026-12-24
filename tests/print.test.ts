import { describe, expect, it, beforeAll } from "vitest";
import { parseDesign, designToMetadata, designFromMetadata, signSession, checkSessionSig } from "@/lib/print/design";
import { deezerIdOf } from "@/lib/poster/deezer-id";
import { REGIONS, PRICE, DELIVERY, isRegion, isSize } from "@/lib/print/catalogue";

const good = { albums: [302127, 14879699], colours: ["#AA3322", "#112233"], style: "ivory", size: "a3" };

describe("parseDesign", () => {
  it("accepts a valid design and lowercases colours", () => {
    expect(parseDesign(good)).toEqual({ ...good, colours: ["#aa3322", "#112233"] });
  });
  it("rejects bad input", () => {
    expect(parseDesign(null)).toBeNull();
    expect(parseDesign({ ...good, albums: [] })).toBeNull();
    expect(parseDesign({ ...good, albums: [1, 2, 3, 4, 5, 6, 7], colours: Array(7).fill("#000000") })).toBeNull();
    expect(parseDesign({ ...good, albums: [1, -2] })).toBeNull();
    expect(parseDesign({ ...good, colours: ["#aa3322"] })).toBeNull();
    expect(parseDesign({ ...good, colours: ["red", "#112233"] })).toBeNull();
    expect(parseDesign({ ...good, style: "neon" })).toBeNull();
    expect(parseDesign({ ...good, size: "a2" })).toBeNull();
  });
  it("round-trips through Stripe metadata", () => {
    const d = parseDesign(good)!;
    const m = designToMetadata(d);
    expect(Object.values(m).every((v) => typeof v === "string" && v.length <= 500)).toBe(true);
    expect(designFromMetadata(m)).toEqual(d);
    expect(designFromMetadata(null)).toBeNull();
  });
});

describe("print file signature", () => {
  beforeAll(() => {
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
  });
  it("accepts its own signature only", () => {
    const sig = signSession("cs_test_1");
    expect(checkSessionSig("cs_test_1", sig)).toBe(true);
    expect(checkSessionSig("cs_test_2", sig)).toBe(false);
    expect(checkSessionSig("cs_test_1", sig.slice(1))).toBe(false);
  });
});

describe("catalogue", () => {
  it("prices every region and size", () => {
    for (const r of Object.keys(REGIONS)) {
      expect(isRegion(r)).toBe(true);
      expect(DELIVERY[r as keyof typeof DELIVERY]).toBeGreaterThanOrEqual(0);
    }
    expect(isSize("a4") && isSize("a3")).toBe(true);
    expect(isSize("a2")).toBe(false);
    expect(PRICE.a3).toBeGreaterThan(PRICE.a4);
  });
});

describe("deezerIdOf", () => {
  it("reads album ids from Deezer links", () => {
    expect(deezerIdOf("https://www.deezer.com/album/302127")).toBe(302127);
    expect(deezerIdOf("https://www.deezer.com/en/album/302127")).toBe(302127);
    expect(deezerIdOf("https://example.com")).toBeNull();
  });
});
