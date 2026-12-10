import { useMemo, useState } from 'react';
import { limit, orderBy, query, where } from 'firebase/firestore';
import { CheckCircle2, Layers } from 'lucide-react';
import {
  canTransitionDelivery,
  isOrderBatchEligible,
  type DeliveryBatch,
  type DeliveryStatus,
  type Order,
  type OrderingSession,
} from '@ro/shared-types';
import { formatKlDateTime, formatKlTime } from '@ro/validation';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  EmptyState,
  Label,
  NativeSelect,
} from '@ro/shared-ui';
import { PageHeader } from '../components/Layout';
import { useLiveQuery, type WithId } from '../hooks/useFirestore';
import { useAction } from '../hooks/useAction';
import { callAdmin } from '../services/adminApi';
import { col } from '../services/collections';
import { deliveryStatusLabel } from '../utils/labels';

const NEXT: Partial<Record<DeliveryStatus, DeliveryStatus>> = {
  pending: 'preparing',
  preparing: 'ready',
  ready: 'out_for_delivery',
};

export default function DeliveriesPage() {
  const { busy, run } = useAction();
  const sessionsQ = useMemo(
    () => query(col.sessions(), orderBy('openingAt', 'desc'), limit(20)),
    [],
  );
  const { data: sessions } = useLiveQuery<OrderingSession>(sessionsQ);
  const [chosen, setChosen] = useState('');
  // Default to the session most likely being delivered: open, then closed (awaiting
  // delivery), then the latest completed one. Scheduled sessions have no paid orders yet.
  const sessionId =
    chosen ||
    (['open', 'closed', 'completed', 'scheduled'] as const)
      .map((st) => sessions.find((s) => s.status === st))
      .find(Boolean)?.id ||
    '';
  const batchesQ = useMemo(
    () => (sessionId ? query(col.batches(), where('sessionId', '==', sessionId)) : null),
    [sessionId],
  );
  const ordersQ = useMemo(
    () =>
      sessionId
        ? query(col.orders(), where('sessionId', '==', sessionId), orderBy('createdAt', 'desc'))
        : null,
    [sessionId],
  );
  const { data: batches } = useLiveQuery<DeliveryBatch>(batchesQ);
  const { data: orders } = useLiveQuery<Order>(ordersQ);
  const [confirmBatch, setConfirmBatch] = useState<WithId<DeliveryBatch> | null>(null);

  const ordersById = new Map(orders.map((o) => [o.id, o]));
  const unbatched = orders.filter(
    (o) => !o.deliveryBatchId && isOrderBatchEligible(o.orderStatus, o.paymentStatus),
  );
  const sorted = [...batches].sort(
    (a, b) =>
      Number(a.status === 'delivered') - Number(b.status === 'delivered') ||
      a.buildingNameSnapshot.localeCompare(b.buildingNameSnapshot),
  );
  const session = sessions.find((s) => s.id === sessionId);

  return (
    <>
      <PageHeader
        title="Deliveries"
        description="Orders grouped by session and building. After checking the delivery photo in WeChat, press MARK DELIVERED."
      />
      <Card className="mb-4 flex flex-col gap-3 p-4 sm:flex-row sm:items-end">
        <div className="flex-1 space-y-1">
          <Label htmlFor="d-session">Ordering session</Label>
          <NativeSelect
            id="d-session"
            value={sessionId}
            onChange={(e) => setChosen(e.target.value)}
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} — {formatKlDateTime(s.openingAt.toMillis())} ({s.status})
              </option>
            ))}
          </NativeSelect>
        </div>
        <Button
          disabled={busy || !sessionId}
          onClick={() =>
            run(async () => {
              const r = await callAdmin('delivery.generateBatches', { sessionId });
              return r;
            }, 'Delivery batches updated')
          }
        >
          <Layers /> Group paid orders by building
          {unbatched.length ? ` (${unbatched.length} new)` : ''}
        </Button>
      </Card>
      {session ? (
        <p className="mb-4 text-sm text-muted-foreground">
          Expected delivery {formatKlTime(session.deliveryAt.toMillis())}
        </p>
      ) : null}
      {sorted.length === 0 ? (
        <EmptyState
          title="No delivery batches"
          description="Group paid orders to create one batch per building."
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {sorted.map((b) => {
            const batchOrders = b.orderIds
              .map((id) => ordersById.get(id))
              .filter((o): o is WithId<Order> => !!o);
            const foods = new Map<string, number>();
            for (const o of batchOrders)
              for (const i of o.items) foods.set(i.name, (foods.get(i.name) ?? 0) + i.quantity);
            const next = NEXT[b.status];
            const delivered = b.status === 'delivered';
            return (
              <Card key={b.id} className={delivered ? 'opacity-70' : ''}>
                <CardHeader className="flex-row items-start justify-between gap-2">
                  <div>
                    <CardTitle className="text-xl">{b.buildingNameSnapshot}</CardTitle>
                    <p className="text-sm text-muted-foreground">
                      {b.sessionNameSnapshot}
                      {b.sequence > 1 ? ` · batch ${b.sequence}` : ''} · {b.orderCount} orders ·{' '}
                      {b.totalItemCount} items
                    </p>
                  </div>
                  <Badge variant={delivered ? 'success' : 'secondary'}>
                    {deliveryStatusLabel[b.status]}
                  </Badge>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="text-sm">
                    <div className="font-medium">Food</div>
                    <ul className="text-muted-foreground">
                      {[...foods].map(([name, qty]) => (
                        <li key={name}>
                          {qty} × {name}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="text-sm">
                    <div className="font-medium">Orders</div>
                    <ul className="text-muted-foreground">
                      {batchOrders.map((o) => (
                        <li key={o.id}>
                          #{o.orderNumber} {o.customerName}
                          {o.roomOrFloor ? ` (${o.roomOrFloor})` : ''} — {o.totalItemCount} item(s)
                        </li>
                      ))}
                    </ul>
                  </div>
                  {delivered ? (
                    <p className="flex items-center gap-2 text-sm text-success">
                      <CheckCircle2 className="size-4" /> Delivered{' '}
                      {b.deliveredAt ? formatKlDateTime(b.deliveredAt.toMillis()) : ''}
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {next && canTransitionDelivery(b.status, next).ok ? (
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            run(
                              () =>
                                callAdmin('delivery.updateStatus', {
                                  batchId: b.id,
                                  status: next as Exclude<DeliveryStatus, 'delivered'>,
                                }),
                              `Batch ${deliveryStatusLabel[next].toLowerCase()}`,
                            )
                          }
                        >
                          Mark {deliveryStatusLabel[next].toLowerCase()}
                        </Button>
                      ) : null}
                      <Button
                        variant="success"
                        size="lg"
                        className="flex-1"
                        disabled={busy}
                        onClick={() => setConfirmBatch(b)}
                      >
                        MARK DELIVERED
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
      <ConfirmDialog
        open={!!confirmBatch}
        onOpenChange={(o) => !o && setConfirmBatch(null)}
        title={`Mark ${confirmBatch?.buildingNameSnapshot ?? ''} delivered?`}
        description={
          <>
            Confirm you have seen the delivery photograph for{' '}
            <strong>{confirmBatch?.buildingNameSnapshot}</strong> in WeChat. All{' '}
            {confirmBatch?.orderCount} orders (#{confirmBatch?.orderNumbers.join(', #')}) will be
            marked delivered. This cannot be undone.
          </>
        }
        confirmLabel="Yes, mark delivered"
        busy={busy}
        onConfirm={async () => {
          if (confirmBatch) {
            await run(
              () => callAdmin('delivery.markDelivered', { batchId: confirmBatch.id }),
              `${confirmBatch.buildingNameSnapshot} marked delivered`,
            );
          }
          setConfirmBatch(null);
        }}
      />
    </>
  );
}
