'use client';
// Sales typed by hand never came off stock. Here each one is matched to the item and store
// it came from, or marked as not from stock (a service, or bought in for that customer).
import Link from 'next/link';
import { useState } from 'react';
import { ArrowLeft, CheckCircle2 } from 'lucide-react';
import { ProductPicker } from '@/components/shared/product-picker';
import { ActionResult, Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { settleSoldItemAction } from '@/app/(staff)/modules/operations/inventory-actions';
import { lagosDateTimeLabel } from '@/lib/finance/format';
import type { SoldNotFromStock } from '@/lib/operations/inventory-server';
import { stockLike } from '@/lib/operations/stock';
import { useSaveForm } from './use-save-form';

interface Item { id: string; sku: string; name: string; category: string | null; stores: Array<{ id: string; name: string; available: number }> }

export function SoldCheck({ sold, items, period }: { sold: SoldNotFromStock[]; items: Item[]; period: string }) {
  return (
    <div className="mx-auto max-w-[1200px]">
      <Link href="/modules/operations/inventory" className="mb-4 inline-flex items-center gap-2 text-sm font-bold text-slate-500 hover:text-emmy-primary"><ArrowLeft className="h-4 w-4" /> Back to inventory</Link>
      <h1 className="text-3xl font-black tracking-[-0.035em]">Sold, but still counted in stock</h1>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-500">{period}. These sales were typed by hand, so the stock count did not go down. Choose the item and the store it came from. For a service, or something bought in for that customer, press Not from stock.</p>
      <Alert variant="warning" className="mt-4">If you already counted the shelf after a sale, press Not from stock for it. Taking it off again would count it twice.</Alert>
      {sold.length >= 200 ? <Alert className="mt-3">Showing the latest 200. More appear as you finish these.</Alert> : null}
      <div className="mt-5 grid gap-3">
        {sold.map((line) => <SoldLine key={line.order_item_id} line={line} items={items} />)}
        {sold.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white py-14 text-center shadow-sm">
            <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-500" />
            <p className="mt-3 text-sm font-bold text-slate-700">Nothing to match in these dates</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function SoldLine({ line, items }: { line: SoldNotFromStock; items: Item[] }) {
  const form = useSaveForm(settleSoldItemAction);
  const [itemId, setItemId] = useState(line.suggested_item_id ?? '');
  const item = items.find((row) => row.id === itemId);
  const stores = item?.stores ?? [];
  const guesses = itemId ? [] : stockLike(items, line.item_name);
  const branch = stores.find((s) => s.id === line.branch_id);
  return (
    <form onSubmit={form.onSubmit} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <input type="hidden" name="order_item_id" value={line.order_item_id} />
      <input type="hidden" name="inventory_item_id" value={itemId} />
      <div className="grid gap-3 lg:grid-cols-[1.1fr_1.3fr_1fr_auto] lg:items-start">
        <div>
          <p className="font-black text-slate-900">{line.quantity} × {line.item_name}</p>
          <p className="mt-1 text-xs text-slate-500"><Link href={`/modules/operations/orders/${line.order_id}`} className="font-bold text-emmy-primary hover:underline">{line.order_code}</Link> · {lagosDateTimeLabel(line.sold_at)}{line.branch ? ` · ${line.branch}` : ''}</p>
        </div>
        <div>
          <ProductPicker items={items} value={itemId} onChange={setItemId} placeholder="Find the stock item..." />
          {guesses.length > 0 ? <div className="mt-2 flex flex-wrap gap-1.5">{guesses.map((guess) => <button key={guess.id} type="button" onClick={() => setItemId(guess.id)} className="rounded-md bg-blue-50 px-2 py-1 text-xs font-bold text-emmy-primary hover:bg-blue-100">{guess.name}?</button>)}</div> : null}
        </div>
        <Select key={itemId} name="location_id" aria-label="Store it came from" defaultValue={(branch ?? (stores.length === 1 ? stores[0] : undefined))?.id ?? ''} disabled={!item}>
          <option value="">{item && stores.length === 0 ? 'None in any store' : 'Store it came from'}</option>
          {stores.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.available} available</option>)}
        </Select>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" name="from_stock" value="1" disabled={form.pending || !item || stores.length === 0}>Take off stock</Button>
          <Button type="submit" name="from_stock" value="0" variant="outline" disabled={form.pending}>Not from stock</Button>
        </div>
      </div>
      {form.state.success ? null : <ActionResult state={form.state} className="mt-3" />}
    </form>
  );
}
