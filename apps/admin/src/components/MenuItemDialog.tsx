import { useEffect } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import type { MenuCategory, MenuItem } from '@ro/shared-types';
import { formatMYR, parseRinggitToSen } from '@ro/validation';
import {
  Button,
  Dialog,
  DialogContent,
  Field,
  Input,
  Label,
  NativeSelect,
  Separator,
  Switch,
  Textarea,
} from '@ro/shared-ui';
import type { WithId } from '../hooks/useFirestore';
import { useAction } from '../hooks/useAction';
import { callAdmin } from '../services/adminApi';
import { ImageUploader } from './ImageUploader';

const formSchema = z.object({
  name: z.string().trim().min(2, 'At least 2 characters').max(80),
  description: z.string().max(500),
  priceText: z
    .string()
    .refine((v) => (parseRinggitToSen(v) ?? 0) > 0, 'Enter a price such as 10.50'),
  categoryId: z.string().min(1, 'Choose a category'),
  available: z.boolean(),
  visible: z.boolean(),
  trackInventory: z.boolean(),
  availableQuantity: z.number({ error: 'Enter a number' }).int().min(0),
  lowStockThreshold: z.number({ error: 'Enter a number' }).int().min(0).max(1000),
  maximumQuantityPerOrder: z.number({ error: 'Enter a number' }).int().min(1).max(50),
});
type FormValues = z.infer<typeof formSchema>;

const toForm = (item?: MenuItem): FormValues => ({
  name: item?.name ?? '',
  description: item?.description ?? '',
  priceText: item ? formatMYR(item.price).replace('RM', '').replace(/,/g, '') : '',
  categoryId: item?.categoryId ?? '',
  available: item?.available ?? true,
  visible: item ? item.visibility === 'visible' : true,
  trackInventory: item?.trackInventory ?? true,
  availableQuantity: item?.availableQuantity ?? 0,
  lowStockThreshold: item?.lowStockThreshold ?? 5,
  maximumQuantityPerOrder: item?.maximumQuantityPerOrder ?? 10,
});

export function MenuItemDialog({
  item,
  open,
  categories,
  onClose,
}: {
  item: WithId<MenuItem> | null;
  open: boolean;
  categories: WithId<MenuCategory>[];
  onClose: () => void;
}) {
  const { busy, run } = useAction();
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: toForm(item ?? undefined),
  });
  const { register, handleSubmit, control, reset, watch, formState } = form;
  const errors = formState.errors;
  useEffect(() => reset(toForm(item ?? undefined)), [item, open, reset]);

  const submit = handleSubmit(async (v) => {
    const fields = {
      name: v.name,
      description: v.description,
      price: parseRinggitToSen(v.priceText)!,
      categoryId: v.categoryId,
      available: v.available,
      visibility: v.visible ? ('visible' as const) : ('hidden' as const),
      trackInventory: v.trackInventory,
      lowStockThreshold: v.lowStockThreshold,
      maximumQuantityPerOrder: v.maximumQuantityPerOrder,
    };
    const ok = item
      ? await run(() => callAdmin('menu.update', { itemId: item.id, fields }), 'Menu item updated')
      : await run(
          () => callAdmin('menu.create', { ...fields, availableQuantity: v.availableQuantity }),
          'Menu item created',
        );
    if (ok) onClose();
  });

  const usable = categories.filter((c) => c.visibility !== 'archived');
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={item ? `Edit ${item.name}` : 'Add new food item'} className="max-w-2xl">
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
          <div className="sm:col-span-2">
            <Field label="Food name" htmlFor="name" error={errors.name?.message}>
              <Input id="name" {...register('name')} aria-invalid={!!errors.name} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Description" htmlFor="description" error={errors.description?.message}>
              <Textarea id="description" rows={3} {...register('description')} />
            </Field>
          </div>
          <Field label="Price (RM)" htmlFor="price" error={errors.priceText?.message}>
            <Input
              id="price"
              inputMode="decimal"
              placeholder="10.50"
              {...register('priceText')}
              aria-invalid={!!errors.priceText}
            />
          </Field>
          <Field label="Category" htmlFor="category" error={errors.categoryId?.message}>
            <NativeSelect id="category" {...register('categoryId')}>
              <option value="">Choose…</option>
              {usable.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field
            label="Max quantity per order"
            htmlFor="maxq"
            error={errors.maximumQuantityPerOrder?.message}
          >
            <Input
              id="maxq"
              type="number"
              min={1}
              max={50}
              {...register('maximumQuantityPerOrder', { valueAsNumber: true })}
            />
          </Field>
          <Field
            label="Low-stock threshold"
            htmlFor="low"
            hint="Show “Only N left!” at or below this."
            error={errors.lowStockThreshold?.message}
          >
            <Input
              id="low"
              type="number"
              min={0}
              {...register('lowStockThreshold', { valueAsNumber: true })}
            />
          </Field>
          {!item ? (
            <Field label="Initial stock" htmlFor="qty" error={errors.availableQuantity?.message}>
              <Input
                id="qty"
                type="number"
                min={0}
                disabled={!watch('trackInventory')}
                {...register('availableQuantity', { valueAsNumber: true })}
              />
            </Field>
          ) : null}
          <div className="space-y-3 sm:col-span-2">
            <Toggle control={control} name="visible" label="Shown on customer menu" />
            <Toggle
              control={control}
              name="available"
              label="Available for ordering (off = temporarily unavailable)"
            />
            <Toggle control={control} name="trackInventory" label="Track inventory" />
          </div>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </form>
        {item ? (
          <>
            <Separator />
            <ImageUploader
              label="Main photograph"
              image={item.image}
              onUploaded={(stagingPath) =>
                callAdmin('menu.setImage', { itemId: item.id, stagingPath, slot: 'main' })
              }
              onRemove={
                item.image
                  ? () => callAdmin('menu.removeImage', { itemId: item.id, path: item.image!.path })
                  : undefined
              }
            />
            <div className="space-y-2">
              <div className="text-sm font-medium">
                Additional photographs ({item.additionalImages.length}/4)
              </div>
              <div className="flex flex-wrap gap-4">
                {item.additionalImages.map((img) => (
                  <ImageUploader
                    key={img.path}
                    label=""
                    image={img}
                    onUploaded={async (stagingPath) => {
                      await callAdmin('menu.setImage', {
                        itemId: item.id,
                        stagingPath,
                        slot: 'additional',
                      });
                      await callAdmin('menu.removeImage', { itemId: item.id, path: img.path });
                    }}
                    onRemove={() =>
                      callAdmin('menu.removeImage', { itemId: item.id, path: img.path })
                    }
                  />
                ))}
                {item.additionalImages.length < 4 ? (
                  <ImageUploader
                    label=""
                    image={null}
                    onUploaded={(stagingPath) =>
                      callAdmin('menu.setImage', {
                        itemId: item.id,
                        stagingPath,
                        slot: 'additional',
                      })
                    }
                  />
                ) : null}
              </div>
            </div>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            Save the item first, then add photographs.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Toggle({
  control,
  name,
  label,
}: {
  control: ReturnType<typeof useForm<FormValues>>['control'];
  name: 'available' | 'visible' | 'trackInventory';
  label: string;
}) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <div className="flex items-center gap-3">
          <Switch id={name} checked={field.value} onCheckedChange={field.onChange} />
          <Label htmlFor={name}>{label}</Label>
        </div>
      )}
    />
  );
}
