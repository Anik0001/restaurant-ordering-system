import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { sumSen, multiplySen } from '@ro/validation';
import { MAX_UNITS_PER_LINE } from '@ro/validation';
import { useStorefront, type WithId } from './useStorefront';
import type { MenuItem } from '@ro/shared-types';

const KEY = 'cart.v1';

export interface CartLine {
  item: WithId<MenuItem>;
  quantity: number;
  /** Why this line cannot be ordered as-is, if anything. */
  problem: string | null;
  lineTotal: number;
}

interface CartState {
  quantities: Record<string, number>;
  lines: CartLine[];
  count: number;
  subtotal: number;
  deliveryFee: number;
  total: number;
  hasProblems: boolean;
  setQuantity: (itemId: string, qty: number) => void;
  add: (itemId: string) => void;
  clear: () => void;
}

const Ctx = createContext<CartState | null>(null);

function load(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    if (!raw || typeof raw !== 'object') return {};
    return Object.fromEntries(
      Object.entries(raw as Record<string, unknown>).filter(
        ([k, v]) => /^[A-Za-z0-9_-]{1,128}$/.test(k) && Number.isInteger(v) && (v as number) > 0,
      ),
    ) as Record<string, number>;
  } catch {
    return {};
  }
}

/**
 * Cart persisted locally for convenience only. Prices shown here come from the live menu;
 * the backend recomputes everything at checkout and never reads client prices.
 */
export function CartProvider({ children }: { children: ReactNode }) {
  const { itemsById, settings, loading } = useStorefront();
  const [quantities, setQuantities] = useState<Record<string, number>>(load);

  useEffect(() => localStorage.setItem(KEY, JSON.stringify(quantities)), [quantities]);

  // Drop lines for items that were removed from the menu.
  useEffect(() => {
    if (loading) return;
    setQuantities((q) => {
      const next = Object.fromEntries(Object.entries(q).filter(([id]) => itemsById.has(id)));
      return Object.keys(next).length === Object.keys(q).length ? q : next;
    });
  }, [itemsById, loading]);

  const setQuantity = useCallback((itemId: string, qty: number) => {
    setQuantities((q) => {
      const next = Object.fromEntries(Object.entries(q).filter(([id]) => id !== itemId));
      if (qty > 0) next[itemId] = Math.min(qty, MAX_UNITS_PER_LINE);
      return next;
    });
  }, []);

  const value = useMemo<CartState>(() => {
    const lines: CartLine[] = [];
    for (const [id, quantity] of Object.entries(quantities)) {
      const item = itemsById.get(id);
      if (!item) continue;
      let problem: string | null = null;
      if (!item.available) problem = 'Currently unavailable';
      else if (item.trackInventory && item.availableQuantity <= 0) problem = 'Sold out';
      else if (item.trackInventory && quantity > item.availableQuantity)
        problem = `Only ${item.availableQuantity} left`;
      else if (quantity > item.maximumQuantityPerOrder)
        problem = `Maximum ${item.maximumQuantityPerOrder} per order`;
      lines.push({ item, quantity, problem, lineTotal: multiplySen(item.price, quantity) });
    }
    const subtotal = sumSen(lines.map((l) => l.lineTotal));
    const deliveryFee = lines.length ? (settings?.deliveryFee ?? 0) : 0;
    return {
      quantities,
      lines,
      count: lines.reduce((n, l) => n + l.quantity, 0),
      subtotal,
      deliveryFee,
      total: subtotal + deliveryFee,
      hasProblems: lines.some((l) => l.problem),
      setQuantity,
      add: (id) => setQuantity(id, (quantities[id] ?? 0) + 1),
      clear: () => setQuantities({}),
    };
  }, [quantities, itemsById, settings, setQuantity]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCart() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useCart must be used in CartProvider');
  return v;
}
