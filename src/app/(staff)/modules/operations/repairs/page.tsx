import { RepairsClient } from '@/components/operations/repairs/repairs-client';
import { getAvailableRepairCards } from '@/lib/operations/repair-server';
import { getOperationsReportingRange } from '@/lib/operations/reporting-server';
import { getOperationsRepairs } from '@/lib/operations/sales-server';

export default async function RepairsPage() {
  const range = await getOperationsReportingRange();
  const [repairs, availableCards] = await Promise.all([
    // Every repair: the list applies the dates itself, so it can also say what falls outside them.
    getOperationsRepairs(),
    getAvailableRepairCards(),
  ]);
  return (
    <RepairsClient
      repairs={repairs}
      availableCards={availableCards}
      range={{ startIso: range.startIso, endExclusiveIso: range.endExclusiveIso, label: range.label, shortLabel: range.shortLabel }}
    />
  );
}
