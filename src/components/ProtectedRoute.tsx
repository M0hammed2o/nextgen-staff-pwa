import { Navigate } from "react-router-dom";
import { useAuth } from "@/lib/auth";
import { useLocations } from "@/lib/location";
import LocationChooser from "@/components/LocationChooser";

export default function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const { needsChoice, isLoadingLocations } = useLocations();

  if (isLoading || (isAuthenticated && isLoadingLocations)) {
    return (
      <div className="flex min-h-app items-center justify-center bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  // Multi-location business: choose a location before any screen renders.
  if (needsChoice) return <LocationChooser />;

  return <>{children}</>;
}
