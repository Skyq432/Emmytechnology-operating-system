import { cookies } from 'next/headers';
import { requireStaffCapability } from '@/lib/auth/capability-server';
import { getReportingRange, type ReportingPreset, type ReportingRange } from '@/lib/reporting-period';
import { readAll } from './read-all';
import { countUnits, sumStock } from './stock';
import type { OperationsInventoryItem, OperationsOrder, OperationsOrderEvent, OperationsOverview } from './types';

const COOKIE_KEY = 'emmytech-reporting-period-v1';

type StoredPeriod = { preset: ReportingPreset; startDate?: string; endDate?: string };

export async function getOperationsReportingRange(): Promise<ReportingRange> {
  const store = await cookies();
  const raw = store.get(COOKIE_KEY)?.value;
  if (!raw) return getReportingRange('this_month');
  try {
    const parsed = JSON.parse(decodeURIComponent(raw)) as StoredPeriod;
    return getReportingRange(parsed.preset || 'this_month', parsed.startDate, parsed.endDate);
  } catch {
    return getReportingRange('this_month');
  }
}

export async function getOperationsOrdersForRange(range: ReportingRange): Promise<OperationsOrder[]> {
  const { supabase } = await requireStaffCapability('operations.read');
  const { data, error } = await supabase
    .from('ops_orders')
    .select('*, items:ops_order_items(*)')
    .neq('deletion_status', 'deleted')
    .gte('created_at', range.startIso)
    .lt('created_at', range.endExclusiveIso)
    .order('updated_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data || []) as OperationsOrder[];
}

export async function getOperationsOverviewForRange(range: ReportingRange): Promise<OperationsOverview> {
  const { supabase } = await requireStaffCapability('operations.read');
  const [open, urgent, dispatch, inventory, links, orders, events, availability, totalRepairs, collectedRepairs, uncollectedRepairs, devices] = await Promise.all([
    supabase.from('ops_orders').select('id', { count: 'exact', head: true }).not('status', 'in', '(completed,cancelled)').neq('deletion_status', 'deleted').gte('created_at', range.startIso).lt('created_at', range.endExclusiveIso),
    supabase.from('ops_orders').select('id', { count: 'exact', head: true }).eq('priority', 'urgent').not('status', 'in', '(completed,cancelled)').neq('deletion_status', 'deleted').gte('created_at', range.startIso).lt('created_at', range.endExclusiveIso),
    supabase.from('ops_orders').select('id', { count: 'exact', head: true }).in('status', ['ready_dispatch', 'dispatched']).neq('deletion_status', 'deleted').gte('created_at', range.startIso).lt('created_at', range.endExclusiveIso),
    supabase.from('ops_inventory_items').select('id,reorder_level').eq('is_active', true),
    supabase.from('ops_website_product_links').select('id', { count: 'exact', head: true }).eq('is_active', true),
    supabase.from('ops_orders').select('*').neq('deletion_status', 'deleted').gte('created_at', range.startIso).lt('created_at', range.endExclusiveIso).order('updated_at', { ascending: false }).limit(6),
    supabase.from('ops_order_events').select('*').gte('created_at', range.startIso).lt('created_at', range.endExclusiveIso).order('created_at', { ascending: false }).limit(8),
    supabase.from('ops_inventory_availability').select('inventory_item_id,available').gt('available', 0),
    supabase.from('ops_repairs').select('id', { count: 'exact', head: true }).not('status', 'eq', 'cancelled').gte('received_at', range.startIso).lt('received_at', range.endExclusiveIso),
    supabase.from('ops_repairs').select('id', { count: 'exact', head: true }).eq('status', 'collected').gte('received_at', range.startIso).lt('received_at', range.endExclusiveIso),
    supabase.from('ops_repairs').select('id', { count: 'exact', head: true }).not('status', 'in', '(collected,cancelled)').gte('received_at', range.startIso).lt('received_at', range.endExclusiveIso),
    supabase.from('ops_inventory_units').select('inventory_item_id').eq('status', 'available'),
  ]);
  const errors = [open.error, urgent.error, dispatch.error, inventory.error, links.error, orders.error, events.error, availability.error, totalRepairs.error, collectedRepairs.error, uncollectedRepairs.error, devices.error].filter(Boolean);
  if (errors.length) throw new Error(errors[0]!.message);
  const left = new Map<string, number>();
  for (const row of availability.data || []) left.set(row.inventory_item_id, (left.get(row.inventory_item_id) || 0) + Number(row.available || 0));
  for (const row of devices.data || []) left.set(row.inventory_item_id, (left.get(row.inventory_item_id) || 0) + 1);
  const items = inventory.data || [];
  return {
    openOrders: open.count ?? 0,
    urgentOrders: urgent.count ?? 0,
    awaitingDispatch: dispatch.count ?? 0,
    inventoryItems: items.length,
    lowStockItems: items.filter((item) => (left.get(item.id) || 0) <= Number(item.reorder_level || 0)).length,
    websiteLinks: links.count ?? 0,
    totalRepairs: totalRepairs.count ?? 0,
    collectedRepairs: collectedRepairs.count ?? 0,
    uncollectedRepairs: uncollectedRepairs.count ?? 0,
    recentOrders: (orders.data || []) as OperationsOrder[],
    recentEvents: (events.data || []) as OperationsOrderEvent[],
  };
}

/** Stock as it stood at the end of the range. Archived items are left out unless asked for. */
export async function getOperationsInventoryForRange(range: ReportingRange, options: { includeArchived?: boolean } = {}): Promise<OperationsInventoryItem[]> {
  const { supabase } = await requireStaffCapability('operations.read');
  const [itemsResult, locationsResult, movements, reservations, units] = await Promise.all([
    options.includeArchived
      ? supabase.from('ops_inventory_items').select('*').order('name')
      : supabase.from('ops_inventory_items').select('*').eq('is_active', true).order('name'),
    supabase.from('ops_locations').select('id,code,name').eq('is_active', true).order('name'),
    readAll((from, to) => supabase.from('ops_stock_movements').select('id,inventory_item_id,location_id,quantity_delta').lt('created_at', range.endExclusiveIso).order('id').range(from, to)),
    readAll((from, to) => supabase.from('ops_inventory_reservations').select('id,inventory_item_id,location_id,quantity,status,released_at,fulfilled_at').lt('created_at', range.endExclusiveIso).order('id').range(from, to)),
    readAll((from, to) => supabase.from('ops_inventory_units').select('id,inventory_item_id,current_location_id,status').lt('created_at', range.endExclusiveIso).order('id').range(from, to)),
  ]);
  const errors = [itemsResult.error, locationsResult.error].filter(Boolean);
  if (errors.length) throw new Error(errors[0]!.message);
  const locations = locationsResult.data || [];
  const stock = new Map<string, number>();
  for (const row of movements) {
    const key = `${row.inventory_item_id}:${row.location_id}`;
    stock.set(key, (stock.get(key) || 0) + Number(row.quantity_delta || 0));
  }
  const reserved = new Map<string, number>();
  for (const row of reservations) {
    const endedBeforeRangeEnd =
      (row.released_at && row.released_at < range.endExclusiveIso) ||
      (row.fulfilled_at && row.fulfilled_at < range.endExclusiveIso);
    if (endedBeforeRangeEnd) continue;
    if (row.status === 'cancelled' && !row.released_at) continue;
    const key = `${row.inventory_item_id}:${row.location_id}`;
    reserved.set(key, (reserved.get(key) || 0) + Number(row.quantity || 0));
  }
  const devices = countUnits(units);
  return ((itemsResult.data || []) as OperationsInventoryItem[]).map((item) => {
    const location_balances = locations.map((location) => {
      const key = `${item.id}:${location.id}`;
      const place = { location_id: location.id, location_code: location.code, location_name: location.name };
      if (item.serial_tracking) return { ...place, ...(devices.get(key) ?? { on_hand: 0, reserved: 0, available: 0 }) };
      const on_hand = stock.get(key) || 0;
      const reservedQty = reserved.get(key) || 0;
      return { ...place, on_hand, reserved: reservedQty, available: Math.max(0, on_hand - reservedQty) };
    });
    return { ...item, location_balances, ...sumStock(location_balances) };
  });
}
