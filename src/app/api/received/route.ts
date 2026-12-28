import { sendEmail } from "@/lib/email";
import { receivedNote, signedByResend } from "@/lib/received";

/**
 * POST /api/received: Resend tells us an email arrived at the site's address; we send its owner a note (FEEDBACK_TO).
 * The signature is checked against RESEND_WEBHOOK_SECRET. A failure returns 500 so Resend retries.
 */
export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  const to = process.env.FEEDBACK_TO;
  if (!secret || !to) return new Response("not set up", { status: 503 });
  const body = await request.text();
  if (!signedByResend(body, request.headers, secret)) return new Response("bad signature", { status: 400 });
  const event = JSON.parse(body) as { type?: string; data?: { from?: string; subject?: string } };
  if (event.type !== "email.received") return new Response("ok");
  const note = receivedNote(event.data?.from ?? "", event.data?.subject ?? "");
  // The webhook's id keeps a retry from sending a second note.
  if (note && !(await sendEmail(to, note.subject, note.html, note.text, `received-${request.headers.get("svix-id")}`)))
    return new Response("note failed", { status: 500 });
  return new Response("ok");
}
