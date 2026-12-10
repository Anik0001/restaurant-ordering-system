import { lazy, Suspense } from 'react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { Spinner, Toaster } from '@ro/shared-ui';
import { StorefrontProvider } from './hooks/useStorefront';
import { CartProvider } from './hooks/useCart';
import { Shell } from './components/Shell';
import HomePage from './pages/HomePage';
import MenuPage from './pages/MenuPage';

const CartPage = lazy(() => import('./pages/CartPage'));
const CheckoutPage = lazy(() => import('./pages/CheckoutPage'));
const PaymentPendingPage = lazy(() => import('./pages/PaymentPendingPage'));
const PaymentResultPage = lazy(() => import('./pages/PaymentResultPage'));
const OrderPage = lazy(() => import('./pages/OrderPage'));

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

const router = createBrowserRouter([
  {
    element: <Shell />,
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/menu', element: <MenuPage /> },
      { path: '/cart', element: page(<CartPage />) },
      { path: '/checkout', element: page(<CheckoutPage />) },
      { path: '/payment/pending', element: page(<PaymentPendingPage />) },
      { path: '/payment/result', element: page(<PaymentResultPage />) },
      { path: '/order/:secureToken', element: page(<OrderPage />) },
      { path: '*', element: <HomePage /> },
    ],
  },
]);

export function App() {
  return (
    <StorefrontProvider>
      <CartProvider>
        <RouterProvider router={router} />
        <Toaster richColors position="top-center" />
      </CartProvider>
    </StorefrontProvider>
  );
}
