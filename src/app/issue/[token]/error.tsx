"use client";

export default function IssueError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="band">
      <div className="wrap">
        <h2>We couldn&apos;t load your issue</h2>
        <p>Something went wrong on our side. Please try again in a minute.</p>
        <button type="button" onClick={() => reset()}>
          Try again
        </button>
      </div>
    </div>
  );
}
