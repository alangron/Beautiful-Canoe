"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

const remember = (token: string, replace: boolean) =>
  fetch("/api/remember", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token, replace }),
  });

/** Remembers, when their issue opens, that this browser belongs to this reader. Nothing is shown. */
export function RememberReader({ token }: { token: string }) {
  useEffect(() => {
    // If this fails, bookmarking by pasting a link still works.
    remember(token, false).catch(() => {});
  }, [token]);
  return null;
}

/** Shown when this browser already belongs to another reader. */
export function UseThisEdition({ token }: { token: string }) {
  const router = useRouter();
  return (
    <button type="button" className="going" onClick={() => remember(token, true).then(() => router.refresh())}>
      Use this edition instead
    </button>
  );
}
