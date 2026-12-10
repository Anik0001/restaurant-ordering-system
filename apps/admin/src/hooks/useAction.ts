import { useCallback, useState } from 'react';
import { toast } from '@ro/shared-ui';
import { errorMessage } from '../services/adminApi';

/** Runs an async admin action with busy state and toast feedback. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async <T>(fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
      setBusy(true);
      try {
        const result = await fn();
        if (success) toast.success(success);
        return result;
      } catch (err) {
        toast.error(errorMessage(err));
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [],
  );
  return { busy, run };
}
