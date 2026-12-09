import { NextResponse } from "next/server";
import { createClient as createServerClient } from "@/lib/supabase-server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { canAccessModule, isInternalRole } from "@/lib/auth/roles";

export const dynamic = "force-dynamic";
export const revalidate = 0;

// EmmyTechooooo! host side. Players and the TV view stay on the public website; everything
// the team does (games, Game room, presenter, Claims desk, stand sales, event stock) comes
// through here, for any staff role with Marketing access.

type Entry = {
  rpc: string;
  params: string[];
  // "service": game tables only, run with the service key after the Marketing check.
  // "staff": touches Sales/Operations, run as the signed-in staff member so the database
  // records who did it and checks their role itself.
  as: "service" | "staff";
};

const actions: Record<string, Entry> = {
  list: { rpc: "quiz_host_list_games", params: [], as: "service" },
  get: { rpc: "quiz_host_get_game", params: ["p_game_id"], as: "service" },
  save: {
    rpc: "quiz_host_save_game",
    params: ["p_game_id", "p_title", "p_partner_name", "p_questions", "p_max_players", "p_rounds", "p_settings"],
    as: "service",
  },
  // Round play: start round 1; skip = end the round now / start the next round now; pause holds a break.
  start: { rpc: "quiz_host_start_game", params: ["p_game_id"], as: "service" },
  skip: { rpc: "quiz_host_skip", params: ["p_game_id"], as: "service" },
  pause: { rpc: "quiz_host_pause", params: ["p_game_id", "p_pause"], as: "service" },
  finish: { rpc: "quiz_host_finish", params: ["p_game_id"], as: "service" },
  reset: { rpc: "quiz_host_reset", params: ["p_game_id", "p_remove_players"], as: "service" },
  live: { rpc: "quiz_host_live", params: ["p_game_id"], as: "service" },
  overview: { rpc: "quiz_host_overview", params: ["p_game_id"], as: "service" },
  export: { rpc: "quiz_host_export", params: ["p_game_id"], as: "service" },
  delete: { rpc: "quiz_host_delete_game", params: ["p_game_id"], as: "service" },
  hide: { rpc: "quiz_host_hide_player", params: ["p_game_id", "p_player_id"], as: "service" },
  "find-claims": { rpc: "quiz_host_find_claims", params: ["p_query"], as: "service" },
  // Typed sale amounts are gone: a code is used through a real sale (stand-sale / Direct Sale).
  "claim-action": { rpc: "quiz_host_claim_action", params: ["p_player_id", "p_action", "p_note"], as: "service" },

  // CRM
  // Linked in batches so one request stays well inside the hosting time limit; the Game
  // room keeps calling until nothing is left.
  link: { rpc: "game_link_players", params: ["p_game_id", "p_limit"], as: "service" },
  crm: { rpc: "game_crm_summary", params: ["p_game_id"], as: "service" },
  "claim-crm": { rpc: "game_claim_crm", params: ["p_player_id"], as: "service" },

  // Event location, discounts and stock
  "event-settings": { rpc: "game_event_settings", params: ["p_game_id"], as: "service" },
  "event-save": { rpc: "game_save_event_settings", params: ["p_game_id", "p_settings"], as: "service" },
  "stand-stock": { rpc: "game_stand_stock", params: ["p_game_id"], as: "service" },
  "store-stock": { rpc: "game_store_stock", params: ["p_query"], as: "service" },
  "event-stock": { rpc: "game_event_stock_summary", params: ["p_game_id"], as: "service" },
  "move-stock": { rpc: "game_move_stock_to_event", params: ["p_game_id", "p_lines"], as: "staff" },
  "end-event": { rpc: "game_end_event", params: ["p_game_id"], as: "staff" },
  "stand-sale": { rpc: "game_record_stand_sale", params: ["p_player_id", "p_items", "p_payment"], as: "staff" },
  "event-code": { rpc: "game_event_code_check", params: ["p_game_id", "p_code"], as: "staff" },
  "event-sale": { rpc: "game_record_event_sale", params: ["p_game_id", "p_customer", "p_items", "p_payment"], as: "staff" },
};

// Claims desk actions still allowed by hand. "redeem" (typed amounts) is replaced by real sales.
const CLAIM_ACTIONS = new Set(["messaged", "unmessaged", "prize_given"]);

function json(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
  response.headers.set("Netlify-CDN-Cache-Control", "no-store");
  response.headers.set("Pragma", "no-cache");
  return response;
}

export async function POST(request: Request) {
  const supabase = await createServerClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError || !user) {
    return json({ ok: false, error: "Your session has ended. Sign in to Emmytech OS again." }, { status: 401 });
  }
  const { data: profile, error: profileError } = await supabase
    .from("users")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  if (profileError || !isInternalRole(profile?.role) || !canAccessModule(profile.role, "marketing")) {
    return json({ ok: false, error: "Marketing workspace access is required." }, { status: 401 });
  }

  let body: { action?: string; params?: Record<string, unknown> };
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Invalid request." }, { status: 400 });
  }

  const entry = body.action ? actions[body.action] : undefined;
  if (!entry) return json({ ok: false, error: "Unknown action." }, { status: 400 });

  const params: Record<string, unknown> = {};
  for (const key of entry.params) {
    if (body.params && key in body.params) params[key] = body.params[key];
  }
  if (body.action === "link") params.p_limit = Math.min(Math.max(Number(params.p_limit) || 250, 1), 400);
  if (body.action === "claim-action" && !CLAIM_ACTIONS.has(String(params.p_action))) {
    return json({ ok: false, error: "Record the sale with the stand sale form, or in Sales > Direct Sale with the code." }, { status: 400 });
  }

  try {
    const client = entry.as === "staff" ? supabase : getSupabaseAdmin();
    const { data, error } = await client.rpc(entry.rpc, params);
    if (error) return json({ ok: false, error: error.message }, { status: 400 });

    // A finished game starts linking to the CRM straight away (new leads, returning contacts);
    // the Game room finishes any players left over.
    if (body.action === "finish" && typeof params.p_game_id === "string") {
      const linked = await getSupabaseAdmin().rpc("game_link_players", { p_game_id: params.p_game_id, p_limit: 250 });
      if (linked.error) console.error("game_link_players after finish:", linked.error.message);
    }
    return json({ ok: true, data });
  } catch {
    return json({ ok: false, error: "The game service could not be reached." }, { status: 502 });
  }
}
