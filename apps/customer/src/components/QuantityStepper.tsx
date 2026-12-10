import { Minus, Plus } from 'lucide-react';
import { Button } from '@ro/shared-ui';

export function QuantityStepper({
  value,
  onChange,
  max,
  label,
}: {
  value: number;
  onChange: (v: number) => void;
  max: number;
  label: string;
}) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label={`Quantity of ${label}`}>
      <Button
        type="button"
        size="icon"
        variant="outline"
        className="size-10 rounded-full"
        onClick={() => onChange(value - 1)}
        aria-label={`Remove one ${label}`}
      >
        <Minus />
      </Button>
      <span className="w-8 text-center text-base font-semibold tabular-nums" aria-live="polite">
        {value}
      </span>
      <Button
        type="button"
        size="icon"
        variant="outline"
        className="size-10 rounded-full"
        onClick={() => onChange(value + 1)}
        disabled={value >= max}
        aria-label={`Add one ${label}`}
      >
        <Plus />
      </Button>
    </div>
  );
}
