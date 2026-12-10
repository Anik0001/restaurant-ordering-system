import { useState } from 'react';
import { Copy, RefreshCw } from 'lucide-react';
import { allowedAdminOrderTransitions, type Order, type OrderStatus } from '@ro/shared-types';
import { formatKlDateTime, formatMYR } from '@ro/validation';
import {
  Badge,
  Button,
  ConfirmDialog,
  Dialog,
  DialogContent,
  Field,
  Input,
  Label,
  Separator,
  toast,
} from '@ro/shared-ui';
import type { WithId } from '../hooks/useFirestore';
import { useAction } from '../hooks/useAction';
import { useAuth } from '../hooks/useAuth';
import { callAdmin } from '../services/adminApi';
import { orderStatusLabel, orderStatusVariant, paymentStatusVariant } from '../utils/labels';

/** Plain-text summary for manual entry into the existing POS system. */
export function posText(o: Order): string {
  return [
    `Order #${o.orderNumber} (${o.sessionNameSnapshot})`,
    `${o.customerName} ${o.customerPhone}`,
    `Deliver to: ${o.buildingNameSnapshot}${o.roomOrFloor ? `, ${o.roomOrFloor}` : ''}`,
    ...o.items.map((i) => `${i.quantity} x ${i.name} @ ${formatMYR(i.unitPrice)}`),
    o.preparationNotes ? `Prep notes: ${o.preparationNotes}` : '',
    o.deliveryInstructions ? `Delivery: ${o.deliveryInstructions}` : '',
    `Total: ${formatMYR(o.totalAmount)} (PAID ONLINE)`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function OrderDetailDialog({
  order,
  onClose,
}: {
  order: WithId<Order> | null;
  onClose: () => void;
}) {
  const { can } = useAuth();
  const { busy, run } = useAction();
  const [confirm, setConfirm] = useState<OrderStatus | null>(null);
  const [reason, setReason] = useState('');
  const [restock, setRestock] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundRef, setRefundRef] = useState('');

  if (!order) return null;
  const transitions = allowedAdminOrderTransitions(order.orderStatus, order.paymentStatus).filter(
    (s) => !(s === 'delivered' && order.deliveryBatchId),
  );

  const change = async (status: OrderStatus) => {
    await run(
      () => callAdmin('order.updateStatus', { orderId: order.id, status, reason, restock }),
      `Order #${order.orderNumber} → ${orderStatusLabel[status]}`,
    );
    setConfirm(null);
    setReason('');
    setRestock(false);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`Order #${order.orderNumber}`}
        description={formatKlDateTime(order.createdAt.toMillis())}
        className="max-w-2xl"
      >
        <div className="flex flex-wrap gap-2">
          <Badge variant={paymentStatusVariant[order.paymentStatus]}>
            Payment: {order.paymentStatus}
          </Badge>
          <Badge variant={orderStatusVariant[order.orderStatus]}>
            {orderStatusLabel[order.orderStatus]}
          </Badge>
          {order.requiresRefund ? <Badge variant="destructive">Refund required</Badge> : null}
          {order.deliveryBatchId ? (
            <Badge variant="outline">Batch {order.deliveryBatchId}</Badge>
          ) : null}
        </div>
        <div className="grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <div className="text-muted-foreground">Customer</div>
            <div className="font-medium">{order.customerName}</div>
            <a className="text-primary" href={`tel:${order.customerPhone}`}>
              {order.customerPhone}
            </a>
          </div>
          <div>
            <div className="text-muted-foreground">Delivery</div>
            <div className="font-medium">
              {order.buildingNameSnapshot}
              {order.roomOrFloor ? `, ${order.roomOrFloor}` : ''}
            </div>
            <div>
              {order.sessionNameSnapshot} · {formatKlDateTime(order.sessionDeliveryAt.toMillis())}
            </div>
          </div>
          {order.deliveryInstructions ? (
            <div className="sm:col-span-2">
              <span className="text-muted-foreground">Delivery instructions: </span>
              {order.deliveryInstructions}
            </div>
          ) : null}
          {order.preparationNotes ? (
            <div className="sm:col-span-2">
              <span className="text-muted-foreground">Preparation notes: </span>
              {order.preparationNotes}
            </div>
          ) : null}
        </div>
        <Separator />
        <ul className="space-y-1 text-sm">
          {order.items.map((i) => (
            <li key={i.itemId} className="flex justify-between gap-2">
              <span>
                {i.quantity} × {i.name}{' '}
                <span className="text-muted-foreground">@ {formatMYR(i.unitPrice)}</span>
              </span>
              <span className="tabular-nums">{formatMYR(i.lineTotal)}</span>
            </li>
          ))}
          <li className="flex justify-between text-muted-foreground">
            <span>Delivery fee</span>
            <span>{formatMYR(order.deliveryFee)}</span>
          </li>
          <li className="flex justify-between font-semibold">
            <span>Total</span>
            <span>{formatMYR(order.totalAmount)}</span>
          </li>
        </ul>
        {order.cancellationReason ? (
          <p className="text-sm text-destructive">Cancellation: {order.cancellationReason}</p>
        ) : null}
        {order.refund ? (
          <p className="text-sm">
            Refund ref {order.refund.reference}: {order.refund.reason}
          </p>
        ) : null}
        <Separator />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() =>
              navigator.clipboard
                .writeText(posText(order))
                .then(() => toast.success('Copied for POS entry'))
            }
          >
            <Copy /> Copy for POS
          </Button>
          {transitions.map((s) => (
            <Button
              key={s}
              variant={s === 'cancelled' ? 'destructive' : 'default'}
              disabled={busy}
              onClick={() => (s === 'cancelled' ? setConfirm(s) : change(s))}
            >
              {s === 'cancelled' ? 'Cancel order' : `Mark ${orderStatusLabel[s].toLowerCase()}`}
            </Button>
          ))}
          {order.paymentStatus === 'pending' && can('manager') ? (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() =>
                run(
                  () => callAdmin('payment.reconcile', { orderId: order.id }),
                  'Payment status re-checked',
                )
              }
            >
              <RefreshCw /> Re-check payment
            </Button>
          ) : null}
          {order.paymentStatus === 'paid' && can('owner') ? (
            <Button variant="outline" onClick={() => setRefundOpen(true)}>
              Record refund
            </Button>
          ) : null}
        </div>

        <ConfirmDialog
          open={confirm === 'cancelled'}
          onOpenChange={(o) => !o && setConfirm(null)}
          title={`Cancel order #${order.orderNumber}?`}
          description={
            order.paymentStatus === 'paid'
              ? 'This order is PAID. Cancelling does not refund the customer: record the refund after refunding through the payment gateway.'
              : 'The reserved stock will be released.'
          }
          confirmLabel="Cancel order"
          destructive
          busy={busy}
          onConfirm={() => change('cancelled')}
        >
          <Field label="Reason" htmlFor="cancel-reason">
            <Input id="cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          {order.paymentStatus === 'paid' ? (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={restock}
                onChange={(e) => setRestock(e.target.checked)}
              />{' '}
              Return items to stock
            </label>
          ) : null}
        </ConfirmDialog>

        <ConfirmDialog
          open={refundOpen}
          onOpenChange={setRefundOpen}
          title="Record refund"
          description="Refund the customer in the payment gateway's merchant portal first, then record the gateway refund reference here."
          confirmLabel="Record refund"
          destructive
          busy={busy}
          onConfirm={async () => {
            const ok = await run(
              () =>
                callAdmin('order.recordRefund', {
                  orderId: order.id,
                  reference: refundRef,
                  reason,
                  restock,
                }),
              'Refund recorded',
            );
            if (ok) setRefundOpen(false);
          }}
        >
          <Field label="Gateway refund reference" htmlFor="refund-ref">
            <Input
              id="refund-ref"
              value={refundRef}
              onChange={(e) => setRefundRef(e.target.value)}
            />
          </Field>
          <Field label="Reason" htmlFor="refund-reason">
            <Input id="refund-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <div className="flex items-center gap-2">
            <input
              id="refund-restock"
              type="checkbox"
              checked={restock}
              onChange={(e) => setRestock(e.target.checked)}
            />
            <Label htmlFor="refund-restock">Return items to stock</Label>
          </div>
        </ConfirmDialog>
      </DialogContent>
    </Dialog>
  );
}
