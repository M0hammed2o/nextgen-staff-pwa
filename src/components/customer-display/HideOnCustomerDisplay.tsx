import { useLocation } from "react-router-dom";

/** Renders its children everywhere except on the read-only customer display route. */
export default function HideOnCustomerDisplay({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  if (pathname.startsWith("/customer-display")) return null;
  return <>{children}</>;
}
