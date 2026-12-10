import type { Firestore } from 'firebase-admin/firestore';
import { ADMIN_ROLES, ROLE_RANK, type AdminRole } from '@ro/shared-types';
import { fail } from '../shared/errors';

export interface AdminContext {
  uid: string;
  email: string;
  role: AdminRole;
  restaurantId: string;
  requestId: string;
}

interface AuthLike {
  uid: string;
  token: Record<string, unknown>;
}

/**
 * Verifies that the caller is an active administrator of `restaurantId` with at least
 * `minRole`. Claims alone are not trusted: the admin_users document must exist, be
 * active, and carry a matching role, so deactivation takes effect immediately.
 */
export async function requireAdmin(
  store: Firestore,
  authCtx: AuthLike | undefined,
  restaurantId: string,
  minRole: AdminRole,
  requestId: string,
): Promise<AdminContext> {
  if (!authCtx) throw fail('unauthenticated', 'Sign in required.');
  const claimRestaurant = authCtx.token['restaurantId'];
  const claimRole = authCtx.token['role'];
  if (claimRestaurant !== restaurantId || !ADMIN_ROLES.includes(claimRole as AdminRole)) {
    throw fail('permission-denied', 'You do not have access to this restaurant.');
  }
  const snap = await store
    .collection('restaurants')
    .doc(restaurantId)
    .collection('admin_users')
    .doc(authCtx.uid)
    .get();
  if (!snap.exists || snap.get('active') !== true) {
    throw fail('permission-denied', 'Your administrator account is inactive.');
  }
  const role = snap.get('role') as AdminRole;
  if (role !== claimRole) {
    throw fail('permission-denied', 'Your role changed. Please sign in again.');
  }
  if (ROLE_RANK[role] < ROLE_RANK[minRole]) {
    throw fail('permission-denied', `This action requires the ${minRole} role.`);
  }
  return {
    uid: authCtx.uid,
    email: typeof authCtx.token['email'] === 'string' ? authCtx.token['email'] : '',
    role,
    restaurantId,
    requestId,
  };
}
