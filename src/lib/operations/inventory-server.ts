import { requireStaffCapability } from '@/lib/auth/capability-server';
import type { ReportingRange } from '@/lib/reporting-period';
import type { OrderItemType } from './sales-model';
import { countUnits, type StockBalance } from './stock';
import { readAll } from './read-all';

async function requireInventoryAccess() {
  return requireStaffCapability('operations.inventory.read');
}

export async function createInventoryItemWithOpeningStock(input: {
  name: string;
  description?: string | null;
  category?: string | null;
  unit?: string;
  serialTracking?: boolean;
  reorderLevel?: number;
  itemType: OrderItemType;
  brand?: string | null;
  model?: string | null;
  condition?: string | null;
  defaultUnitCost?: number | null;
  defaultSellingPrice?: number | null;
  preferredSupplierId?: string | null;
  specs?: Record<string, unknown>;
  openingLocationId?: string | null;
  openingQuantity?: number;
}) {
  const { supabase } = await requireInventoryAccess();
  const { data, error } = await supabase.rpc('ops_create_inventory_item', {
    p_name: input.name,
    p_description: input.description || null,
    p_category: input.category || null,
    p_unit: input.unit || 'item',
    p_serial_tracking: Boolean(input.serialTracking),
    p_reorder_level: Math.max(0, Number(input.reorderLevel || 0)),
    p_item_type: input.itemType,
    p_brand: input.brand || null,
    p_model: input.model || null,
    p_default_condition: input.condition || null,
    p_default_unit_cost: input.defaultUnitCost == null ? null : Math.max(0, Number(input.defaultUnitCost)),
    p_default_selling_price: input.defaultSellingPrice == null ? null : Math.max(0, Number(input.defaultSellingPrice)),
    p_preferred_supplier_id: input.preferredSupplierId || null,
    p_specs: input.specs || {},
    p_opening_location_id: input.openingLocationId || null,
    p_opening_quantity: Math.max(0, Number(input.openingQuantity || 0)),
  });
  return error ? { success: false as const, message: error.message } : { success: true as const, message: `Inventory item created: ${data.sku}`, data };
}

type Result = { success: boolean; message: string };

async function change(fn: string, args: Record<string, unknown>, done: string | ((data: unknown) => string)): Promise<Result> {
  // The database checks who may do each of these; this only confirms a signed-in inventory user.
  const { supabase } = await requireInventoryAccess();
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { success: false, message: error.message };
  return { success: true, message: typeof done === 'string' ? done : done(data) };
}

const whole = (value: number) => Math.trunc(Number.isFinite(value) ? value : 0);

/** New stock. With a supplier, Finance is told so the bill (or the payment) gets recorded. */
export function receiveStock(input: {
  inventoryItemId: string; locationId: string; quantity: number; unitCost: number | null; supplierId: string | null; note: string; payment: string | null;
}) {
  return change('ops_receive_supplier_stock', {
    p_inventory_item_id: input.inventoryItemId, p_location_id: input.locationId, p_quantity: whole(input.quantity), p_unit_cost: input.unitCost,
    p_supplier_id: input.supplierId, p_note: input.note || null, p_payment: input.supplierId ? input.payment : null,
  }, (data) => ((data as { waiting?: boolean } | null)?.waiting ? 'Stock added. Finance has it in Payables, waiting for the real price.' : 'Stock added'));
}

export function adjustStock(input: { inventoryItemId: string; locationId: string; kind: string; quantity: number; reason: string }) {
  return change('ops_adjust_inventory_stock', {
    p_inventory_item_id: input.inventoryItemId, p_location_id: input.locationId, p_kind: input.kind, p_quantity: whole(input.quantity), p_reason: input.reason,
  }, (data) => `Saved. There are now ${(data as { on_hand: number }).on_hand} in this store.`);
}

export function updateInventoryItem(input: {
  inventoryItemId: string; name: string; itemType: string; brand: string; model: string; category: string; condition: string; unit: string;
  reorderLevel: number; unitCost: number | null; supplierId: string | null; description: string;
}) {
  return change('ops_update_inventory_item', {
    p_inventory_item_id: input.inventoryItemId, p_name: input.name, p_item_type: input.itemType, p_brand: input.brand, p_model: input.model,
    p_category: input.category, p_condition: input.condition, p_unit: input.unit, p_reorder_level: whole(input.reorderLevel), p_unit_cost: input.unitCost,
    p_supplier_id: input.supplierId, p_description: input.description,
  }, 'Item saved');
}

export function setInventoryItemActive(inventoryItemId: string, active: boolean) {
  return change('ops_set_inventory_item_active', { p_inventory_item_id: inventoryItemId, p_active: active }, active ? 'Item is back in use' : 'Item archived. Its history is kept.');
}

