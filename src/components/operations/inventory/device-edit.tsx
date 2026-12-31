'use client';
// Change one tracked device: its status, store, condition or note.
import { ActionResult } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { updateInventoryUnitAction } from '@/app/(staff)/modules/operations/inventory-actions';
import type { OperationsInventoryUnit, OperationsLocation } from '@/lib/operations/types';
import { Field } from './parts';
import { useSaveForm } from './use-save-form';

/** Orders, transfers and repairs own the other statuses. The database refuses those too. */
export const canEditDevice = (status: string) => ['available', 'returned', 'faulty', 'retired'].includes(status);

export function DeviceEdit({ unit, locations }: { unit: OperationsInventoryUnit; locations: OperationsLocation[] }) {
  const form = useSaveForm(updateInventoryUnitAction);
  return (
    <form onSubmit={form.onSubmit} className="grid gap-3 rounded-xl border border-blue-100 bg-blue-50/50 p-4 md:grid-cols-[10rem_12rem_1fr_1fr_auto] md:items-end">
      <input type="hidden" name="unit_id" value={unit.id} />
      <Field label="Status"><Select name="status" defaultValue={unit.status}><option value="available">Available</option><option value="returned">Returned</option><option value="faulty">Faulty</option><option value="retired">Retired</option></Select></Field>
      <Field label="Store"><Select name="location_id" required defaultValue={unit.current_location_id ?? ''}><option value="">Choose store</option>{locations.filter((l) => l.code !== 'TRANSIT').map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
      <Field label="Condition"><Input name="condition" defaultValue={unit.condition ?? ''} /></Field>
      <Field label="Note"><Input name="note" defaultValue={unit.note ?? ''} /></Field>
      <Button type="submit" disabled={form.pending}>{form.pending ? 'Saving...' : 'Save'}</Button>
      <ActionResult state={form.state} className="md:col-span-5" />
    </form>
  );
}
