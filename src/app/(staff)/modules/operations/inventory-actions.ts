'use server';

import { revalidatePath } from 'next/cache';
import {
  adjustStock, createInventoryItemWithOpeningStock, receiveStock, saveStore, setInventoryItemActive, setStoreActive, settleSoldItem, updateInventoryItem, updateInventoryUnit,
} from '@/lib/operations/inventory-server';
import { updateInventoryCommercialPricing } from '@/lib/operations/sales-server';
import { getRelevantSpecFields, ORDER_ITEM_BOOLEAN_SPEC_KEYS, type OrderItemType } from '@/lib/operations/sales-model';

export type InventoryActionState = { success: boolean; message: string };
const fail = (message: string): InventoryActionState => ({ success: false, message });

function buildSpecs(formData: FormData, itemType: OrderItemType) {
  const specs: Record<string, unknown> = {};
  // Was a hand-maintained duplicate of sales-model.ts's field lists that had already
  // drifted from it in three ways (missing serial_number/brand/model_spec, still had
  // sim_type, used 'subcategory' instead of 'category') — now the same source Direct
  // Sale, New Order and the "Sales details" panel all already use.
  for (const key of getRelevantSpecFields(itemType)) {
    const raw = formData.get(key);
    if (raw === null) continue;
    if (ORDER_ITEM_BOOLEAN_SPEC_KEYS.has(key)) specs[key] = raw === 'on';
    else if (String(raw).trim()) specs[key] = String(raw).trim();
  }
  return specs;
}

export async function createInventoryItemEnhancedAction(
  _previousState: InventoryActionState,
  formData: FormData,
): Promise<InventoryActionState> {
  const name = String(formData.get('name') || '').trim();
  if (!name) return fail('Item name is required.');
  const itemType = String(formData.get('item_type') || 'other') as OrderItemType;
  const serialTracking = formData.get('serial_tracking') === 'on';
  const openingQuantity = Math.max(0, Number(formData.get('opening_quantity') || 0));
  const openingLocationId = String(formData.get('opening_location_id') || '') || null;
  if (!serialTracking && openingQuantity > 0 && !openingLocationId) return fail('Choose where the opening stock is located.');
  if (serialTracking && openingQuantity > 0) return fail('Serialized items are added one device at a time after the item is created.');

  const result = await createInventoryItemWithOpeningStock({
    name,
    description: String(formData.get('description') || ''),
    category: String(formData.get('category') || ''),
    unit: String(formData.get('unit') || 'item'),
    serialTracking,
    reorderLevel: Number(formData.get('reorder_level') || 0),
    itemType,
    brand: String(formData.get('brand') || ''),
    model: String(formData.get('model') || ''),
    condition: String(formData.get('condition') || ''),
    defaultUnitCost: String(formData.get('default_unit_cost') || '') ? Number(formData.get('default_unit_cost')) : null,
    defaultSellingPrice: String(formData.get('default_selling_price') || '') ? Number(formData.get('default_selling_price')) : null,
    preferredSupplierId: String(formData.get('preferred_supplier_id') || '') || null,
    specs: buildSpecs(formData, itemType),
    openingLocationId,
    openingQuantity,
  });
  if (result.success) {
    revalidatePath('/modules/operations');
    revalidatePath('/modules/operations/inventory');
  }
  return { success: result.success, message: result.message };
}

const text = (formData: FormData, key: string) => String(formData.get(key) || '').trim();
const optionalNumber = (formData: FormData, key: string) => (text(formData, key) ? Math.max(0, Number(text(formData, key))) : null);

/** Anything that shows a stock count or a store name is refreshed together, so no screen keeps an old number. */
function refreshed(result: InventoryActionState): InventoryActionState {
  if (result.success) {
    revalidatePath('/modules/operations', 'layout');
    revalidatePath('/modules/sales', 'layout');
    revalidatePath('/modules/finance/payables');
  }
  return { success: result.success, message: result.message };
}

export async function addInventoryStockAction(_previousState: InventoryActionState, formData: FormData): Promise<InventoryActionState> {
  const inventoryItemId = text(formData, 'inventory_item_id');
  const locationId = text(formData, 'location_id');
  const quantity = Number(formData.get('quantity') || 0);
  if (!inventoryItemId || !locationId) return fail('Choose the store.');
  if (!Number.isInteger(quantity) || quantity <= 0) return fail('Enter how many, as a whole number.');
  return refreshed(await receiveStock({
    inventoryItemId, locationId, quantity, unitCost: optionalNumber(formData, 'unit_cost'), supplierId: text(formData, 'supplier_id') || null,
    note: text(formData, 'note'), payment: text(formData, 'payment') || null,
  }));
}

