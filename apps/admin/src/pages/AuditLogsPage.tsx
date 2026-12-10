import { useCallback, useEffect, useState } from 'react';
import {
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  where,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import type { AuditLog } from '@ro/shared-types';
import { formatKlDateTime } from '@ro/validation';
import {
  Button,
  Card,
  EmptyState,
  Input,
  Spinner,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
} from '@ro/shared-ui';
import { PageHeader } from '../components/Layout';
import { col } from '../services/collections';
import { humanize } from '../utils/labels';

const PAGE = 50;

export default function AuditLogsPage() {
  const [action, setAction] = useState('');
  const [rows, setRows] = useState<(AuditLog & { id: string })[]>([]);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = useCallback(
    async (reset: boolean) => {
      setLoading(true);
      try {
        const parts = [
          ...(action ? [where('action', '==', action.trim())] : []),
          orderBy('timestamp', 'desc'),
          ...(!reset && cursor ? [startAfter(cursor)] : []),
          limit(PAGE),
        ];
        const snap = await getDocs(query(col.auditLogs(), ...parts));
        const next = snap.docs.map((d) => ({ ...(d.data() as AuditLog), id: d.id }));
        setRows((prev) => (reset ? next : [...prev, ...next]));
        setCursor(snap.docs.at(-1) ?? null);
        setDone(snap.size < PAGE);
      } finally {
        setLoading(false);
      }
    },
    [action, cursor],
  );

  useEffect(() => {
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action]);

  return (
    <>
      <PageHeader
        title="Audit Logs"
        description="Immutable record of administrator actions (read-only)."
      />
      <Card className="mb-4 p-4">
        <Input
          placeholder="Filter by exact action, e.g. menu.price_changed"
          defaultValue={action}
          onBlur={(e) => setAction(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && setAction((e.target as HTMLInputElement).value)}
        />
      </Card>
      {rows.length === 0 && !loading ? (
        <EmptyState title="No audit entries" />
      ) : (
        <Card>
          <Table>
            <THead>
              <TR>
                <TH>Time</TH>
                <TH>Administrator</TH>
                <TH>Action</TH>
                <TH>Target</TH>
                <TH>Change</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.id}>
                  <TD className="whitespace-nowrap text-xs">
                    {r.timestamp ? formatKlDateTime(r.timestamp.toMillis()) : '…'}
                  </TD>
                  <TD className="text-xs">{r.administratorEmail || r.administratorId}</TD>
                  <TD className="text-sm">{humanize(r.action)}</TD>
                  <TD className="font-mono text-xs">
                    {r.targetCollection}/{r.targetDocumentId}
                  </TD>
                  <TD className="max-w-96 font-mono text-xs break-all">
                    {r.previousValues ? (
                      <div className="text-muted-foreground">
                        − {JSON.stringify(r.previousValues)}
                      </div>
                    ) : null}
                    {r.newValues ? <div>+ {JSON.stringify(r.newValues)}</div> : null}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
      <div className="mt-4 flex justify-center">
        {loading ? (
          <Spinner />
        ) : !done ? (
          <Button variant="outline" onClick={() => load(false)}>
            Load more
          </Button>
        ) : null}
      </div>
    </>
  );
}
