import { useMemo, useState } from 'react';
import { limit, orderBy, query } from 'firebase/firestore';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import {
  SESSION_MEALS,
  type MenuItem,
  type OrderingSession,
  type SessionMeal,
} from '@ro/shared-types';
import {
  formatKlDateTime,
  formatKlTime,
  klDateKey,
  klLocalDateTimeToMs,
  msToKlLocalDateTime,
} from '@ro/validation';
import {
  Badge,
  Button,
  Card,
  CardContent,
  ConfirmDialog,
  Dialog,
  DialogContent,
  EmptyState,
  Field,
  Input,
  NativeSelect,
  Textarea,
} from '@ro/shared-ui';
import { PageHeader } from '../components/Layout';
import { useLiveQuery, type WithId } from '../hooks/useFirestore';
import { useAction } from '../hooks/useAction';
import { useAuth } from '../hooks/useAuth';
import { callAdmin } from '../services/adminApi';
import { col } from '../services/collections';
import { sessionStatusVariant } from '../utils/labels';

const TEMPLATES: Record<
  Exclude<SessionMeal, 'other'>,
  { open: string; close: string; delivery: string }
> = {
  breakfast: { open: '08:00', close: '10:00', delivery: '10:30' },
  lunch: { open: '11:00', close: '13:00', delivery: '13:30' },
  dinner: { open: '18:00', close: '20:00', delivery: '20:30' },
};

type StateAction = 'open' | 'close' | 'resume_schedule' | 'cancel' | 'complete';

export default function SessionsPage() {
  const { can } = useAuth();
  const { busy, run } = useAction();
  const q = useMemo(() => query(col.sessions(), orderBy('openingAt', 'desc'), limit(60)), []);
  const { data: sessions } = useLiveQuery<OrderingSession>(q);
  const [editing, setEditing] = useState<WithId<OrderingSession> | 'new' | null>(null);
  const [confirm, setConfirm] = useState<{
    s: WithId<OrderingSession>;
    action: StateAction;
  } | null>(null);
  const manager = can('manager');

  const createToday = (meal: Exclude<SessionMeal, 'other'>) => {
    const day = klDateKey(Date.now());
    const t = TEMPLATES[meal];
    const at = (hm: string) => klLocalDateTimeToMs(`${day}T${hm}`)!;
    void run(
      () =>
        callAdmin('session.create', {
          name: `${meal[0]!.toUpperCase()}${meal.slice(1)} ${day}`,
          meal,
          openingAt: at(t.open),
          closingAt: at(t.close),
          deliveryAt: at(t.delivery),
        }),
      `${meal} session created`,
    );
  };

  const actionCopy: Record<
    StateAction,
    { label: string; description: string; destructive?: boolean }
  > = {
    open: {
      label: 'Open now',
      description:
        'Students can place orders immediately, regardless of the schedule, until you close the session.',
    },
    close: {
      label: 'Close now',
      description:
        'New checkouts are blocked immediately. Customers already paying keep their reservation until payment completes or expires.',
    },
    resume_schedule: {
      label: 'Follow schedule',
      description: 'Remove the manual override and follow the opening and closing times.',
    },
    cancel: {
      label: 'Cancel session',
      description: 'The session is cancelled. Paid orders are NOT refunded automatically.',
      destructive: true,
    },
    complete: {
      label: 'Mark completed',
      description: 'Use after all deliveries are done. Completed sessions cannot be reopened.',
    },
  };

  return (
    <>
      <PageHeader
        title="Ordering Sessions"
        description="Breakfast, lunch and dinner ordering windows. Times are Malaysia time (UTC+8) and enforced by the server."
        actions={
          manager ? (
            <>
              {(['breakfast', 'lunch', 'dinner'] as const).map((m) => (
                <Button
                  key={m}
                  variant="outline"
                  disabled={busy}
                  onClick={() => createToday(m)}
                  className="capitalize"
                >
                  + Today's {m}
                </Button>
              ))}
              <Button onClick={() => setEditing('new')}>
                <Plus /> Custom session
              </Button>
            </>
          ) : null
        }
      />
      {sessions.length === 0 ? (
        <EmptyState
          title="No sessions yet"
          description="Create today's breakfast, lunch or dinner session."
        />
      ) : null}
      <div className="grid gap-3">
        {sessions.map((s) => {
          const terminal = s.status === 'completed' || s.status === 'cancelled';
          return (
            <Card key={s.id}>
              <CardContent className="flex flex-col gap-3 pt-4 md:flex-row md:items-center md:pt-5">
                <div className="flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{s.name}</span>
                    <Badge variant={sessionStatusVariant[s.status]}>{s.status}</Badge>
                    {s.manualOverride ? (
                      <Badge variant="outline">manual {s.manualOverride}</Badge>
                    ) : null}
                  </div>
                  <div className="text-sm text-muted-foreground">
                    {formatKlDateTime(s.openingAt.toMillis())} –{' '}
                    {formatKlTime(s.closingAt.toMillis())} · Delivery{' '}
                    {formatKlTime(s.deliveryAt.toMillis())}
                  </div>
                  <div className="text-sm">
                    Orders: {s.currentOrderCount}
                    {s.maximumOrders ? ` / ${s.maximumOrders}` : ' (no limit)'}
                    {s.notes ? <span className="text-muted-foreground"> · {s.notes}</span> : null}
                  </div>
                </div>
                {manager && !terminal ? (
                  <div className="flex flex-wrap gap-2">
                    {s.status !== 'open' || s.manualOverride !== 'open' ? (
                      <Button
                        size="sm"
                        variant="success"
                        onClick={() => setConfirm({ s, action: 'open' })}
                      >
                        Open now
                      </Button>
                    ) : null}
                    {s.status === 'open' || s.manualOverride !== 'closed' ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setConfirm({ s, action: 'close' })}
                      >
                        Close now
                      </Button>
                    ) : null}
                    {s.manualOverride ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setConfirm({ s, action: 'resume_schedule' })}
                      >
                        Follow schedule
                      </Button>
                    ) : null}
                    <Button size="sm" variant="outline" onClick={() => setEditing(s)}>
                      <Pencil /> Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setConfirm({ s, action: 'complete' })}
                    >
                      Complete
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setConfirm({ s, action: 'cancel' })}
                    >
                      Cancel
                    </Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          );
        })}
      </div>
      {editing ? (
        <SessionDialog
          session={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm ? `${actionCopy[confirm.action].label}: ${confirm.s.name}?` : ''}
        description={confirm ? actionCopy[confirm.action].description : ''}
        confirmLabel={confirm ? actionCopy[confirm.action].label : ''}
        destructive={confirm ? actionCopy[confirm.action].destructive : false}
        busy={busy}
        onConfirm={async () => {
          if (confirm) {
            await run(
              () =>
                callAdmin('session.setState', { sessionId: confirm.s.id, action: confirm.action }),
              'Session updated',
            );
          }
          setConfirm(null);
        }}
      />
    </>
  );
}

