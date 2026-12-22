import type { Metadata } from 'next';
import '../../../../room/rtr.css';
import { requireModuleAccess } from '@/lib/auth/server';
import HostClient from './HostClient';

export const metadata: Metadata = { title: 'Read the Room | EmmyTech OS' };

export default async function ReadTheRoomPage() {
  await requireModuleAccess('marketing');
  return <HostClient />;
}
