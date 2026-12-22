import { cookies } from "next/headers";
import { addBookmarkByLink, dropBookmark } from "@/app/actions";
import { getDb } from "@/db";
import { bookmarksOf, readerByToken } from "@/lib/bookmarks";
import { READER_COOKIE } from "@/lib/reader-cookie";
import { RememberReader, UseThisEdition } from "./remember-reader";

const RESULTS: Record<string, string> = {
  added: "Bookmarked.",
  removed: "Bookmark removed.",
  own: "That's your own edition.",
  unknown: "That isn't a working share link. Ask your friend to copy it from their settings page.",
};

/** The expandable list of other readers' editions at the bottom of an issue. */
export async function Bookmarks({ token, result }: { token: string; result?: string }) {
  const db = getDb();
  const reader = await readerByToken(db, token);
  if (!reader) return null;
  const saved = await bookmarksOf(db, reader.id);
  const remembered = (await cookies()).get(READER_COOKIE)?.value;
  const someoneElse = !!remembered && remembered !== token && !!(await readerByToken(db, remembered));
  const message = result ? RESULTS[result] : undefined;

  return (
    <section className="band alt" id="bookmarks">
      <div className="wrap">
        <details className="artists" open={!!message}>
          <summary>Editions you&apos;ve bookmarked ({saved.length})</summary>
          {message && <p role="status" className="off">{message}</p>}
          {saved.length > 0 ? (
            <ul className="editions">
              {saved.map((b) => (
                <li key={b.shareId}>
                  <a href={`/edition/${b.shareId}`}>{b.name}&apos;s edition</a>
                  <form action={dropBookmark}>
                    <input type="hidden" name="token" value={token} />
                    <input type="hidden" name="shareId" value={b.shareId} />
                    <button type="submit" className="going" aria-label={`Remove ${b.name}'s edition`}>
                      Remove
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          ) : (
            <p className="off">None yet. When a friend sends you their share link, open it and press Bookmark.</p>
          )}
          <form action={addBookmarkByLink} className="resend addlink">
            <input type="hidden" name="token" value={token} />
            <input name="link" required maxLength={300} autoComplete="off" aria-label="A friend's share link" placeholder="Or paste a friend's share link" />
            <button type="submit">Add</button>
          </form>
          <p className="off">
            Want friends to read yours? <a href={`/settings/${token}#share`}>Create your share link</a>
          </p>
          {someoneElse && (
            <p className="off">
              Bookmarks you make on this device go to a different edition. <UseThisEdition token={token} />
            </p>
          )}
        </details>
        {!someoneElse && remembered !== token && <RememberReader token={token} />}
      </div>
    </section>
  );
}
