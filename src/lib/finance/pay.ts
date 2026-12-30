// Working out pay on the Edit form while someone types. Pure; safe in node:test.
// Same rules as the database function finance_save_staff_pay, which has the final say.
import type { PayChange } from './types.ts';

type Pay = Pick<PayChange, 'from' | 'salary' | 'allowance' | 'commission_percent'>;

/** The pay in force in a month (yyyy-mm). `history` is newest first, as the database sends it. */
export function payIn<T extends Pay>(history: readonly T[], month: string): T | null {
  return history.find((change) => change.from.slice(0, 7) <= month.slice(0, 7)) ?? null;
}

/** The salary after an increment. Null when there is no increment to apply. */
export function newSalary(current: number, increment: string, percent: boolean): number | null {
  const n = Number(increment);
  if (!increment.trim() || !Number.isFinite(n) || n <= 0) return null;
  const raised = percent ? current * (1 + n / 100) : current + n;
  // toFixed first: 33,333 + 2.5% is held as 34166.32499…, which the database rounds to .33.
  return Math.round(Number((raised * 100).toFixed(4))) / 100;
}
