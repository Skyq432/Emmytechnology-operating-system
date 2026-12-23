import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { RtrError, joinAsStaff, phoneState, speakerPick, staffChoices, submitAnswer } from '@/lib/rtr/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// Read the Room, phone side. Public (no sign-in): the game code opens the game, a player
// token proves which staff member a phone is, and the speaker token proves the speaker.

function json(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  response.headers.set('Netlify-CDN-Cache-Control', 'no-store');
  return response;
}

const str = (v: unknown) => (typeof v === 'string' ? v.slice(0, 80) : '');

export async function POST(request: Request) {
  let body: { action?: string; params?: Record<string, unknown> };
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'Invalid request.' }, { status: 400 });
  }
  const p = body.params ?? {};
  const pin = str(p.pin);
  const db = getSupabaseAdmin();

  try {
    switch (body.action) {
      case 'state':
        return json({ ok: true, data: await phoneState(db, pin, str(p.token) || null, str(p.speaker) || null) });
      case 'staff':
        return json({ ok: true, data: await staffChoices(db, pin) });
      case 'join':
        return json({ ok: true, data: await joinAsStaff(db, pin, str(p.user_id)) });
      case 'answer':
        // Only "locked in": right or wrong shows on every phone together when the question closes.
        return json({ ok: true, data: await submitAnswer(db, pin, str(p.token), Number(p.index), Number(p.choice)) });
      case 'pick':
        await speakerPick(db, pin, str(p.speaker), Number(p.index), str(p.player_id));
        return json({ ok: true, data: await phoneState(db, pin, null, str(p.speaker)) });
      default:
        return json({ ok: false, error: 'Unknown action.' }, { status: 400 });
    }
  } catch (error) {
    if (error instanceof RtrError) return json({ ok: false, error: error.message }, { status: 409 });
    console.error('[rtr play]', error);
    return json({ ok: false, error: 'Something went wrong. Try again.' }, { status: 500 });
  }
}
