'use client';

import Link from 'next/link';
import { useActionState, useState } from 'react';
import { Boxes, Plus, Search } from 'lucide-react';
import { HelpTip } from '@/components/ui/help-tip';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { ActionResult, Alert } from '@/components/ui/alert';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/ui/table';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { stockLevel, sumStock } from '@/lib/operations/stock';
import { LevelBadge } from './parts';
import { createInventoryItemEnhancedAction, type InventoryActionState } from '@/app/(staff)/modules/operations/inventory-actions';
import type { OperationsInventoryItem, OperationsLocation, OperationsSupplier } from '@/lib/operations/types';
import type { OrderItemType } from '@/lib/operations/sales-model';

const initialState: InventoryActionState = { success: false, message: '' };

type LevelFilter = 'all' | 'low' | 'out' | 'in';
const TYPES: OrderItemType[] = ['laptop', 'phone', 'accessory', 'solar', 'other'];

export function InventoryClient({ items, locations, suppliers, canManage, asOf, notFromStock }: {
  items: OperationsInventoryItem[]; locations: OperationsLocation[]; suppliers: OperationsSupplier[]; canManage: boolean;
  /** Set when the chosen dates end in the past, so nobody reads old stock as today's. */
  asOf: string | null;
  /** How many sold items in the chosen dates never came off stock. */
  notFromStock: number;
}) {
  const [state, formAction, pending] = useActionState(createInventoryItemEnhancedAction, initialState);
  const [showCreate, setShowCreate] = useState(false);
  const [search, setSearch] = useState('');
  const [location, setLocation] = useState('all');
  const [type, setType] = useState<'all' | OrderItemType>('all');
  const [level, setLevel] = useState<LevelFilter>('all');
  const [archived, setArchived] = useState(false);
  const [itemType, setItemType] = useState<OrderItemType>('other');
  const [serialTracking, setSerialTracking] = useState(false);

  // Every count below is for the chosen store (or all stores together).
  const rows = items.map((item) => {
    const places = (item.location_balances || []).filter((row) => location === 'all' || row.location_id === location);
    const count = sumStock(places);
    return { item, places, count, level: stockLevel(count.available, item.reorder_level) };
  });
  const inUse = rows.filter((row) => row.item.is_active);
  const archivedCount = rows.length - inUse.length;

  const q = search.trim().toLowerCase();
  const filtered = rows.filter(({ item, level: itemLevel }) => item.is_active !== archived
      && (type === 'all' || (item.item_type || 'other') === type)
      && (level === 'all' || itemLevel === level)
      && (!q || [item.sku, item.name, item.brand, item.model, item.category, item.description].filter(Boolean).join(' ').toLowerCase().includes(q)));

  const totals = sumStock(inUse.map((row) => row.count));
  const low = inUse.filter((row) => row.level === 'low').length;
  const out = inUse.filter((row) => row.level === 'out').length;
  const pickLevel = (next: LevelFilter) => { setArchived(false); setLevel((current) => (current === next ? 'all' : next)); };
  const filtering = Boolean(search.trim()) || type !== 'all' || level !== 'all';

  return (
    <div className="mx-auto max-w-[1500px]">
      <div className="mb-5 flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div>
          <div className="flex items-center gap-2"><p className="text-xs font-black uppercase tracking-[0.16em] text-emmy-primary">Internal stock</p><HelpTip text="Inventory shows what EmmyTech physically has. Products on the website are separate unless they are linked." label="About Inventory" /></div>
          <h1 className="mt-1.5 text-3xl font-black tracking-[-0.035em]">Inventory</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">Quantity items can be received in bulk. Serialized items keep one Serial/IMEI record per device.</p>
        </div>
        {canManage ? <Button onClick={() => setShowCreate((value) => !value)} className="self-start"><Plus className="h-4 w-4" /> {showCreate ? 'Close form' : 'Add item'}</Button> : null}
      </div>

      {asOf ? <Alert variant="warning" className="mb-4">You are looking at old stock: this is how it stood at the end of {asOf}. Change the dates at the top to see today.</Alert> : null}
      {canManage && notFromStock > 0 ? (
        <Alert variant="warning" className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <span>{notFromStock >= 200 ? '200 or more' : notFromStock} sold {notFromStock === 1 ? 'item was' : 'items were'} typed by hand in these dates, so stock did not go down.</span>
          <Link href="/modules/operations/inventory/sold-check" className="rounded-lg bg-white px-3 py-1.5 text-xs font-black text-emmy-primary shadow-sm">Match them to stock</Link>
        </Alert>
      ) : null}

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <MiniStat label="On hand" value={totals.on_hand} help="The physical quantity currently recorded at the selected location." />
        <MiniStat label="Reserved" value={totals.reserved} help="Items kept aside for confirmed orders." />
        <MiniStat label="Available" value={totals.available} help="What staff can still sell now after reserved quantities are removed." />
        <MiniStat label="Low stock" value={low} help="Items at or below their reorder level, but not finished. Press to see them." active={level === 'low'} onPick={() => pickLevel('low')} />
        <MiniStat label="Out of stock" value={out} help="Items with nothing left to sell. Press to see them." active={level === 'out'} onPick={() => pickLevel('out')} />
      </div>

      {canManage && showCreate && (
        <form action={formAction} className="mb-5 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center gap-2"><h2 className="text-lg font-black text-slate-900">Add inventory item</h2><HelpTip text="Create the item once. Quantity stock can be added immediately; serialized devices are added individually after creation." label="About inventory creation" /></div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Field label="Item type"><Select name="item_type" value={itemType} onChange={(e) => setItemType(e.target.value as OrderItemType)}><option value="laptop">Laptop</option><option value="phone">Phone</option><option value="accessory">Accessory</option><option value="solar">Solar</option><option value="other">Other</option></Select></Field>
            <Field label="Item name"><Input name="name" required placeholder="HP EliteBook 840 G8" /></Field>
            <Field label="Brand"><Input name="brand" placeholder="HP / Samsung / Logitech" /></Field>
            <Field label="Model / variant"><Input name="model" placeholder="840 G8 / Galaxy A15" /></Field>
            <Field label="Category"><Input name="category" placeholder="Laptop / Phone / Charger" /></Field>
            <Field label="Condition"><Input name="condition" placeholder="Brand New / Grade A" /></Field>
            <Field label="Base price"><Input name="default_unit_cost" type="number" min="0" placeholder="0" /></Field>
            <Field label="Selling price"><Input name="default_selling_price" type="number" min="0" placeholder="0" /></Field>
            <Field label="Preferred supplier"><Select name="preferred_supplier_id" defaultValue=""><option value="">None</option>{suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</Select></Field>
            <Field label="Unit"><Input name="unit" defaultValue="item" /></Field>
            <Field label="Reorder level"><Input name="reorder_level" type="number" min="0" defaultValue="0" /></Field>
            <Field label="Description"><Input name="description" placeholder="Simple internal note" /></Field>
          </div>

          <TechnicalFields itemType={itemType} />

          <div className="mt-5 grid gap-4 rounded-xl bg-slate-50 p-4 md:grid-cols-3">
            <label className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700"><input name="serial_tracking" type="checkbox" checked={serialTracking} onChange={(e) => setSerialTracking(e.target.checked)} className="h-4 w-4" /> Track Serial / IMEI</label>
            {!serialTracking && <Field label="Opening location"><Select name="opening_location_id" defaultValue=""><option value="">Choose location</option>{locations.filter((item) => item.code !== 'TRANSIT').map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></Field>}
            {!serialTracking && <Field label="Opening quantity"><Input name="opening_quantity" type="number" min="0" defaultValue="0" /></Field>}
            {serialTracking && <div className="md:col-span-2 rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-slate-600">Create the item first, then open it and add each physical device with its Serial/IMEI, location and supplier.</div>}
          </div>

          <ActionResult state={state} className="mt-4" />
          <Button type="submit" disabled={pending} className="mt-5">{pending ? 'Creating...' : 'Create item'}</Button>
        </form>
      )}

      <div className="mb-3 flex flex-col gap-3 lg:flex-row">
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 shadow-sm"><Search className="h-4 w-4 shrink-0 text-slate-400" /><input value={search} onChange={(e) => setSearch(e.target.value)} className="w-full min-w-0 bg-transparent text-sm outline-none" placeholder="Search SKU, item, brand, model or category..." aria-label="Search inventory" /></div>
        <Select value={location} onChange={(e) => setLocation(e.target.value)} aria-label="Store" className="w-full font-bold text-slate-700 lg:w-auto lg:min-w-[170px]"><option value="all">All stores</option>{locations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</Select>
        <Select value={type} onChange={(e) => setType(e.target.value as 'all' | OrderItemType)} aria-label="Type" className="w-full font-bold capitalize text-slate-700 lg:w-auto lg:min-w-[140px]"><option value="all">All types</option>{TYPES.map((value) => <option key={value} value={value} className="capitalize">{value}</option>)}</Select>
        <Select value={level} onChange={(e) => setLevel(e.target.value as LevelFilter)} aria-label="Stock level" className="w-full font-bold text-slate-700 lg:w-auto lg:min-w-[150px]"><option value="all">Any stock level</option><option value="in">In stock</option><option value="low">Low stock</option><option value="out">Out of stock</option></Select>
      </div>
      {archivedCount > 0 || archived ? <SegmentedControl className="mb-3" size="sm" value={archived ? 'archived' : 'active'} onChange={(value) => setArchived(value === 'archived')} options={[{ value: 'active', label: `In use (${inUse.length})` }, { value: 'archived', label: `Archived (${archivedCount})` }]} /> : null}

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white py-14 text-center shadow-sm">
          <Boxes className="mx-auto h-8 w-8 text-slate-300" />
          <p className="mt-3 text-sm font-bold text-slate-700">{filtering ? 'Nothing matches these filters' : archived ? 'No archived items' : 'No inventory items yet'}</p>
          {filtering ? <button type="button" onClick={() => { setSearch(''); setType('all'); setLevel('all'); }} className="mt-2 text-xs font-black text-emmy-primary hover:underline">Clear filters</button> : null}
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow><TableHead>SKU</TableHead><TableHead>Item</TableHead><TableHead className="px-2.5">Type</TableHead><TableHead>{location === 'all' ? 'In each store' : 'Store'}</TableHead><TableHead className="px-2.5 text-right">On hand</TableHead><TableHead className="px-2.5 text-right">Reserved</TableHead><TableHead className="px-2.5 text-right">Available</TableHead><TableHead className="px-2.5">Level</TableHead><TableHead className="pl-2.5" /></TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map(({ item, places, count }) => {
              const stocked = places.filter((row) => row.on_hand !== 0 || row.reserved > 0);
              return (
                <TableRow key={item.id}>
                  <TableCell className="whitespace-nowrap font-black"><Link href={`/modules/operations/inventory/${item.id}`} className="text-emmy-primary hover:underline">{item.sku}</Link></TableCell>
                  <TableCell><div className="font-bold text-slate-800">{item.name}</div><div className="mt-1 text-xs text-slate-400">{[item.brand, item.model, item.serial_tracking ? 'Serial / IMEI' : null].filter(Boolean).join(' · ') || '—'}</div></TableCell>
                  <TableCell className="px-2.5 capitalize text-slate-600">{item.item_type || 'other'}</TableCell>
                  <TableCell>
                    {stocked.length === 0 ? <span className="text-xs text-slate-400">None</span> : (
                      <div className="flex flex-wrap gap-1.5">{stocked.map((row) => <span key={row.location_id} className="whitespace-nowrap rounded-md bg-slate-100 px-2 py-1 text-xs text-slate-600">{row.location_name} <strong className={row.on_hand < 0 ? 'text-red-700' : 'text-slate-950'}>{row.on_hand}</strong></span>)}</div>
                    )}
                  </TableCell>
                  <TableCell className="px-2.5 text-right font-black tabular-nums">{count.on_hand}</TableCell>
                  <TableCell className="px-2.5 text-right font-bold tabular-nums text-amber-700">{count.reserved}</TableCell>
                  <TableCell className="px-2.5 text-right font-black tabular-nums text-emmy-primary">{count.available}</TableCell>
                  <TableCell className="px-2.5">{item.is_active ? <LevelBadge available={count.available} reorderLevel={item.reorder_level} /> : <span className="text-xs text-slate-400">Archived</span>}</TableCell>
                  <TableCell className="pl-2.5"><Link href={`/modules/operations/inventory/${item.id}`} className="whitespace-nowrap text-xs font-black text-emmy-primary hover:underline">Open</Link></TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </div>
  );
}

function TechnicalFields({ itemType }: { itemType: OrderItemType }) {
  if (itemType === 'phone') return <div className="mt-5 grid gap-4 rounded-xl border border-slate-200 p-4 md:grid-cols-3"><Field label="IMEI number"><Input name="imei" placeholder="15-digit IMEI" /></Field><Field label="RAM"><Input name="ram" placeholder="8GB" /></Field><Field label="Storage"><Input name="storage_capacity" placeholder="256GB" /></Field><Field label="Colour"><Input name="colour" placeholder="Black" /></Field><Field label="Network"><Input name="network_type" placeholder="4G / 5G" /></Field><Field label="Accessories included"><Input name="accessories_included" placeholder="Charger, cable" /></Field></div>;
  if (itemType === 'laptop') return <div className="mt-5 grid gap-4 rounded-xl border border-slate-200 p-4 md:grid-cols-4"><Field label="Generation"><Input name="generation" placeholder="11th Gen" /></Field><Field label="Processor"><Input name="processor_type" placeholder="Core i5" /></Field><Field label="RAM"><Input name="ram" placeholder="8GB" /></Field><Field label="Storage"><Input name="storage_size" placeholder="256GB" /></Field><Field label="Storage type"><Input name="storage_type" placeholder="SSD" /></Field><Field label="Screen size"><Input name="screen_size" placeholder="14 inch" /></Field><Field label="Colour"><Input name="colour" /></Field><Field label="OS"><Input name="os_installed" placeholder="Windows 11" /></Field><CheckField name="touchscreen" label="Touchscreen" /><CheckField name="charger_included" label="Charger included" /><CheckField name="bag_included" label="Bag included" /></div>;
  if (itemType === 'accessory') return <div className="mt-5 grid gap-4 rounded-xl border border-slate-200 p-4 md:grid-cols-3"><Field label="Sub-category"><Input name="category" placeholder="Charger / Mouse / Bag" /></Field><Field label="Compatible with"><Input name="compatible_with" placeholder="Dell / HP / Universal" /></Field><Field label="Colour"><Input name="colour" /></Field></div>;
  if (itemType === 'solar') return <div className="mt-5 grid gap-4 rounded-xl border border-slate-200 p-4 md:grid-cols-2"><Field label="System capacity"><Input name="system_capacity" placeholder="5kVA / 10kWh" /></Field></div>;
  return null;
}

function CheckField({ name, label }: { name: string; label: string }) { return <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm"><input type="checkbox" name={name} /> {label}</label>; }
function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block"><span className="mb-1.5 block text-xs font-bold text-slate-600">{label}</span>{children}</label>; }
function MiniStat({ label, value, help, active = false, onPick }: { label: string; value: number; help: string; active?: boolean; onPick?: () => void }) {
  return (
    <div className={`rounded-xl border bg-white px-4 py-3 shadow-sm ${active ? 'border-emmy-primary ring-2 ring-emmy-primary/20' : 'border-slate-200'}`}>
      <div className="flex items-center gap-1.5"><span className="text-xs font-bold text-slate-500">{label}</span><span className="hidden sm:inline-flex"><HelpTip text={help} label={`About ${label}`} /></span></div>
      {onPick
        ? <button type="button" onClick={onPick} aria-pressed={active} className="mt-1 block"><span className="text-2xl font-black text-slate-950 underline decoration-slate-300 decoration-2 underline-offset-4 hover:text-emmy-primary">{value}</span></button>
        : <div className="mt-1 text-2xl font-black text-slate-950">{value}</div>}
    </div>
  );
}
