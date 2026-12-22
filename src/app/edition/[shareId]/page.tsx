import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { toggleBookmark } from "@/app/actions";
import { IssueView } from "@/app/issue/issue-view";
import { getDb } from "@/db";
import { isBookmarked, readerByToken, type Share, shareById } from "@/lib/bookmarks";
import { loadSharedIssue } from "@/lib/load-issue";
import { READER_COOKIE } from "@/lib/reader-cookie";

export const metadata: Metadata = { title: "A shared edition · Beautiful Canoe", robots: { index: false } };

export default function EditionPage(props: PageProps<"/edition/[shareId]">) {
  return (
    <Suspense fallback={<p className="band">Loading this edition…</p>}>
      <EditionContent {...props} />
    </Suspense>
  );
}

async function EditionContent({ params }: PageProps<"/edition/[shareId]">) {
  await connection();
  const { shareId } = await params;
  const db = getDb();
  const share = await shareById(db, shareId);
  if (!share) notFound();
  const issue = await loadSharedIssue(db, share.readerId);
  if (!issue) notFound();

  return (
    <IssueView
      issue={issue}
      notice={<BookmarkBar share={share} />}
      footerLinks={<Link href="/">Get your own Beautiful Canoe</Link>}
    />
  );
}

/** Whose edition this is, with the bookmark button for a visitor whose own edition this browser remembers. */
async function BookmarkBar({ share }: { share: Share }) {
  const db = getDb();
  const token = (await cookies()).get(READER_COOKIE)?.value;
  const visitor = token ? await readerByToken(db, token) : null;
  const own = visitor?.id === share.readerId;
  const saved = visitor && !own ? await isBookmarked(db, visitor.id, share.readerId) : false;

  return (
    <div className="band notice">
      <div className="wrap sharebar">
        <p>
          <b>This is {share.name}&apos;s edition.</b>{" "}
          {own ? "It's how others see yours." : `"You" and "your" below mean ${share.name}.`}
        </p>
        {visitor && !own && (
          <form action={toggleBookmark}>
            <input type="hidden" name="shareId" value={share.shareId} />
            <input type="hidden" name="on" value={saved ? "0" : "1"} />
            <button type="submit" className={saved ? "going bookmark on" : "going bookmark"} aria-pressed={saved}>
              {saved ? "✓ Bookmarked" : "Bookmark"}
            </button>
          </form>
        )}
        {visitor && <a href={saved ? `/issue/${token}#bookmarks` : `/issue/${token}`}>Back to your edition</a>}
        {!visitor && (
          <p className="muted">
            To bookmark it, open your own edition on this device once, then come back. Or paste this page&apos;s address into
            the bookmarks list at the bottom of your edition.
          </p>
        )}
      </div>
    </div>
  );
}
