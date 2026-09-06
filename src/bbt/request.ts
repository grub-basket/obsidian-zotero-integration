import { RequestUrlParam, request } from 'obsidian';

/**
 * Zotero's connector can accept a TCP connection and then never answer it.
 * Obsidian's `request` has no timeout, so that call never settles, and because
 * every Zotero call goes through a single-slot queue (see ZQueue), one stalled
 * request wedges every later call for the rest of the session. The user just
 * sees "Fetching data from Zotero..." forever, with no error to act on.
 *
 * These wrappers put a ceiling on the wait so a stalled connector surfaces as
 * a normal, reportable error and the queue slot is released.
 */

/** Data calls. Zotero answers these on its own, so it should never be slow. */
export const ZOTERO_TIMEOUT_MS = 30_000;

/**
 * Picker calls. These block until the user picks an item in Zotero's own
 * window, so they are legitimately slow. The ceiling exists only to stop a
 * dead connector holding the queue forever, not to hurry anyone along.
 */
export const ZOTERO_PICKER_TIMEOUT_MS = 10 * 60_000;

export class ZoteroTimeoutError extends Error {
  constructor(ms: number) {
    super(
      `Zotero did not respond within ${Math.round(
        ms / 1000
      )}s. Is Zotero running and responsive? Restarting Zotero usually clears this.`
    );
    this.name = 'ZoteroTimeoutError';
  }
}

/**
 * `request`, but it rejects instead of hanging forever.
 *
 * The underlying request is not cancellable, so it may still be in flight when
 * this rejects. That is fine: what matters is that the caller stops waiting and
 * frees its queue slot.
 */
export async function zoteroRequest(
  params: RequestUrlParam,
  timeoutMs: number = ZOTERO_TIMEOUT_MS
): Promise<string> {
  let timer: number | undefined;

  try {
    return await Promise.race([
      request(params),
      new Promise<never>((_, reject) => {
        timer = activeWindow.setTimeout(
          () => reject(new ZoteroTimeoutError(timeoutMs)),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) activeWindow.clearTimeout(timer);
  }
}
