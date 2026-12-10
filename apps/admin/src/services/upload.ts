import { ref, uploadBytes } from 'firebase/storage';
import { storage, RESTAURANT_ID } from './firebase';

/** Uploads a processed image blob to the administrator's private staging folder. */
export async function uploadToStaging(uid: string, blob: Blob): Promise<string> {
  const name = `${Date.now().toString(36)}${crypto.randomUUID().slice(0, 8)}.webp`;
  const path = `restaurants/${RESTAURANT_ID}/staging/${uid}/${name}`;
  await uploadBytes(ref(storage, path), blob, { contentType: 'image/webp' });
  return path;
}
