import { UtensilsCrossed } from 'lucide-react';
import type { MenuItem } from '@ro/shared-types';
import { formatMYR } from '@ro/validation';
import { Badge, Button } from '@ro/shared-ui';
import type { WithId } from '../hooks/useStorefront';
import { useCart } from '../hooks/useCart';
import { QuantityStepper } from './QuantityStepper';

export function MenuItemCard({ item, canOrder }: { item: WithId<MenuItem>; canOrder: boolean }) {
  const { quantities, setQuantity, add } = useCart();
  const qty = quantities[item.id] ?? 0;
  const soldOut = item.availabilityStatus === 'out_of_stock';
  const unavailable = item.availabilityStatus === 'unavailable';
  const max = Math.min(
    item.maximumQuantityPerOrder,
    item.trackInventory ? item.availableQuantity : Infinity,
  );
  const blocked = soldOut || unavailable;

  return (
    <article
      className={`flex gap-3 rounded-xl border bg-card p-3 ${blocked ? 'opacity-60' : ''}`}
      data-testid="menu-item"
    >
      <div className="size-24 shrink-0 overflow-hidden rounded-lg bg-muted">
        {item.image ? (
          <img
            src={item.image.thumbnailUrl}
            alt={item.name}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-muted-foreground">
            <UtensilsCrossed />
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <h3 className="font-semibold leading-tight">{item.name}</h3>
        {item.description ? (
          <p className="line-clamp-2 text-sm text-muted-foreground">{item.description}</p>
        ) : null}
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold">{formatMYR(item.price)}</span>
            {soldOut ? <Badge variant="destructive">SOLD OUT</Badge> : null}
            {unavailable ? <Badge variant="muted">Unavailable</Badge> : null}
            {item.availabilityStatus === 'limited' ? (
              <Badge variant="warning">Only {item.availableQuantity} left!</Badge>
            ) : null}
          </div>
          {!blocked && canOrder ? (
            qty > 0 ? (
              <QuantityStepper
                value={qty}
                max={max}
                label={item.name}
                onChange={(v) => setQuantity(item.id, v)}
              />
            ) : (
              <Button size="sm" className="h-10 rounded-full px-5" onClick={() => add(item.id)}>
                Add
              </Button>
            )
          ) : null}
        </div>
      </div>
    </article>
  );
}
