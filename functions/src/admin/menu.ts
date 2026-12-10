import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import type { Bucket } from '../shared/firebase';
import { deriveAvailabilityStatus, type MenuItem, type StoredImage } from '@ro/shared-types';
import type { AdminActionParsed } from '@ro/validation';
import type { AdminContext } from '../auth/adminAuth';
import { refs, type Refs } from '../shared/firebase';
import { fail } from '../shared/errors';
import { diffFields, writeAudit } from './audit';
import { deleteStoredImage, processStagedImage } from './images';
import { writeInventoryLog } from '../inventory/stock';

const MAX_ADDITIONAL_IMAGES = 4;

async function assertCategoryUsable(
  r: Refs,
  categoryId: string,
  tx?: FirebaseFirestore.Transaction,
) {
  const ref = r.categories.doc(categoryId);
  const snap = tx ? await tx.get(ref) : await ref.get();
  if (!snap.exists || snap.get('visibility') === 'archived') {
    throw fail('invalid-argument', 'Choose an active category.');
  }
}

async function nextDisplayOrder(col: FirebaseFirestore.CollectionReference) {
  const last = await col.orderBy('displayOrder', 'desc').limit(1).get();
  return ((last.docs[0]?.get('displayOrder') as number | undefined) ?? -1) + 1;
}

export async function createMenuItem(
  store: Firestore,
  ctx: AdminContext,
  input: AdminActionParsed<'menu.create'>,
) {
  const r = refs(store, ctx.restaurantId);
  const displayOrder = await nextDisplayOrder(r.items);
  const ref = r.items.doc();
  await store.runTransaction(async (tx) => {
    await assertCategoryUsable(r, input.categoryId, tx);
    const data = {
      ...input,
      image: null,
      additionalImages: [],
      reservedQuantity: 0,
      soldQuantity: 0,
      availabilityStatus: deriveAvailabilityStatus(input),
      displayOrder,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      createdBy: ctx.uid,
      updatedBy: ctx.uid,
    };
    tx.create(ref, data);
    if (input.trackInventory) {
      writeInventoryLog(tx, r, {
        itemId: ref.id,
        itemName: input.name,
        previousQuantity: 0,
        newQuantity: input.availableQuantity,
        type: 'set',
        reason: 'Initial stock',
        administratorId: ctx.uid,
        orderId: null,
      });
    }
    writeAudit(tx, r, ctx, {
      action: 'menu.item_created',
      targetCollection: 'menu_items',
      targetDocumentId: ref.id,
      newValues: { ...input },
    });
  });
  return { itemId: ref.id };
}

const FIELD_ACTIONS: [keyof MenuItem, string][] = [
  ['price', 'menu.price_changed'],
  ['name', 'menu.name_changed'],
  ['description', 'menu.description_changed'],
  ['available', 'menu.availability_changed'],
  ['visibility', 'menu.visibility_changed'],
  ['categoryId', 'menu.category_changed'],
];

export async function updateMenuItem(
  store: Firestore,
  ctx: AdminContext,
  input: AdminActionParsed<'menu.update'>,
) {
  const r = refs(store, ctx.restaurantId);
  const ref = r.items.doc(input.itemId);
  await store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail('not-found', 'Menu item not found.');
    const current = snap.data() as MenuItem;
    if (input.fields.categoryId && input.fields.categoryId !== current.categoryId) {
      await assertCategoryUsable(r, input.fields.categoryId, tx);
    }
    const { previous, next } = diffFields(
      current as unknown as Record<string, unknown>,
      input.fields as Record<string, unknown>,
    );
    if (Object.keys(next).length === 0) return;
    if (current.visibility === 'archived' && 'visibility' in next) {
      throw fail('failed-precondition', 'Restore the item before changing its visibility.');
    }
    const merged = { ...current, ...next } as MenuItem;
    tx.update(ref, {
      ...next,
      availabilityStatus: deriveAvailabilityStatus(merged),
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: ctx.uid,
    });
    const specific = FIELD_ACTIONS.filter(([k]) => k in next);
    const generalKeys = Object.keys(next).filter((k) => !FIELD_ACTIONS.some(([f]) => f === k));
    for (const [key, action] of specific) {
      writeAudit(tx, r, ctx, {
        action,
        targetCollection: 'menu_items',
        targetDocumentId: ref.id,
        previousValues: { [key]: previous[key] },
        newValues: { [key]: next[key] },
      });
    }
    if (generalKeys.length) {
      writeAudit(tx, r, ctx, {
        action: 'menu.item_updated',
        targetCollection: 'menu_items',
        targetDocumentId: ref.id,
        previousValues: Object.fromEntries(generalKeys.map((k) => [k, previous[k]])),
        newValues: Object.fromEntries(generalKeys.map((k) => [k, next[k]])),
      });
    }
  });
  return { ok: true as const };
}

