"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-renders the issue every `seconds` while it is still being built, for up to `times` refreshes. */
export function AutoRefresh({ seconds = 20, times = 15 }: { seconds?: number; times?: number }) {
  const router = useRouter();
  useEffect(() => {
    let n = 0;
    const id = setInterval(() => {
      if (++n > times) return clearInterval(id);
      router.refresh();
    }, seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds, times]);
  return null;
}
