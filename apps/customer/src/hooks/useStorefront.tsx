import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { collection, doc, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import {
  evaluateSessionAcceptance,
  type Building,
  type MenuCategory,
  type MenuItem,
  type OrderingSession,
  type RestaurantSettings,
} from '@ro/shared-types';
import { db, RESTAURANT_ID } from '../services/firebase';

export type WithId<T> = T & { id: string };

interface Storefront {
  loading: boolean;
  error: string | null;
  settings: RestaurantSettings | null;
  categories: WithId<MenuCategory>[];
  items: WithId<MenuItem>[];
  itemsById: Map<string, WithId<MenuItem>>;
  buildings: WithId<Building>[];
  sessions: WithId<OrderingSession>[];
  /** Sessions that appear open on this device; the server re-checks with its own clock. */
  openSessions: WithId<OrderingSession>[];
  nextSession: WithId<OrderingSession> | null;
}

const Ctx = createContext<Storefront | null>(null);
const root = `restaurants/${RESTAURANT_ID}`;

/** Realtime public storefront: admin changes reach customers without a reload. */
export function StorefrontProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);
  const [categories, setCategories] = useState<WithId<MenuCategory>[]>([]);
  const [items, setItems] = useState<WithId<MenuItem>[]>([]);
  const [buildings, setBuildings] = useState<WithId<Building>[]>([]);
  const [sessions, setSessions] = useState<WithId<OrderingSession>[]>([]);
  const [loaded, setLoaded] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const onErr = (e: Error) => setError(e.message);
    const done = () => setLoaded((n) => n + 1);
    const map = <T,>(snap: { docs: { id: string; data: () => unknown }[] }) =>
      snap.docs.map((d) => ({ ...(d.data() as T), id: d.id }));
    const unsubs = [
      onSnapshot(
        doc(db, `${root}/settings/general`),
        (s) => {
          setSettings(s.exists() ? (s.data() as RestaurantSettings) : null);
          done();
        },
        onErr,
      ),
      onSnapshot(
        query(
          collection(db, `${root}/menu_categories`),
          where('visibility', '==', 'visible'),
          orderBy('displayOrder'),
        ),
        (s) => {
          setCategories(map<MenuCategory>(s));
          done();
        },
        onErr,
      ),
      onSnapshot(
        query(
          collection(db, `${root}/menu_items`),
          where('visibility', '==', 'visible'),
          orderBy('displayOrder'),
        ),
        (s) => {
          setItems(map<MenuItem>(s));
          done();
        },
        onErr,
      ),
      onSnapshot(
        query(
          collection(db, `${root}/buildings`),
          where('active', '==', true),
          orderBy('displayOrder'),
        ),
        (s) => {
          setBuildings(map<Building>(s));
          done();
        },
        onErr,
      ),
      onSnapshot(
        query(
          collection(db, `${root}/ordering_sessions`),
          where('status', 'in', ['scheduled', 'open', 'closed']),
          orderBy('openingAt'),
        ),
        (s) => {
          setSessions(map<OrderingSession>(s));
          done();
        },
        onErr,
      ),
    ];
    return () => unsubs.forEach((u) => u());
  }, []);

  const value = useMemo<Storefront>(() => {
    const visibleCats = new Set(categories.map((c) => c.id));
    const shownItems = items.filter((i) => visibleCats.has(i.categoryId));
    const timing = (s: OrderingSession) => ({
      status: s.status,
      manualOverride: s.manualOverride,
      openingAtMs: s.openingAt.toMillis(),
      closingAtMs: s.closingAt.toMillis(),
      maximumOrders: s.maximumOrders,
      currentOrderCount: s.currentOrderCount,
    });
    const openSessions = settings?.acceptingOrders
      ? sessions.filter((s) => evaluateSessionAcceptance(timing(s), now).accepting)
      : [];
    const nextSession =
      sessions.find((s) => s.manualOverride !== 'closed' && s.openingAt.toMillis() > now) ?? null;
    return {
      loading: loaded < 5,
      error,
      settings,
      categories,
      items: shownItems,
      itemsById: new Map(shownItems.map((i) => [i.id, i])),
      buildings,
      sessions,
      openSessions,
      nextSession,
    };
  }, [settings, categories, items, buildings, sessions, loaded, error, now]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStorefront() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useStorefront must be used in StorefrontProvider');
  return v;
}
