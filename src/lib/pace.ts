/**
 * Spaces calls to one service at least `ms` apart, however many callers there are, to stay inside its rate limit.
 * Await the returned function before each call.
 */
export function spacer(ms: number): () => Promise<void> {
  let next = 0;
  return async () => {
    const now = Date.now();
    const at = Math.max(now, next);
    next = at + ms;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  };
}

/** Runs `work` over the items, `width` at a time, starting no more once `stop` says so. Returns how many were started. */
export async function inParallel<T>(items: T[], width: number, stop: () => boolean, work: (item: T) => Promise<void>): Promise<number> {
  let next = 0;
  const lane = async () => {
    while (next < items.length && !stop()) await work(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, lane));
  return next;
}
