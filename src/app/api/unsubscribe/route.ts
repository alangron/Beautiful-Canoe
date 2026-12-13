import { getDb } from "@/db";
import { setWeeklyEmail } from "@/jobs/email";

/** One-click unsubscribe from mail apps (List-Unsubscribe-Post), and plain links. */
export async function POST(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  if (!token || !(await setWeeklyEmail(getDb(), token, false))) return new Response("Not found", { status: 404 });
  return new Response("Unsubscribed");
}

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  return Response.redirect(new URL(`/unsubscribe/${encodeURIComponent(token)}`, request.url), 303);
}
