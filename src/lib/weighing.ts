/**
 * Minimal subset of release/souk-2026's `lib/weighing.ts`: only what the kitchen
 * ticket builder needs to label a weighed (sold-by-weight) order line. The
 * weighed-checkout till is NOT on this line. When that work is merged, take the
 * full file from release/souk-2026 (this export is identical to it).
 */

/** 1337 -> "1.337 kg" (integer formatting, never floats). */
export function formatKg(grams: number): string {
  return `${Math.trunc(grams / 1000)}.${String(grams % 1000).padStart(3, "0")} kg`;
}
