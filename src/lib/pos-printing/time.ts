/**
 * Every timestamp on a printed document (receipt, kitchen slip) is shown in the
 * business's civil time, Africa/Johannesburg (SAST, UTC+2, no DST), never in the
 * zone of whatever device happens to be printing. Intl with an explicit
 * timeZone, so a till whose Windows clock is set to another zone still prints
 * South African time.
 */
export const PRINT_TIME_ZONE = "Africa/Johannesburg";

const fmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: PRINT_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** "2026-12-21 14:05" in Africa/Johannesburg, or null when `iso` is not a valid instant. */
export function formatPrintDateTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p: Record<string, string> = {};
  for (const part of fmt.formatToParts(d)) p[part.type] = part.value;
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
