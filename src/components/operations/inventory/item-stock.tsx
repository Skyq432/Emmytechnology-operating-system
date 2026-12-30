'use client';
// Stock by store for one item: correct a count, take out damaged or lost pieces, add new stock.
import { useState } from 'react';
import { ActionResult } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { Select } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { addInventoryStockAction, adjustInventoryStockAction } from '@/app/(staff)/modules/operations/inventory-actions';
import { sumStock, type StockBalance } from '@/lib/operations/stock';
import type { OperationsInventoryItem, OperationsLocation, OperationsSupplier } from '@/lib/operations/types';
import { Field, LevelBadge, panel } from './parts';
import { useSaveForm } from './use-save-form';

const KINDS = [
  { value: 'count', label: 'Count is wrong' }, { value: 'damaged', label: 'Damaged' }, { value: 'lost', label: 'Lost' }, { value: 'used', label: 'Used in the shop' },
] as const;
type Kind = (typeof KINDS)[number]['value'];

export function StockByStore({ item, balances, canManage }: { item: OperationsInventoryItem; balances: StockBalance[]; canManage: boolean }) {
  const form = useSaveForm(adjustInventoryStockAction);
  const [picked, setPicked] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>('count');
  const total = sumStock(balances);
  const store = balances.find((row) => row.location_id === picked);
  const canCorrect = canManage && !item.serial_tracking && item.is_active;

  return (
    <section className={`mb-5 ${panel}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-black text-slate-900">Stock in each store</h2>
        <LevelBadge available={total.available} reorderLevel={item.reorder_level} />
      </div>
      <Table>
        <TableHeader><TableRow><TableHead>Store</TableHead><TableHead className="text-right">On hand</TableHead><TableHead className="text-right">Kept for orders</TableHead><TableHead className="text-right">Can sell now</TableHead>{canCorrect ? <TableHead /> : null}</TableRow></TableHeader>
        <TableBody>
          {balances.map((row) => (
            <TableRow key={row.location_id} className={row.location_id === picked ? 'bg-blue-50/60' : undefined}>
              <TableCell className="font-bold">{row.location_name}</TableCell>
              <TableCell className="text-right font-black tabular-nums">{row.on_hand}</TableCell>
              <TableCell className="text-right tabular-nums text-amber-700">{row.reserved}</TableCell>
              <TableCell className="text-right font-black tabular-nums text-emmy-primary">{row.available}</TableCell>
              {canCorrect ? <TableCell className="text-right">{row.location_code === 'TRANSIT' ? null : <button type="button" aria-label={`Correct stock in ${row.location_name}`} onClick={() => setPicked(row.location_id === picked ? null : row.location_id)} className="text-xs font-black text-emmy-primary hover:underline">{row.location_id === picked ? 'Close' : 'Correct'}</button>}</TableCell> : null}
            </TableRow>
          ))}
          <TableRow className="bg-slate-50 font-black"><TableCell>All stores</TableCell><TableCell className="text-right tabular-nums">{total.on_hand}</TableCell><TableCell className="text-right tabular-nums">{total.reserved}</TableCell><TableCell className="text-right tabular-nums">{total.available}</TableCell>{canCorrect ? <TableCell /> : null}</TableRow>
        </TableBody>
      </Table>
      {store ? (
        <form key={`${store.location_id}-${form.saved}`} onSubmit={form.onSubmit} className="mt-4 rounded-xl border border-blue-100 bg-blue-50/50 p-4">
          <input type="hidden" name="inventory_item_id" value={item.id} />
          <input type="hidden" name="location_id" value={store.location_id} />
          <input type="hidden" name="kind" value={kind} />
          <p className="text-sm font-black text-slate-900">Correct {store.location_name}: {store.on_hand} on hand now</p>
          <SegmentedControl className="mt-3 max-w-full flex-wrap" size="sm" value={kind} onChange={setKind} options={[...KINDS]} />
          <div className="mt-3 grid gap-3 sm:grid-cols-[12rem_1fr_auto] sm:items-end">
            <Field label={kind === 'count' ? 'How many are really there?' : 'How many to take out?'}><Input name="quantity" type="number" min={kind === 'count' ? 0 : 1} step="1" required /></Field>
            <Field label="Reason"><Input name="reason" required maxLength={300} placeholder={kind === 'count' ? 'Counted the shelf today' : 'What happened?'} /></Field>
            <Button type="submit" disabled={form.pending}>{form.pending ? 'Saving...' : 'Save'}</Button>
          </div>
        </form>
      ) : null}
      <ActionResult state={form.state} className="mt-3" />
    </section>
  );
}

export function AddStock({ item, locations, suppliers }: { item: OperationsInventoryItem; locations: OperationsLocation[]; suppliers: OperationsSupplier[] }) {
  const form = useSaveForm(addInventoryStockAction);
  return (
    <section className={`mb-5 ${panel}`}>
      <h2 className="text-sm font-black text-slate-900">Add new stock</h2>
      <form key={form.saved} onSubmit={form.onSubmit}><AddStockFields item={item} locations={locations} suppliers={suppliers} pending={form.pending} /></form>
      <ActionResult state={form.state} className="mt-3" />
    </section>
  );
}

function AddStockFields({ item, locations, suppliers, pending }: { item: OperationsInventoryItem; locations: OperationsLocation[]; suppliers: OperationsSupplier[]; pending: boolean }) {
  const [supplier, setSupplier] = useState('');
  return (
    <>
      <input type="hidden" name="inventory_item_id" value={item.id} />
      <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Field label="Store"><Select name="location_id" required defaultValue=""><option value="">Choose store</option>{locations.filter((l) => l.code !== 'TRANSIT').map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
        <Field label="Quantity"><Input name="quantity" type="number" min="1" step="1" required /></Field>
        <Field label="Base price of each"><Input name="unit_cost" type="number" min="0" defaultValue={item.default_unit_cost ?? ''} /></Field>
        <Field label="Supplier"><Select name="supplier_id" value={supplier} onChange={(e) => setSupplier(e.target.value)}><option value="">Not from a supplier</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        {supplier ? (
          <fieldset className="rounded-xl border border-amber-200 bg-amber-50 p-3 md:col-span-2 xl:col-span-4">
            <legend className="px-1 text-xs font-black text-amber-900">Has the supplier been paid?</legend>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-semibold text-slate-800">
              <label className="flex items-center gap-2"><input type="radio" name="payment" value="owing" required className="h-4 w-4" /> No, we owe them</label>
              <label className="flex items-center gap-2"><input type="radio" name="payment" value="paid" required className="h-4 w-4" /> Yes, already paid</label>
            </div>
            <p className="mt-2 text-xs text-amber-900">Finance will see this in Payables, and the Supreme Administrator adds the real price there.</p>
          </fieldset>
        ) : null}
        <Field label="Note" className="md:col-span-2 xl:col-span-4"><Input name="note" placeholder="Optional" maxLength={300} /></Field>
      </div>
      <Button type="submit" disabled={pending} className="mt-4">{pending ? 'Adding stock...' : 'Add stock'}</Button>
    </>
  );
}
