import { useMemo, useState } from 'react';
import { limit, orderBy, query, where } from 'firebase/firestore';
import type { Order, PaymentRecord } from '@ro/shared-types';
import { formatKlDateTime, formatMYR } from '@ro/validation';
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
} from '@ro/shared-ui';
import { PageHeader } from '../components/Layout';
import { OrderDetailDialog } from '../components/OrderDetailDialog';
import { useLiveQuery } from '../hooks/useFirestore';
import { RESTAURANT_ID } from '../services/firebase';
import { col } from '../services/collections';

const variant = {
  pending: 'muted',
  paid: 'success',
  failed: 'destructive',
  refunded: 'warning',
  flagged: 'destructive',
} as const;

export default function PaymentsPage() {
  const q = useMemo(
    () =>
      query(
        col.payments(),
        where('restaurantId', '==', RESTAURANT_ID),
        orderBy('createdAt', 'desc'),
        limit(200),
      ),
    [],
  );
  const refundQ = useMemo(() => query(col.orders(), where('requiresRefund', '==', true)), []);
  const { data: payments, error } = useLiveQuery<PaymentRecord>(q);
  const { data: refundOrders } = useLiveQuery<Order>(refundQ);
  const ordersQ = useMemo(() => query(col.orders(), orderBy('createdAt', 'desc'), limit(300)), []);
  const { data: orders } = useLiveQuery<Order>(ordersQ);
  const [selected, setSelected] = useState<string | null>(null);
  const flagged = payments.filter((p) => p.status === 'flagged');
  const selectedOrder =
    orders.find((o) => o.id === selected) ?? refundOrders.find((o) => o.id === selected) ?? null;

  return (
    <>
      <PageHeader
        title="Payments"
        description="Gateway payment records. Payment status is only ever set by verified gateway notifications."
      />
      {error ? <p className="text-destructive">{error}</p> : null}
      {flagged.length || refundOrders.length ? (
        <Card className="mb-4 border-destructive">
          <CardHeader>
            <CardTitle className="text-destructive">Needs attention</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            {flagged.map((p) => (
              <button
                key={p.orderId + p.gatewayBillId}
                className="block text-left underline"
                onClick={() => setSelected(p.orderId)}
              >
                Order #{p.orderNumber}: payment flagged ({p.flagReason}). Verify in the gateway
                portal.
              </button>
            ))}
            {refundOrders.map((o) => (
              <button
                key={o.id}
                className="block text-left underline"
                onClick={() => setSelected(o.id)}
              >
                Order #{o.orderNumber}: paid after expiry but sold out — refund{' '}
                {formatMYR(o.totalAmount)}.
              </button>
            ))}
          </CardContent>
        </Card>
      ) : null}
      {payments.length === 0 ? (
        <EmptyState title="No payments yet" />
      ) : (
        <Card>
          <Table>
            <THead>
              <TR>
                <TH>Created</TH>
                <TH>Order</TH>
                <TH>Gateway</TH>
                <TH>Bill / transaction</TH>
                <TH className="text-right">Amount</TH>
                <TH>Status</TH>
                <TH>Paid at</TH>
              </TR>
            </THead>
            <TBody>
              {payments.map((p) => (
                <TR
                  key={`${p.gateway}_${p.gatewayBillId}`}
                  className="cursor-pointer"
                  onClick={() => setSelected(p.orderId)}
                >
                  <TD className="whitespace-nowrap text-xs">
                    {p.createdAt ? formatKlDateTime(p.createdAt.toMillis()) : '…'}
                  </TD>
                  <TD className="font-semibold">#{p.orderNumber}</TD>
                  <TD>{p.gateway}</TD>
                  <TD className="font-mono text-xs">
                    {p.gatewayBillId}
                    {p.gatewayTransactionId && p.gatewayTransactionId !== p.gatewayBillId
                      ? ` / ${p.gatewayTransactionId}`
                      : ''}
                  </TD>
                  <TD className="text-right tabular-nums">{formatMYR(p.amount)}</TD>
                  <TD>
                    <Badge variant={variant[p.status]}>{p.status}</Badge>
                  </TD>
                  <TD className="whitespace-nowrap text-xs">
                    {p.paidAt ? formatKlDateTime(p.paidAt.toMillis()) : '—'}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
      <OrderDetailDialog order={selectedOrder} onClose={() => setSelected(null)} />
    </>
  );
}
