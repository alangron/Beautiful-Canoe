import { createHmac, timingSafeEqual } from "node:crypto";
import { senderAddress } from "./email";

/** How far a webhook's timestamp may be from now, so an old one can't be sent again. */
const TOLERANCE_S = 5 * 60;

/** Whether a webhook really came from Resend. It signs them the way Svix does: HMAC-SHA256 of "id.timestamp.body". */
export function signedByResend(body: string, headers: Headers, secret: string, now = new Date()): boolean {
  const id = headers.get("svix-id");
  const at = headers.get("svix-timestamp");
  if (!id || !at || !(Math.abs(now.getTime() / 1000 - Number(at)) <= TOLERANCE_S)) return false;
  const expected = createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64")).update(`${id}.${at}.${body}`).digest();
  // Several signatures can be listed, separated by spaces, while a secret is being replaced.
  return (headers.get("svix-signature") ?? "").split(" ").some((s) => {
    const [version, value] = s.split(",");
    const given = Buffer.from(value ?? "", "base64");
    return version === "v1" && given.length === expected.length && timingSafeEqual(given, expected);
  });
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The note telling the site's owner that someone wrote in, spam folder or not. Null for mail that mustn't set one off:
 * bounces and our own mail, which could otherwise go round in circles.
 */
export function receivedNote(from: string, subject: string): { subject: string; html: string; text: string } | null {
  const address = (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase();
  if (!address || address === senderAddress().toLowerCase() || /^(mailer-daemon|postmaster|bounces?)([@+-]|$)/.test(address)) return null;
  const title = subject.replace(/\s+/g, " ").trim().slice(0, 200) || "(no subject)";
  const text = `${address} wrote to Beautiful Canoe: ${title}`;
  const where = "Read it and answer in your Resend inbox. If it isn't there, look in that inbox's Spam folder. Replying to this email won't reach them.";
  return {
    subject: `New Beautiful Canoe message from ${address}`,
    html: `<p><b>${esc(address)}</b> wrote to Beautiful Canoe: ${esc(title)}</p><p><a href="https://resend.com">Open Resend</a></p><p>${where}</p>`,
    text: `${text}\n\n${where}\n\nhttps://resend.com`,
  };
}
