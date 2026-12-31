'use client';
// Edit an item's details, and archive it or bring it back.
import { ActionResult } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { setInventoryItemActiveAction, updateInventoryItemAction } from '@/app/(staff)/modules/operations/inventory-actions';
import type { OperationsInventoryItem, OperationsSupplier } from '@/lib/operations/types';
import { Field, panel } from './parts';
import { useSaveForm } from './use-save-form';

export function ItemEdit({ item, suppliers }: { item: OperationsInventoryItem; suppliers: OperationsSupplier[] }) {
  const edit = useSaveForm(updateInventoryItemAction);
  const active = useSaveForm(setInventoryItemActiveAction);
  return (
    <section className={`mb-5 ${panel}`}>
      <form onSubmit={edit.onSubmit}>
        <h2 className="text-sm font-black text-slate-900">Edit item details</h2>
        <input type="hidden" name="inventory_item_id" value={item.id} />
        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Field label="Item name" className="md:col-span-2"><Input name="name" required maxLength={160} defaultValue={item.name} /></Field>
          <Field label="Type"><Select name="item_type" defaultValue={item.item_type || 'other'}><option value="laptop">Laptop</option><option value="phone">Phone</option><option value="accessory">Accessory</option><option value="solar">Solar</option><option value="other">Other</option></Select></Field>
          <Field label="Category"><Input name="category" defaultValue={item.category ?? ''} /></Field>
          <Field label="Brand"><Input name="brand" defaultValue={item.brand ?? ''} /></Field>
          <Field label="Model / variant"><Input name="model" defaultValue={item.model ?? ''} /></Field>
          <Field label="Condition"><Input name="condition" defaultValue={item.default_condition ?? ''} /></Field>
          <Field label="Counted in"><Input name="unit" defaultValue={item.unit} /></Field>
          <Field label="Base price"><Input name="default_unit_cost" type="number" min="0" defaultValue={item.default_unit_cost ?? ''} /></Field>
          <Field label="Reorder level" hint="Shows as Low at this number or below."><Input name="reorder_level" type="number" min="0" step="1" defaultValue={item.reorder_level} /></Field>
          <Field label="Usual supplier"><Select name="preferred_supplier_id" defaultValue={item.preferred_supplier_id ?? ''}><option value="">None</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
          <Field label="Description"><Input name="description" defaultValue={item.description ?? ''} /></Field>
        </div>
        <ActionResult state={edit.state} className="mt-3" />
        <Button type="submit" disabled={edit.pending} className="mt-4">{edit.pending ? 'Saving...' : 'Save details'}</Button>
      </form>
      <form onSubmit={active.onSubmit} className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
        <input type="hidden" name="inventory_item_id" value={item.id} />
        <input type="hidden" name="active" value={item.is_active ? '0' : '1'} />
        <p className="text-xs text-slate-500">{item.is_active ? 'No longer selling this? Archive it. It leaves the lists, and its history is kept.' : 'This item is archived. Bring it back to use it again.'}</p>
        <Button type="submit" variant="outline" disabled={active.pending}>{item.is_active ? 'Archive item' : 'Bring back'}</Button>
        <ActionResult state={active.state} className="w-full" />
      </form>
    </section>
  );
}
