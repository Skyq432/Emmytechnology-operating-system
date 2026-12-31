import { redirect } from 'next/navigation';
import { StoresClient } from '@/components/operations/stores/stores-client';
import { getCachedAuthContext } from '@/lib/auth/server';
import { operationsNavKeys } from '@/lib/auth/roles';
import { getStores } from '@/lib/operations/inventory-server';

export default async function StoresPage() {
  const { profile } = await getCachedAuthContext();
  if (!operationsNavKeys(profile?.role).includes('stores')) redirect('/modules/operations/inventory');
  const stores = await getStores();
  return <StoresClient stores={stores} canManage={profile?.role === 'super_admin' || profile?.role === 'admin'} />;
}
