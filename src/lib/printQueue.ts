/**
 * One print at a time, in the order requested.
 *
 * Every print in this app is "mount a hidden document, wait a frame, call
 * window.print(), unmount". Two of those overlapping (the customer receipt
 * and the kitchen slips after the same sale) would put both documents on the
 * page at once and print blank or mixed pages. Chaining them here guarantees
 * the receipt finishes and unmounts before the kitchen slips mount.
 *
 * A failing job never blocks the jobs queued after it, and neither does a
 * stuck one: each job gets PRINT_JOB_TIMEOUT_MS (a receipt download whose
 * body never arrives would otherwise freeze every later print on the device
 * until a reload). A timed-out job is told it was cancelled through
 * `ctx.cancelled()`, so it must check that before mounting or printing
 * anything late, after the queue has moved on.
 */

export const PRINT_JOB_TIMEOUT_MS = 30_000;

export class PrintJobTimeoutError extends Error {
  constructor() {
    super("The print job took too long and was skipped.");
    this.name = "PrintJobTimeoutError";
  }
}

export interface PrintJobContext {
  /** True once the queue has given up on this job (timeout). Check before mounting/printing. */
  cancelled: () => boolean;
}

let tail: Promise<void> = Promise.resolve();

export function enqueuePrint(
  job: (ctx: PrintJobContext) => Promise<void> | void,
  timeoutMs: number = PRINT_JOB_TIMEOUT_MS,
): Promise<void> {
  const run = tail.then(
    () =>
      new Promise<void>((resolve, reject) => {
        let cancelled = false;
        const timer = setTimeout(() => {
          cancelled = true;
          reject(new PrintJobTimeoutError());
        }, timeoutMs);
        Promise.resolve()
          .then(() => job({ cancelled: () => cancelled }))
          .then(
            () => {
              clearTimeout(timer);
              resolve();
            },
            (err) => {
              clearTimeout(timer);
              reject(err);
            },
          );
      }),
  );
  tail = run.catch(() => undefined);
  return run;
}

/** Test helper: forget any queued work between tests. */
export function __resetPrintQueueForTests(): void {
  tail = Promise.resolve();
}
