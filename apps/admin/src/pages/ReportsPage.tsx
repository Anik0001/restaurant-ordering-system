import { useMemo, useState } from 'react';
import { orderBy, query, where } from 'firebase/firestore';
import { Download } from 'lucide-react';
import type { SalesSummary } from '@ro/shared-types';
import { formatMYR, klDateKey } from '@ro/validation';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Table,
} from '@ro/shared-ui';
import { PageHeader } from '../components/Layout';
import { useLiveQuery } from '../hooks/useFirestore';
import { col } from '../services/collections';

export default function ReportsPage() {
  const today = klDateKey(Date.now());
  const [from, setFrom] = useState(klDateKey(Date.now() - 6 * 86_400_000));
  const [to, setTo] = useState(today);
  const q = useMemo(
    () =>
      query(
        col.salesSummaries(),
        where('date', '>=', from),
        where('date', '<=', to),
        orderBy('date', 'desc'),
      ),
    [from, to],
  );
  const { data: days } = useLiveQuery<SalesSummary>(q);

  const totals = days.reduce(
    (t, d) => ({
      orders: t.orders + (d.orderCount ?? 0),
      gross: t.gross + (d.grossSales ?? 0),
      refunds: t.refunds + (d.refundedAmount ?? 0),
    }),
    { orders: 0, gross: 0, refunds: 0 },
  );
  const items = new Map<string, { name: string; quantity: number; revenue: number }>();
  for (const d of days) {
    for (const [id, v] of Object.entries(d.itemsSold ?? {})) {
      const cur = items.get(id) ?? { name: v.name, quantity: 0, revenue: 0 };
      items.set(id, {
        name: v.name,
        quantity: cur.quantity + v.quantity,
        revenue: cur.revenue + v.revenue,
      });
    }
  }
  const top = [...items.values()].sort((a, b) => b.quantity - a.quantity);

  const exportCsv = () => {
    const rows = [['date', 'paid_orders', 'gross_sales_rm', 'refunds_rm', 'net_rm']];
    for (const d of [...days].reverse()) {
      const net = (d.grossSales ?? 0) - (d.refundedAmount ?? 0);
      rows.push([
        d.date,
        String(d.orderCount ?? 0),
        formatMYR(d.grossSales ?? 0).slice(2),
        formatMYR(d.refundedAmount ?? 0).slice(2),
        formatMYR(net).slice(2),
      ]);
    }
    const blob = new Blob([rows.map((r) => r.join(',')).join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sales_${from}_${to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <>
      <PageHeader
        title="Reports"
        description="Paid sales by day (Malaysia time)."
        actions={
          <Button variant="outline" onClick={exportCsv}>
            <Download /> Export CSV
          </Button>
        }
      />
      <Card className="mb-4 flex flex-wrap gap-3 p-4">
        <div className="space-y-1">
          <Label htmlFor="r-from">From</Label>
          <Input
            id="r-from"
            type="date"
            value={from}
            max={to}
            onChange={(e) => setFrom(e.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="r-to">To</Label>
          <Input
            id="r-to"
            type="date"
            value={to}
            min={from}
            max={today}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
      </Card>
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        {[
          ['Paid orders', String(totals.orders)],
          ['Gross sales', formatMYR(totals.gross)],
          ['Refunds', formatMYR(totals.refunds)],
          ['Net sales', formatMYR(totals.gross - totals.refunds)],
        ].map(([k, v]) => (
          <Card key={k}>
            <CardContent className="pt-4 md:pt-5">
              <div className="text-xs text-muted-foreground">{k}</div>
              <div className="text-2xl font-bold tabular-nums">{v}</div>
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>By day</CardTitle>
          </CardHeader>
          <Table>
            <THead>
              <TR>
                <TH>Date</TH>
                <TH className="text-right">Orders</TH>
                <TH className="text-right">Gross</TH>
                <TH className="text-right">Refunds</TH>
              </TR>
            </THead>
            <TBody>
              {days.map((d) => (
                <TR key={d.id}>
                  <TD>{d.date}</TD>
                  <TD className="text-right">{d.orderCount ?? 0}</TD>
                  <TD className="text-right tabular-nums">{formatMYR(d.grossSales ?? 0)}</TD>
                  <TD className="text-right tabular-nums">{formatMYR(d.refundedAmount ?? 0)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Best sellers</CardTitle>
          </CardHeader>
          <Table>
            <THead>
              <TR>
                <TH>Food</TH>
                <TH className="text-right">Sold</TH>
                <TH className="text-right">Revenue</TH>
              </TR>
            </THead>
            <TBody>
              {top.map((i) => (
                <TR key={i.name}>
                  <TD>{i.name}</TD>
                  <TD className="text-right">{i.quantity}</TD>
                  <TD className="text-right tabular-nums">{formatMYR(i.revenue)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      </div>
    </>
  );
}
