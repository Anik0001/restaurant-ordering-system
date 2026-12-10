import { useMemo, useState } from 'react';
import { limit, orderBy, query, where } from 'firebase/firestore';
import { Package } from 'lucide-react';
import type { InventoryLog, MenuItem } from '@ro/shared-types';
import { formatKlDateTime } from '@ro/validation';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  NativeSelect,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
} from '@ro/shared-ui';
import { PageHeader } from '../components/Layout';
import { StockAdjustDialog } from '../components/StockAdjustDialog';
import { useLiveQuery, type WithId } from '../hooks/useFirestore';
import { col } from '../services/collections';
import { availabilityLabel, availabilityVariant, humanize } from '../utils/labels';

export default function InventoryPage() {
  const itemsQ = useMemo(() => query(col.items(), orderBy('displayOrder')), []);
  const { data: allItems } = useLiveQuery<MenuItem>(itemsQ);
  const items = allItems.filter((i) => i.visibility !== 'archived');
  const [historyItem, setHistoryItem] = useState('');
  const logsQ = useMemo(
    () =>
      historyItem
        ? query(
            col.inventoryLogs(),
            where('itemId', '==', historyItem),
            orderBy('timestamp', 'desc'),
            limit(100),
          )
        : query(col.inventoryLogs(), orderBy('timestamp', 'desc'), limit(100)),
    [historyItem],
  );
  const { data: logs } = useLiveQuery<InventoryLog>(logsQ);
  const [adjusting, setAdjusting] = useState<WithId<MenuItem> | null>(null);

  return (
    <>
      <PageHeader
        title="Inventory"
        description="Available = can be bought now. Reserved = held by unpaid checkouts (released automatically if unpaid)."
      />
      <Card className="mb-6">
        <Table>
          <THead>
            <TR>
              <TH>Food</TH>
              <TH className="text-right">Available</TH>
              <TH className="text-right">Reserved</TH>
              <TH className="text-right">Sold (total)</TH>
              <TH>Status</TH>
              <TH />
            </TR>
          </THead>
          <TBody>
            {items.map((i) => (
              <TR key={i.id}>
                <TD className="font-medium">{i.name}</TD>
                <TD className="text-right tabular-nums">
                  {i.trackInventory ? i.availableQuantity : 'Not tracked'}
                </TD>
                <TD className="text-right tabular-nums">{i.reservedQuantity}</TD>
                <TD className="text-right tabular-nums">{i.soldQuantity}</TD>
                <TD>
                  <Badge variant={availabilityVariant[i.availabilityStatus]}>
                    {availabilityLabel[i.availabilityStatus]}
                  </Badge>
                </TD>
                <TD className="text-right">
                  <Button size="sm" variant="outline" onClick={() => setAdjusting(i)}>
                    <Package /> Adjust
                  </Button>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </Card>
      <Card>
        <CardHeader className="flex-row items-center justify-between gap-3">
          <CardTitle>Stock history</CardTitle>
          <NativeSelect
            className="max-w-60"
            value={historyItem}
            onChange={(e) => setHistoryItem(e.target.value)}
            aria-label="Filter history by item"
          >
            <option value="">All items</option>
            {allItems.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </NativeSelect>
        </CardHeader>
        <CardContent>
          <Table>
            <THead>
              <TR>
                <TH>Time</TH>
                <TH>Item</TH>
                <TH>Type</TH>
                <TH className="text-right">Change</TH>
                <TH className="text-right">Before → After</TH>
                <TH>Reason</TH>
                <TH>By</TH>
              </TR>
            </THead>
            <TBody>
              {logs.map((l) => (
                <TR key={l.id}>
                  <TD className="whitespace-nowrap text-xs">
                    {l.timestamp ? formatKlDateTime(l.timestamp.toMillis()) : '…'}
                  </TD>
                  <TD>{l.itemNameSnapshot}</TD>
                  <TD>{humanize(l.adjustmentType)}</TD>
                  <TD
                    className={`text-right tabular-nums ${l.adjustmentAmount < 0 ? 'text-destructive' : 'text-success'}`}
                  >
                    {l.adjustmentAmount > 0 ? '+' : ''}
                    {l.adjustmentAmount}
                  </TD>
                  <TD className="text-right tabular-nums">
                    {l.previousQuantity} → {l.newQuantity}
                  </TD>
                  <TD className="text-xs">{l.adjustmentReason}</TD>
                  <TD className="text-xs">
                    {l.administratorId
                      ? l.administratorId.slice(0, 8)
                      : l.orderId
                        ? 'Checkout'
                        : 'System'}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>
      <StockAdjustDialog item={adjusting} onClose={() => setAdjusting(null)} />
    </>
  );
}
