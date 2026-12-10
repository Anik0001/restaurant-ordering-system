import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { onIdTokenChanged, signOut, type User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { ADMIN_ROLES, ROLE_RANK, type AdminRole } from '@ro/shared-types';
import { auth, db, RESTAURANT_ID } from '../services/firebase';

export interface AdminSession {
  user: User;
  role: AdminRole;
  displayName: string;
}

interface AuthState {
  loading: boolean;
  session: AdminSession | null;
  error: string | null;
  logout: () => Promise<void>;
  can: (minRole: AdminRole) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

/**
 * Resolves the signed-in user into an administrator session. The UI only uses the role
 * to hide controls; every privileged action is re-authorised by Cloud Functions and
 * every read by Firestore rules.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<AdminSession | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () =>
      onIdTokenChanged(auth, async (user) => {
        if (!user) {
          setSession(null);
          setLoading(false);
          return;
        }
        try {
          const token = await user.getIdTokenResult();
          const role = token.claims['role'];
          if (
            token.claims['restaurantId'] !== RESTAURANT_ID ||
            !ADMIN_ROLES.includes(role as AdminRole)
          ) {
            throw new Error('This account is not an administrator of this restaurant.');
          }
          const record = await getDoc(
            doc(db, `restaurants/${RESTAURANT_ID}/admin_users/${user.uid}`),
          );
          if (!record.exists() || record.get('active') !== true) {
            throw new Error('This administrator account is inactive.');
          }
          setSession({
            user,
            role: role as AdminRole,
            displayName: String(record.get('displayName') ?? user.email ?? ''),
          });
          setError(null);
        } catch (e) {
          setSession(null);
          setError(e instanceof Error ? e.message : 'Access denied.');
          await signOut(auth);
        } finally {
          setLoading(false);
        }
      }),
    [],
  );

  const value = useMemo<AuthState>(
    () => ({
      loading,
      session,
      error,
      logout: async () => {
        await signOut(auth);
        sessionStorage.clear();
      },
      can: (minRole) => !!session && ROLE_RANK[session.role] >= ROLE_RANK[minRole],
    }),
    [loading, session, error],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
