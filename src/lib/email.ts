/** Sends mail through Resend's HTTP API. Needs RESEND_API_KEY and EMAIL_FROM; without them nothing is sent. */
export function emailConfigured(): boolean {
  return !!process.env.RESEND_API_KEY && !!process.env.EMAIL_FROM;
}

export async function sendEmail(to: string, subject: string, html: string, text: string): Promise<boolean> {
  if (!emailConfigured()) return false;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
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

export function issueLinkEmail(link: string, welcome: boolean) {
  const subject = welcome ? "Your Beautiful Canoe issue is on its way" : "Your Beautiful Canoe link";
  const intro = welcome
    ? "Thanks for signing up. Your first issue is being built now and should be complete by tomorrow morning."
    : "Here's the link to your Beautiful Canoe issue, as requested.";
  const text = `${intro}\n\nYour issue: ${link}\n\nIt's private to you, so keep this email or bookmark the page. A new issue appears every Saturday.\n\nIf you didn't ask for this, you can ignore it.`;
  const html = `<div style="font-family:Georgia,serif;font-size:16px;line-height:1.5;max-width:520px">
<p style="font-family:Impact,'Anton',sans-serif;font-size:28px;letter-spacing:1px;margin:0 0 16px">BEAUTIFUL<span style="color:#d51007">/</span>CANOE</p>
<p>${intro}</p>
<p><a href="${link}" style="display:inline-block;background:#d51007;color:#fff;padding:10px 18px;text-decoration:none;font-family:Arial,sans-serif;font-weight:bold">Open your issue</a></p>
<p style="color:#555;font-size:14px">It's private to you, so keep this email or bookmark the page. A new issue appears every Saturday.<br>If you didn't ask for this, you can ignore it.</p>
</div>`;
  return { subject, html, text };
}

/** Sent straight after sign-up: no issue yet, just what happens next. */
export function welcomeEmail() {
  const from = process.env.EMAIL_FROM?.match(/<([^>]+)>/)?.[1] ?? process.env.EMAIL_FROM ?? "";
  const lines = [
    "Thanks for signing up to Beautiful Canoe.",
    "Tonight we read the news, releases, sessions and gig listings for the artists you listen to. Your first issue lands in your inbox tomorrow morning, then a fresh edition every Saturday morning.",
    from ? `To make sure it doesn't end up in spam, add ${from} to your contacts.` : "",
  ].filter(Boolean);
  const subject = "Welcome to Beautiful Canoe";
  const text = `${lines.join("\n\n")}\n\nIf you didn't sign up, you can ignore this email.`;
  const html = `<div style="font-family:Georgia,serif;font-size:16px;line-height:1.5;max-width:520px">
<p style="font-family:Impact,'Anton',sans-serif;font-size:28px;letter-spacing:1px;margin:0 0 16px">BEAUTIFUL<span style="color:#d51007">/</span>CANOE</p>
${lines.map((l) => `<p>${l.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>`).join("\n")}
<p style="color:#555;font-size:14px">If you didn't sign up, you can ignore this email.</p>
</div>`;
  return { subject, html, text };
}
