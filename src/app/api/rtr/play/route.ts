import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { RtrError, joinAsStaff, joinByName, phoneState, speakerPick, staffChoices, submitAnswer } from '@/lib/rtr/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// Read the Room, phone side. Public (no sign-in): the game code opens the game, a player
// token proves which staff member a phone is, and the speaker token proves the speaker.
// The phones run on the public website (emmytechnology.com/play/room), so the website is
// allowed to call this route from the browser.

const ALLOWED_ORIGINS = [
  'https://emmytechnology.com',
  'https://www.emmytechnology.com',
  'https://emmyetchnologywebsite.netlify.app',
  'https://emmytechwebsite.netlify.app',
  'http://localhost:3000',
  'http://localhost:3001',
];

function allowedOrigin(origin: string | null): string | null {
  if (!origin) return null;
  if (ALLOWED_ORIGINS.includes(origin)) return origin;
  // Netlify test copies of the website (deploy previews and branch deploys).
  if (/^https:\/\/[a-z0-9-]+--(emmytechwebsite|emmyetchnologywebsite)\.netlify\.app$/.test(origin)) return origin;
  return null;
}

function withCors(response: NextResponse, origin: string | null) {
  const allowed = allowedOrigin(origin);
  if (allowed) {
    response.headers.set('Access-Control-Allow-Origin', allowed);
    response.headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
    response.headers.set('Access-Control-Allow-Headers', 'content-type');
    response.headers.set('Access-Control-Max-Age', '86400');
  }
  response.headers.set('Vary', 'Origin');
  return response;
}

function json(body: unknown, origin: string | null, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  response.headers.set('Netlify-CDN-Cache-Control', 'no-store');
  return withCors(response, origin);
}

export async function OPTIONS(request: Request) {
  return withCors(new NextResponse(null, { status: 204 }), request.headers.get('origin'));
}

const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 80) : '');

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  let body: { action?: string; params?: Record<string, unknown> };
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'Invalid request.' }, origin, { status: 400 });
  }
  const p = body.params ?? {};
  const pin = str(p.pin);
  const db = getSupabaseAdmin();

  try {
    switch (body.action) {
      case 'state':
        return json({ ok: true, data: await phoneState(db, pin, str(p.token) || null, str(p.speaker) || null) }, origin);
      case 'staff':
        return json({ ok: true, data: await staffChoices(db, pin) }, origin);
      case 'join':
        // Tap a name from the OS staff list, or type one (staff with no OS login).
        return json({ ok: true, data: p.name ? await joinByName(db, pin, str(p.name)) : await joinAsStaff(db, pin, str(p.user_id)) }, origin);
      case 'answer':
        // Only "locked in": right or wrong shows on every phone together when the question closes.
        return json({ ok: true, data: await submitAnswer(db, pin, str(p.token), Number(p.index), Number(p.choice)) }, origin);
      case 'pick':
        await speakerPick(db, pin, str(p.speaker), Number(p.index), str(p.player_id));
        return json({ ok: true, data: await phoneState(db, pin, null, str(p.speaker)) }, origin);
      default:
        return json({ ok: false, error: 'Unknown action.' }, origin, { status: 400 });
    }
  } catch (error) {
    if (error instanceof RtrError) return json({ ok: false, error: error.message }, origin, { status: 409 });
    console.error('[rtr play]', error);
    return json({ ok: false, error: 'Something went wrong. Try again.' }, origin, { status: 500 });
  }
}
