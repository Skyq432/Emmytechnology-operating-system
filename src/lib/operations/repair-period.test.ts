import test from 'node:test';
import assert from 'node:assert/strict';
import { splitRepairsByPeriod } from './repair-period.ts';
import { getReportingRange } from '../reporting-period.ts';

const repairs = [
  { id: 'first-minute', received_at: '2026-12-01T00:00:00+01:00' },
  { id: 'before-midnight', received_at: '2026-11-30T23:59:59+01:00' },
  { id: 'last-minute', received_at: '2026-12-31T22:59:59Z' },
  { id: 'new-year', received_at: '2026-12-31T23:00:00Z' },
];
const ids = (rows: Array<{ id: string }>) => rows.map((r) => r.id);

test('repairs follow the chosen month in Lagos time', () => {
  const { inside, outside } = splitRepairsByPeriod(repairs, getReportingRange('this_month', undefined, undefined, '2026-12-30'));
  assert.deepEqual(ids(inside), ['first-minute', 'last-minute']);
  assert.deepEqual(ids(outside), ['before-midnight', 'new-year']);
});

test('today, a custom range and all time', () => {
  assert.deepEqual(ids(splitRepairsByPeriod(repairs, getReportingRange('today', undefined, undefined, '2026-11-30')).inside), ['before-midnight']);
  assert.deepEqual(ids(splitRepairsByPeriod(repairs, getReportingRange('custom', '2026-11-30', '2026-12-01')).inside), ['first-minute', 'before-midnight']);
  assert.equal(splitRepairsByPeriod(repairs, getReportingRange('all_time')).outside.length, 0);
});

test('"All time" gives dates the database can read', () => {
  // It used to end on +010000-01T00:00:00, which Postgres refuses, so every page using it failed.
  const { startIso, endExclusiveIso } = getReportingRange('all_time');
  for (const iso of [startIso, endExclusiveIso]) assert.match(iso, /^\d{4}-\d{2}-\d{2}T00:00:00\+01:00$/);
});
