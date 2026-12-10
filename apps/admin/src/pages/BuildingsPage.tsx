import { useMemo, useState } from 'react';
import { orderBy, query } from 'firebase/firestore';
import { ArrowDown, ArrowUp, Pencil, Plus } from 'lucide-react';
import type { Building } from '@ro/shared-types';
import {
  Badge,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  EmptyState,
  Field,
  Input,
  Switch,
} from '@ro/shared-ui';
import { PageHeader } from '../components/Layout';
import { useLiveQuery, type WithId } from '../hooks/useFirestore';
import { useAction } from '../hooks/useAction';
import { useAuth } from '../hooks/useAuth';
import { callAdmin } from '../services/adminApi';
import { col } from '../services/collections';

export default function BuildingsPage() {
  const { can } = useAuth();
  const { busy, run } = useAction();
  const q = useMemo(() => query(col.buildings(), orderBy('displayOrder')), []);
  const { data: buildings } = useLiveQuery<Building>(q);
  const [editing, setEditing] = useState<WithId<Building> | 'new' | null>(null);
  const manager = can('manager');

  const move = (idx: number, dir: -1 | 1) => {
    const ids = buildings.map((b) => b.id);
    const t = idx + dir;
    if (t < 0 || t >= ids.length) return;
    [ids[idx], ids[t]] = [ids[t]!, ids[idx]!];
    void run(() => callAdmin('building.reorder', { orderedIds: ids }));
  };

  return (
    <>
      <PageHeader
        title="Buildings"
        description="Delivery destinations offered to students at checkout."
        actions={
          manager ? (
            <Button onClick={() => setEditing('new')}>
              <Plus /> Add building
            </Button>
          ) : null
        }
      />
      {buildings.length === 0 ? (
        <EmptyState title="No buildings" description="Add the buildings you deliver to." />
      ) : null}
      <div className="grid gap-2">
        {buildings.map((b, idx) => (
          <Card key={b.id}>
            <CardContent className="flex flex-wrap items-center gap-3 pt-4 md:pt-5">
              <span className="w-20 font-mono text-sm">{b.code}</span>
              <span className="flex-1 font-medium">{b.name}</span>
              <Badge variant={b.active ? 'success' : 'muted'}>
                {b.active ? 'Active' : 'Inactive'}
              </Badge>
              {manager ? (
                <div className="flex items-center gap-1">
                  <Switch
                    checked={b.active}
                    aria-label={b.active ? 'Deactivate' : 'Activate'}
                    disabled={busy}
                    onCheckedChange={(active) =>
                      run(() =>
                        callAdmin('building.update', { buildingId: b.id, fields: { active } }),
                      )
                    }
                  />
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
                    disabled={busy || idx === buildings.length - 1}
                    onClick={() => move(idx, 1)}
                  >
                    <ArrowDown />
                  </Button>
                  <Button size="sm" onClick={() => setEditing(b)}>
                    <Pencil /> Edit
                  </Button>
                </div>
              ) : null}
            </CardContent>
          </Card>
        ))}
      </div>
      {editing ? (
        <BuildingDialog
          building={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}

function BuildingDialog({
  building,
  onClose,
}: {
  building: WithId<Building> | null;
  onClose: () => void;
}) {
  const { busy, run } = useAction();
  const [name, setName] = useState(building?.name ?? '');
  const [code, setCode] = useState(building?.code ?? '');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = building
      ? await run(
          () => callAdmin('building.update', { buildingId: building.id, fields: { name, code } }),
          'Building saved',
        )
      : await run(() => callAdmin('building.create', { name, code }), 'Building added');
    if (ok) onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={building ? 'Edit building' : 'Add building'}>
        <form onSubmit={submit} className="space-y-3">
          <Field label="Name" htmlFor="b-name">
            <Input
              id="b-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={60}
            />
          </Field>
          <Field label="Code" htmlFor="b-code" hint="Short code, e.g. LY5">
            <Input
              id="b-code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              required
              maxLength={12}
              pattern="[A-Za-z0-9-]+"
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
      </DialogContent>
    </Dialog>
  );
}
