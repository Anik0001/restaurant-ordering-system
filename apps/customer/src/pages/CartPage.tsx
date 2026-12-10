import { Link, useNavigate } from 'react-router';
import { Trash2 } from 'lucide-react';
import { formatMYR } from '@ro/validation';
import { Button, EmptyState, Separator } from '@ro/shared-ui';
import { useCart } from '../hooks/useCart';
import { useStorefront } from '../hooks/useStorefront';
import { QuantityStepper } from '../components/QuantityStepper';

export default function CartPage() {
  const cart = useCart();
  const { openSessions } = useStorefront();
  const navigate = useNavigate();
  if (cart.lines.length === 0) {
    return (
      <EmptyState
        title="Your cart is empty"
        action={
          <Button asChild>
            <Link to="/menu">Browse the menu</Link>
          </Button>
        }
      />
    );
  }
  const closed = openSessions.length === 0;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold">Your cart</h1>
      <ul className="space-y-3">
        {cart.lines.map((l) => (
          <li key={l.item.id} className="rounded-xl border bg-card p-3" data-testid="cart-line">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="font-medium">{l.item.name}</div>
                <div className="text-sm text-muted-foreground">{formatMYR(l.item.price)} each</div>
                {l.problem ? (
                  <div className="text-sm font-medium text-destructive">{l.problem}</div>
                ) : null}
              </div>
              <div className="font-semibold tabular-nums">{formatMYR(l.lineTotal)}</div>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <QuantityStepper
                value={l.quantity}
                label={l.item.name}
                max={Math.min(
                  l.item.maximumQuantityPerOrder,
                  l.item.trackInventory ? Math.max(l.item.availableQuantity, 0) : Infinity,
                )}
                onChange={(v) => cart.setQuantity(l.item.id, v)}
              />
              <Button variant="ghost" size="sm" onClick={() => cart.setQuantity(l.item.id, 0)}>
                <Trash2 /> Remove
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <div className="space-y-1 rounded-xl border bg-card p-4 text-sm">
        <div className="flex justify-between">
          <span>Subtotal</span>
          <span className="tabular-nums">{formatMYR(cart.subtotal)}</span>
        </div>
        <div className="flex justify-between">
          <span>Delivery fee</span>
          <span className="tabular-nums">{formatMYR(cart.deliveryFee)}</span>
        </div>
        <Separator className="my-2" />
        <div className="flex justify-between text-base font-bold">
          <span>Total</span>
          <span className="tabular-nums" data-testid="cart-total">
            {formatMYR(cart.total)}
          </span>
        </div>
        <p className="pt-1 text-xs text-muted-foreground">
          Prices and availability are confirmed again when you pay.
        </p>
      </div>
      {cart.hasProblems ? (
        <p className="text-sm text-destructive">Please fix the items marked above.</p>
      ) : null}
      {closed ? (
        <p className="text-sm text-muted-foreground">Ordering is currently closed.</p>
      ) : null}
      <Button
        size="lg"
        className="w-full"
        disabled={cart.hasProblems || closed}
        onClick={() => navigate('/checkout')}
      >
        Checkout
      </Button>
    </div>
  );
}
