import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { setMenuItemImage, removeMenuItemImage } from '../../functions/src/admin/menu';
import { AppError } from '../../functions/src/shared/errors';
import {
  RID,
  adminCtx,
  clearFirestore,
  itemRef,
  seedRestaurant,
  storageBucket,
  testApp,
} from '../helpers/emulator';

const { app, db, close } = testApp();
const bucket = storageBucket(app);
const ctx = adminCtx('manager', 'admin-manager');

async function stage(name: string, data: Buffer, contentType = 'image/png') {
  const path = `restaurants/${RID}/staging/${ctx.uid}/${name}`;
  await bucket.file(path).save(data, { contentType, resumable: false });
  return path;
}

const png = (w = 800, h = 600) =>
  sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 120, b: 40 } } })
    .png()
    .toBuffer();

beforeEach(async () => {
  await clearFirestore();
  await seedRestaurant(db);
});
afterAll(close);

describe('menu photographs', () => {
  it('uploads, replaces and removes the main image without broken references', async () => {
    const first = await stage('a1.png', await png());
    await setMenuItemImage(db, bucket, ctx, {
      itemId: 'chicken-rice',
      stagingPath: first,
      slot: 'main',
    });
    const img1 = (await itemRef(db, 'chicken-rice').get()).get('image');
    expect(img1.path).toMatch(new RegExp(`^restaurants/${RID}/menu/chicken-rice/main-.+\\.webp$`));
    const [exists1] = await bucket.file(img1.path).exists();
    expect(exists1).toBe(true);
    const [meta] = await bucket.file(img1.path).getMetadata();
    expect(meta.contentType).toBe('image/webp');
    expect((await bucket.file(first).exists())[0]).toBe(false); // staging cleaned

    const second = await stage('a2.png', await png(1600, 1200));
    await setMenuItemImage(db, bucket, ctx, {
      itemId: 'chicken-rice',
      stagingPath: second,
      slot: 'main',
    });
    const img2 = (await itemRef(db, 'chicken-rice').get()).get('image');
    expect(img2.path).not.toBe(img1.path);
    expect((await bucket.file(img2.path).exists())[0]).toBe(true);
    expect((await bucket.file(img1.path).exists())[0]).toBe(false); // old file deleted after swap
    const [buf] = await bucket.file(img2.path).download();
    const info = await sharp(buf).metadata();
    expect(info.format).toBe('webp');
    expect(info.width).toBeLessThanOrEqual(1200);

    await removeMenuItemImage(db, bucket, ctx, { itemId: 'chicken-rice', path: img2.path });
    expect((await itemRef(db, 'chicken-rice').get()).get('image')).toBeNull();
    expect((await bucket.file(img2.path).exists())[0]).toBe(false);
  });

  it('rejects files whose bytes are not an image, whatever the extension', async () => {
    const fake = await stage('evil.png', Buffer.from('<svg onload="alert(1)"></svg>'));
    await expect(
      setMenuItemImage(db, bucket, ctx, {
        itemId: 'chicken-rice',
        stagingPath: fake,
        slot: 'main',
      }),
    ).rejects.toBeInstanceOf(AppError);
    expect((await itemRef(db, 'chicken-rice').get()).get('image')).toBeNull();
    expect((await bucket.file(fake).exists())[0]).toBe(false);
  });

  it('rejects another administrator staging folder', async () => {
    const other = `restaurants/${RID}/staging/someone-else/x.png`;
    await bucket.file(other).save(await png(), { contentType: 'image/png' });
    await expect(
      setMenuItemImage(db, bucket, ctx, {
        itemId: 'chicken-rice',
        stagingPath: other,
        slot: 'main',
      }),
    ).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('rejects tiny images', async () => {
    const tiny = await stage('tiny.png', await png(50, 50));
    await expect(
      setMenuItemImage(db, bucket, ctx, {
        itemId: 'chicken-rice',
        stagingPath: tiny,
        slot: 'main',
      }),
    ).rejects.toMatchObject({ code: 'invalid-argument' });
  });
});
