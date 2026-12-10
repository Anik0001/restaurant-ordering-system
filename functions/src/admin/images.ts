import { randomUUID } from 'node:crypto';
import type { Bucket } from '../shared/firebase';
import sharp from 'sharp';
import { IMAGE_MAX_UPLOAD_BYTES, type StoredImage } from '@ro/shared-types';
import type { AdminContext } from '../auth/adminAuth';
import { fail } from '../shared/errors';

/** Detects the real image type from magic bytes; the declared content type is ignored. */
export function sniffImageType(buf: Buffer): 'jpeg' | 'png' | 'webp' | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (
    buf.length >= 8 &&
    buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'png';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

export function publicDownloadUrl(bucketName: string, path: string, token: string): string {
  const emulator = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
  const origin = emulator ? `http://${emulator}` : 'https://firebasestorage.googleapis.com';
  return `${origin}/v0/b/${bucketName}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
}

async function saveWebp(bucket: Bucket, path: string, data: Buffer): Promise<string> {
  const token = randomUUID();
  await bucket.file(path).save(data, {
    resumable: false,
    contentType: 'image/webp',
    metadata: {
      cacheControl: 'public, max-age=31536000, immutable',
      metadata: { firebaseStorageDownloadTokens: token },
    },
  });
  return publicDownloadUrl(bucket.name, path, token);
}

/**
 * Validates an administrator's staged upload and produces optimised WebP renditions.
 * Re-encoding strips EXIF metadata (including GPS) and neutralises polyglot payloads.
 * The new files are written BEFORE any Firestore reference changes.
 */
export async function processStagedImage(
  bucket: Bucket,
  ctx: AdminContext,
  stagingPath: string,
  destinationDir: string,
  baseName: string,
): Promise<StoredImage> {
  const expectedPrefix = `restaurants/${ctx.restaurantId}/staging/${ctx.uid}/`;
  if (!stagingPath.startsWith(expectedPrefix) || stagingPath.includes('..')) {
    throw fail('permission-denied', 'Invalid upload location.');
  }
  const file = bucket.file(stagingPath);
  const [exists] = await file.exists();
  if (!exists) throw fail('not-found', 'Uploaded image not found. Please upload again.');
  const [meta] = await file.getMetadata();
  if (Number(meta.size ?? 0) > IMAGE_MAX_UPLOAD_BYTES) {
    await file.delete({ ignoreNotFound: true });
    throw fail('invalid-argument', 'Image is too large (maximum 8 MB).');
  }
  const [buf] = await file.download();
  if (!sniffImageType(buf)) {
    await file.delete({ ignoreNotFound: true });
    throw fail('invalid-argument', 'Only JPG, PNG and WebP images are supported.');
  }
  let main: Buffer;
  let thumb: Buffer;
  try {
    const pipeline = sharp(buf, { limitInputPixels: 50_000_000, failOn: 'error' }).rotate();
    const info = await pipeline.metadata();
    if (!info.width || !info.height || info.width < 200 || info.height < 200) {
      throw fail('invalid-argument', 'Image must be at least 200×200 pixels.');
    }
    main = await pipeline
      .clone()
      .resize(1200, 1200, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    thumb = await pipeline
      .clone()
      .resize(480, 360, { fit: 'cover' })
      .webp({ quality: 75 })
      .toBuffer();
  } catch (err) {
    await file.delete({ ignoreNotFound: true });
    if (err instanceof Error && 'code' in err) throw err;
    throw fail('invalid-argument', 'The image file is damaged or unsupported.');
  }
  const version = `${Date.now().toString(36)}${randomUUID().slice(0, 6)}`;
  const path = `${destinationDir}/${baseName}-${version}.webp`;
  const thumbnailPath = `${destinationDir}/${baseName}-${version}-thumb.webp`;
  const [url, thumbnailUrl] = await Promise.all([
    saveWebp(bucket, path, main),
    saveWebp(bucket, thumbnailPath, thumb),
  ]);
  await file.delete({ ignoreNotFound: true });
  return { url, thumbnailUrl, path, thumbnailPath };
}

export async function deleteStoredImage(bucket: Bucket, image: StoredImage | null | undefined) {
  if (!image) return;
  await Promise.all(
    [image.path, image.thumbnailPath].map((p) =>
      bucket
        .file(p)
        .delete({ ignoreNotFound: true })
        .catch(() => undefined),
    ),
  );
}
