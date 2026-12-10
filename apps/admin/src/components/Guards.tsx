import { Navigate, Outlet, useLocation } from 'react-router';
import type { AdminRole } from '@ro/shared-types';
import { EmptyState, Spinner } from '@ro/shared-ui';
import { useAuth } from '../hooks/useAuth';

export function RequireAuth() {
  const { loading, session } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <Spinner />
      </div>
    );
  }
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

export function RequireRole({ role, children }: { role: AdminRole; children: React.ReactNode }) {
  const { can } = useAuth();
  if (!can(role)) {
    return (
      <EmptyState title="Not permitted" description={`This page requires the ${role} role.`} />
    );
  }
  return <>{children}</>;
}
