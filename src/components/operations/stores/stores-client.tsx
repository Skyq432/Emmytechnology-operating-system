'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Plus, Store, Truck, Warehouse } from 'lucide-react';
import { ActionResult, Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { saveStoreAction, setStoreActiveAction } from '@/app/(staff)/modules/operations/inventory-actions';
import { Field, panel } from '@/components/operations/inventory/parts';
import { useSaveForm } from '@/components/operations/inventory/use-save-form';
import type { StoreRow } from '@/lib/operations/inventory-server';

const TYPE_LABELS: Record<string, string> = { store: 'Shop', warehouse: 'Storage only', transit: 'On the way' };

export function StoresClient({ stores, canManage }: { stores: StoreRow[]; canManage: boolean }) {
  const add = useSaveForm(saveStoreAction);
  const [adding, setAdding] = useState(false);
  const open = stores.filter((s) => s.active);
  const closed = stores.filter((s) => !s.active);

  return (
    <div className="mx-auto max-w-[1200px]">
      <div className="mb-5 flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.16em] text-emmy-primary">Where stock is kept</p>
          <h1 className="mt-1.5 text-3xl font-black tracking-[-0.035em]">Stores</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">Every place that can hold stock. A new store shows at once in Inventory, Transfers and Sales.</p>
        </div>
        {canManage ? <Button onClick={() => setAdding((value) => !value)} className="self-start"><Plus className="h-4 w-4" /> {adding ? 'Close form' : 'Add store'}</Button> : null}
      </div>
      {!canManage ? <Alert className="mb-4">View only. Administrators add, rename and close stores.</Alert> : null}
      {canManage && adding ? (
        <form key={add.saved} onSubmit={add.onSubmit} className={`mb-5 ${panel}`}>
          <StoreFields />
          <Button type="submit" disabled={add.pending} className="mt-4">{add.pending ? 'Adding...' : 'Add store'}</Button>
        </form>
      ) : null}
      <ActionResult state={add.state} className="mb-4" />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{open.map((store) => <StoreCard key={store.id} store={store} canManage={canManage} />)}</div>
      {closed.length > 0 ? (
        <>
          <h2 className="mb-3 mt-8 text-sm font-black text-slate-500">Closed</h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{closed.map((store) => <StoreCard key={store.id} store={store} canManage={canManage} />)}</div>
        </>
      ) : null}
    </div>
  );
}

function StoreFields({ store }: { store?: StoreRow }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Store name"><Input name="name" required minLength={2} maxLength={60} defaultValue={store?.name} placeholder="Bodija shop" /></Field>
      <Field label="Used as"><Select name="type" defaultValue={store?.type ?? 'store'}><option value="store">Shop</option><option value="warehouse">Storage only</option></Select></Field>
    </div>
  );
}

function StoreCard({ store, canManage }: { store: StoreRow; canManage: boolean }) {
  const edit = useSaveForm(saveStoreAction);
  const active = useSaveForm(setStoreActiveAction);
  const [editing, setEditing] = useState(false);
  const transit = store.type === 'transit';
  const Icon = transit ? Truck : store.type === 'warehouse' ? Warehouse : Store;
  return (
    <section className={`${panel} ${store.active ? '' : 'bg-slate-50'}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-blue-50 text-emmy-primary"><Icon className="h-5 w-5" /></span>
          <div className="min-w-0"><h3 className="truncate font-black text-slate-900">{store.name}</h3><p className="text-xs text-slate-500">{TYPE_LABELS[store.type] ?? store.type}</p></div>
        </div>
        <Badge variant={store.active ? 'success' : 'outline'}>{store.active ? 'Open' : 'Closed'}</Badge>
      </div>
      <p className="mt-4 text-sm text-slate-600"><strong className="text-2xl font-black tabular-nums text-slate-950">{store.on_hand}</strong> pieces of {store.items} different {store.items === 1 ? 'item' : 'items'}</p>
      {transit ? <p className="mt-3 text-xs text-slate-500">Stock moving between stores sits here until it is received. <Link href="/modules/operations/transfers" className="font-bold text-emmy-primary">See transfers</Link></p> : null}
      {canManage && !transit ? (
        <div className="mt-4 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap gap-2">
            {store.active ? <Button type="button" size="sm" variant="outline" onClick={() => setEditing((value) => !value)}>{editing ? 'Close' : 'Rename'}</Button> : null}
            <form onSubmit={active.onSubmit}>
              <input type="hidden" name="location_id" value={store.id} />
              <input type="hidden" name="active" value={store.active ? '0' : '1'} />
              <Button type="submit" size="sm" variant="outline" disabled={active.pending}>{store.active ? 'Close store' : 'Open again'}</Button>
            </form>
          </div>
          {editing && store.active ? (
            <form onSubmit={edit.onSubmit} className="mt-3">
              <input type="hidden" name="location_id" value={store.id} />
              <StoreFields store={store} />
              <Button type="submit" size="sm" disabled={edit.pending} className="mt-3">{edit.pending ? 'Saving...' : 'Save'}</Button>
            </form>
          ) : null}
          <ActionResult state={edit.state} className="mt-3" />
          <ActionResult state={active.state} className="mt-3" />
        </div>
      ) : null}
    </section>
  );
}
