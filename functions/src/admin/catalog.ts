import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import type { MenuCategory, StoredImage } from '@ro/shared-types';
import type { AdminActionParsed } from '@ro/validation';
import type { AdminContext } from '../auth/adminAuth';
import { refs, type Bucket } from '../shared/firebase';
import { fail } from '../shared/errors';
import { diffFields, writeAudit } from './audit';
import { deleteStoredImage, processStagedImage } from './images';

async function nextDisplayOrder(col: FirebaseFirestore.CollectionReference) {
  const last = await col.orderBy('displayOrder', 'desc').limit(1).get();
  return ((last.docs[0]?.get('displayOrder') as number | undefined) ?? -1) + 1;
}

// ---------------- Categories ----------------

export async function createCategory(
  store: Firestore,
  ctx: AdminContext,
  input: AdminActionParsed<'category.create'>,
) {
  const r = refs(store, ctx.restaurantId);
  const ref = r.categories.doc();
  const batch = store.batch();
  batch.create(ref, {
    ...input,
    active: input.visibility === 'visible',
    image: null,
    displayOrder: await nextDisplayOrder(r.categories),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  writeAudit(batch, r, ctx, {
    action: 'category.created',
    targetCollection: 'menu_categories',
    targetDocumentId: ref.id,
    newValues: { ...input },
  });
  await batch.commit();
  return { categoryId: ref.id };
}

export async function updateCategory(
  store: Firestore,
  ctx: AdminContext,
  input: AdminActionParsed<'category.update'>,
) {
  const r = refs(store, ctx.restaurantId);
  const ref = r.categories.doc(input.categoryId);
  await store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail('not-found', 'Category not found.');
    const current = snap.data() as MenuCategory;
    if (current.visibility === 'archived' && input.fields.visibility) {
      throw fail('failed-precondition', 'Restore the category first.');
    }
    const { previous, next } = diffFields(
      current as unknown as Record<string, unknown>,
      input.fields as Record<string, unknown>,
    );
    if (Object.keys(next).length === 0) return;
    tx.update(ref, {
      ...next,
      ...(next['visibility'] ? { active: next['visibility'] === 'visible' } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    });
    writeAudit(tx, r, ctx, {
      action: 'category.updated',
      targetCollection: 'menu_categories',
      targetDocumentId: ref.id,
      previousValues: previous,
      newValues: next,
    });
  });
  return { ok: true as const };
}

/** Categories are archived, never deleted, so historical orders stay meaningful. */
export async function setCategoryArchived(
  store: Firestore,
  ctx: AdminContext,
  categoryId: string,
  archived: boolean,
) {
  const r = refs(store, ctx.restaurantId);
  const ref = r.categories.doc(categoryId);
  await store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail('not-found', 'Category not found.');
    const prev = snap.get('visibility') as string;
    if (archived === (prev === 'archived')) {
      throw fail(
        'failed-precondition',
        archived ? 'Already archived.' : 'Category is not archived.',
      );
    }
    const visibility = archived ? 'archived' : 'hidden';
    tx.update(ref, { visibility, active: false, updatedAt: FieldValue.serverTimestamp() });
    writeAudit(tx, r, ctx, {
      action: archived ? 'category.archived' : 'category.restored',
      targetCollection: 'menu_categories',
      targetDocumentId: ref.id,
      previousValues: { visibility: prev },
      newValues: { visibility },
    });
  });
  return { ok: true as const };
}

export async function setCategoryImage(
  store: Firestore,
  bucket: Bucket,
  ctx: AdminContext,
  input: AdminActionParsed<'category.setImage'>,
) {
  const r = refs(store, ctx.restaurantId);
  const ref = r.categories.doc(input.categoryId);
  if (!(await ref.get()).exists) throw fail('not-found', 'Category not found.');
  const image = await processStagedImage(
    bucket,
    ctx,
    input.stagingPath,
    `restaurants/${ctx.restaurantId}/categories/${input.categoryId}`,
    'cover',
  );
  let replaced: StoredImage | null = null;
  try {
    await store.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw fail('not-found', 'Category not found.');
      replaced = (snap.get('image') as StoredImage | null) ?? null;
      tx.update(ref, { image, updatedAt: FieldValue.serverTimestamp() });
      writeAudit(tx, r, ctx, {
        action: 'category.image_replaced',
        targetCollection: 'menu_categories',
        targetDocumentId: ref.id,
        previousValues: { image: replaced?.path ?? null },
        newValues: { image: image.path },
      });
    });
  } catch (err) {
    await deleteStoredImage(bucket, image);
    throw err;
  }
  await deleteStoredImage(bucket, replaced);
  return { ok: true as const };
}

