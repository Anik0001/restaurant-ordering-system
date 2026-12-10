import { useMemo } from 'react';
import { Link } from 'react-router';
import { orderBy, query, where, Timestamp } from 'firebase/firestore';
import type { Order, OrderingSession } from '@ro/shared-types';
import { formatKlTime, formatMYR, klStartOfDay } from '@ro/validation';
import { Badge, Card, CardContent, CardHeader, CardTitle, Skeleton } from '@ro/shared-ui';
import { PageHeader } from '../components/Layout';
import { useLiveQuery } from '../hooks/useFirestore';
import { col } from '../services/collections';
import { sessionStatusVariant } from '../utils/labels';

export default function DashboardPage() {
  const start = klStartOfDay(Date.now());
  const ordersQ = useMemo(
    () =>
      query(
        col.orders(),
        where('createdAt', '>=', Timestamp.fromMillis(start)),
        orderBy('createdAt', 'desc'),
      ),
    [start],
  );
  const sessionsQ = useMemo(
    () =>
      query(
        col.sessions(),
        where('status', 'in', ['scheduled', 'open', 'closed']),
        orderBy('openingAt', 'asc'),
      ),
    [],
  );
  const { data: orders, loading } = useLiveQuery<Order>(ordersQ);
  const { data: sessions } = useLiveQuery<OrderingSession>(sessionsQ);

  const paid = orders.filter((o) => o.paymentStatus === 'paid');
  const count = (s: Order['orderStatus']) => paid.filter((o) => o.orderStatus === s).length;
  const current = sessions.find((s) => s.status === 'open') ?? sessions[0];
  const stats = [
    { label: 'Total orders today', value: orders.length },
    { label: 'Paid orders', value: paid.length },
    {
      label: 'Pending payments',
      value: orders.filter((o) => o.paymentStatus === 'pending').length,
    },
    { label: "Today's sales", value: formatMYR(paid.reduce((n, o) => n + o.totalAmount, 0)) },
    { label: 'New (to enter in POS)', value: count('confirmed') },
    { label: 'Preparing', value: count('preparing') },
    { label: 'Ready for delivery', value: count('ready') },
    { label: 'Out for delivery', value: count('out_for_delivery') },
    { label: 'Delivered', value: count('delivered') },
  ];
  const needsRefund = orders.filter((o) => o.requiresRefund);

  return (
    <>
      <PageHeader title="Dashboard" description="Live overview of today's operations." />
      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Current ordering session</CardTitle>
        </CardHeader>
        <CardContent>
          {current ? (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="text-lg font-semibold">{current.name}</span>
              <Badge variant={sessionStatusVariant[current.status]}>{current.status}</Badge>
              <span>
                {formatKlTime(current.openingAt.toMillis())}–
                {formatKlTime(current.closingAt.toMillis())} · delivery{' '}
                {formatKlTime(current.deliveryAt.toMillis())}
              </span>
              <span>
                {current.currentOrderCount}
                {current.maximumOrders ? ` / ${current.maximumOrders}` : ''} orders
              </span>
              <Link className="text-primary underline" to="/sessions">
                Manage
              </Link>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              No upcoming sessions.{' '}
              <Link className="text-primary underline" to="/sessions">
                Create one
              </Link>
              .
            </p>
          )}
        </CardContent>
      </Card>
      {needsRefund.length ? (
        <Card className="mb-4 border-destructive">
          <CardContent className="pt-4 text-sm text-destructive md:pt-5">
            {needsRefund.length} paid order(s) could not be fulfilled (paid after expiry, sold out)
            and need a refund: {needsRefund.map((o) => `#${o.orderNumber}`).join(', ')}.
          </CardContent>
        </Card>
      ) : null}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {stats.map((s) => (
          <Card key={s.label}>
            <CardContent className="pt-4 md:pt-5">
              <div className="text-xs text-muted-foreground">{s.label}</div>
              {loading ? (
                <Skeleton className="mt-2 h-7 w-16" />
              ) : (
                <div className="mt-1 text-2xl font-bold tabular-nums">{s.value}</div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  );
}
