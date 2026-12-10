import { Navigate, useSearchParams, Link } from 'react-router';
import { Button, EmptyState } from '@ro/shared-ui';
import { findRecentOrder } from '../services/recentOrders';
import { clearPendingCheckout } from '../services/pendingCheckout';

/**
 * Gateway return URL. The redirect's query parameters are NOT trusted for payment state:
 * we only use the order reference to find this device's order link, and the order page
 * shows the status verified server-side from the gateway notification.
 */
export default function PaymentResultPage() {
  const [params] = useSearchParams();
  const ref = params.get('ref') ?? '';
  const recent = /^[A-Za-z0-9_-]{1,64}$/.test(ref) ? findRecentOrder(ref) : undefined;
  if (recent) {
    clearPendingCheckout();
    return <Navigate to={`/order/${recent.token}`} replace />;
  }
  return (
    <EmptyState
      title="Payment submitted"
      description="Open your order link from the confirmation page on the device you ordered from to see the status. If you were charged, your order is safe."
      action={
        <Button asChild>
          <Link to="/">Home</Link>
        </Button>
      }
    />
  );
}
