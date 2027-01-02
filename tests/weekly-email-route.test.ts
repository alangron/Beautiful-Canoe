import { afterEach, beforeEach, expect, it, vi } from "vitest";

const jobs: string[] = [];
vi.mock("@/db", () => ({ getDb: () => ({}) }));
vi.mock("@/jobs/email", () => ({ sendWeeklyEmails: async () => ({ sent: 1 }) }));
vi.mock("@/lib/email", () => ({ emailConfigured: () => true, siteUrl: () => "https://example.com" }));
vi.mock("@/lib/job-log", () => ({
  logged: async (_db: unknown, job: string, run: () => Promise<object>) => {
    jobs.push(job);
    return run();
  },
}));

import { GET } from "@/app/api/weekly-email/route";

beforeEach(() => vi.stubEnv("CRON_SECRET", "s"));
afterEach(() => vi.unstubAllEnvs());

it("reports each email run separately, so the second can't hide what the first sent", async () => {
  for (const query of ["", "?run=2"]) {
    const res = await GET(new Request(`https://example.com/api/weekly-email${query}`, { headers: { authorization: "Bearer s" } }));
    expect(await res.json()).toEqual({ sent: 1 });
  }
  expect(jobs).toEqual(["email", "email-2"]);
});