function SessionDialog({
  session,
  onClose,
}: {
  session: WithId<OrderingSession> | null;
  onClose: () => void;
}) {
  const { busy, run } = useAction();
  const itemsQ = useMemo(() => query(col.items(), orderBy('displayOrder')), []);
  const { data: items } = useLiveQuery<MenuItem>(itemsQ);
  const now = Date.now();
  const [name, setName] = useState(session?.name ?? '');
  const [meal, setMeal] = useState<SessionMeal>(session?.meal ?? 'lunch');
  const [openingAt, setOpeningAt] = useState(
    msToKlLocalDateTime(session?.openingAt.toMillis() ?? now),
  );
  const [closingAt, setClosingAt] = useState(
    msToKlLocalDateTime(session?.closingAt.toMillis() ?? now + 2 * 3600_000),
  );
  const [deliveryAt, setDeliveryAt] = useState(
    msToKlLocalDateTime(session?.deliveryAt.toMillis() ?? now + 2.5 * 3600_000),
  );
  const [maximumOrders, setMaximumOrders] = useState(String(session?.maximumOrders ?? 0));
  const [notes, setNotes] = useState(session?.notes ?? '');
  const [limits, setLimits] = useState<[string, string][]>(
    Object.entries(session?.itemLimits ?? {}).map(([k, v]) => [k, String(v)]),
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const fields = {
      name,
      meal,
      openingAt: klLocalDateTimeToMs(openingAt) ?? 0,
      closingAt: klLocalDateTimeToMs(closingAt) ?? 0,
      deliveryAt: klLocalDateTimeToMs(deliveryAt) ?? 0,
      maximumOrders: Number(maximumOrders) || 0,
      itemLimits: Object.fromEntries(
        limits.filter(([k, v]) => k && v !== '').map(([k, v]) => [k, Number(v)]),
      ),
      notes,
    };
    const ok = session
      ? await run(
          () => callAdmin('session.update', { sessionId: session.id, fields }),
          'Session saved',
        )
      : await run(() => callAdmin('session.create', fields), 'Session created');
    if (ok) onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={session ? 'Edit session' : 'New session'} className="max-w-xl">
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" htmlFor="s-name">
            <Input
              id="s-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              minLength={2}
            />
          </Field>
          <Field label="Meal" htmlFor="s-meal">
            <NativeSelect
              id="s-meal"
              value={meal}
              onChange={(e) => setMeal(e.target.value as SessionMeal)}
            >
              {SESSION_MEALS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Opens (MYT)" htmlFor="s-open">
            <Input
              id="s-open"
              type="datetime-local"
              value={openingAt}
              onChange={(e) => setOpeningAt(e.target.value)}
              required
            />
          </Field>
          <Field label="Closes (MYT)" htmlFor="s-close">
            <Input
              id="s-close"
              type="datetime-local"
              value={closingAt}
              onChange={(e) => setClosingAt(e.target.value)}
              required
            />
          </Field>
          <Field label="Expected delivery (MYT)" htmlFor="s-del">
            <Input
              id="s-del"
              type="datetime-local"
              value={deliveryAt}
              onChange={(e) => setDeliveryAt(e.target.value)}
              required
            />
          </Field>
          <Field label="Maximum orders (0 = no limit)" htmlFor="s-max">
            <Input
              id="s-max"
              type="number"
              min={0}
              value={maximumOrders}
              onChange={(e) => setMaximumOrders(e.target.value)}
            />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Notes (shown to customers)" htmlFor="s-notes">
              <Textarea
                id="s-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={300}
              />
            </Field>
          </div>
          <div className="space-y-2 sm:col-span-2">
            <div className="text-sm font-medium">Per-item limits for this session (optional)</div>
            {limits.map(([itemId, value], idx) => (
              <div key={idx} className="flex gap-2">
                <NativeSelect
                  value={itemId}
                  onChange={(e) =>
                    setLimits(limits.map((l, i) => (i === idx ? [e.target.value, l[1]] : l)))
                  }
                  aria-label="Item"
                >
                  <option value="">Choose item…</option>
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </NativeSelect>
                <Input
                  className="w-28"
                  type="number"
                  min={0}
                  value={value}
                  onChange={(e) =>
                    setLimits(limits.map((l, i) => (i === idx ? [l[0], e.target.value] : l)))
                  }
                  aria-label="Limit"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Remove limit"
                  onClick={() => setLimits(limits.filter((_, i) => i !== idx))}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setLimits([...limits, ['', '']])}
            >
              Add item limit
            </Button>
          </div>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
