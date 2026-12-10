import { useMemo, useState } from 'react';
import { orderBy, query, Timestamp, where } from 'firebase/firestore';
import {
  ORDER_STATUSES,
  PAYMENT_STATUSES,
  SESSION_MEALS,
  type Building,
  type Order,
  type OrderingSession,
} from '@ro/shared-types';
import { formatKlTime, formatMYR, klDateKey, KL_OFFSET_MS } from '@ro/validation';
import {
  Badge,
  Card,
  EmptyState,
  Input,
  Label,
  NativeSelect,
  Skeleton,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
} from '@ro/shared-ui';
import { PageHeader } from '../components/Layout';
import { OrderDetailDialog } from '../components/OrderDetailDialog';
import { useLiveQuery, type WithId } from '../hooks/useFirestore';
import { col } from '../services/collections';
import { orderStatusLabel, orderStatusVariant, paymentStatusVariant } from '../utils/labels';

function dayRange(dateKey: string) {
  const start = Date.parse(`${dateKey}T00:00:00Z`) - KL_OFFSET_MS;
  return { start, end: start + 86_400_000 };
}

export default function OrdersPage() {
  const [date, setDate] = useState(klDateKey(Date.now()));
  const [meal, setMeal] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [buildingId, setBuildingId] = useState('');
  const [payment, setPayment] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { start, end } = dayRange(date);
  const ordersQ = useMemo(
    () =>
      query(
        col.orders(),
        where('createdAt', '>=', Timestamp.fromMillis(start)),
        where('createdAt', '<', Timestamp.fromMillis(end)),
        orderBy('createdAt', 'desc'),
      ),
    [start, end],
  );
  const sessionsQ = useMemo(
    () =>
      query(
        col.sessions(),
        where('openingAt', '>=', Timestamp.fromMillis(start - 86_400_000)),
        where('openingAt', '<', Timestamp.fromMillis(end)),
      ),
    [start, end],
  );
  const buildingsQ = useMemo(() => query(col.buildings(), orderBy('displayOrder')), []);
  const { data: orders, loading, error } = useLiveQuery<Order>(ordersQ);
  const { data: sessions } = useLiveQuery<OrderingSession>(sessionsQ);
  const { data: buildings } = useLiveQuery<Building>(buildingsQ);
  const sessionMeal = new Map(sessions.map((s) => [s.id, s.meal]));

  const filtered = orders.filter(
    (o) =>
      (!meal || sessionMeal.get(o.sessionId) === meal) &&
      (!sessionId || o.sessionId === sessionId) &&
      (!buildingId || o.buildingId === buildingId) &&
      (!payment || o.paymentStatus === payment) &&
      (!status || o.orderStatus === status) &&
      (!search ||
        `${o.orderNumber} ${o.customerName} ${o.customerPhone}`
          .toLowerCase()
          .includes(search.toLowerCase())),
  );
  const selected = orders.find((o) => o.id === selectedId) ?? null;

  return (
    <>
      <PageHeader
        title="Orders"
        description="All orders in real time. Paid orders must be entered into the POS manually."
      />
      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-7">
        <Filter label="Date">
          <Input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value || klDateKey(Date.now()))}
          />
        </Filter>
        <Filter label="Meal">
          <NativeSelect value={meal} onChange={(e) => setMeal(e.target.value)}>
            <option value="">All</option>
            {SESSION_MEALS.map((m) => (
              <option key={m} value={m} className="capitalize">
                {m}
              </option>
            ))}
          </NativeSelect>
        </Filter>
        <Filter label="Session">
          <NativeSelect value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
            <option value="">All</option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </NativeSelect>
        </Filter>
        <Filter label="Building">
          <NativeSelect value={buildingId} onChange={(e) => setBuildingId(e.target.value)}>
            <option value="">All</option>
            {buildings.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </NativeSelect>
        </Filter>
        <Filter label="Payment">
          <NativeSelect value={payment} onChange={(e) => setPayment(e.target.value)}>
            <option value="">All</option>
            {PAYMENT_STATUSES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </NativeSelect>
        </Filter>
        <Filter label="Status">
          <NativeSelect value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            {ORDER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {orderStatusLabel[s]}
              </option>
            ))}
          </NativeSelect>
        </Filter>
        <Filter label="Search">
          <Input
            placeholder="#, name, phone"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </Filter>
      </Card>
      {error ? <p className="text-destructive">{error}</p> : null}
      {loading ? (
        <Skeleton className="h-40" />
      ) : filtered.length === 0 ? (
        <EmptyState title="No orders" description="No orders match these filters." />
      ) : (
        <Card>
          <Table>
            <THead>
              <TR>
                <TH>#</TH>
                <TH>Customer</TH>
                <TH>Building</TH>
                <TH>Items</TH>
                <TH className="text-right">Total</TH>
                <TH>Payment</TH>
                <TH>Status</TH>
                <TH>Session</TH>
                <TH>Time</TH>
              </TR>
            </THead>
            <TBody>
              {filtered.map((o) => (
                <TR key={o.id} className="cursor-pointer" onClick={() => setSelectedId(o.id)}>
                  <TD className="font-semibold">{o.orderNumber}</TD>
                  <TD>
                    <div>{o.customerName}</div>
                    <div className="text-xs text-muted-foreground">{o.customerPhone}</div>
                  </TD>
                  <TD>{o.buildingNameSnapshot}</TD>
                  <TD className="max-w-64 text-xs">
                    {o.items
                      .map((i) => `${i.quantity}× ${i.name} (${formatMYR(i.unitPrice)})`)
                      .join(', ')}
                  </TD>
                  <TD className="text-right tabular-nums">{formatMYR(o.totalAmount)}</TD>
                  <TD>
                    <Badge variant={paymentStatusVariant[o.paymentStatus]}>{o.paymentStatus}</Badge>
                  </TD>
                  <TD>
                    <Badge variant={orderStatusVariant[o.orderStatus]}>
                      {orderStatusLabel[o.orderStatus]}
                    </Badge>
                  </TD>
                  <TD>{o.sessionNameSnapshot}</TD>
                  <TD className="whitespace-nowrap">{formatKlTime(o.createdAt.toMillis())}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
      <OrderDetailDialog
        order={selected as WithId<Order> | null}
        onClose={() => setSelectedId(null)}
      />
    </>
  );
}

function Filter({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}
