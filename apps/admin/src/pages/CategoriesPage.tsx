import { useMemo, useState } from 'react';
import { orderBy, query } from 'firebase/firestore';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  Pencil,
  Plus,
} from 'lucide-react';
import type { MenuCategory } from '@ro/shared-types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  ConfirmDialog,
  Dialog,
  DialogContent,
  EmptyState,
  Field,
  Input,
  Separator,
  Textarea,
} from '@ro/shared-ui';
import { PageHeader } from '../components/Layout';
import { ImageUploader } from '../components/ImageUploader';
import { useLiveQuery, type WithId } from '../hooks/useFirestore';
import { useAction } from '../hooks/useAction';
import { useAuth } from '../hooks/useAuth';
import { callAdmin } from '../services/adminApi';
import { col } from '../services/collections';

export default function CategoriesPage() {
  const { can } = useAuth();
  const { busy, run } = useAction();
  const q = useMemo(() => query(col.categories(), orderBy('displayOrder')), []);
  const { data: categories } = useLiveQuery<MenuCategory>(q);
  const [editing, setEditing] = useState<WithId<MenuCategory> | 'new' | null>(null);
  const [archiving, setArchiving] = useState<WithId<MenuCategory> | null>(null);
  const active = categories.filter((c) => c.visibility !== 'archived');
  const archived = categories.filter((c) => c.visibility === 'archived');
  const manager = can('manager');

  const move = (idx: number, dir: -1 | 1) => {
    const ids = active.map((c) => c.id);
    const t = idx + dir;
    if (t < 0 || t >= ids.length) return;
    [ids[idx], ids[t]] = [ids[t]!, ids[idx]!];
    void run(() => callAdmin('category.reorder', { orderedIds: ids }));
  };
  const live =
    editing && editing !== 'new' ? (categories.find((c) => c.id === editing.id) ?? null) : null;

  return (
    <>
      <PageHeader
        title="Categories"
        description="Group food on the customer menu. Categories are archived, never deleted."
        actions={
          manager ? (
            <Button onClick={() => setEditing('new')}>
              <Plus /> New category
            </Button>
          ) : null
        }
      />
      {active.length === 0 ? <EmptyState title="No categories yet" /> : null}
      <div className="grid gap-3">
        {active.map((c, idx) => (
          <Card key={c.id}>
            <CardContent className="flex flex-wrap items-center gap-3 pt-4 md:pt-5">
              <div className="size-14 overflow-hidden rounded-md bg-muted">
                {c.image ? (
                  <img src={c.image.thumbnailUrl} alt="" className="h-full w-full object-cover" />
                ) : null}
              </div>
              <div className="min-w-40 flex-1">
                <div className="font-medium">{c.name}</div>
                <div className="text-sm text-muted-foreground">{c.description}</div>
              </div>
              <Badge variant={c.visibility === 'visible' ? 'success' : 'muted'}>
                {c.visibility}
              </Badge>
              {manager ? (
                <div className="flex gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label="Move up"
                    disabled={busy || idx === 0}
                    onClick={() => move(idx, -1)}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label="Move down"
                    disabled={busy || idx === active.length - 1}
                    onClick={() => move(idx, 1)}
                  >
                    <ArrowDown />
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      run(() =>
                        callAdmin('category.update', {
                          categoryId: c.id,
                          fields: { visibility: c.visibility === 'visible' ? 'hidden' : 'visible' },
                        }),
                      )
                    }
                  >
                    {c.visibility === 'visible' ? (
                      <>
                        <EyeOff /> Hide
                      </>
                    ) : (
                      <>
                        <Eye /> Show
                      </>
                    )}
                  </Button>
                  <Button size="sm" onClick={() => setEditing(c)}>
                    <Pencil /> Edit
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label="Archive"
                    onClick={() => setArchiving(c)}
                  >
                    <Archive />
                  </Button>
                </div>
              ) : null}
            </CardContent>
          </Card>
        ))}
      </div>
      {archived.length ? (
        <>
          <h2 className="mb-2 mt-8 font-semibold">Archived</h2>
          <div className="grid gap-2">
            {archived.map((c) => (
              <Card key={c.id}>
                <CardContent className="flex items-center justify-between pt-4 md:pt-5">
                  <span>{c.name}</span>
                  {manager ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        run(
                          () => callAdmin('category.restore', { categoryId: c.id }),
                          'Category restored (hidden)',
                        )
                      }
                    >
                      <ArchiveRestore /> Restore
                    </Button>
                  ) : null}
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      ) : null}
      {editing ? <CategoryDialog category={live} onClose={() => setEditing(null)} /> : null}
      <ConfirmDialog
        open={!!archiving}
        onOpenChange={(o) => !o && setArchiving(null)}
        title={`Archive ${archiving?.name ?? ''}?`}
        description="Items in an archived category are hidden from customers. Historical orders keep the category name."
        confirmLabel="Archive"
        destructive
        busy={busy}
        onConfirm={async () => {
          if (archiving)
            await run(
              () => callAdmin('category.archive', { categoryId: archiving.id }),
              'Category archived',
            );
          setArchiving(null);
        }}
      />
    </>
  );
}

function CategoryDialog({
  category,
  onClose,
}: {
  category: WithId<MenuCategory> | null;
  onClose: () => void;
}) {
  const { busy, run } = useAction();
  const [name, setName] = useState(category?.name ?? '');
  const [description, setDescription] = useState(category?.description ?? '');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = category
      ? await run(
          () =>
            callAdmin('category.update', {
              categoryId: category.id,
              fields: { name, description },
            }),
          'Category saved',
        )
      : await run(() => callAdmin('category.create', { name, description }), 'Category created');
    if (ok) onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={category ? 'Edit category' : 'New category'}>
        <form onSubmit={submit} className="space-y-3">
          <Field label="Name" htmlFor="cat-name">
            <Input
              id="cat-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              minLength={2}
              maxLength={60}
            />
          </Field>
          <Field label="Description" htmlFor="cat-desc">
            <Textarea
              id="cat-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={300}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              Save
            </Button>
          </div>
        </form>
        {category ? (
          <>
            <Separator />
            <ImageUploader
              label="Category photograph (optional)"
              image={category.image}
              onUploaded={(stagingPath) =>
                callAdmin('category.setImage', { categoryId: category.id, stagingPath })
              }
              onRemove={
                category.image
                  ? () => callAdmin('category.removeImage', { categoryId: category.id })
                  : undefined
              }
            />
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
