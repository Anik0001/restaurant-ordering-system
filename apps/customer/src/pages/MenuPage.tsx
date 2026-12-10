import { useEffect } from 'react';
import { Skeleton, EmptyState } from '@ro/shared-ui';
import { useStorefront } from '../hooks/useStorefront';
import { MenuItemCard } from '../components/MenuItemCard';
import { SessionBanner } from '../components/SessionBanner';

export default function MenuPage() {
  const { categories, items, loading, openSessions, error } = useStorefront();
  const canOrder = openSessions.length > 0;

  useEffect(() => {
    if (!loading && location.hash)
      document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [loading]);

  if (loading) {
    return (
      <div className="space-y-3">
        {Array.from({ length: 5 }, (_, i) => (
          <Skeleton key={i} className="h-28" />
        ))}
      </div>
    );
  }
  if (error)
    return (
      <EmptyState
        title="Could not load the menu"
        description="Check your connection and refresh."
      />
    );
  const grouped = categories
    .map((c) => ({ c, items: items.filter((i) => i.categoryId === c.id) }))
    .filter((g) => g.items.length);

  return (
    <div>
      <SessionBanner />
      <nav
        className="sticky top-[57px] z-20 -mx-4 mb-3 flex gap-2 overflow-x-auto bg-background/95 px-4 py-2 backdrop-blur"
        aria-label="Categories"
      >
        {grouped.map(({ c }) => (
          <a
            key={c.id}
            href={`#cat-${c.id}`}
            className="whitespace-nowrap rounded-full border px-4 py-2 text-sm font-medium hover:bg-accent"
          >
            {c.name}
          </a>
        ))}
      </nav>
      {grouped.length === 0 ? (
        <EmptyState title="The menu is empty" description="Please check back soon." />
      ) : null}
      {grouped.map(({ c, items: list }) => (
        <section key={c.id} id={`cat-${c.id}`} className="mb-6 scroll-mt-32">
          <h2 className="mb-1 text-lg font-bold">{c.name}</h2>
          {c.description ? (
            <p className="mb-2 text-sm text-muted-foreground">{c.description}</p>
          ) : null}
          <div className="space-y-3">
            {list.map((i) => (
              <MenuItemCard key={i.id} item={i} canOrder={canOrder} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
