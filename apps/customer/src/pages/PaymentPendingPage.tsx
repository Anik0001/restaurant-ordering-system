import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button, EmptyState, Spinner } from '@ro/shared-ui';
import { createCheckoutFn, errorMessage } from '../services/firebase';
import {
  clearPendingCheckout,
  loadPendingCheckout,
  savePendingCheckout,
} from '../services/pendingCheckout';
import { rememberOrder } from '../services/recentOrders';
import { useCart } from '../hooks/useCart';

/**
 * Creates the order (idempotently: retries and refreshes reuse the same key) and sends
 * the customer to the gateway's hosted checkout page.
 */
export default function PaymentPendingPage() {
  const cart = useCart();
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [pending] = useState(loadPendingCheckout);
  const [result, setResult] = useState(pending?.result ?? null);

  useEffect(() => {
    if (!pending || pending.result || started.current) return;
    started.current = true;
    const attempt = async (tries: number): Promise<void> => {
      try {
        const res = await createCheckoutFn(pending.payload);
        const r = {
          orderId: res.data.orderId,
          orderNumber: res.data.orderNumber,
          token: res.data.accessToken,
          paymentUrl: res.data.paymentUrl,
        };
        rememberOrder({ orderId: r.orderId, orderNumber: r.orderNumber, token: r.token });
        savePendingCheckout({ ...pending, result: r });
        cart.clear();
        setResult(r);
        window.location.assign(r.paymentUrl);
      } catch (err) {
        const code = (err as { code?: string }).code ?? '';
        if (
          tries > 0 &&
          (code.endsWith('aborted') ||
            code.endsWith('unavailable') ||
            code.endsWith('deadline-exceeded'))
        ) {
          await new Promise((r) => setTimeout(r, 1500));
          return attempt(tries - 1);
        }
        setError(errorMessage(err));
        clearPendingCheckout();
      }
    };
    void attempt(3);
  }, [pending, cart]);

  if (!pending && !result) {
    return (
      <EmptyState
        title="Nothing to pay"
        action={
          <Button asChild>
            <Link to="/menu">Back to menu</Link>
          </Button>
        }
      />
    );
  }
  if (error) {
    return (
      <EmptyState
        title="We couldn't start your payment"
        description={error}
        action={
          <Button asChild>
            <Link to="/cart">Back to cart</Link>
          </Button>
        }
      />
    );
  }
  if (result) {
    return (
      <div className="space-y-4 text-center">
        <h1 className="text-xl font-bold">Order #{result.orderNumber}</h1>
        <p className="text-sm text-muted-foreground">Complete your payment to confirm the order.</p>
        <Button
          size="lg"
          className="w-full"
          onClick={() => window.location.assign(result.paymentUrl)}
        >
          Continue to payment
        </Button>
        <Button asChild variant="outline" className="w-full">
          <Link to={`/order/${result.token}`}>View order status</Link>
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center gap-4 py-16 text-center">
      <Spinner className="size-8 text-primary" />
      <p className="font-medium">Reserving your food and preparing secure payment…</p>
      <p className="text-sm text-muted-foreground">Please don't close this page.</p>
    </div>
  );
}
