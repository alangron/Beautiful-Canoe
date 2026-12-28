import { createHmac } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/received/route";

const SECRET = `whsec_${Buffer.from("a secret for tests").toString("base64")}`;
const sent: { headers: Record<string, string>; body: { to: string[]; subject: string; html: string } }[] = [];

beforeEach(() => {
  sent.length = 0;
  vi.stubEnv("RESEND_API_KEY", "k");
  vi.stubEnv("EMAIL_FROM", "Beautiful Canoe <issues@bc.test>");
  vi.stubEnv("RESEND_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("FEEDBACK_TO", "owner@example.com");
  vi.stubGlobal("fetch", async (_: string, init: { headers: Record<string, string>; body: string }) => {
    sent.push({ headers: init.headers, body: JSON.parse(init.body) });
    return Response.json({ id: "1" });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function webhook(from: string, { subject = "Hello", type = "email.received", at = Date.now(), secret = SECRET } = {}) {
  const body = JSON.stringify({ type, data: { from, subject } });
  const t = String(Math.floor(at / 1000));
  const signature = createHmac("sha256", Buffer.from(secret.slice(6), "base64")).update(`msg_1.${t}.${body}`).digest("base64");
  return POST(new Request("https://bc.test/api/received", { method: "POST", body, headers: { "svix-id": "msg_1", "svix-timestamp": t, "svix-signature": `v1,AAAA v1,${signature}` } }));
}

it("sends the owner a note about a reader's message, once however often it's retried", async () => {
  expect((await webhook("reader@example.com", { subject: "Love <b>it</b>" })).status).toBe(200);
  expect(sent).toHaveLength(1);
  expect(sent[0].body).toMatchObject({ to: ["owner@example.com"], subject: "New Beautiful Canoe message from reader@example.com" });
  expect(sent[0].body.html).toContain("Love &lt;b&gt;it&lt;/b&gt;");
  expect(sent[0].headers["Idempotency-Key"]).toBe("received-msg_1");
});

it("ignores bounces, our own mail and other events, so notes can't go round in circles", async () => {
  for (const from of ["MAILER-DAEMON@mail.example.com", "postmaster@example.com", "issues@bc.test"]) expect((await webhook(from)).status).toBe(200);
  expect((await webhook("reader@example.com", { type: "email.delivered" })).status).toBe(200);
  expect(sent).toHaveLength(0);
});

it("refuses anything not freshly signed by Resend", async () => {
  expect((await webhook("a@example.com", { secret: `whsec_${Buffer.from("another").toString("base64")}` })).status).toBe(400);
  expect((await webhook("a@example.com", { at: Date.now() - 3_600_000 })).status).toBe(400);
  expect((await POST(new Request("https://bc.test/api/received", { method: "POST", body: "{}" }))).status).toBe(400);
  vi.stubEnv("FEEDBACK_TO", "");
  expect((await webhook("a@example.com")).status).toBe(503);
  expect(sent).toHaveLength(0);
});
