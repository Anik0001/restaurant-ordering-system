/**
 * Remembers this device's own order links so a customer returning from the payment
 * gateway (possibly in a new tab) can find their order. The token is a read-only
 * capability for one order (it cannot modify payments, stock or delivery) and is the
 * same value the customer already holds in the confirmation URL. It is not an
 * authentication credential; admin auth tokens are never stored in localStorage.
 */
const KEY = 'recentOrders.v1';
const MAX = 10;
const TTL_MS = 14 * 24 * 3600_000;

export interface RecentOrder {
  orderId: string;
  orderNumber: number;
  token: string;
  createdAt: number;
}

export function getRecentOrders(): RecentOrder[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as RecentOrder[];
    return Array.isArray(list)
      ? list.filter(
          (o) =>
            typeof o.token === 'string' &&
            /^[A-Za-z0-9_-]{43}$/.test(o.token) &&
            Date.now() - o.createdAt < TTL_MS,
        )
      : [];
  } catch {
    return [];
  }
}

export function rememberOrder(o: Omit<RecentOrder, 'createdAt'>) {
  const list = [
    { ...o, createdAt: Date.now() },
    ...getRecentOrders().filter((r) => r.orderId !== o.orderId),
  ];
  localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
}

export const findRecentOrder = (orderId: string) =>
  getRecentOrders().find((o) => o.orderId === orderId);
