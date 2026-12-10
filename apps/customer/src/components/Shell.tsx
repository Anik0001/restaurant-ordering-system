import { Link, Outlet, useLocation } from 'react-router';
import { ShoppingBag } from 'lucide-react';
import { formatMYR } from '@ro/validation';
import { Button } from '@ro/shared-ui';
import { useCart } from '../hooks/useCart';
import { useStorefront } from '../hooks/useStorefront';

export function Shell() {
  const { settings } = useStorefront();
  const { count, total } = useCart();
  const { pathname } = useLocation();
  const showCartBar = count > 0 && (pathname === '/' || pathname === '/menu');
  return (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col">
      <header className="sticky top-0 z-30 flex items-center justify-between border-b bg-background/95 px-4 py-3 backdrop-blur">
        <Link to="/" className="font-bold text-primary">
          {settings?.restaurantName ?? 'Order Food'}
        </Link>
        <Link
          to="/cart"
          className="relative rounded-full p-2 hover:bg-accent"
          aria-label={`Cart, ${count} items`}
        >
          <ShoppingBag className="size-6" />
          {count ? (
            <span className="absolute -right-0.5 -top-0.5 flex size-5 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
              {count}
            </span>
          ) : null}
        </Link>
      </header>
      <main className={`flex-1 px-4 py-4 ${showCartBar ? 'pb-28' : ''}`}>
        <Outlet />
      </main>
      {showCartBar ? (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 p-3 backdrop-blur [padding-bottom:max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto max-w-2xl">
            <Button asChild size="lg" className="w-full justify-between">
              <Link to="/cart">
                <span>
                  View cart · {count} item{count > 1 ? 's' : ''}
                </span>
                <span>{formatMYR(total)}</span>
              </Link>
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
