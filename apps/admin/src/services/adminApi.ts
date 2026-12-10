import { httpsCallable } from 'firebase/functions';
import type { AdminActionInput, AdminActionName, AdminActionOutput } from '@ro/validation';
import { functions } from './firebase';

const adminApi = httpsCallable<unknown, unknown>(functions, 'adminApi', { timeout: 120_000 });

/** Typed wrapper around the single privileged backend entry point. */
export async function callAdmin<A extends AdminActionName>(
  action: A,
  payload: AdminActionInput<A>,
): Promise<AdminActionOutput<A>> {
  const requestId = crypto.randomUUID().replace(/-/g, '');
  const res = await adminApi({ action, payload, requestId });
  return res.data as AdminActionOutput<A>;
}

/** Human-readable message from a callable error (server messages are already sanitised). */
export function errorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
    const details = (err as { details?: { issues?: { path: string; message: string }[] } }).details;
    if (details?.issues?.length) {
      return details.issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join('; ');
    }
    return err.message.replace(/^Firebase: /, '');
  }
  return 'Something went wrong.';
}
