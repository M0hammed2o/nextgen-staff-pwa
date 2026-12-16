/**
 * Duplicate-print / duplicate-pulse prevention on this device.
 *
 * Every print job and every drawer pulse carries a stable id (an order's
 * receipt: `receipt:<orderId>`; a kitchen ticket batch: `kitchen:<orderId>`;
 * a cash-payment drawer pulse: `drawer:<paymentId>`). A retry, a reconnect, a
 * re-render or a page reload that replays the same id is dropped here, and the
 * print bridge enforces the same id a second time on its side, so two tabs or a
 * lost HTTP response cannot double-print either. A deliberate reprint uses a
 * new id (`...:reprint:<n>`), never the original one.
 *
 * Entries live 24 h; at most 500 are kept.
 */
const KEY = "ng.printJobs.v1";
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX = 500;

type Store = Record<string, number>;

function read(storage: Storage | undefined, now: number): Store {
  try {
    const raw = storage?.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as Store) : {};
    const out: Store = {};
    for (const [k, t] of Object.entries(parsed)) if (typeof t === "number" && now - t < TTL_MS) out[k] = t;
    return out;
  } catch {
    return {};
  }
}

function write(storage: Storage | undefined, s: Store): void {
  const entries = Object.entries(s).sort((a, b) => b[1] - a[1]).slice(0, MAX);
  try {
    storage?.setItem(KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* storage full / private mode: the bridge's own dedupe still applies */
  }
}

export class JobDedupe {
  constructor(
    private readonly storage: Storage | undefined = globalThis.localStorage,
    private readonly now: () => number = Date.now,
  ) {}

  has(jobId: string): boolean {
    return jobId in read(this.storage, this.now());
  }

  /** Atomically (per tab) claims the id: true the first time, false for a duplicate. */
  claim(jobId: string): boolean {
    const t = this.now();
    const s = read(this.storage, t);
    if (jobId in s) return false;
    s[jobId] = t;
    write(this.storage, s);
    return true;
  }

  /** Releases a claim after a definite failure (nothing reached the printer), so a retry may go through. */
  release(jobId: string): void {
    const s = read(this.storage, this.now());
    delete s[jobId];
    write(this.storage, s);
  }
}
