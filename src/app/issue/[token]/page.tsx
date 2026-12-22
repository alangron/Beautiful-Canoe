import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { getDb } from "@/db";
import { emailConfigured } from "@/lib/email";
import { loadIssue } from "@/lib/load-issue";
import { IssueView } from "../issue-view";
import { AutoRefresh } from "./auto-refresh";
import { Bookmarks } from "./bookmarks";

export const metadata: Metadata = { title: "Your issue · Beautiful Canoe", robots: { index: false } };

export default function IssuePage(props: PageProps<"/issue/[token]">) {
  return (
    <Suspense fallback={<p className="band">Loading your issue…</p>}>
      <IssueContent {...props} />
    </Suspense>
  );
}

async function IssueContent({ params, searchParams }: PageProps<"/issue/[token]">) {
  await connection();
  const { token } = await params;
  const { new: isNew, bookmark } = await searchParams;
  const issue = await loadIssue(getDb(), token);
  if (!issue) notFound();

  const { checked, total } = issue.progress;
  // building: a new reader's first issue. filling: an existing reader's newly added artists still being looked up.
  const building = issue.progress.building;
  const filling = !building && checked < total;

  const notice = (isNew === "1" || building || filling) && (
    <div className="band notice">
      <div className="wrap">
        {isNew === "1" && (
          <p>
            Welcome aboard.{" "}
            {emailConfigured()
              ? "We've emailed you this link, so you can always find your way back."
              : "Bookmark this page: it's your private issue link."}
          </p>
        )}
        {(building || filling) && (
          <div className="building">
            {building ? (
              <p>
                <b>Your first issue is being built.</b> We&apos;ve looked up {checked} of {total} of your artists so
                far. News, gigs and albums appear as we go, and it should be complete by tomorrow morning.
              </p>
            ) : (
              <p>
                <b>We&apos;re adding more of your artists.</b> We&apos;ve looked up {checked} of {total} so far. Their
                news, gigs and albums appear as we go, and it should be complete by tomorrow morning.
              </p>
            )}
            <progress value={checked} max={total} aria-label="Artists looked up" />
            {isNew === "1" && <AutoRefresh />}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <IssueView
      issue={issue}
      token={token}
      notice={notice}
      after={<Bookmarks token={token} result={typeof bookmark === "string" ? bookmark : undefined} />}
      footerLinks={<a href={`/settings/${token}`}>Settings: cities, emails, sharing, delete account</a>}
    />
  );
}
