// Stock counting and wording shared by the Inventory screens. Pure; safe in node:test.

export interface StockBalance {
  location_id: string;
  location_code: string;
  location_name: string;
  on_hand: number;
  reserved: number;
  available: number;
}

export type StockLevel = 'in' | 'low' | 'out';

/** Out = nothing left to sell. Low = at or below the reorder level. */
export function stockLevel(available: number, reorderLevel: number): StockLevel {
  if (available <= 0) return 'out';
  return available <= reorderLevel ? 'low' : 'in';
}

/** Devices tracked by Serial/IMEI are counted from the devices themselves, not from stock movements. */
const ON_SHELF = new Set(['available', 'reserved', 'returned', 'faulty']);

export function countUnits(units: ReadonlyArray<{ inventory_item_id: string; current_location_id: string | null; status: string }>) {
  const counts = new Map<string, { on_hand: number; reserved: number; available: number }>();
  for (const unit of units) {
    if (!ON_SHELF.has(unit.status) || !unit.current_location_id) continue;
    const key = `${unit.inventory_item_id}:${unit.current_location_id}`;
    const count = counts.get(key) ?? { on_hand: 0, reserved: 0, available: 0 };
    count.on_hand += 1;
    if (unit.status === 'reserved') count.reserved += 1;
    if (unit.status === 'available') count.available += 1;
    counts.set(key, count);
  }
  return counts;
}

export function sumStock(rows: ReadonlyArray<{ on_hand: number; reserved: number; available: number }>) {
  return rows.reduce((sum, row) => ({ on_hand: sum.on_hand + row.on_hand, reserved: sum.reserved + row.reserved, available: sum.available + row.available }), { on_hand: 0, reserved: 0, available: 0 });
}

const MOVEMENT_LABELS: Record<string, string> = {
  opening: 'Opening stock', received: 'New stock', sold: 'Sold', returned: 'Customer return', transfer_in: 'Moved in', transfer_out: 'Moved out',
  adjustment_in: 'Count corrected up', adjustment_out: 'Count corrected down', damaged: 'Damaged', lost: 'Lost', other_out: 'Used in the shop',
};

export function movementLabel(type: string): string {
  if (MOVEMENT_LABELS[type]) return MOVEMENT_LABELS[type];
  const text = type.replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Stock items a typed name probably means: the same name first, then names holding every typed word. */
export function stockLike<T extends { name: string }>(items: readonly T[], typed: string, limit = 3): T[] {
  const wanted = plain(typed);
  if (wanted.length < 4) return [];
  const words = wanted.split(' ');
  const same = items.filter((item) => plain(item.name) === wanted);
  const close = items.filter((item) => {
    const name = plain(item.name);
    if (name === wanted) return false;
    const has = new Set(name.split(' '));
    return words.every((word) => has.has(word)) || (name.length >= 4 && [...has].every((word) => words.includes(word)));
  });
  return [...same, ...close].slice(0, limit);
}
