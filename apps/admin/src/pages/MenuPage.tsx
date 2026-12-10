import { useMemo, useState } from 'react';
import { orderBy, query } from 'firebase/firestore';
import { Archive, ArchiveRestore, ArrowDown, ArrowUp, Pencil, Plus, Package } from 'lucide-react';
import type { MenuCategory, MenuItem } from '@ro/shared-types';
import { formatMYR } from '@ro/validation';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  NativeSelect,
  Skeleton,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
} from '@ro/shared-ui';
import { PageHeader } from '../components/Layout';
import { MenuItemDialog } from '../components/MenuItemDialog';
import { StockAdjustDialog } from '../components/StockAdjustDialog';
import { useLiveQuery, type WithId } from '../hooks/useFirestore';
import { useAction } from '../hooks/useAction';
import { useAuth } from '../hooks/useAuth';
import { callAdmin } from '../services/adminApi';
import { col } from '../services/collections';
import { availabilityLabel, availabilityVariant } from '../utils/labels';

type Sort = 'display' | 'price_asc' | 'price_desc' | 'newest';

export default function MenuPage() {
  const { can } = useAuth();
  const { busy, run } = useAction();
  const itemsQ = useMemo(() => query(col.items(), orderBy('displayOrder')), []);
  const catsQ = useMemo(() => query(col.categories(), orderBy('displayOrder')), []);
  const { data: items, loading } = useLiveQuery<MenuItem>(itemsQ);
  const { data: categories } = useLiveQuery<MenuCategory>(catsQ);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [availability, setAvailability] = useState('');
  const [stock, setStock] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [sort, setSort] = useState<Sort>('display');
  const [editing, setEditing] = useState<WithId<MenuItem> | null>(null);
  const [creating, setCreating] = useState(false);
  const [adjusting, setAdjusting] = useState<WithId<MenuItem> | null>(null);
  const [archiving, setArchiving] = useState<WithId<MenuItem> | null>(null);

  const catName = new Map(categories.map((c) => [c.id, c.name]));
  const filtered = items
    .filter((i) => (showArchived ? i.visibility === 'archived' : i.visibility !== 'archived'))
    .filter(
      (i) => !search || `${i.name} ${i.description}`.toLowerCase().includes(search.toLowerCase()),
    )
    .filter((i) => !category || i.categoryId === category)
    .filter(
      (i) =>
        !availability ||
        (availability === 'hidden'
          ? i.visibility === 'hidden'
          : i.availabilityStatus === availability),
    )
    .filter(
      (i) =>
        !stock ||
        (stock === 'tracked'
          ? i.trackInventory
          : stock === 'untracked'
            ? !i.trackInventory
            : i.trackInventory && i.availableQuantity <= i.lowStockThreshold),
    )
    .sort((a, b) =>
      sort === 'price_asc'
        ? a.price - b.price
        : sort === 'price_desc'
          ? b.price - a.price
          : sort === 'newest'
            ? (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0)
            : a.displayOrder - b.displayOrder,
    );
  const editingLive = editing ? (items.find((i) => i.id === editing.id) ?? null) : null;
  const manager = can('manager');

  const move = (idx: number, dir: -1 | 1) => {
    const ordered = items
      .filter((i) => i.visibility !== 'archived')
      .sort((a, b) => a.displayOrder - b.displayOrder);
    const id = filtered[idx]!.id;
    const pos = ordered.findIndex((i) => i.id === id);
    const target = pos + dir;
    if (target < 0 || target >= ordered.length) return;
    const ids = ordered.map((i) => i.id);
    [ids[pos], ids[target]] = [ids[target]!, ids[pos]!];
    void run(() => callAdmin('menu.reorder', { orderedIds: ids }));
  };

  return (
    <>
      <PageHeader
        title="Menu Management"
        description="Every change here updates the customer menu immediately."
        actions={
          manager ? (
            <Button onClick={() => setCreating(true)}>
              <Plus /> Add New Food Item
            </Button>
          ) : null
        }
      />
      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <Input
          placeholder="Search food…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="lg:col-span-2"
        />
        <NativeSelect
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          aria-label="Category"
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          value={availability}
          onChange={(e) => setAvailability(e.target.value)}
          aria-label="Availability"
        >
          <option value="">Any availability</option>
          <option value="available">Available</option>
          <option value="limited">Limited</option>
          <option value="out_of_stock">Sold out</option>
          <option value="unavailable">Unavailable</option>
          <option value="hidden">Hidden</option>
        </NativeSelect>
        <NativeSelect value={stock} onChange={(e) => setStock(e.target.value)} aria-label="Stock">
          <option value="">Any stock</option>
          <option value="low">Low stock</option>
          <option value="tracked">Tracked</option>
          <option value="untracked">Not tracked</option>
        </NativeSelect>
        <NativeSelect
          value={sort}
          onChange={(e) => setSort(e.target.value as Sort)}
          aria-label="Sort"
        >
          <option value="display">Display order</option>
          <option value="price_asc">Price: low → high</option>
          <option value="price_desc">Price: high → low</option>
          <option value="newest">Newest</option>
        </NativeSelect>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
          />{' '}
          Show archived
        </label>
      </Card>
      {loading ? (
        <Skeleton className="h-60" />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No food items"
          description="Add your first item or change the filters."
        />
      ) : (
        <Card>
          <Table>
            <THead>
              <TR>
                <TH>Food</TH>
                <TH className="text-right">Price</TH>
                <TH className="text-right">Stock</TH>
                <TH>Status</TH>
                <TH className="text-right">Action</TH>
              </TR>
            </THead>
            <TBody>
              {filtered.map((i, idx) => (
                <TR key={i.id}>
                  <TD>
                    <div className="flex items-center gap-3">
                      <div className="size-12 shrink-0 overflow-hidden rounded-md bg-muted">
                        {i.image ? (
                          <img
                            src={i.image.thumbnailUrl}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : null}
                      </div>
                      <div>
                        <div className="font-medium">{i.name}</div>
                        <div className="text-xs text-muted-foreground">
                          {catName.get(i.categoryId) ?? '—'}
                        </div>
                      </div>
                    </div>
                  </TD>
                  <TD className="text-right tabular-nums">{formatMYR(i.price)}</TD>
                  <TD className="text-right tabular-nums">
                    {i.trackInventory ? (
                      <>
                        {i.availableQuantity}
                        {i.reservedQuantity ? (
                          <div className="text-xs text-muted-foreground">
                            {i.reservedQuantity} reserved
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <span className="text-muted-foreground">∞</span>
                    )}
                  </TD>
                  <TD>
                    <div className="flex flex-wrap gap-1">
                      <Badge variant={availabilityVariant[i.availabilityStatus]}>
                        {availabilityLabel[i.availabilityStatus]}
                      </Badge>
                      {i.visibility !== 'visible' ? (
                        <Badge variant="muted">{i.visibility}</Badge>
                      ) : null}
                    </div>
                  </TD>
                  <TD>
                    <div className="flex justify-end gap-1">
                      {sort === 'display' && manager && !showArchived ? (
                        <>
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
                            disabled={busy || idx === filtered.length - 1}
                            onClick={() => move(idx, 1)}
                          >
                            <ArrowDown />
                          </Button>
                        </>
                      ) : null}
                      <Button size="sm" variant="outline" onClick={() => setAdjusting(i)}>
                        <Package /> Stock
                      </Button>
                      {manager ? (
                        i.visibility === 'archived' ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              run(
                                () => callAdmin('menu.restore', { itemId: i.id }),
                                'Restored (hidden). Make it visible from Edit.',
                              )
                            }
                          >
                            <ArchiveRestore /> Restore
                          </Button>
                        ) : (
                          <>
                            <Button size="sm" onClick={() => setEditing(i)}>
                              <Pencil /> Edit
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              aria-label="Archive"
                              onClick={() => setArchiving(i)}
                            >
                              <Archive />
                            </Button>
                          </>
                        )
                      ) : null}
                    </div>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
      <MenuItemDialog
        open={creating || !!editingLive}
        item={editingLive}
        categories={categories}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
      />
      <StockAdjustDialog item={adjusting} onClose={() => setAdjusting(null)} />
      <ConfirmDialog
        open={!!archiving}
        onOpenChange={(o) => !o && setArchiving(null)}
        title={`Archive ${archiving?.name ?? ''}?`}
        description="Archived items disappear from the customer menu. Historical orders are unaffected and the item can be restored later."
        confirmLabel="Archive"
        destructive
        busy={busy}
        onConfirm={async () => {
          if (archiving)
            await run(() => callAdmin('menu.archive', { itemId: archiving.id }), 'Item archived');
          setArchiving(null);
        }}
      />
    </>
  );
}
