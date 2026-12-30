import test from 'node:test';
import assert from 'node:assert/strict';
import { countUnits, movementLabel, stockLevel, stockLike, sumStock } from './stock.ts';
import { readAll } from './read-all.ts';

test('low and out of stock are different things', () => {
  assert.equal(stockLevel(0, 0), 'out');
  assert.equal(stockLevel(-1, 5), 'out');
  assert.equal(stockLevel(3, 5), 'low');
  assert.equal(stockLevel(5, 5), 'low');
  assert.equal(stockLevel(1, 0), 'in');
});

test('devices are counted where they are; sold, retired and travelling ones are not on the shelf', () => {
  const at = (status: string, place: string | null = 'ui') => ({ inventory_item_id: 'phone', current_location_id: place, status });
  const counts = countUnits([at('available'), at('available', 'sango'), at('reserved'), at('faulty'), at('sold'), at('retired'), at('in_transit'), at('available', null)]);
  assert.deepEqual(counts.get('phone:ui'), { on_hand: 3, reserved: 1, available: 1 });
  assert.deepEqual(counts.get('phone:sango'), { on_hand: 1, reserved: 0, available: 1 });
  assert.equal(counts.size, 2);
});

test('adding up stores', () => {
  assert.deepEqual(sumStock([{ on_hand: 4, reserved: 1, available: 3 }, { on_hand: 2, reserved: 0, available: 2 }]), { on_hand: 6, reserved: 1, available: 5 });
  assert.deepEqual(sumStock([]), { on_hand: 0, reserved: 0, available: 0 });
});

test('a typed name finds the stock item it means', () => {
  const items = [{ name: 'Wireless Mouse' }, { name: 'HP Wireless Mouse (Black)' }, { name: 'Laptop Bag' }];
  assert.deepEqual(stockLike(items, ' wireless  MOUSE').map((i) => i.name), ['Wireless Mouse', 'HP Wireless Mouse (Black)']);
  assert.deepEqual(stockLike(items, 'laptop bag brown').map((i) => i.name), ['Laptop Bag']);
  assert.deepEqual(stockLike(items, 'screen repair'), []);
  assert.deepEqual(stockLike(items, 'bag'), [], 'three letters is too little to go on');
});

test('every movement has a readable name', () => {
  assert.equal(movementLabel('adjustment_out'), 'Count corrected down');
  assert.equal(movementLabel('some_new_type'), 'Some new type');
});

test('reading past 1,000 rows', async () => {
  const table = Array.from({ length: 2300 }, (_, id) => ({ id }));
  let calls = 0;
  const rows = await readAll(async (from, to) => { calls += 1; return { data: table.slice(from, to + 1), error: null }; });
  assert.equal(rows.length, 2300);
  assert.equal(calls, 3);
  await assert.rejects(readAll(async () => ({ data: null, error: { message: 'no access' } })), /no access/);
});
