import { InventoryClient } from '@/components/operations/inventory/inventory-client';
import { getCachedAuthContext } from '@/lib/auth/server';
import { hasCapability } from '@/lib/auth/roles';
import { getSalesNotFromStock } from '@/lib/operations/inventory-server';
import { getOperationsLocations } from '@/lib/operations/server';
import { getOperationsSuppliers } from '@/lib/operations/sales-server';
import { getOperationsInventoryForRange, getOperationsReportingRange } from '@/lib/operations/reporting-server';
import { formatDay } from '@/lib/finance/dates';

export default async function OperationsInventoryPage() {
  const [range, { profile }] = await Promise.all([getOperationsReportingRange(), getCachedAuthContext()]);
  const canManage = hasCapability(profile?.role, 'operations.inventory.manage');
  const [items, locations, suppliers, sold] = await Promise.all([
    getOperationsInventoryForRange(range, { includeArchived: true }),
    getOperationsLocations(),
    getOperationsSuppliers(),
    canManage ? getSalesNotFromStock(range) : Promise.resolve([]),
  ]);
  const past = new Date(range.endExclusiveIso) <= new Date();
  return (
    <InventoryClient items={items} locations={locations} suppliers={suppliers} canManage={canManage}
      asOf={past ? formatDay(range.endDate) : null} notFromStock={sold.length} />
  );
}
