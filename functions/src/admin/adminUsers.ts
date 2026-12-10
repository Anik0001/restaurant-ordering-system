import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import type { Auth } from 'firebase-admin/auth';
import type { AdminRole } from '@ro/shared-types';
import type { AdminActionParsed } from '@ro/validation';
import type { AdminContext } from '../auth/adminAuth';
import { refs } from '../shared/firebase';
import { fail } from '../shared/errors';
import { writeAudit } from './audit';

/** Owners provision staff accounts. There is no public registration endpoint. */
export async function createAdminUser(
  store: Firestore,
  authApi: Auth,
  ctx: AdminContext,
  input: AdminActionParsed<'adminUser.create'>,
) {
  const r = refs(store, ctx.restaurantId);
  const user = await authApi
    .createUser({
      email: input.email,
      password: input.temporaryPassword,
      displayName: input.displayName,
      emailVerified: false,
    })
    .catch((err: { code?: string }) => {
      if (err.code === 'auth/email-already-exists') {
        throw fail('already-exists', 'An account with this email already exists.');
      }
      if (
        err.code === 'auth/invalid-password' ||
        err.code === 'auth/password-does-not-meet-requirements'
      ) {
        throw fail('invalid-argument', 'The temporary password does not meet the password policy.');
      }
      throw err;
    });
  try {
    await authApi.setCustomUserClaims(user.uid, {
      restaurantId: ctx.restaurantId,
      role: input.role,
    });
    const batch = store.batch();
    batch.create(r.adminUsers.doc(user.uid), {
      email: input.email,
      displayName: input.displayName,
      role: input.role,
      active: true,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      createdBy: ctx.uid,
    });
    writeAudit(batch, r, ctx, {
      action: 'admin_user.created',
      targetCollection: 'admin_users',
      targetDocumentId: user.uid,
      newValues: { email: input.email, role: input.role },
    });
    await batch.commit();
  } catch (err) {
    await authApi.deleteUser(user.uid).catch(() => undefined);
    throw err;
  }
  return { adminId: user.uid };
}

export async function updateAdminUser(
  store: Firestore,
  authApi: Auth,
  ctx: AdminContext,
  input: AdminActionParsed<'adminUser.update'>,
) {
  const r = refs(store, ctx.restaurantId);
  if (input.adminId === ctx.uid) {
    throw fail('failed-precondition', 'You cannot change your own role or deactivate yourself.');
  }
  const ref = r.adminUsers.doc(input.adminId);
  const result = await store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail('not-found', 'Administrator not found.');
    const prevRole = snap.get('role') as AdminRole;
    const prevActive = snap.get('active') as boolean;
    const role = input.role ?? prevRole;
    const active = input.active ?? prevActive;
    if (prevRole === 'owner' && (role !== 'owner' || !active)) {
      const owners = await tx.get(
        r.adminUsers.where('role', '==', 'owner').where('active', '==', true),
      );
      if (owners.size <= 1)
        throw fail('failed-precondition', 'At least one active owner is required.');
    }
    tx.update(ref, { role, active, updatedAt: FieldValue.serverTimestamp() });
    writeAudit(tx, r, ctx, {
      action:
        !active && prevActive
          ? 'admin_user.deactivated'
          : active && !prevActive
            ? 'admin_user.reactivated'
            : 'admin_user.role_changed',
      targetCollection: 'admin_users',
      targetDocumentId: input.adminId,
      previousValues: { role: prevRole, active: prevActive },
      newValues: { role, active },
    });
    return { role, active };
  });
  await authApi.setCustomUserClaims(input.adminId, {
    restaurantId: ctx.restaurantId,
    role: result.role,
  });
  await authApi.updateUser(input.adminId, { disabled: !result.active });
  // Invalidate existing sessions so the change applies immediately.
  await authApi.revokeRefreshTokens(input.adminId);
  return { ok: true as const };
}
