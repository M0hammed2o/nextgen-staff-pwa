/**
 * One print at a time, in the order requested.
 *
 * Every print in this app is "mount a hidden document, wait a frame, call
 * window.print(), unmount". Two of those overlapping (the customer receipt
 * and the kitchen slips after the same sale) would put both documents on the
 * page at once and print blank or mixed pages. Chaining them here guarantees
 * the receipt finishes and unmounts before the kitchen slips mount.
 *
 * A failing job never blocks the jobs queued after it.
 */
let tail: Promise<void> = Promise.resolve();

export function enqueuePrint(job: () => Promise<void> | void): Promise<void> {
  const run = tail.then(() => job());
  tail = run.catch(() => undefined);
  return run;
}

/** Test helper: forget any queued work between tests. */
export function __resetPrintQueueForTests(): void {
  tail = Promise.resolve();
}
