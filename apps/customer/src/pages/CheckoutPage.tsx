import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { customerDetailsSchema, formatKlTime, formatMYR } from '@ro/validation';
import { Button, EmptyState, Field, Input, NativeSelect, Separator, Textarea } from '@ro/shared-ui';
import { useCart } from '../hooks/useCart';
import { useStorefront } from '../hooks/useStorefront';
import { newIdempotencyKey, savePendingCheckout } from '../services/pendingCheckout';

const formSchema = customerDetailsSchema.extend({
  sessionId: z.string().min(1, 'Choose a session'),
});
type FormIn = z.input<typeof formSchema>;
type FormOut = z.output<typeof formSchema>;
const DETAILS_KEY = 'customerDetails.v1';

export default function CheckoutPage() {
  const cart = useCart();
  const { buildings, openSessions } = useStorefront();
  const navigate = useNavigate();
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem(DETAILS_KEY) ?? '{}') as Partial<FormIn>;
    } catch {
      return {};
    }
  })();
  const { register, handleSubmit, formState, setValue, watch } = useForm<FormIn, unknown, FormOut>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: saved.name ?? '',
      phone: saved.phone ?? '',
      buildingId: '',
      roomOrFloor: saved.roomOrFloor ?? '',
      deliveryInstructions: '',
      preparationNotes: '',
      sessionId: openSessions[0]?.id ?? '',
    },
  });
  const errors = formState.errors;
  const sessionId = watch('sessionId');
  useEffect(() => {
    if (!sessionId && openSessions[0]) setValue('sessionId', openSessions[0].id);
  }, [openSessions, sessionId, setValue]);

  if (cart.lines.length === 0) {
    return (
      <EmptyState
        title="Your cart is empty"
        action={
          <Button asChild>
            <Link to="/menu">Browse the menu</Link>
          </Button>
        }
      />
    );
  }
  if (openSessions.length === 0) {
    return (
      <EmptyState
        title="Ordering is closed"
        description="Please come back during the next ordering session."
      />
    );
  }

  const submit = handleSubmit((v) => {
    const { sessionId: sid, ...customer } = v;
    // Remember contact details on this device for next time (not payment data).
    localStorage.setItem(
      DETAILS_KEY,
      JSON.stringify({
        name: customer.name,
        phone: customer.phone,
        roomOrFloor: customer.roomOrFloor,
      }),
    );
    savePendingCheckout({
      createdAt: Date.now(),
      payload: {
        sessionId: sid,
        customer,
        items: cart.lines.map((l) => ({ itemId: l.item.id, quantity: l.quantity })),
        idempotencyKey: newIdempotencyKey(),
      },
    });
    navigate('/payment/pending');
  });

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      <h1 className="text-xl font-bold">Checkout</h1>
      {openSessions.length > 1 ? (
        <Field label="Ordering session" htmlFor="sessionId" error={errors.sessionId?.message}>
          <NativeSelect id="sessionId" {...register('sessionId')}>
            {openSessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} (delivery {formatKlTime(s.deliveryAt.toMillis())})
              </option>
            ))}
          </NativeSelect>
        </Field>
      ) : (
        <p className="rounded-lg bg-muted p-3 text-sm">
          {openSessions[0]!.name} · expected delivery around{' '}
          {formatKlTime(openSessions[0]!.deliveryAt.toMillis())}
        </p>
      )}
      <Field label="Full name" htmlFor="name" error={errors.name?.message}>
        <Input id="name" autoComplete="name" {...register('name')} aria-invalid={!!errors.name} />
      </Field>
      <Field
        label="Phone number"
        htmlFor="phone"
        error={errors.phone?.message}
        hint="Malaysian mobile, e.g. 012-345 6789"
      >
        <Input
          id="phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          {...register('phone')}
          aria-invalid={!!errors.phone}
        />
      </Field>
      <Field
        label="Delivery building"
        htmlFor="buildingId"
        error={errors.buildingId ? 'Please choose your building' : undefined}
      >
        <NativeSelect
          id="buildingId"
          {...register('buildingId')}
          aria-invalid={!!errors.buildingId}
        >
          <option value="">Choose building…</option>
          {buildings.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field
        label="Room or floor (optional)"
        htmlFor="roomOrFloor"
        error={errors.roomOrFloor?.message}
      >
        <Input id="roomOrFloor" {...register('roomOrFloor')} />
      </Field>
      <Field
        label="Delivery instructions (optional)"
        htmlFor="deliveryInstructions"
        error={errors.deliveryInstructions?.message}
      >
        <Textarea id="deliveryInstructions" rows={2} {...register('deliveryInstructions')} />
      </Field>
      <Field
        label="Food preparation notes (optional)"
        htmlFor="preparationNotes"
        error={errors.preparationNotes?.message}
        hint="e.g. less spicy, no onions"
      >
        <Textarea id="preparationNotes" rows={2} {...register('preparationNotes')} />
      </Field>

      <section className="space-y-1 rounded-xl border bg-card p-4 text-sm">
        <h2 className="mb-2 font-semibold">Order summary</h2>
        {cart.lines.map((l) => (
          <div key={l.item.id} className="flex justify-between gap-2">
            <span>
              {l.quantity} × {l.item.name}
            </span>
            <span className="tabular-nums">{formatMYR(l.lineTotal)}</span>
          </div>
        ))}
        <div className="flex justify-between text-muted-foreground">
          <span>Delivery fee</span>
          <span>{formatMYR(cart.deliveryFee)}</span>
        </div>
        <Separator className="my-2" />
        <div className="flex justify-between text-base font-bold">
          <span>Total</span>
          <span>{formatMYR(cart.total)}</span>
        </div>
      </section>
      <p className="text-xs text-muted-foreground">
        Your order is confirmed only after successful payment. Food is delivered to your building
        lobby; a photo will be posted in the WeChat group.
      </p>
      <Button type="submit" size="lg" className="w-full" disabled={cart.hasProblems}>
        Pay {formatMYR(cart.total)}
      </Button>
    </form>
  );
}
