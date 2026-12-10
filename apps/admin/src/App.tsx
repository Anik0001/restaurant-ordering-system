import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router';
import { Spinner, Toaster } from '@ro/shared-ui';
import { AuthProvider } from './hooks/useAuth';
import { Layout } from './components/Layout';
import { RequireAuth, RequireRole } from './components/Guards';
import { LoginPage } from './pages/LoginPage';

const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const OrdersPage = lazy(() => import('./pages/OrdersPage'));
const MenuPage = lazy(() => import('./pages/MenuPage'));
const CategoriesPage = lazy(() => import('./pages/CategoriesPage'));
const InventoryPage = lazy(() => import('./pages/InventoryPage'));
const SessionsPage = lazy(() => import('./pages/SessionsPage'));
const BuildingsPage = lazy(() => import('./pages/BuildingsPage'));
const DeliveriesPage = lazy(() => import('./pages/DeliveriesPage'));
const PaymentsPage = lazy(() => import('./pages/PaymentsPage'));
const ReportsPage = lazy(() => import('./pages/ReportsPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const AuditLogsPage = lazy(() => import('./pages/AuditLogsPage'));

const page = (el: React.ReactNode) => (
  <Suspense
    fallback={
      <div className="flex justify-center p-10">
        <Spinner />
      </div>
    }
  >
    {el}
  </Suspense>
);

const router = createBrowserRouter(
  [
    { path: '/login', element: <LoginPage /> },
    {
      element: <RequireAuth />,
      children: [
        {
          element: <Layout />,
          children: [
            { index: true, element: <Navigate to="/dashboard" replace /> },
            { path: 'dashboard', element: page(<DashboardPage />) },
            { path: 'orders', element: page(<OrdersPage />) },
            { path: 'menu', element: page(<MenuPage />) },
            { path: 'categories', element: page(<CategoriesPage />) },
            { path: 'inventory', element: page(<InventoryPage />) },
            { path: 'sessions', element: page(<SessionsPage />) },
            { path: 'buildings', element: page(<BuildingsPage />) },
            { path: 'deliveries', element: page(<DeliveriesPage />) },
            {
              path: 'payments',
              element: page(
                <RequireRole role="manager">
                  <PaymentsPage />
                </RequireRole>,
              ),
            },
            {
              path: 'reports',
              element: page(
                <RequireRole role="manager">
                  <ReportsPage />
                </RequireRole>,
              ),
            },
            { path: 'settings', element: page(<SettingsPage />) },
            {
              path: 'audit-logs',
              element: page(
                <RequireRole role="manager">
                  <AuditLogsPage />
                </RequireRole>,
              ),
            },
          ],
        },
      ],
    },
    { path: '*', element: <Navigate to="/dashboard" replace /> },
  ],
  { basename: '/admin' },
);

export function App() {
  return (
    <AuthProvider>
      <RouterProvider router={router} />
      <Toaster richColors position="top-center" />
    </AuthProvider>
  );
}
