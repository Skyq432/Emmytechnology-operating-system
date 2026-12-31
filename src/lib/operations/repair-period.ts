// Which repairs belong to the dates chosen in the Operations time frame. Pure; safe in node:test.

export interface RepairPeriod {
  startIso: string;
  endExclusiveIso: string;
  label: string;
  shortLabel: string;
}

/** A repair belongs to the period it was brought in (received), the same rule the Overview counts use. */
export function splitRepairsByPeriod<T extends { received_at: string }>(repairs: readonly T[], period: Pick<RepairPeriod, 'startIso' | 'endExclusiveIso'>) {
  const from = Date.parse(period.startIso);
  const to = Date.parse(period.endExclusiveIso);
  const inside: T[] = [];
  const outside: T[] = [];
  for (const repair of repairs) {
    const at = Date.parse(repair.received_at);
    (at >= from && at < to ? inside : outside).push(repair);
  }
  return { inside, outside };
}