export function updateInventoryUnit(input: { unitId: string; status: string; locationId: string; condition: string; note: string }) {
  return change('ops_update_inventory_unit', { p_unit_id: input.unitId, p_status: input.status, p_location_id: input.locationId, p_condition: input.condition, p_note: input.note }, 'Device saved');
}

export function saveStore(input: { locationId: string | null; name: string; type: string }) {
  return change('ops_save_location', { p_location_id: input.locationId, p_name: input.name, p_type: input.type }, input.locationId ? 'Store saved' : 'Store added. It now shows in Inventory, Transfers and Sales.');
}

export function setStoreActive(locationId: string, active: boolean) {
  return change('ops_set_location_active', { p_location_id: locationId, p_active: active }, active ? 'Store is open again' : 'Store closed. Its history is kept.');
}

export function settleSoldItem(input: { orderItemId: string; inventoryItemId: string | null; locationId: string | null }) {
  return change('ops_settle_sold_item', { p_order_item_id: input.orderItemId, p_inventory_item_id: input.inventoryItemId, p_location_id: input.locationId },
    input.inventoryItemId ? 'Taken off stock' : 'Marked as not from stock');
}

export interface StockHistory {
  total: number;
  rows: Array<{ id: string; at: string; type: string; change: number; location: string | null; balance: number; note: string | null; by: string | null; order_id: string | null; order_code: string | null }>;
}

/** What each store holds right now, and everything that ever changed it. */
export async function getItemStock(item: { id: string; serial_tracking: boolean }): Promise<{ balances: StockBalance[]; history: StockHistory }> {
  const { supabase } = await requireInventoryAccess();
  const [locations, availability, units, history] = await Promise.all([
    supabase.from('ops_locations').select('id,code,name').eq('is_active', true).order('name'),
    supabase.from('ops_inventory_availability').select('location_id,on_hand,reserved,available').eq('inventory_item_id', item.id),
    item.serial_tracking
      ? readAll((from, to) => supabase.from('ops_inventory_units').select('id,inventory_item_id,current_location_id,status').eq('inventory_item_id', item.id).order('id').range(from, to))
      : Promise.resolve([]),
    supabase.rpc('ops_inventory_item_history', { p_inventory_item_id: item.id, p_limit: 100 }),
  ]);
  const error = locations.error || availability.error || history.error;
  if (error) throw new Error(error.message);
  const devices = countUnits(units);
  const counted = new Map((availability.data || []).map((row) => [row.location_id, { on_hand: Number(row.on_hand || 0), reserved: Number(row.reserved || 0), available: Number(row.available || 0) }]));
  return {
    balances: (locations.data || []).map((place) => ({
      location_id: place.id, location_code: place.code, location_name: place.name,
      ...((item.serial_tracking ? devices.get(`${item.id}:${place.id}`) : counted.get(place.id)) ?? { on_hand: 0, reserved: 0, available: 0 }),
    })),
    history: history.data as StockHistory,
  };
}

export interface SoldNotFromStock {
  order_item_id: string; order_id: string; order_code: string; sold_at: string; item_name: string; quantity: number;
  branch_id: string | null; branch: string | null; suggested_item_id: string | null;
}

/** Sales typed by hand, so nothing came off the shelf count. The database sends the latest 200. */
export async function getSalesNotFromStock(range: ReportingRange): Promise<SoldNotFromStock[]> {
  const { supabase } = await requireInventoryAccess();
  const { data, error } = await supabase.rpc('ops_sales_not_from_stock', { p_from: range.startIso, p_to: range.endExclusiveIso });
  if (error) throw new Error(error.message);
  return (data || []) as SoldNotFromStock[];
}

export interface StoreRow { id: string; code: string; name: string; type: string; active: boolean; on_hand: number; items: number }

export async function getStores(): Promise<StoreRow[]> {
  const { supabase } = await requireInventoryAccess();
  const [places, stock, units] = await Promise.all([
    supabase.from('ops_locations').select('id,code,name,location_type,is_active').order('name'),
    readAll((from, to) => supabase.from('ops_inventory_availability').select('inventory_item_id,location_id,on_hand').neq('on_hand', 0).order('inventory_item_id').order('location_id').range(from, to)),
    readAll((from, to) => supabase.from('ops_inventory_units').select('id,inventory_item_id,current_location_id,status').order('id').range(from, to)),
  ]);
  if (places.error) throw new Error(places.error.message);
  const devices = countUnits(units);
  return (places.data || []).map((place) => {
    const quantities = stock.filter((row) => row.location_id === place.id).map((row) => Number(row.on_hand));
    const tracked = [...devices].filter(([key]) => key.endsWith(`:${place.id}`)).map(([, count]) => count.on_hand);
    const all = [...quantities, ...tracked];
    return { id: place.id, code: place.code, name: place.name, type: place.location_type, active: place.is_active, on_hand: all.reduce((sum, n) => sum + n, 0), items: all.length };
  });
}
