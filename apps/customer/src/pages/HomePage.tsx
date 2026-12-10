import { Link } from 'react-router';
import { Button, Skeleton } from '@ro/shared-ui';
import { useStorefront } from '../hooks/useStorefront';
import { SessionBanner } from '../components/SessionBanner';
import { getRecentOrders } from '../services/recentOrders';

export default function HomePage() {
  const { settings, loading, categories } = useStorefront();
  const recent = getRecentOrders().slice(0, 3);
  if (loading) return <Skeleton className="h-60" />;
  return (
    <div className="space-y-6">
      <section className="rounded-2xl bg-gradient-to-br from-primary to-[oklch(0.45_0.15_35)] p-6 text-primary-foreground">
        <h1 className="text-2xl font-bold">{settings?.restaurantName ?? 'Welcome'}</h1>
        {settings?.tagline ? <p className="mt-1 opacity-90">{settings.tagline}</p> : null}
        <p className="mt-3 text-sm opacity-90">
          Order online, pay securely, and collect from your building lobby.
        </p>
      </section>
      {settings?.announcement ? (
        <div className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
          {settings.announcement}
        </div>
      ) : null}
      <SessionBanner />
      <Button asChild size="lg" className="w-full">
        <Link to="/menu">View menu &amp; order</Link>
      </Button>
      {categories.length ? (
        <div className="grid grid-cols-2 gap-3">
          {categories.map((c) => (
            <Link
              key={c.id}
              to={`/menu#cat-${c.id}`}
              className="overflow-hidden rounded-xl border bg-card"
            >
              {c.image ? (
                <img
                  src={c.image.thumbnailUrl}
                  alt=""
                  className="h-24 w-full object-cover"
                  loading="lazy"
                />
              ) : null}
              <div className="p-3 font-medium">{c.name}</div>
            </Link>
          ))}
        </div>
      ) : null}
      {recent.length ? (
        <section>
          <h2 className="mb-2 font-semibold">Your recent orders</h2>
          <ul className="space-y-2">
            {recent.map((o) => (
              <li key={o.orderId}>
                <Link
                  className="block rounded-lg border p-3 text-sm hover:bg-accent"
                  to={`/order/${o.token}`}
                >
                  Order #{o.orderNumber} — view status
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {settings?.contactInformation?.phone || settings?.contactInformation?.whatsapp ? (
        <p className="text-center text-xs text-muted-foreground">
          Questions?{' '}
          {settings.contactInformation.whatsapp
            ? `WhatsApp ${settings.contactInformation.whatsapp}`
            : `Call ${settings.contactInformation.phone}`}
        </p>
      ) : null}
    </div>
  );
}
