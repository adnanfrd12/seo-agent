/**
 * The rules of posting and collecting Organic Rank Tracker checks (repair brief, part A and B). Pure: no network, no
 * database, so the tests cover them. Times are in milliseconds.
 */

/** A posted check is first asked for with the free task_get after this long. */
export const GET_AFTER_MS = 2 * 60_000;
/** The same check is asked again at most this often. */
export const GET_EVERY_MS = 60_000;
/** At most this many free task_get calls per poll of a run. */
export const GET_MAX = 50;
/** A standard-queue task still not back after this long is bought once more as a live call (the queue was seen taking 18 minutes). */
export const LIVE_AFTER_MS = 20 * 60_000;
/** At most this many live fallbacks per poll of a run. */
export const LIVE_MAX = 4;
/** A check left in "posting" with no task id is looked up by its tag after this long. */
export const ADOPT_AFTER_MS = 10 * 60_000;
/** ... and ordered again only after this long, when no task carries its tag. */
export const REPOST_AFTER_MS = 25 * 60_000;
/** A check whose live fallback was bought this long ago and still has no answer is failed. */
export const LIVE_GIVE_UP_MS = 20 * 60_000;
/** A search DataForSEO did not accept for a passing reason is posted again at most this many times. */
export const POST_TRIES = 5;

/** DataForSEO's rate limit answers: the only 40xxx codes that are worth posting again. */
const RATE_LIMIT = new Set([40202, 50301]);

/**
 * What to do with one task_post answer: "posted" (a task exists and is billed), "retry" (nothing was created for a passing
 * reason: rate limit, a server error, no answer) or "fail" (DataForSEO refused the search itself: any other 40xxx code,
 * such as an unknown place or a bad keyword; posting it again would be refused again).
 */
export function postOutcome(status: number, hasId: boolean): "posted" | "retry" | "fail" {
  if (hasId && (status === 20100 || status === 20000)) return "posted";
  if (RATE_LIMIT.has(status)) return "retry";
  if (status >= 40000 && status < 50000) return "fail";
  return "retry";
}

/**
 * What a task_get answer means: "ready" (20000), "empty" (40102, Google had no results: a real answer), "wait" (still in
 * the queue, a server error, or not found yet) or "fail" (any other 40xxx: the task will never have a result).
 */
export function getOutcome(status: number): "ready" | "empty" | "wait" | "fail" {
  if (status === 20000) return "ready";
  if (status === 40102) return "empty";
  if (status === 40601 || status === 40602 || status === 40401 || RATE_LIMIT.has(status)) return "wait";
  if (status >= 40000 && status < 50000) return "fail";
  return "wait";
}

/** When a check was posted: its own stamp, else (rows posted before the stamp existed) its last update. */
export const postedAt = (c: { posted_at?: string | null; updated_at?: string | null }) => new Date(c.posted_at ?? c.updated_at ?? 0).getTime();

/**
 * Runs `fn` over the items, `n` at a time, starting a new item only while `canStart()` says so. Returns the items that
 * were never started, so the caller can put them back. An item that throws does not stop the others.
 */
export async function runPool<T>(items: T[], n: number, canStart: () => boolean, fn: (item: T) => Promise<void>): Promise<T[]> {
  const left: T[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      if (!canStart()) { left.push(item); continue; }
      try { await fn(item); } catch (e) { console.error("ort-pool", e instanceof Error ? e.message : e); }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(n, items.length)) }, worker));
  return left;
}
