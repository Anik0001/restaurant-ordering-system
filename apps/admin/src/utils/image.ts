import { IMAGE_ALLOWED_MIME, IMAGE_MAX_UPLOAD_BYTES } from '@ro/shared-types';

export interface PixelCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Client-side pre-check; the server re-validates the actual bytes. */
export function validateImageFile(file: File): string | null {
  if (!(IMAGE_ALLOWED_MIME as readonly string[]).includes(file.type)) {
    return 'Use a JPG, PNG or WebP image.';
  }
  if (file.size > 20 * 1024 * 1024) return 'Image is larger than 20 MB.';
  return null;
}

/** Crops and compresses to WebP (max 1600px) before upload. */
export async function cropToWebp(src: string, crop: PixelCrop, maxSide = 1600): Promise<Blob> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('Could not read the image.'));
    i.src = src;
  });
  const scale = Math.min(1, maxSide / Math.max(crop.width, crop.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(crop.width * scale);
  canvas.height = Math.round(crop.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unsupported');
  ctx.drawImage(img, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.85, 0.7, 0.55]) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/webp', quality));
    if (blob && blob.size <= IMAGE_MAX_UPLOAD_BYTES) return blob;
  }
  throw new Error('Image could not be compressed below 8 MB.');
}
