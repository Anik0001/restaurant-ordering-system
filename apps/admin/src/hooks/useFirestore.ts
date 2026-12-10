import { useEffect, useState } from 'react';
import { onSnapshot, type DocumentReference, type Query } from 'firebase/firestore';

export type WithId<T> = T & { id: string };

interface LiveState<T> {
  data: T;
  loading: boolean;
  error: string | null;
}

/** Realtime query listener. Pass a memoised query (or null to pause). */
export function useLiveQuery<T>(q: Query | null): LiveState<WithId<T>[]> {
  const [state, setState] = useState<LiveState<WithId<T>[]>>({
    data: [],
    loading: true,
    error: null,
  });
  useEffect(() => {
    if (!q) {
      setState({ data: [], loading: false, error: null });
      return;
    }
    setState((s) => ({ ...s, loading: true }));
    return onSnapshot(
      q,
      (snap) =>
        setState({
          data: snap.docs.map((d) => ({ ...(d.data() as T), id: d.id })),
          loading: false,
          error: null,
        }),
      (err) => setState({ data: [], loading: false, error: err.message }),
    );
  }, [q]);
  return state;
}

export function useLiveDoc<T>(ref: DocumentReference | null): LiveState<WithId<T> | null> {
  const [state, setState] = useState<LiveState<WithId<T> | null>>({
    data: null,
    loading: true,
    error: null,
  });
  useEffect(() => {
    if (!ref) {
      setState({ data: null, loading: false, error: null });
      return;
    }
    return onSnapshot(
      ref,
      (snap) =>
        setState({
          data: snap.exists() ? { ...(snap.data() as T), id: snap.id } : null,
          loading: false,
          error: null,
        }),
      (err) => setState({ data: null, loading: false, error: err.message }),
    );
  }, [ref]);
  return state;
}