export async function adjustInventoryStockAction(_previousState: InventoryActionState, formData: FormData): Promise<InventoryActionState> {
  const raw = text(formData, 'quantity');
  const quantity = Number(raw);
  if (!raw || !Number.isInteger(quantity) || quantity < 0) return fail('Enter how many, as a whole number.');
  return refreshed(await adjustStock({
    inventoryItemId: text(formData, 'inventory_item_id'), locationId: text(formData, 'location_id'), kind: text(formData, 'kind'), quantity, reason: text(formData, 'reason'),
  }));
}

export async function updateInventoryItemAction(_previousState: InventoryActionState, formData: FormData): Promise<InventoryActionState> {
  return refreshed(await updateInventoryItem({
    inventoryItemId: text(formData, 'inventory_item_id'), name: text(formData, 'name'), itemType: text(formData, 'item_type'), brand: text(formData, 'brand'),
    model: text(formData, 'model'), category: text(formData, 'category'), condition: text(formData, 'condition'), unit: text(formData, 'unit'),
    reorderLevel: Number(formData.get('reorder_level') || 0), unitCost: optionalNumber(formData, 'default_unit_cost'),
    supplierId: text(formData, 'preferred_supplier_id') || null, description: text(formData, 'description'),
  }));
}

export async function setInventoryItemActiveAction(_previousState: InventoryActionState, formData: FormData): Promise<InventoryActionState> {
  return refreshed(await setInventoryItemActive(text(formData, 'inventory_item_id'), text(formData, 'active') === '1'));
}

export async function updateInventoryUnitAction(_previousState: InventoryActionState, formData: FormData): Promise<InventoryActionState> {
  return refreshed(await updateInventoryUnit({
    unitId: text(formData, 'unit_id'), status: text(formData, 'status'), locationId: text(formData, 'location_id'), condition: text(formData, 'condition'), note: text(formData, 'note'),
  }));
}

export async function saveStoreAction(_previousState: InventoryActionState, formData: FormData): Promise<InventoryActionState> {
  return refreshed(await saveStore({ locationId: text(formData, 'location_id') || null, name: text(formData, 'name'), type: text(formData, 'type') }));
}

export async function setStoreActiveAction(_previousState: InventoryActionState, formData: FormData): Promise<InventoryActionState> {
  return refreshed(await setStoreActive(text(formData, 'location_id'), text(formData, 'active') === '1'));
}

export async function settleSoldItemAction(_previousState: InventoryActionState, formData: FormData): Promise<InventoryActionState> {
  const fromStock = text(formData, 'from_stock') === '1';
  if (fromStock && !text(formData, 'inventory_item_id')) return fail('Choose the stock item.');
  return refreshed(await settleSoldItem({
    orderItemId: text(formData, 'order_item_id'), inventoryItemId: fromStock ? text(formData, 'inventory_item_id') : null, locationId: fromStock ? text(formData, 'location_id') || null : null,
  }));
}

export async function updateInventoryCommercialPricingAction(
  _previousState: InventoryActionState,
  formData: FormData,
): Promise<InventoryActionState> {
  const inventoryItemId = String(formData.get('inventory_item_id') || '');
  if (!inventoryItemId) return fail('Inventory item is required.');
  const result = await updateInventoryCommercialPricing({
    inventoryItemId,
    standardSellingPrice: Number(formData.get('standard_selling_price') || 0),
    salespersonDiscountLimitPercent: Number(formData.get('salesperson_discount_limit_percent') || 0),
    minimumGrossMarginPercent: Number(formData.get('minimum_gross_margin_percent') || 0),
  });
  if (result.success) {
    revalidatePath('/modules/operations/inventory');
    revalidatePath(`/modules/operations/inventory/${inventoryItemId}`);
    revalidatePath('/modules/sales/direct');
    revalidatePath('/modules/sales/orders');
    revalidatePath('/modules/sales/quotations');
  }
  return { success: result.success, message: result.message };
}
