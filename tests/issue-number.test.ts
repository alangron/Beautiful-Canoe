import { expect, it } from "vitest";
import { issueNumber } from "@/lib/issue";

const d = (s: string) => new Date(`${s}Z`);
const on = (createdAt: string, confirmedAt: string | null, now: string) =>
  issueNumber({ createdAt: d(createdAt), confirmedAt: confirmedAt ? d(confirmedAt) : null }, d(now));

it("makes the first email Issue 1, whichever day a reader confirms", () => {
  // Friday night: read on the site straight away, emailed on Saturday, then the next Saturday.
  const friday = ["2027-01-01T21:30:00", "2027-01-01T21:35:00"] as const;
  expect([on(...friday, "2027-01-01T22:00:00"), on(...friday, "2027-01-02T07:37:00"), on(...friday, "2027-01-09T07:37:00")]).toEqual([1, 1, 2]);
  // After midnight: emailed on Sunday, then the next Saturday.
  const saturday = ["2027-01-02T00:30:00", "2027-01-02T00:31:00"] as const;
  expect([on(...saturday, "2027-01-03T07:37:00"), on(...saturday, "2027-01-09T07:37:00")]).toEqual([1, 2]);
  // Signed up one week, confirmed the next.
  expect(on("2027-01-07T12:00:00", "2027-01-10T12:00:00", "2027-01-11T07:37:00")).toBe(1);
});

it("leaves the numbers of readers who confirmed before the change alone", () => {
  expect(on("2026-12-25T12:00:00", "2026-12-25T12:05:00", "2026-12-26T07:37:00")).toBe(2);
  expect(on("2026-12-27T19:00:00", "2026-12-27T19:05:00", "2027-01-02T07:37:00")).toBe(2);
});
