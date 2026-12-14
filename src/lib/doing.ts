/**
 * Doing's window, in milliseconds, from the hours the person picked.
 *
 * Pure, so the desktop app can share it: `src/state/chatActivity.ts` stores the
 * answers and re-exports these.
 */
export function doingGraceMs(hours: number): number {
  return Math.max(0, hours) * 60 * 60 * 1000;
}

/**
 * The default Doing window (`DEFAULT_DOING_HOURS`), for callers that have not
 * read the setting. Kept apart from `settings.ts` so a test mocking the
 * settings store cannot turn it into NaN.
 */
export const DOING_GRACE_MS = doingGraceMs(2);
