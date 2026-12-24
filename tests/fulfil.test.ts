import { beforeEach, describe, expect, it, vi } from "vitest";

const retrieve = vi.fn();
const updatePI = vi.fn();
const createPrintOrder = vi.fn();
vi.mock("@/lib/print/stripe", () => ({
  stripe: () => ({ checkout: { sessions: { retrieve } }, paymentIntents: { update: updatePI } }),
}));
vi.mock("@/lib/prodigi", () => ({ createPrintOrder: (...a: unknown[]) => createPrintOrder(...a) }));
vi.mock("@/lib/email", () => ({ siteUrl: () => "https://beautifulcanoe.app" }));

import { fulfilCheckout } from "@/lib/print/fulfil";

const meta = { albums: "302127", colours: "#aa3322", style: "ivory", size: "a3", region: "us" };
function session(over: Record<string, unknown> = {}, piMeta: Record<string, string> = {}) {
  return {
    id: "cs_test_1",
    payment_status: "paid",
    currency: "gbp",
    amount_total: 3500 + 500,
    metadata: meta,
    payment_intent: { id: "pi_1", metadata: piMeta },
    customer_details: { email: "buyer@example.com" },
    collected_information: {
      shipping_details: { name: "A Buyer", address: { line1: "1 Main St", city: "Austin", postal_code: "78701", country: "US", state: "TX" } },
    },
    ...over,
  };
}

describe("fulfilCheckout", () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
    retrieve.mockReset();
    updatePI.mockReset();
    createPrintOrder.mockReset().mockResolvedValue("ord_1");
  });

  it("orders a paid session once and saves the order on the payment", async () => {
    retrieve.mockResolvedValue(session());
    const r = await fulfilCheckout("cs_test_1");
    expect(r).toMatchObject({ status: "ordered", orderId: "ord_1", already: false });
    expect(createPrintOrder).toHaveBeenCalledTimes(1);
    const arg = createPrintOrder.mock.calls[0][0];
    expect(arg).toMatchObject({ reference: "cs_test_1", sku: "GLOBAL-HGE-A3" });
    expect(arg.fileUrl).toContain("/api/poster/print-file?s=cs_test_1&sig=");
    expect(arg.recipient.address).toMatchObject({ countryCode: "US", townOrCity: "Austin" });
    expect(updatePI).toHaveBeenCalledWith("pi_1", { metadata: { prodigi_order: "ord_1" } });
  });

  it("leaves out an empty county, which Prodigi rejects", async () => {
    const s = session();
    s.collected_information.shipping_details.address = { line1: "10 Downing Street", city: "London", postal_code: "SW1A 2AA", country: "GB", state: "" };
    s.amount_total = 3500 + 500;
    retrieve.mockResolvedValue(s);
    await fulfilCheckout("cs_test_1");
    expect(createPrintOrder.mock.calls[0][0].recipient.address.stateOrCounty).toBeNull();
  });

  it("does nothing more for a duplicate webhook or a reload of the thank-you page", async () => {
    retrieve.mockResolvedValue(session({}, { prodigi_order: "ord_1" }));
    const r = await fulfilCheckout("cs_test_1");
    expect(r).toMatchObject({ status: "ordered", orderId: "ord_1", already: true });
    expect(createPrintOrder).not.toHaveBeenCalled();
  });

  it("waits while the payment is still pending", async () => {
    retrieve.mockResolvedValue(session({ payment_status: "unpaid" }));
    expect(await fulfilCheckout("cs_test_1")).toEqual({ status: "unpaid" });
    expect(createPrintOrder).not.toHaveBeenCalled();
  });

  it("refuses a session whose amount doesn't match its design", async () => {
    retrieve.mockResolvedValue(session({ amount_total: 100 }));
    await expect(fulfilCheckout("cs_test_1")).rejects.toThrow(/amount/);
    expect(createPrintOrder).not.toHaveBeenCalled();
  });

  it("surfaces a Prodigi failure so Stripe retries the webhook", async () => {
    retrieve.mockResolvedValue(session());
    createPrintOrder.mockRejectedValue(new Error("prodigi down"));
    await expect(fulfilCheckout("cs_test_1")).rejects.toThrow("prodigi down");
    expect(updatePI).not.toHaveBeenCalled();
  });
});
