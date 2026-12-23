import type { Metadata, Viewport } from 'next';
import '../rtr.css';
import PhoneClient from './PhoneClient';

export const metadata: Metadata = { title: 'Read the Room | Emmy Technology', robots: { index: false, follow: false } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 1, themeColor: '#032489' };

// The phone page. Staff: /room/123456. Speaker: /room/123456?s=<speaker link>. No sign-in.
export default async function RoomPage({ params, searchParams }: { params: Promise<{ pin: string }>; searchParams: Promise<{ s?: string }> }) {
  const { pin } = await params;
  const { s } = await searchParams;
  return <PhoneClient pin={pin} speakerToken={typeof s === 'string' && /^[0-9a-f-]{36}$/i.test(s) ? s : null} />;
}
