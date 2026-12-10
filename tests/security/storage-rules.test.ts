import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { ref, uploadBytes, getBytes, deleteObject } from 'firebase/storage';
import { doc, setDoc } from 'firebase/firestore';

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-restaurant',
    storage: { rules: readFileSync('storage.rules', 'utf8'), host: '127.0.0.1', port: 9199 },
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
afterAll(() => env.cleanup());

beforeEach(async () => {
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'restaurants/main/admin_users/manager1'), {
      role: 'manager',
      active: true,
    });
    await setDoc(doc(ctx.firestore(), 'restaurants/main/admin_users/staff1'), {
      role: 'staff',
      active: true,
    });
    await setDoc(doc(ctx.firestore(), 'restaurants/main/admin_users/inactive1'), {
      role: 'manager',
      active: false,
    });
    await uploadBytes(
      ref(ctx.storage(), 'restaurants/main/menu/item1/main-x.webp'),
      new Uint8Array([1, 2, 3]),
      {
        contentType: 'image/webp',
      },
    );
  });
});

const img = new Uint8Array(1024);
const meta = { contentType: 'image/webp' };
const storageAs = (uid: string, role: string) =>
  env.authenticatedContext(uid, { restaurantId: 'main', role }).storage();

describe('storage rules', () => {
  it('anyone can read published menu photos', async () => {
    await assertSucceeds(
      getBytes(
        ref(env.unauthenticatedContext().storage(), 'restaurants/main/menu/item1/main-x.webp'),
      ),
    );
  });
  it('nobody writes published menu photos directly', async () => {
    await assertFails(
      uploadBytes(
        ref(storageAs('manager1', 'manager'), 'restaurants/main/menu/item1/main-y.webp'),
        img,
        meta,
      ),
    );
    await assertFails(
      deleteObject(
        ref(storageAs('manager1', 'manager'), 'restaurants/main/menu/item1/main-x.webp'),
      ),
    );
  });
  it('managers may stage images in their own folder only', async () => {
    const s = storageAs('manager1', 'manager');
    await assertSucceeds(
      uploadBytes(ref(s, 'restaurants/main/staging/manager1/abc.webp'), img, meta),
    );
    await assertFails(uploadBytes(ref(s, 'restaurants/main/staging/staff1/abc.webp'), img, meta));
    await assertFails(getBytes(ref(s, 'restaurants/main/staging/manager1/abc.webp')));
  });
  it('rejects non-image types, oversized files, and unauthorised users', async () => {
    const s = storageAs('manager1', 'manager');
    await assertFails(
      uploadBytes(ref(s, 'restaurants/main/staging/manager1/a.webp'), img, {
        contentType: 'image/svg+xml',
      }),
    );
    await assertFails(
      uploadBytes(ref(s, 'restaurants/main/staging/manager1/a.html'), img, {
        contentType: 'text/html',
      }),
    );
    await assertFails(
      uploadBytes(
        ref(s, 'restaurants/main/staging/manager1/big.webp'),
        new Uint8Array(9 * 1024 * 1024),
        meta,
      ),
    );
    await assertFails(
      uploadBytes(
        ref(storageAs('staff1', 'staff'), 'restaurants/main/staging/staff1/a.webp'),
        img,
        meta,
      ),
    );
    await assertFails(
      uploadBytes(
        ref(storageAs('inactive1', 'manager'), 'restaurants/main/staging/inactive1/a.webp'),
        img,
        meta,
      ),
    );
    await assertFails(
      uploadBytes(
        ref(env.unauthenticatedContext().storage(), 'restaurants/main/staging/x/a.webp'),
        img,
        meta,
      ),
    );
  });
});
