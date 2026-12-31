import test from 'node:test';
import assert from 'node:assert/strict';
import { newSalary, payIn } from './pay.ts';

test('an increment in naira or percent gives the new salary', () => {
  assert.equal(newSalary(50000, '5000', false), 55000);
  assert.equal(newSalary(55000, '10', true), 60500);
  assert.equal(newSalary(33333, '2.5', true), 34166.33);
});

test('no increment means no new salary', () => {
  for (const value of ['', ' ', '0', '-5', 'abc']) assert.equal(newSalary(50000, value, false), null);
});

test('pay follows the month it starts in', () => {
  const history = [['2027-01-01', 60500], ['2026-12-01', 55000], ['2000-01-01', 50000]].map(([from, salary]) => ({ from: String(from), salary: Number(salary), allowance: 0, commission_percent: 0 }));
  assert.equal(payIn(history, '2026-11')?.salary, 50000);
  assert.equal(payIn(history, '2026-12')?.salary, 55000);
  assert.equal(payIn(history, '2027-03')?.salary, 60500, 'a later increment builds on the one before it');
  assert.equal(payIn([], '2026-12'), null);
});
