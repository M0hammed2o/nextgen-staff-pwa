/**
 * Client for the local print bridge (backend repo
 * `tools/print-bridge/nextgen_print_bridge.py`): a small loopback-only HTTP
 * service on the till PC that writes raw ESC/POS to a USB/Windows/LAN printer.
 *
 * A browser or installed PWA cannot write to a USB printer or a raw TCP port
 * by itself; this bridge is the supported channel for exact ESC/POS and the
 * cash drawer. Works from Chrome/Edge on Windows (and macOS/Linux) where the
 * bridge runs on the same machine. Not available on iPad/Android unless a
 * bridge runs on another machine — see HARDWARE_SETUP_GUIDE.md.
 *
 * The bearer token is per device, entered once on the printer test screen,
 * kept only in this browser's localStorage and never logged.
 */
import { toBase64 } from "./esc-pos";

const KEY = "ng.printBridge.v1";
export const DEFAULT_BRIDGE_URL = "http://127.0.0.1:9107";

export interface BridgeConfig {
  url: string;
  token: string;
}

export function loadBridgeConfig(storage: Storage | undefined = globalThis.localStorage): BridgeConfig | null {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as Partial<BridgeConfig>;
    if (typeof c.token !== "string" || c.token.length < 16) return null;
    const url = typeof c.url === "string" && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(c.url) ? c.url : DEFAULT_BRIDGE_URL;
    return { url, token: c.token };
  } catch {
    return null;
  }
}

export function saveBridgeConfig(c: BridgeConfig, storage: Storage | undefined = globalThis.localStorage): void {
  // Loopback only: the bridge refuses non-loopback binds, and so does the till.
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(c.url)) throw new Error("The print bridge must be on this computer (http://127.0.0.1:port)");
  storage?.setItem(KEY, JSON.stringify({ url: c.url, token: c.token }));
}

export type BridgeResult =
  | { ok: true; duplicate: boolean }
  | { ok: false; reason: "not_configured" | "unreachable" | "rejected" | "printer_failed"; message: string };

export interface BridgeHealth {
  ok: boolean;
  profiles: string[];
  version?: string;
}

export class PrintBridgeClient {
  constructor(
    private readonly config: BridgeConfig | null,
    private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init),
    private readonly timeoutMs = 8000,
  ) {}

  get configured(): boolean {
    return this.config !== null;
  }

  async health(): Promise<BridgeHealth> {
    if (!this.config) return { ok: false, profiles: [] };
    try {
      const r = await this.call("GET", "/health");
      if (!r.ok) return { ok: false, profiles: [] };
      const body = (await r.json()) as { profiles?: string[]; version?: string };
      return { ok: true, profiles: body.profiles ?? [], version: body.version };
    } catch {
      return { ok: false, profiles: [] };
    }
  }

  /** Sends one print job. The bridge drops a repeated job_id and answers duplicate:true. */
  print(jobId: string, printer: string, bytes: Uint8Array): Promise<BridgeResult> {
    return this.post("/print", { job_id: jobId, profile: printer, data_base64: toBase64(bytes), copies: 1 });
  }

  /**
   * Drawer pulse. The bridge builds the ESC p bytes itself from pin/on/off
   * (it never forwards arbitrary bytes on /drawer) and refuses when that
   * printer's config does not declare supports_drawer.
   */
  drawer(idempotencyKey: string, printer: string, pin: 2 | 5, onTime: number, offTime: number): Promise<BridgeResult> {
    return this.post("/drawer", { job_id: idempotencyKey, profile: printer, pin, on_time: onTime, off_time: offTime });
  }

  private async post(path: string, body: unknown): Promise<BridgeResult> {
    if (!this.config) return { ok: false, reason: "not_configured", message: "No print bridge is set up on this till" };
    let r: Response;
    try {
      r = await this.call("POST", path, body);
    } catch {
      return { ok: false, reason: "unreachable", message: "The print bridge is not running or not reachable on this computer" };
    }
    let data: { status?: string; message?: string } = {};
    try {
      data = await r.json();
    } catch {
      /* empty body */
    }
    if (r.ok) return { ok: true, duplicate: data.status === "duplicate" };
    if (r.status === 502) return { ok: false, reason: "printer_failed", message: data.message ?? "The printer did not accept the job" };
    return { ok: false, reason: "rejected", message: data.message ?? `The print bridge refused the request (${r.status})` };
  }

  private async call(method: string, path: string, body?: unknown): Promise<Response> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(`${this.config!.url}${path}`, {
        method,
        headers: body ? { "Content-Type": "application/json", Authorization: `Bearer ${this.config!.token}` } : { Authorization: `Bearer ${this.config!.token}` },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(t);
    }
  }
}
