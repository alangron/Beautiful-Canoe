import { afterEach, describe, expect, it, vi } from "vitest";
import { createPrintOrder } from "@/lib/prodigi";

const order = {
  reference: "cs_test_1",
  sku: "GLOBAL-HGE-A4",
  fileUrl: "https://beautifulcanoe.app/api/poster/print-file?s=cs_test_1&sig=x",
  recipient: { name: "A", email: null, address: { line1: "1", line2: null, postalOrZipCode: "S1", countryCode: "GB", townOrCity: "Sheffield", stateOrCounty: null } },
};

describe("createPrintOrder", () => {
  afterEach(() => {
    delete process.env.PRODIGI_API_KEY;
  });

  it("moves on to the sandbox host when the live host refuses a v4 key", async () => {
    process.env.PRODIGI_API_KEY = "abc-v4-key";
    const f = vi
      .fn()
      .mockResolvedValueOnce(new Response('{"statusCode":401}', { status: 401 }))
      .mockResolvedValueOnce(new Response('{"outcome":"Created","order":{"id":"ord_9"}}', { status: 200 }));
    await expect(createPrintOrder(order, f)).resolves.toBe("ord_9");
    expect(f.mock.calls.map((c) => c[0])).toEqual(["https://api.prodigi.com/v4.0/Orders", "https://api.sandbox.prodigi.com/v4.0/Orders"]);
  });

  it("stops at the first host that takes the order", async () => {
    process.env.PRODIGI_API_KEY = "abc-v4-key";
    const f = vi.fn().mockResolvedValue(new Response('{"order":{"id":"ord_1"}}', { status: 200 }));
    await expect(createPrintOrder(order, f)).resolves.toBe("ord_1");
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("reports a refused order without trying elsewhere", async () => {
    process.env.PRODIGI_API_KEY = "abc-v4-key";
    const f = vi.fn().mockResolvedValue(new Response('{"outcome":"ValidationFailed"}', { status: 400 }));
    await expect(createPrintOrder(order, f)).rejects.toThrow(/HTTP 400/);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("says so when every host refuses the key", async () => {
    process.env.PRODIGI_API_KEY = "abc-v4-key";
    const f = vi.fn().mockImplementation(async () => new Response("", { status: 401 }));
    await expect(createPrintOrder(order, f)).rejects.toThrow(/refused by every host/);
  });
});
