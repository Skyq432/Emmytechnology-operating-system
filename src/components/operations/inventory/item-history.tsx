import Link from 'next/link';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { lagosDateTimeLabel } from '@/lib/finance/format';
import type { StockHistory } from '@/lib/operations/inventory-server';
import { movementLabel } from '@/lib/operations/stock';
import { panel } from './parts';

export function ItemHistory({ history }: { history: StockHistory }) {
  return (
    <section className={`mb-5 ${panel}`}>
      <h2 className="text-sm font-black text-slate-900">Stock history</h2>
      <p className="mb-3 mt-1 text-xs text-slate-500">{history.total > history.rows.length ? `The latest ${history.rows.length} of ${history.total} changes.` : 'Every change to this item, newest first.'}</p>
      <Table>
        <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>What happened</TableHead><TableHead>Store</TableHead><TableHead className="text-right">Change</TableHead><TableHead className="text-right">Left in store</TableHead><TableHead>Note</TableHead><TableHead>By</TableHead></TableRow></TableHeader>
        <TableBody>
          {history.rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell className="whitespace-nowrap text-slate-500">{lagosDateTimeLabel(row.at)}</TableCell>
              <TableCell className="whitespace-nowrap font-bold">{movementLabel(row.type)}{row.order_id ? <Link href={`/modules/operations/orders/${row.order_id}`} className="block text-xs font-bold text-emmy-primary hover:underline">{row.order_code}</Link> : null}</TableCell>
              <TableCell>{row.location ?? '—'}</TableCell>
              <TableCell className={`text-right font-black tabular-nums ${row.change < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{row.change > 0 ? `+${row.change}` : `−${Math.abs(row.change)}`}</TableCell>
              <TableCell className="text-right font-bold tabular-nums">{row.balance}</TableCell>
              <TableCell className="text-slate-500">{row.note ?? ''}</TableCell>
              <TableCell className="whitespace-nowrap text-slate-500">{row.by ?? '—'}</TableCell>
            </TableRow>
          ))}
          {history.rows.length === 0 ? <TableRow><TableCell colSpan={7} className="text-center text-slate-400">Nothing yet.</TableCell></TableRow> : null}
        </TableBody>
      </Table>
    </section>
  );
}
