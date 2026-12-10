import { Clock } from 'lucide-react';
import { formatKlDateTime, formatKlTime } from '@ro/validation';
import { useStorefront } from '../hooks/useStorefront';

export function SessionBanner() {
  const { openSessions, nextSession, settings, loading } = useStorefront();
  if (loading) return null;
  const open = openSessions[0];
  if (settings && !settings.acceptingOrders) {
    return <Banner tone="muted" text="We are not taking orders right now." />;
  }
  if (open) {
    return (
      <Banner
        tone="open"
        text={`${open.name} ordering is open until ${formatKlTime(open.closingAt.toMillis())} · delivery around ${formatKlTime(open.deliveryAt.toMillis())}`}
        note={open.notes}
      />
    );
  }
  if (nextSession) {
    return (
      <Banner
        tone="muted"
        text={`Ordering is closed. Next: ${nextSession.name}, opens ${formatKlDateTime(nextSession.openingAt.toMillis())}`}
      />
    );
  }
  return (
    <Banner tone="muted" text="Ordering is closed. Check the WeChat group for the next session." />
  );
}

function Banner({ tone, text, note }: { tone: 'open' | 'muted'; text: string; note?: string }) {
  return (
    <div
      role="status"
      className={`mb-4 flex gap-2 rounded-xl p-3 text-sm ${tone === 'open' ? 'bg-success/10 text-success' : 'bg-muted text-muted-foreground'}`}
    >
      <Clock className="mt-0.5 size-4 shrink-0" />
      <div>
        <div className="font-medium">{text}</div>
        {note ? <div className="text-xs opacity-80">{note}</div> : null}
      </div>
    </div>
  );
}
