import { NextResponse } from 'next/server';
import { createClient as createServerClient } from '@/lib/supabase-server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { canAccessModule, isInternalRole } from '@/lib/auth/roles';
import { RtrError, hostAct, hostDelete, hostDetail, hostList, hostSave, hostView, type HostAction, type SaveInput } from '@/lib/rtr/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// Read the Room, big-screen side: signed-in staff with Marketing access only (same rule as
// the EmmyTechooooo! host).

function json(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  response.headers.set('Netlify-CDN-Cache-Control', 'no-store');
  return response;
}

const ACTIONS: HostAction[] = ['start', 'skip', 'next_round', 'end_now', 'podium', 'finale', 'reset', 'free_player'];

export async function POST(request: Request) {
  const supabase = await createServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ ok: false, error: 'Your session has ended. Sign in to EmmyTech OS again.' }, { status: 401 });
  const { data: profile } = await supabase.from('users').select('role').eq('id', user.id).maybeSingle();
  if (!isInternalRole(profile?.role) || !canAccessModule(profile.role, 'marketing')) {
    return json({ ok: false, error: 'Marketing workspace access is required.' }, { status: 401 });
  }

  let body: { action?: string; params?: Record<string, unknown> };
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'Invalid request.' }, { status: 400 });
  }
  const p = body.params ?? {};
  const id = typeof p.id === 'string' ? p.id : '';
  const db = getSupabaseAdmin();

  try {
    switch (body.action) {
      case 'list':
        return json({ ok: true, data: await hostList(db) });
      case 'detail':
        return json({ ok: true, data: await hostDetail(db, id) });
      case 'save':
        return json({ ok: true, data: await hostSave(db, p as unknown as SaveInput, user.id) });
      case 'delete':
        await hostDelete(db, id);
        return json({ ok: true, data: null });
      case 'view':
        return json({ ok: true, data: await hostView(db, id) });
      default:
        if (ACTIONS.includes(body.action as HostAction)) {
          await hostAct(db, id, body.action as HostAction, {
            player_id: typeof p.player_id === 'string' ? p.player_id : undefined,
            keep_players: p.keep_players === true,
          });
          return json({ ok: true, data: await hostView(db, id) });
        }
        return json({ ok: false, error: 'Unknown action.' }, { status: 400 });
    }
  } catch (error) {
    if (error instanceof RtrError) return json({ ok: false, error: error.message }, { status: 409 });
    console.error('[rtr host]', error);
    return json({ ok: false, error: 'Something went wrong. Try again.' }, { status: 500 });
  }
}
