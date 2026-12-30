import { redirect } from 'next/navigation';
import { SoldCheck } from '@/components/operations/inventory/sold-check';
import { getCachedAuthContext } from '@/lib/auth/server';
import { hasCapability } from '@/lib/auth/roles';
import { getSalesNotFromStock } from '@/lib/operations/inventory-server';
import { getOperationsReportingRange } from '@/lib/operations/reporting-server';
import { getOperationsInventory } from '@/lib/operations/server';

export default async function SoldCheckPage() {
  const { profile } = await getCachedAuthContext();
  if (!hasCapability(profile?.role, 'operations.inventory.manage')) redirect('/modules/operations/inventory');
  const range = await getOperationsReportingRange();
  const [sold, inventory] = await Promise.all([getSalesNotFromStock(range), getOperationsInventory()]);
  const items = inventory.filter((item) => item.is_active && !item.serial_tracking).map((item) => ({
    id: item.id, sku: item.sku, name: item.name, category: item.category,
    stores: (item.location_balances || []).filter((row) => row.available > 0 && row.location_code !== 'TRANSIT').map((row) => ({ id: row.location_id, name: row.location_name, available: row.available })),
  }));
  return <SoldCheck sold={sold} items={items} period={range.label} />;
}