export async function setMenuItemVisibility(
  store: Firestore,
  ctx: AdminContext,
  itemId: string,
  target: 'archived' | 'hidden',
) {
  const r = refs(store, ctx.restaurantId);
  const ref = r.items.doc(itemId);
  await store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail('not-found', 'Menu item not found.');
    const previous = snap.get('visibility') as string;
    if (target === 'archived' && previous === 'archived') {
      throw fail('failed-precondition', 'Item is already archived.');
    }
    if (target === 'hidden' && previous !== 'archived') {
      throw fail('failed-precondition', 'Item is not archived.');
    }
    tx.update(ref, {
      visibility: target,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: ctx.uid,
    });
    writeAudit(tx, r, ctx, {
      action: target === 'archived' ? 'menu.item_archived' : 'menu.item_restored',
      targetCollection: 'menu_items',
      targetDocumentId: ref.id,
      previousValues: { visibility: previous },
      newValues: { visibility: target },
    });
  });
  return { ok: true as const };
}

export async function reorderCollection(
  store: Firestore,
  ctx: AdminContext,
  collection: 'items' | 'categories' | 'buildings',
  orderedIds: string[],
) {
  const r = refs(store, ctx.restaurantId);
  const col = r[collection];
  if (new Set(orderedIds).size !== orderedIds.length) {
    throw fail('invalid-argument', 'Duplicate ids.');
  }
  const snaps = await store.getAll(...orderedIds.map((id) => col.doc(id)));
  if (snaps.some((s) => !s.exists)) throw fail('not-found', 'Some entries no longer exist.');
  const batch = store.batch();
  orderedIds.forEach((id, idx) =>
    batch.update(col.doc(id), { displayOrder: idx, updatedAt: FieldValue.serverTimestamp() }),
  );
  writeAudit(batch, r, ctx, {
    action: `${col.id}.reordered`,
    targetCollection: col.id,
    targetDocumentId: '*',
    newValues: { orderedIds },
  });
  await batch.commit();
  return { ok: true as const };
}

export async function setMenuItemImage(
  store: Firestore,
  bucket: Bucket,
  ctx: AdminContext,
  input: AdminActionParsed<'menu.setImage'>,
) {
  const r = refs(store, ctx.restaurantId);
  const ref = r.items.doc(input.itemId);
  const exists = await ref.get();
  if (!exists.exists) throw fail('not-found', 'Menu item not found.');
  const image = await processStagedImage(
    bucket,
    ctx,
    input.stagingPath,
    `restaurants/${ctx.restaurantId}/menu/${input.itemId}`,
    input.slot === 'main' ? 'main' : 'extra',
  );
  let replaced: StoredImage | null = null;
  try {
    await store.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw fail('not-found', 'Menu item not found.');
      const item = snap.data() as MenuItem;
      if (input.slot === 'main') {
        replaced = item.image;
        tx.update(ref, { image, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid });
      } else {
        if ((item.additionalImages ?? []).length >= MAX_ADDITIONAL_IMAGES) {
          throw fail('failed-precondition', `At most ${MAX_ADDITIONAL_IMAGES} additional photos.`);
        }
        tx.update(ref, {
          additionalImages: FieldValue.arrayUnion(image),
          updatedAt: FieldValue.serverTimestamp(),
          updatedBy: ctx.uid,
        });
      }
      writeAudit(tx, r, ctx, {
        action:
          input.slot === 'main'
            ? item.image
              ? 'menu.image_replaced'
              : 'menu.image_added'
            : 'menu.additional_image_added',
        targetCollection: 'menu_items',
        targetDocumentId: ref.id,
        previousValues: input.slot === 'main' ? { image: item.image?.path ?? null } : null,
        newValues: { image: image.path },
      });
    });
  } catch (err) {
    await deleteStoredImage(bucket, image); // never leave orphaned uploads
    throw err;
  }
  await deleteStoredImage(bucket, replaced);
  return { ok: true as const };
}

export async function removeMenuItemImage(
  store: Firestore,
  bucket: Bucket,
  ctx: AdminContext,
  input: AdminActionParsed<'menu.removeImage'>,
) {
  const r = refs(store, ctx.restaurantId);
  const ref = r.items.doc(input.itemId);
  let removed: StoredImage | null = null;
  await store.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw fail('not-found', 'Menu item not found.');
    const item = snap.data() as MenuItem;
    if (item.image?.path === input.path) {
      removed = item.image;
      tx.update(ref, { image: null, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid });
    } else {
      const extra = (item.additionalImages ?? []).find((i) => i.path === input.path);
      if (!extra) throw fail('not-found', 'Image not found on this item.');
      removed = extra;
      tx.update(ref, {
        additionalImages: item.additionalImages.filter((i) => i.path !== input.path),
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: ctx.uid,
      });
    }
    writeAudit(tx, r, ctx, {
      action: 'menu.image_removed',
      targetCollection: 'menu_items',
      targetDocumentId: ref.id,
      previousValues: { image: input.path },
      newValues: null,
    });
  });
  await deleteStoredImage(bucket, removed);
  return { ok: true as const };
}
