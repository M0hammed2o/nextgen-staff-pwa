import { useMemo } from "react";
import { qrMatrix } from "@/lib/customer-display/qr";

/** Renders `value` as a QR code (inline SVG, no network). Renders nothing if it cannot be encoded. */
export default function QrCode({ value, className }: { value: string; className?: string }) {
  const modules = useMemo(() => {
    try {
      return qrMatrix(value);
    } catch {
      return null;
    }
  }, [value]);
  if (!modules) return null;
  const quiet = 4;
  const size = modules.length + quiet * 2;
  let d = "";
  modules.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) d += `M${x + quiet} ${y + quiet}h1v1h-1z`;
    }),
  );
  return (
    <svg
      role="img"
      aria-label="QR code to order online"
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className={className}
      data-testid="cfd-qr"
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