export async function removeCategoryImage(
  store: Firestore,
  bucket: Bucket,
  ctx: AdminContext,
  categoryId: string,
) {
  const r = refs(store, ctx.restaurantId);
  const ref = r.categories.doc(categoryId);
  let removed: StoredImage | null = null;
  await store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail('not-found', 'Category not found.');
    removed = (snap.get('image') as StoredImage | null) ?? null;
    if (!removed) throw fail('failed-precondition', 'Category has no image.');
    tx.update(ref, { image: null, updatedAt: FieldValue.serverTimestamp() });
    writeAudit(tx, r, ctx, {
      action: 'category.image_removed',
      targetCollection: 'menu_categories',
      targetDocumentId: ref.id,
      previousValues: { image: removed.path },
    });
  });
  await deleteStoredImage(bucket, removed);
  return { ok: true as const };
}

// ---------------- Buildings ----------------

export async function createBuilding(
  store: Firestore,
  ctx: AdminContext,
  input: AdminActionParsed<'building.create'>,
) {
  const r = refs(store, ctx.restaurantId);
  const dup = await r.buildings.where('code', '==', input.code).limit(1).get();
  if (!dup.empty) throw fail('already-exists', `Building code ${input.code} already exists.`);
  const ref = r.buildings.doc();
  const batch = store.batch();
  batch.create(ref, {
    ...input,
    displayOrder: await nextDisplayOrder(r.buildings),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  writeAudit(batch, r, ctx, {
    action: 'building.created',
    targetCollection: 'buildings',
    targetDocumentId: ref.id,
    newValues: { ...input },
  });
  await batch.commit();
  return { buildingId: ref.id };
}

export async function updateBuilding(
  store: Firestore,
  ctx: AdminContext,
  input: AdminActionParsed<'building.update'>,
) {
  const r = refs(store, ctx.restaurantId);
  const ref = r.buildings.doc(input.buildingId);
  if (input.fields.code) {
    const dup = await r.buildings.where('code', '==', input.fields.code).limit(2).get();
    if (dup.docs.some((d) => d.id !== input.buildingId)) {
      throw fail('already-exists', `Building code ${input.fields.code} already exists.`);
    }
  }
  await store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail('not-found', 'Building not found.');
    const { previous, next } = diffFields(snap.data()!, input.fields as Record<string, unknown>);
    if (Object.keys(next).length === 0) return;
    tx.update(ref, { ...next, updatedAt: FieldValue.serverTimestamp() });
    writeAudit(tx, r, ctx, {
      action:
        'active' in next
          ? next['active']
            ? 'building.activated'
            : 'building.deactivated'
          : 'building.updated',
      targetCollection: 'buildings',
      targetDocumentId: ref.id,
      previousValues: previous,
      newValues: next,
    });
  });
  return { ok: true as const };
}

// ---------------- Settings ----------------

export async function updateSettings(
  store: Firestore,
  ctx: AdminContext,
  input: AdminActionParsed<'settings.update'>,
) {
  const r = refs(store, ctx.restaurantId);
  await store.runTransaction(async (tx) => {
    const snap = await tx.get(r.settings);
    const current = snap.exists ? snap.data()! : {};
    const { previous, next } = diffFields(current, input as Record<string, unknown>);
    if (Object.keys(next).length === 0 && snap.exists) return;
    tx.set(
      r.settings,
      {
        ...input,
        currency: 'MYR',
        timezone: 'Asia/Kuala_Lumpur',
        ...(snap.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    writeAudit(tx, r, ctx, {
      action: 'acceptingOrders' in next ? 'settings.accepting_orders_changed' : 'settings.updated',
      targetCollection: 'settings',
      targetDocumentId: 'general',
      previousValues: previous,
      newValues: next,
    });
  });
  return { ok: true as const };
}
