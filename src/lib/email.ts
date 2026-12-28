/** Sends mail through Resend's HTTP API. Needs RESEND_API_KEY and EMAIL_FROM; without them nothing is sent. */
export function emailConfigured(): boolean {
  return !!process.env.RESEND_API_KEY && !!process.env.EMAIL_FROM;
}

/** The address emails come from, without the name in front. Readers' replies and feedback go here. */
export const senderAddress = (): string => process.env.EMAIL_FROM?.match(/<([^>]+)>/)?.[1] ?? process.env.EMAIL_FROM ?? "";

/** With a `key`, sending again with the same one within a day does nothing. */
export async function sendEmail(to: string, subject: string, html: string, text: string, key?: string): Promise<boolean> {
  if (!emailConfigured()) return false;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json", ...(key && { "Idempotency-Key": key }) },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, html, text }),
  });
  if (!res.ok) console.error("email failed", res.status, await res.text().catch(() => ""));
  return res.ok;
}

export type OutgoingEmail = { to: string; subject: string; html: string; text: string; headers?: Record<string, string> };

/** Sends up to 100 emails in one Resend batch call. Returns false (and logs) on failure. */
export async function sendBatch(messages: OutgoingEmail[]): Promise<boolean> {
  if (!emailConfigured() || !messages.length) return false;
  const res = await fetch("https://api.resend.com/emails/batch", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(
      messages.map((m) => ({ from: process.env.EMAIL_FROM, to: [m.to], subject: m.subject, html: m.html, text: m.text, headers: m.headers })),
    ),
  });
  if (!res.ok) console.error("batch email failed", res.status, await res.text().catch(() => ""));
  return res.ok;
}

/** The site's public address, for links in emails. */
export function siteUrl(fallbackHost?: string | null): string {
  const env = process.env.SITE_URL ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
  return (env || (fallbackHost ? `https://${fallbackHost}` : "http://localhost:3000")).replace(/\/$/, "");
}

/** The masthead and wrapper every short email shares. */
function letter(body: string): string {
  return `<div style="font-family:Georgia,serif;font-size:16px;line-height:1.5;max-width:520px">
<p style="font-family:Impact,'Anton',sans-serif;font-size:28px;letter-spacing:1px;margin:0 0 16px">BEAUTIFUL<span style="color:#d51007">/</span>CANOE</p>
${body}
</div>`;
}

const button = (link: string, label: string) =>
  `<p><a href="${link}" style="display:inline-block;background:#d51007;color:#fff;padding:10px 18px;text-decoration:none;font-family:Arial,sans-serif;font-weight:bold">${label}</a></p>`;

export function issueLinkEmail(link: string) {
  const intro = "Here's the link to your Beautiful Canoe issue, as requested.";
  const text = `${intro}\n\nYour issue: ${link}\n\nIt's private to you, so keep this email or bookmark the page. A new issue appears every Saturday.\n\nIf you didn't ask for this, you can ignore it.`;
  const html = letter(`<p>${intro}</p>
${button(link, "Open your issue")}
<p style="color:#555;font-size:14px">It's private to you, so keep this email or bookmark the page. A new issue appears every Saturday.<br>If you didn't ask for this, you can ignore it.</p>`);
  return { subject: "Your Beautiful Canoe link", html, text };
}

/** The only email sent before a reader confirms. Says nothing the person signing up typed in, so it can't carry a message. */
export function confirmEmail(link: string, holdHours: number) {
  const from = senderAddress();
  const intro = "Someone, hopefully you, asked for a Beautiful Canoe music magazine at this address. Confirm it's you and we'll start on your first issue.";
  const place = `Places are limited, and we hold each one for ${holdHours} hours.`;
  const next = `Your first issue lands the morning after you confirm, then a fresh edition every Saturday.${from ? ` To keep it out of spam, add ${from} to your contacts.` : ""}`;
  const ignore = "If this wasn't you, ignore this email. You won't get any issues, and we delete the address within about a week.";
  const text = `${intro}\n\nConfirm your email: ${link}\n\n${place}\n\n${next}\n\n${ignore}`;
  const html = letter(`<p>${intro}</p>
${button(link, "Confirm my email")}
<p>${place}</p>
<p>${next.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>
<p style="color:#555;font-size:14px">${ignore}</p>`);
  return { subject: "Confirm your email for Beautiful Canoe", html, text };
}
