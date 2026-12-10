import { useState } from 'react';
import type { MenuItem } from '@ro/shared-types';
import { Button, Dialog, DialogContent, Field, Input, NativeSelect } from '@ro/shared-ui';
import type { WithId } from '../hooks/useFirestore';
import { useAction } from '../hooks/useAction';
import { callAdmin } from '../services/adminApi';

type AdjustType = 'increase' | 'decrease' | 'set' | 'mark_sold_out';

/** Quick stock adjustment without opening the full item form. */
export function StockAdjustDialog({
  item,
  onClose,
}: {
  item: WithId<MenuItem> | null;
  onClose: () => void;
}) {
  const { busy, run } = useAction();
  const [type, setType] = useState<AdjustType>('increase');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  if (!item) return null;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await run(
      () =>
        callAdmin('inventory.adjust', {
          itemId: item.id,
          type,
          amount: Number(amount) || 0,
          reason,
        }),
      'Stock updated',
    );
    if (ok) onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`Adjust stock: ${item.name}`}
        description={
          item.trackInventory
            ? `Available ${item.availableQuantity}, reserved by unpaid checkouts ${item.reservedQuantity}.`
            : 'Inventory tracking is off. Setting a quantity turns tracking on.'
        }
      >
        <form onSubmit={submit} className="space-y-3">
          <div className="grid grid-cols-4 gap-2">
            {([5, 10, 20, 50] as const).map((n) => (
              <Button
                key={n}
                type="button"
                variant="outline"
                onClick={() => {
                  setType('increase');
                  setAmount(String(n));
                }}
              >
                +{n}
              </Button>
            ))}
          </div>
          <Field label="Adjustment" htmlFor="adj-type">
            <NativeSelect
              id="adj-type"
              value={type}
              onChange={(e) => setType(e.target.value as AdjustType)}
            >
              <option value="increase">Increase by</option>
              <option value="decrease">Decrease by</option>
              <option value="set">Set exact quantity</option>
              <option value="mark_sold_out">Mark sold out</option>
            </NativeSelect>
          </Field>
          {type !== 'mark_sold_out' ? (
            <Field label="Quantity" htmlFor="adj-amount">
              <Input
                id="adj-amount"
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            </Field>
          ) : null}
          <Field label="Reason" htmlFor="adj-reason" hint="Recorded in the inventory history.">
            <Input
              id="adj-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Morning preparation"
              required
              minLength={3}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={busy}
              variant={type === 'mark_sold_out' ? 'destructive' : 'default'}
            >
              {type === 'mark_sold_out' ? 'Mark sold out' : 'Save'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
