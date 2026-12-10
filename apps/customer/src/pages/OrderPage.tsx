import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Check, Copy, Loader2 } from 'lucide-react';
import type { OrderStatus, PublicOrderView } from '@ro/shared-types';
import { formatKlDateTime, formatKlTime, formatMYR } from '@ro/validation';
import { Badge, Button, EmptyState, Separator, Skeleton, toast } from '@ro/shared-ui';
import { errorMessage, getOrderFn } from '../services/firebase';

const STEPS: { status: OrderStatus; label: string }[] = [
  { status: 'confirmed', label: 'Order confirmed' },
  { status: 'preparing', label: 'Preparing' },
  { status: 'ready', label: 'Ready' },
  { status: 'out_for_delivery', label: 'On the way' },
  { status: 'delivered', label: 'Delivered to lobby' },
];

export default function OrderPage() {
  const { secureToken = '' } = useParams();
  const [order, setOrder] = useState<PublicOrderView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await getOrderFn({ token: secureToken });
      setOrder(res.data);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, [secureToken]);

  useEffect(() => {
    if (!/^[A-Za-z0-9_-]{43}$/.test(secureToken)) {
      setError('This order link is incomplete. Please open the full link.');
      return;
    }
    void load();
  }, [load, secureToken]);

  // Poll while the order is still progressing (faster while awaiting payment).
  useEffect(() => {
    if (!order || order.orderStatus === 'delivered' || order.orderStatus === 'cancelled') return;
    const t = setInterval(load, order.paymentStatus === 'pending' ? 4000 : 20000);
    return () => clearInterval(t);
  }, [order, load]);

  if (error && !order)
    return (
      <EmptyState
        title="Order not found"
        description={error}
        action={
          <Button asChild>
            <Link to="/">Home</Link>
          </Button>
        }
      />
    );
  if (!order) return <Skeleton className="h-80" />;

  const stepIndex = STEPS.findIndex((s) => s.status === order.orderStatus);
  const awaiting = order.paymentStatus === 'pending' && order.orderStatus === 'awaiting_payment';

  return (
    <div className="space-y-5">
      <div className="text-center">
        <p className="text-sm text-muted-foreground">Order number</p>
        <h1 className="text-4xl font-bold tracking-tight" data-testid="order-number">
          #{order.orderNumber}
        </h1>
        <div className="mt-2 flex justify-center gap-2">
          {order.paymentStatus === 'paid' ? <Badge variant="success">Paid</Badge> : null}
          {order.paymentStatus === 'refunded' ? <Badge variant="warning">Refunded</Badge> : null}
          {order.paymentStatus === 'failed' ? (
            <Badge variant="destructive">Payment failed</Badge>
          ) : null}
          {order.orderStatus === 'cancelled' ? (
            <Badge variant="destructive">Cancelled</Badge>
          ) : null}
        </div>
      </div>

      {awaiting ? (
        <div
          className="rounded-xl border border-warning/50 bg-warning/10 p-4 text-sm"
          role="status"
        >
          <div className="flex items-center gap-2 font-medium">
            <Loader2 className="size-4 animate-spin" /> Waiting for payment confirmation…
          </div>
          <p className="mt-1 text-muted-foreground">
            If you have not paid yet, complete payment before{' '}
            {formatKlTime(order.paymentExpiresAtMs)} or your reserved food is released.
          </p>
          {order.paymentUrl ? (
            <Button
              className="mt-3 w-full"
              onClick={() => window.location.assign(order.paymentUrl!)}
            >
              Complete payment
            </Button>
          ) : null}
        </div>
      ) : null}

      {order.paymentStatus === 'paid' && order.orderStatus !== 'cancelled' ? (
        <ol className="space-y-3 rounded-xl border bg-card p-4" aria-label="Order progress">
          {STEPS.map((s, i) => {
            const done = i <= stepIndex;
            return (
              <li key={s.status} className="flex items-center gap-3">
                <span
                  className={`flex size-7 items-center justify-center rounded-full border-2 ${done ? 'border-success bg-success text-white' : 'border-border text-muted-foreground'}`}
                >
                  {done ? <Check className="size-4" /> : i + 1}
                </span>
                <span className={done ? 'font-medium' : 'text-muted-foreground'}>{s.label}</span>
              </li>
            );
          })}
          <p className="pt-1 text-xs text-muted-foreground">
            {order.orderStatus === 'delivered'
              ? `Delivered ${order.deliveredAtMs ? formatKlDateTime(order.deliveredAtMs) : ''}. Please collect from the ${order.buildingName} lobby.`
              : `Expected delivery around ${formatKlTime(order.deliveryAtMs)} to the ${order.buildingName} lobby. Watch the WeChat group for the photo.`}
          </p>
        </ol>
      ) : null}

      {order.paymentStatus === 'failed' ? (
        <p className="text-sm text-muted-foreground">
          No payment was taken for this order. You can place a new order from the menu.
        </p>
      ) : null}

      <section className="space-y-1 rounded-xl border bg-card p-4 text-sm">
        <div className="flex justify-between">
          <span className="text-muted-foreground">Name</span>
          <span>{order.customerName}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Phone</span>
          <span>{order.customerPhoneMasked}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Deliver to</span>
          <span>
            {order.buildingName}
            {order.roomOrFloor ? `, ${order.roomOrFloor}` : ''}
          </span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Session</span>
          <span>{order.sessionName}</span>
        </div>
        <Separator className="my-2" />
        {order.items.map((i) => (
          <div key={i.name} className="flex justify-between gap-2">
            <span>
              {i.quantity} × {i.name}
            </span>
            <span className="tabular-nums">{formatMYR(i.lineTotal)}</span>
          </div>
        ))}
        <div className="flex justify-between text-muted-foreground">
          <span>Delivery fee</span>
          <span>{formatMYR(order.deliveryFee)}</span>
        </div>
        <div className="flex justify-between text-base font-bold">
          <span>Total</span>
          <span>{formatMYR(order.totalAmount)}</span>
        </div>
      </section>

      <div className="rounded-xl bg-muted p-3 text-xs text-muted-foreground">
        Keep this link: it is the only way to view this order. Do not share it publicly.
        <Button
          variant="outline"
          size="sm"
          className="mt-2 w-full"
          onClick={() =>
            navigator.clipboard
              ?.writeText(window.location.href)
              .then(() => toast.success('Link copied'))
          }
        >
          <Copy /> Copy order link
        </Button>
      </div>
      <Button asChild variant="ghost" className="w-full">
        <Link to="/menu">Back to menu</Link>
      </Button>
    </div>
  );
}
