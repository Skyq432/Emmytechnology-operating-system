-- EmmyTechooooo! game: full integration with Emmytech OS.
--
-- What this adds on top of 20261207090000_emmytechooooo_game.sql:
--   1. CRM: every player is linked to an Identity by phone, the same way the Spin Wheel
--      matches people (last 10 digits of the phone). A new number becomes a new lead
--      (source 'event_game'); a known number gets the game added to its existing lead and
--      Identity timeline, and is flagged Returning (spinner / customer / lead / past player).
--   2. Timeline: joined, finished, messaged us, prize given and code used are written to
--      identity_events and lead_events, so they show on the lead and CRM timelines.
--   3. Sales: a game code is used once, through a real Direct Sale.
--        * At the stand: anyone with Marketing access records the whole sale in one step
--          (draft, confirm, full payment, handover) at the game's event location
--          (Option A). Only through a game code, only from stock at that location.
--        * In a shop: the optional discount-code field in Direct Sale creates the draft with
--          the shop discount; the normal Direct Sale steps follow.
--      A cancelled or deleted sale frees the code again.
--   4. Event stock: stock is moved from the stores to the event location before the event;
--      End event sends everything unsold back to the store it came from.
--
-- How the narrow permission works: a game function writes a one-off row into
-- game_elevations (same transaction, same staff member, one purpose). While that row
-- exists, staff_has_capability() grants only the capabilities that purpose needs, and the
-- branch-stamping trigger tags the sale to the event location. The row is deleted before
-- the function returns, and it can never outlive the transaction. Nobody can write that
-- table directly.
--
-- IMPORTANT before applying: staff_has_capability() and staff_stamp_transaction_location()
-- are redefined below from the repository's copies (20260911093030 and 20260912090855).
-- Compare both with the live definitions first (live-definitions.csv); if live differs,
-- carry the live body over and keep only the game branch added here.

-- ---------------------------------------------------------------------------
-- 1. Schema
-- ---------------------------------------------------------------------------

alter table public.leads drop constraint if exists leads_source_check;
alter table public.leads
  add constraint leads_source_check
  check (source = any (array[
    'whatsapp'::text,
    'referral'::text,
    'social'::text,
    'direct'::text,
    'website_cart'::text,
    'website_quote'::text,
    'event_game'::text
  ]));

alter table public.quiz_games
  add column if not exists event_location_id uuid references public.ops_locations(id) on delete set null,
  add column if not exists event_location_created boolean not null default false,
  add column if not exists event_status text not null default 'open' check (event_status in ('open', 'closed')),
  add column if not exists event_closed_at timestamptz,
  add column if not exists discount_stand_percent numeric(5,2)
    check (discount_stand_percent is null or (discount_stand_percent > 0 and discount_stand_percent <= 50)),
  add column if not exists discount_shop_percent numeric(5,2)
    check (discount_shop_percent is null or (discount_shop_percent > 0 and discount_shop_percent <= 50)),
  add column if not exists crm_linked_at timestamptz;

alter table public.quiz_players
  add column if not exists identity_id uuid references public.identities(id) on delete set null,
  add column if not exists lead_id uuid references public.leads(id) on delete set null,
  add column if not exists new_lead boolean,
  add column if not exists returning_kinds text[] not null default '{}',
  add column if not exists linked_at timestamptz,
  add column if not exists sale_order_id uuid references public.ops_orders(id) on delete set null;

create index if not exists quiz_players_identity_idx on public.quiz_players (identity_id);
create index if not exists quiz_players_unlinked_idx on public.quiz_players (game_id) where linked_at is null;
create index if not exists quiz_players_sale_order_idx on public.quiz_players (sale_order_id);

-- One row per staff member per purpose per transaction. Never readable or writable by clients.
create table if not exists public.game_elevations (
  txid bigint not null,
  actor uuid not null,
  kind text not null check (kind in ('stand_sale', 'code_draft', 'event_stock')),
  game_id uuid not null,
  player_id uuid,
  location_id uuid,
  reason text,
  created_at timestamptz not null default now(),
  primary key (txid, actor, kind)
);
alter table public.game_elevations enable row level security;
revoke all on table public.game_elevations from public, anon, authenticated;
grant all on table public.game_elevations to service_role;

-- Stock moved to an event location and back.
create table if not exists public.game_event_stock (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.quiz_games(id) on delete restrict,
  direction text not null check (direction in ('to_event', 'back_to_store')),
  inventory_item_id uuid not null references public.ops_inventory_items(id) on delete restrict,
  inventory_unit_id uuid references public.ops_inventory_units(id) on delete restrict,
  from_location_id uuid not null references public.ops_locations(id),
  to_location_id uuid not null references public.ops_locations(id),
  quantity integer not null check (quantity > 0),
  transfer_id uuid,
  moved_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists game_event_stock_game_idx on public.game_event_stock (game_id, direction);
alter table public.game_event_stock enable row level security;
revoke all on table public.game_event_stock from public, anon, authenticated;
grant all on table public.game_event_stock to service_role;
drop policy if exists game_event_stock_marketing_read on public.game_event_stock;
create policy game_event_stock_marketing_read on public.game_event_stock
  for select to authenticated using (public.is_marketing_staff() or public.ops_is_admin());
grant select on table public.game_event_stock to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The narrow permission
-- ---------------------------------------------------------------------------

create or replace function public.game_elevation_active(p_kind text)
returns boolean
language sql
volatile
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null and exists (
    select 1 from public.game_elevations e
    where e.txid = txid_current_if_assigned() and e.actor = auth.uid() and e.kind = p_kind
  );
$$;

create or replace function public.game_begin_elevation(
  p_kind text, p_game_id uuid, p_player_id uuid, p_location_id uuid, p_reason text
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authorized';
  end if;
  insert into public.game_elevations (txid, actor, kind, game_id, player_id, location_id, reason)
  values (txid_current(), auth.uid(), p_kind, p_game_id, p_player_id, p_location_id, p_reason)
  on conflict (txid, actor, kind) do update
    set game_id = excluded.game_id, player_id = excluded.player_id,
        location_id = excluded.location_id, reason = excluded.reason;
end;
$$;

create or replace function public.game_end_elevation(p_kind text)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  delete from public.game_elevations
  where txid = txid_current_if_assigned() and actor = auth.uid() and kind = p_kind;
$$;

-- Repository body of 20260911093030 kept exactly; the game branch is only reached when the
-- normal role check says no.
create or replace function public.staff_has_capability(p_capability text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select case
    when coalesce((select case (select u.role from public.users u where u.id = auth.uid())
      when 'super_admin' then p_capability = any (array['sales.read','sales.direct.manage','sales.order.manage','sales.payment.record','sales.quotation.manage','sales.return.manage','sales.credit.approve','sales.refund.manage','sales.document.void','sales.pricing.admin','sales.settings.manage','operations.read','operations.order.manage','operations.inventory.read','operations.inventory.manage','operations.transfer.manage','operations.repair.read','operations.repair.intake','operations.repair.technical','operations.repair.finance','operations.repair.handover','operations.supplier.manage','operations.website.manage'])
      when 'admin' then p_capability = any (array['sales.read','sales.direct.manage','sales.order.manage','sales.payment.record','sales.quotation.manage','sales.return.manage','sales.credit.approve','sales.refund.manage','sales.document.void','sales.pricing.admin','sales.settings.manage','operations.read','operations.order.manage','operations.inventory.read','operations.inventory.manage','operations.transfer.manage','operations.repair.read','operations.repair.intake','operations.repair.technical','operations.repair.finance','operations.repair.handover','operations.supplier.manage','operations.website.manage'])
      when 'growth_lead' then p_capability = any (array['sales.read','sales.direct.manage','sales.order.manage','sales.payment.record','sales.quotation.manage','sales.return.manage','operations.read','operations.order.manage','operations.inventory.read','operations.transfer.manage','operations.repair.read','operations.repair.intake','operations.repair.technical','operations.repair.finance','operations.repair.handover'])
      when 'front_desk' then p_capability = any (array['sales.read','sales.direct.manage','sales.order.manage','sales.payment.record','operations.read','operations.order.manage','operations.inventory.read','operations.transfer.manage','operations.repair.read','operations.repair.intake','operations.repair.finance','operations.repair.handover'])
      when 'operations_lead' then p_capability = any (array['sales.read','sales.direct.manage','sales.order.manage','sales.payment.record','operations.read','operations.order.manage','operations.inventory.read','operations.inventory.manage','operations.transfer.manage','operations.repair.read','operations.repair.intake','operations.repair.technical','operations.repair.finance','operations.repair.handover','operations.supplier.manage','operations.website.manage'])
      when 'technician' then p_capability = any (array['sales.read','sales.direct.manage','operations.read','operations.inventory.read','operations.repair.read','operations.repair.technical'])
      when 'sales_analyst' then p_capability = 'sales.read'
      else false end), false) then true
    -- EmmyTechooooo! stand sale: Marketing staff record one sale through a game code.
    when p_capability = any (array['sales.direct.manage','sales.payment.record','sales.pricing.admin'])
         and public.game_elevation_active('stand_sale') then true
    -- Shop sale with a game code: the code's discount is the approved pricing exception.
    when p_capability = 'sales.pricing.admin' and public.game_elevation_active('code_draft') then true
    -- Event stock out to the event location and back to the stores.
    when p_capability = 'operations.transfer.manage' and public.game_elevation_active('event_stock') then true
    else false
  end;
$$;
grant execute on function public.staff_has_capability(text) to authenticated;

-- Repository body of 20260912090855 kept exactly, plus the stand-sale branch: the sale is
-- tagged to the game's event location instead of the staff member's default branch.
create or replace function public.staff_stamp_transaction_location()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_role text;
  v_name text;
  v_email text;
  v_default_location uuid;
  v_requested_location uuid;
  v_override_reason text;
  v_location_valid boolean;
  v_game public.game_elevations;
begin
  -- Service-role/system jobs have no auth.uid(). They remain able to insert
  -- system-generated records without pretending a staff member handled them.
  if v_actor is null then
    return new;
  end if;

  select u.role, u.name, u.email, u.default_location_id
  into v_role, v_name, v_email, v_default_location
  from public.users u
  where u.id = v_actor;

  if not found or not public.is_internal_staff_role(v_role) then
    return new;
  end if;

  new.handled_by_user_id := v_actor;
  new.handled_by_name := coalesce(nullif(btrim(v_name), ''), nullif(btrim(v_email), ''), v_actor::text);

  -- EmmyTechooooo! stand sale: the sale belongs to the event location.
  if tg_table_name = 'ops_orders' and public.game_elevation_active('stand_sale') then
    select * into v_game from public.game_elevations e
    where e.txid = txid_current_if_assigned() and e.actor = v_actor and e.kind = 'stand_sale';
    if v_game.location_id is not null then
      new.branch_location_id := v_game.location_id;
      new.branch_location_overridden_by := v_actor;
      new.branch_location_overridden_at := now();
      new.branch_location_override_reason := v_game.reason;
      return new;
    end if;
  end if;

  v_requested_location := new.branch_location_id;
  v_override_reason := nullif(btrim(new.branch_location_override_reason), '');

  if v_default_location is not null then
    select exists (
      select 1
      from public.ops_locations l
      where l.id = v_default_location
        and l.is_active = true
        and l.location_type = 'store'
    ) into v_location_valid;

    if not v_location_valid then
      raise exception 'Staff transaction requires an assigned default branch that is an active store location';
    end if;
  end if;

  -- Normal staff never get to choose a branch per transaction. Their default
  -- branch is the source of truth. Only Super Admin / Operations Lead can
  -- deliberately override it, and the override must carry an audit reason.
  if v_requested_location is not null
     and v_requested_location is distinct from v_default_location then
    if v_role not in ('super_admin', 'operations_lead') then
      raise exception 'Only Super Admin or Operations Lead can override transaction branch';
    end if;
    if v_override_reason is null then
      raise exception 'Branch override reason is required';
    end if;

    select exists (
      select 1
      from public.ops_locations l
      where l.id = v_requested_location
        and l.is_active = true
        and l.location_type = 'store'
    ) into v_location_valid;

    if not v_location_valid then
      raise exception 'Transaction branch must be an active store location';
    end if;

    new.branch_location_id := v_requested_location;
    new.branch_location_overridden_by := v_actor;
    new.branch_location_overridden_at := now();
    new.branch_location_override_reason := v_override_reason;
    return new;
  end if;

  if v_default_location is null then
    raise exception 'Staff transaction requires an assigned default branch';
  end if;

  new.branch_location_id := v_default_location;
  new.branch_location_overridden_by := null;
  new.branch_location_override_reason := null;
  new.branch_location_overridden_at := null;
  return new;
end;
$$;
revoke all on function public.staff_stamp_transaction_location() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. CRM linking
-- ---------------------------------------------------------------------------

-- Same order as the Spin Wheel's identity match: primary phone, then phone signals,
-- compared on the last 10 digits so 0803..., 234803... and +234 803... are one person.
create or replace function public.game_identity_for_phone(p_phone text)
returns uuid
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_id uuid;
begin
  if length(v_digits) < 7 then
    return null;
  end if;
  select id into v_id from public.identities
  where right(regexp_replace(coalesce(primary_phone, ''), '\D', '', 'g'), 10) = right(v_digits, 10)
  order by updated_at desc nulls last
  limit 1;
  if v_id is null then
    select identity_id into v_id from public.identity_signals
    where signal_type = 'phone'
      and right(regexp_replace(signal_value, '\D', '', 'g'), 10) = right(v_digits, 10)
    order by verified desc, confidence_weight desc, last_seen_at desc
    limit 1;
  end if;
  return v_id;
end;
$$;

-- What we already knew about this person before this game.
create or replace function public.game_returning_kinds(p_identity_id uuid, p_player_id uuid)
returns text[]
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select array_remove(array[
    case when exists (select 1 from public.spin_players s where s.identity_id = p_identity_id) then 'spinner' end,
    case when exists (
      select 1 from public.ops_orders o
      where o.identity_id = p_identity_id and o.commercial_state = 'confirmed'
        and coalesce(o.deletion_status, 'none') <> 'deleted'
    ) then 'customer' end,
    case when exists (
      select 1 from public.leads l
      where l.identity_id = p_identity_id and l.merged_into_lead_id is null
        and coalesce(l.source, '') <> 'event_game'
    ) then 'lead' end,
    case when exists (
      select 1 from public.quiz_players q
      where q.identity_id = p_identity_id and q.id <> p_player_id
    ) then 'game' end
  ], null)::text[];
$$;

create or replace function public.game_link_player(p_player_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  p public.quiz_players;
  g public.quiz_games;
  v_identity uuid;
  v_kinds text[] := '{}';
  v_lead public.leads;
  v_new_lead boolean := false;
  v_rank integer;
  v_game jsonb;
begin
  select * into p from public.quiz_players where id = p_player_id for update;
  if not found then
    raise exception 'Player not found.' using errcode = 'P0002';
  end if;
  select * into g from public.quiz_games where id = p.game_id;
  v_rank := case when g.phase = 'finished' then public.quiz_player_rank(p.id) end;
  v_game := jsonb_build_object('game_id', g.id, 'game_title', g.title, 'pin', g.pin, 'partner', g.partner_name,
                               'claim_code', p.claim_code, 'display_name', p.display_name);

  if p.linked_at is not null then
    return jsonb_build_object('player_id', p.id, 'identity_id', p.identity_id, 'lead_id', p.lead_id,
                              'new_lead', p.new_lead, 'returning_kinds', p.returning_kinds, 'already_linked', true);
  end if;

  v_identity := public.game_identity_for_phone(p.phone_normalized);
  if v_identity is not null then
    -- Known person (any phone format): keep their Identity and add this phone format as a signal.
    v_kinds := public.game_returning_kinds(v_identity, p.id);
    insert into public.identity_signals (identity_id, signal_type, signal_value, confidence_weight, verified, source)
    values (v_identity, 'phone', p.phone_normalized,
            coalesce((select weight from public.identity_signal_weights where signal_type = 'phone'), 0),
            coalesce((select weight from public.identity_signal_weights where signal_type = 'phone'), 0) >= 100,
            'emmytechooooo_game')
    on conflict (identity_id, signal_type, signal_value)
    do update set last_seen_at = now(), seen_count = public.identity_signals.seen_count + 1;
    update public.identities
       set primary_name = coalesce(primary_name, p.display_name),
           primary_phone = coalesce(primary_phone, p.phone_normalized),
           updated_at = now()
     where id = v_identity;
  else
    -- New number: a new Identity, through the same function every other channel uses.
    v_identity := public.upsert_identity_from_signals(
      jsonb_build_array(jsonb_build_object('type', 'phone', 'value', p.phone_normalized)),
      p.display_name, p.phone_normalized, null, 'emmytechooooo_game'
    );
  end if;

  select l.* into v_lead from public.leads l
  where l.identity_id = v_identity and l.merged_into_lead_id is null
  order by coalesce(l.approved_as_lead, false) desc, l.created_at asc
  limit 1;

  if v_lead.id is null then
    insert into public.leads (
      identity_id, source, source_detail, customer_name, customer_phone, status, lead_type,
      funnel_stage, lead_approval_status, approved_as_lead, duplicate_status, confidence_score,
      lead_intelligence_status, needs_merge_review, notes, created_at, updated_at
    ) values (
      v_identity, 'event_game',
      jsonb_build_object('channel', 'event_game', 'games', jsonb_build_array(v_game),
                         'marketing_consent', p.marketing_consent, 'returning_kinds', to_jsonb(v_kinds)),
      p.display_name, p.phone_normalized, 'new', 'event_game',
      'new_lead', 'pending', false, 'unique', 100,
      'identity_linked', false,
      'Played EmmyTechooooo! "' || g.title || '"' || coalesce(' with ' || g.partner_name, ''),
      now(), now()
    ) returning * into v_lead;
    v_new_lead := true;
  else
    update public.leads
       set source_detail = coalesce(source_detail, '{}'::jsonb)
             || jsonb_build_object('games', coalesce(source_detail->'games', '[]'::jsonb) || jsonb_build_array(v_game)),
           updated_at = now()
     where id = v_lead.id
    returning * into v_lead;
  end if;

  insert into public.lead_events (lead_id, ambassador_id, event_type, event_title, event_description, event_data, created_at)
  values (
    v_lead.id, v_lead.ambassador_id, 'event_game_joined',
    'Played EmmyTechooooo!',
    case when v_new_lead then 'New lead from the EmmyTechooooo! game "' || g.title || '".'
         else 'Known contact played the EmmyTechooooo! game "' || g.title || '".' end,
    v_game || jsonb_build_object('new_lead', v_new_lead, 'returning_kinds', to_jsonb(v_kinds),
                                 'joined_at', p.joined_at, 'score', p.score, 'rank', v_rank),
    p.joined_at
  );

  insert into public.identity_events (identity_id, event_type, title, description, metadata, created_at)
  values (
    v_identity, 'event_game_joined', 'Played EmmyTechooooo!',
    p.display_name || ' joined "' || g.title || '"'
      || case when cardinality(v_kinds) > 0 then ' (returning: ' || array_to_string(v_kinds, ', ') || ')' else ' (new contact)' end,
    v_game || jsonb_build_object('player_id', p.id, 'lead_id', v_lead.id, 'new_lead', v_new_lead,
                                 'returning_kinds', to_jsonb(v_kinds)),
    p.joined_at
  );

  if g.phase = 'finished' then
    insert into public.identity_events (identity_id, event_type, title, description, metadata)
    values (v_identity, 'event_game_finished', 'EmmyTechooooo! result',
            'Finished #' || v_rank || ' with ' || p.score || ' points in "' || g.title || '"',
            v_game || jsonb_build_object('player_id', p.id, 'rank', v_rank, 'score', p.score,
                                         'correct_answers', p.correct_count));
  end if;

  update public.quiz_players
     set identity_id = v_identity, lead_id = v_lead.id, new_lead = v_new_lead,
         returning_kinds = v_kinds, linked_at = now()
   where id = p.id;

  return jsonb_build_object('player_id', p.id, 'identity_id', v_identity, 'lead_id', v_lead.id,
                            'new_lead', v_new_lead, 'returning_kinds', to_jsonb(v_kinds), 'already_linked', false);
end;
$$;

-- Links every player not linked yet. Safe to run again; run by Emmytech OS when the game
-- finishes and from the Game room's "Link to CRM" button.
create or replace function public.game_link_players(p_game_id uuid, p_limit integer default 3000)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_done integer := 0;
  v_result jsonb;
begin
  for v_id in
    select id from public.quiz_players
    where game_id = p_game_id and linked_at is null
    order by joined_at
    limit greatest(1, least(coalesce(p_limit, 3000), 10000))
  loop
    v_result := public.game_link_player(v_id);
    v_done := v_done + 1;
  end loop;
  update public.quiz_games set crm_linked_at = now() where id = p_game_id;
  return public.game_crm_summary(p_game_id) || jsonb_build_object('linked_now', v_done);
end;
$$;

-- Messaged / prize given / code used land on the lead and Identity timelines.
create or replace function public.game_player_timeline()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  g public.quiz_games;
  v_type text;
  v_title text;
  v_text text;
  v_data jsonb;
begin
  if new.identity_id is null then
    return new;
  end if;
  select * into g from public.quiz_games where id = new.game_id;
  v_data := jsonb_build_object('game_id', g.id, 'game_title', g.title, 'player_id', new.id, 'claim_code', new.claim_code);

  if old.messaged_at is null and new.messaged_at is not null then
    v_type := 'event_game_messaged';
    v_title := 'Messaged us on WhatsApp (EmmyTechooooo!)';
    v_text := 'Sent the claim message for code ' || new.claim_code || '.';
  elsif old.prize_given is null and new.prize_given is not null then
    v_type := 'event_game_prize_given';
    v_title := 'EmmyTechooooo! prize given';
    v_text := 'Prize handed over: ' || new.prize_given || '.';
    v_data := v_data || jsonb_build_object('prize', new.prize_given);
  elsif old.sale_order_id is null and new.sale_order_id is not null then
    v_type := 'event_game_code_used';
    v_title := 'Used EmmyTechooooo! code ' || new.claim_code;
    v_text := 'Discount code used ' || case when new.redeemed_where = 'stand' then 'at the event stand' else 'in a shop' end
              || coalesce(' on a sale of NGN ' || to_char(new.sale_amount, 'FM999,999,999'), '') || '.';
    v_data := v_data || jsonb_build_object('order_id', new.sale_order_id, 'where', new.redeemed_where, 'sale_amount', new.sale_amount);
  else
    return new;
  end if;

  insert into public.identity_events (identity_id, event_type, title, description, metadata)
  values (new.identity_id, v_type, v_title, v_text, v_data);
  if new.lead_id is not null then
    insert into public.lead_events (lead_id, event_type, event_title, event_description, event_data, created_at)
    values (new.lead_id, v_type, v_title, v_text, v_data, now());
  end if;
  return new;
end;
$$;
revoke all on function public.game_player_timeline() from public, anon, authenticated;

drop trigger if exists quiz_players_timeline on public.quiz_players;
create trigger quiz_players_timeline
after update of messaged_at, prize_given, sale_order_id on public.quiz_players
for each row execute function public.game_player_timeline();

-- A code linked to a real sale cannot be "un-used" by hand; cancel or delete the sale instead.
create or replace function public.game_protect_redemption()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.sale_order_id is not null and new.sale_order_id is not distinct from old.sale_order_id
     and (new.redeemed_at is null or new.redeemed_where is distinct from old.redeemed_where
          or new.sale_amount is distinct from old.sale_amount) then
    raise exception 'This code is linked to sale %. Cancel or delete that sale in Sales to free the code.',
      (select order_code from public.ops_orders where id = old.sale_order_id) using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.game_protect_redemption() from public, anon, authenticated;

drop trigger if exists quiz_players_protect_redemption on public.quiz_players;
create trigger quiz_players_protect_redemption
before update of redeemed_at, redeemed_where, sale_amount on public.quiz_players
for each row execute function public.game_protect_redemption();

-- A cancelled or deleted sale frees the code.
create or replace function public.game_release_code_on_cancel()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if (new.commercial_state = 'cancelled' and old.commercial_state is distinct from 'cancelled')
     or (new.deletion_status = 'deleted' and old.deletion_status is distinct from 'deleted') then
    update public.quiz_players
       set sale_order_id = null, redeemed_at = null, redeemed_where = null, sale_amount = null
     where sale_order_id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function public.game_release_code_on_cancel() from public, anon, authenticated;

drop trigger if exists ops_orders_release_game_code on public.ops_orders;
create trigger ops_orders_release_game_code
after update of commercial_state, deletion_status on public.ops_orders
for each row execute function public.game_release_code_on_cancel();

-- game_protect_redemption lets this through because sale_order_id changes in the same update.

-- ---------------------------------------------------------------------------
-- 4. Reading for the Game room and Claims desk
-- ---------------------------------------------------------------------------

create or replace function public.game_crm_summary(p_game_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'players', count(*),
    'linked', count(*) filter (where p.linked_at is not null),
    'not_linked', count(*) filter (where p.linked_at is null),
    'new_leads', count(*) filter (where p.new_lead),
    'returning', count(*) filter (where cardinality(p.returning_kinds) > 0),
    'spinners', count(*) filter (where 'spinner' = any (p.returning_kinds)),
    'customers', count(*) filter (where 'customer' = any (p.returning_kinds)),
    'existing_leads', count(*) filter (where 'lead' = any (p.returning_kinds)),
    'past_players', count(*) filter (where 'game' = any (p.returning_kinds)),
    'sales', count(*) filter (where p.sale_order_id is not null),
    'sales_stand', count(*) filter (where p.sale_order_id is not null and p.redeemed_where = 'stand'),
    'sales_shop', count(*) filter (where p.sale_order_id is not null and p.redeemed_where = 'shop'),
    'sales_total', coalesce(sum(o.total_amount) filter (where p.sale_order_id is not null), 0),
    'crm_linked_at', (select crm_linked_at from public.quiz_games where id = p_game_id)
  )
  from public.quiz_players p
  left join public.ops_orders o on o.id = p.sale_order_id
  where p.game_id = p_game_id;
$$;

create or replace function public.game_event_settings(p_game_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'game_id', g.id,
    'event_location_id', g.event_location_id,
    'event_location_name', l.name,
    'event_location_active', l.is_active,
    'event_location_created', g.event_location_created,
    'event_status', g.event_status,
    'event_closed_at', g.event_closed_at,
    'discount_stand_percent', g.discount_stand_percent,
    'discount_shop_percent', g.discount_shop_percent,
    'locations', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'code', x.code, 'type', x.location_type) order by x.name)
      from public.ops_locations x
      where x.is_active and x.location_type = 'store'
    ), '[]'::jsonb)
  )
  from public.quiz_games g
  left join public.ops_locations l on l.id = g.event_location_id
  where g.id = p_game_id;
$$;

create or replace function public.game_save_event_settings(p_game_id uuid, p_settings jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  g public.quiz_games;
  v_location uuid := nullif(p_settings->>'event_location_id', '')::uuid;
  v_new_name text := nullif(left(trim(coalesce(p_settings->>'new_location_name', '')), 80), '');
  v_stand numeric := nullif(p_settings->>'discount_stand_percent', '')::numeric;
  v_shop numeric := nullif(p_settings->>'discount_shop_percent', '')::numeric;
  v_code text;
  v_created boolean;
begin
  select * into g from public.quiz_games where id = p_game_id for update;
  if not found then
    raise exception 'Game not found.' using errcode = 'P0002';
  end if;
  v_created := g.event_location_created and v_location is not distinct from g.event_location_id;

  if v_new_name is not null then
    -- A new stand is a store-type location so stock can sit there and sales can be tagged to it.
    v_code := 'EVT-' || upper(left(regexp_replace(v_new_name, '[^A-Za-z0-9]', '', 'g'), 12)) || '-' || g.pin;
    insert into public.ops_locations (code, name, location_type, is_active)
    values (v_code, v_new_name, 'store', true)
    on conflict (code) do update set name = excluded.name, is_active = true
    returning id into v_location;
    v_created := true;
  elsif v_location is not null and not exists (
    select 1 from public.ops_locations where id = v_location and is_active and location_type = 'store'
  ) then
    raise exception 'Pick an active store location, or create the stand.' using errcode = '22023';
  end if;

  if g.event_location_id is not null and v_location is distinct from g.event_location_id
     and exists (select 1 from public.game_event_stock s where s.game_id = g.id) then
    raise exception 'Stock has already been moved for this game, so its event location cannot change.' using errcode = 'P0001';
  end if;

  update public.quiz_games
     set event_location_id = v_location,
         event_location_created = coalesce(v_created, false),
         discount_stand_percent = v_stand,
         discount_shop_percent = v_shop,
         discount_stand = coalesce(case when v_stand is not null then trim(to_char(v_stand, 'FM990.##')) || '% off at the stand' end, discount_stand),
         discount_shop = coalesce(case when v_shop is not null then trim(to_char(v_shop, 'FM990.##')) || '% off in our shops' end, discount_shop),
         updated_at = now()
   where id = g.id;
  perform public.quiz_publish_state(g.id);
  return public.game_event_settings(g.id);
end;
$$;

-- Stock at the event location, ready for the sale form.
create or replace function public.game_stand_stock(p_game_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with g as (select * from public.quiz_games where id = p_game_id)
  select jsonb_build_object(
    'location_id', (select event_location_id from g),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'inventory_item_id', i.id, 'name', i.name, 'sku', i.sku, 'category', i.category,
        'serial_tracking', i.serial_tracking, 'price', i.default_selling_price,
        'available', case when i.serial_tracking then (
            select count(*) from public.ops_inventory_units u
            where u.inventory_item_id = i.id and u.current_location_id = (select event_location_id from g) and u.status = 'available')
          else coalesce(a.available, 0) end,
        'units', case when i.serial_tracking then coalesce((
            select jsonb_agg(jsonb_build_object('id', u.id, 'serial', coalesce(u.serial_number, u.imei_1, u.imei_2), 'condition', u.condition) order by u.created_at)
            from public.ops_inventory_units u
            where u.inventory_item_id = i.id and u.current_location_id = (select event_location_id from g) and u.status = 'available'
          ), '[]'::jsonb) end
      ) order by i.name)
      from public.ops_inventory_items i
      left join public.ops_inventory_availability a
        on a.inventory_item_id = i.id and a.location_id = (select event_location_id from g)
      where i.is_active
        and (coalesce(a.available, 0) > 0 or exists (
          select 1 from public.ops_inventory_units u
          where u.inventory_item_id = i.id and u.current_location_id = (select event_location_id from g) and u.status = 'available'))
    ), '[]'::jsonb)
  );
$$;

-- CRM view of one player for the Claims desk.
create or replace function public.game_claim_crm(p_player_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'player_id', p.id,
    'identity_id', p.identity_id,
    'lead_id', p.lead_id,
    'lead_code', l.lead_code,
    'new_lead', p.new_lead,
    'returning_kinds', to_jsonb(p.returning_kinds),
    'linked_at', p.linked_at,
    'sale_order_id', p.sale_order_id,
    'sale_order_code', o.order_code,
    'sale_total', o.total_amount,
    'sale_location', bl.name,
    'event_location_id', g.event_location_id,
    'event_location_name', el.name,
    'event_status', g.event_status,
    'discount_stand_percent', g.discount_stand_percent,
    'discount_shop_percent', g.discount_shop_percent
  )
  from public.quiz_players p
  join public.quiz_games g on g.id = p.game_id
  left join public.leads l on l.id = p.lead_id
  left join public.ops_orders o on o.id = p.sale_order_id
  left join public.ops_locations bl on bl.id = o.branch_location_id
  left join public.ops_locations el on el.id = g.event_location_id
  where p.id = p_player_id;
$$;

-- ---------------------------------------------------------------------------
-- 5. Using a code: one real sale, once
-- ---------------------------------------------------------------------------

-- Checks a code can be used now. p_where: 'stand' or 'shop'.
create or replace function public.game_assert_code_usable(p public.quiz_players, g public.quiz_games, p_where text)
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if g.phase <> 'finished' then
    raise exception 'This game has not finished yet. Codes can be used once the game is over.' using errcode = 'P0001';
  end if;
  if p.messaged_at is null then
    raise exception 'No message, no prize: mark their WhatsApp message on the Claims desk first.' using errcode = 'P0001';
  end if;
  if p.sale_order_id is not null or p.redeemed_at is not null then
    raise exception 'Code % was already used%.', p.claim_code,
      coalesce(' on sale ' || (select order_code from public.ops_orders where id = p.sale_order_id), '') using errcode = 'P0001';
  end if;
  if now() > g.finished_at + make_interval(days => g.claim_days) then
    raise exception 'This code expired % days after the game.', g.claim_days using errcode = 'P0001';
  end if;
  if p_where = 'stand' then
    if g.event_status = 'closed' then
      raise exception 'The event has ended, so the stand discount is closed. The shop discount still works in our shops.' using errcode = 'P0001';
    end if;
    if g.event_location_id is null then
      raise exception 'Set the event location for this game first (Game settings).' using errcode = 'P0001';
    end if;
    if g.discount_stand_percent is null then
      raise exception 'Set the stand discount percentage for this game first (Game settings).' using errcode = 'P0001';
    end if;
  elsif p_where = 'shop' then
    if g.discount_shop_percent is null then
      raise exception 'This game has no shop discount.' using errcode = 'P0001';
    end if;
  else
    raise exception 'Unknown place.' using errcode = '22023';
  end if;
end;
$$;

-- Builds the sale lines with the code's discount. Prices always come from the product list;
-- the client only says what and how many.
create or replace function public.game_discounted_lines(p_items jsonb, p_location_id uuid, p_percent numeric, p_reason text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_item jsonb;
  v_inventory public.ops_inventory_items;
  v_unit public.ops_inventory_units;
  v_lines jsonb := '[]'::jsonb;
  v_qty integer;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one item.' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 20 then
    raise exception 'Too many lines in one sale.' using errcode = '22023';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into v_inventory from public.ops_inventory_items
    where id = nullif(v_item->>'inventory_item_id', '')::uuid and is_active;
    if not found then
      raise exception 'Item not found.' using errcode = 'P0002';
    end if;
    if coalesce(v_inventory.default_selling_price, 0) <= 0 then
      raise exception '% has no selling price yet.', v_inventory.name using errcode = 'P0001';
    end if;
    v_qty := coalesce(nullif(v_item->>'quantity', '')::integer, 1);
    if v_inventory.serial_tracking then
      select * into v_unit from public.ops_inventory_units
      where id = nullif(v_item->>'inventory_unit_id', '')::uuid and inventory_item_id = v_inventory.id;
      if not found then
        raise exception 'Pick the exact unit (serial) of %.', v_inventory.name using errcode = '22023';
      end if;
      if p_location_id is not null and v_unit.current_location_id is distinct from p_location_id then
        raise exception 'That % is not at the event location.', v_inventory.name using errcode = 'P0001';
      end if;
      v_qty := 1;
    end if;
    if v_qty < 1 or v_qty > 100 then
      raise exception 'Check the quantity of %.', v_inventory.name using errcode = '22023';
    end if;
    v_lines := v_lines || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'inventory_item_id', v_inventory.id,
      'inventory_unit_id', case when v_inventory.serial_tracking then v_unit.id end,
      'source_location_id', coalesce(p_location_id, nullif(v_item->>'source_location_id', '')::uuid),
      'quantity', v_qty,
      'final_unit_price', round(v_inventory.default_selling_price * (1 - p_percent / 100.0)),
      'admin_exception_reason', p_reason
    )));
  end loop;
  return v_lines;
end;
$$;

-- Stand sale: the whole Direct Sale in one step, at the event location.
-- p_payment: {"method": "cash|pos|bank_transfer|split|other", "reference": "..."}
create or replace function public.game_record_stand_sale(p_player_id uuid, p_items jsonb, p_payment jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  p public.quiz_players;
  g public.quiz_games;
  v_reason text;
  v_lines jsonb;
  v_order_id uuid;
  v_order public.ops_orders;
  v_method text := coalesce(nullif(p_payment->>'method', ''), 'cash');
  v_staff text;
begin
  if not public.is_marketing_staff() then
    raise exception 'Not authorized: Marketing access is required to record a stand sale.';
  end if;

  select * into p from public.quiz_players where id = p_player_id for update;
  if not found then
    raise exception 'Player not found.' using errcode = 'P0002';
  end if;
  select * into g from public.quiz_games where id = p.game_id;
  perform public.game_assert_code_usable(p, g, 'stand');
  if v_method not in ('bank_transfer', 'pos', 'cash', 'split', 'other') then
    raise exception 'Pick how they paid.' using errcode = '22023';
  end if;

  if p.identity_id is null then
    perform public.game_link_player(p.id);
    select * into p from public.quiz_players where id = p_player_id;
  end if;

  v_reason := 'EmmyTechooooo! code ' || p.claim_code || ' (' || trim(to_char(g.discount_stand_percent, 'FM990.##'))
              || '% stand discount, ' || g.title || ')';
  v_lines := public.game_discounted_lines(p_items, g.event_location_id, g.discount_stand_percent, v_reason);
  select coalesce(nullif(trim(name), ''), email) into v_staff from public.users where id = auth.uid();

  perform public.game_begin_elevation('stand_sale', g.id, p.id, g.event_location_id,
    'EmmyTechooooo! stand sale: ' || g.title || ', code ' || p.claim_code);

  v_order_id := public.sales_create_direct_sale_draft(
    p.identity_id, p.display_name, p.phone_normalized, null, v_lines, v_staff
  );
  update public.ops_orders
     set lead_id = coalesce(lead_id, p.lead_id),
         source_reference = 'emmytechooooo:' || p.claim_code,
         discount_reason = v_reason
   where id = v_order_id;

  perform public.sales_confirm_direct_sale(v_order_id);
  select * into v_order from public.ops_orders where id = v_order_id;
  perform public.ops_record_order_payment(
    v_order_id, v_order.total_amount, v_method,
    nullif(left(trim(coalesce(p_payment->>'reference', '')), 120), ''), now(),
    'EmmyTechooooo! stand sale, code ' || p.claim_code
  );
  perform public.sales_complete_direct_sale_handover(v_order_id);

  perform public.game_end_elevation('stand_sale');

  select * into v_order from public.ops_orders where id = v_order_id;
  update public.quiz_players
     set sale_order_id = v_order_id, redeemed_at = now(), redeemed_where = 'stand',
         sale_amount = round(v_order.total_amount)::integer
   where id = p.id;

  return jsonb_build_object(
    'order_id', v_order_id, 'order_code', v_order.order_code, 'total_amount', v_order.total_amount,
    'subtotal', v_order.subtotal, 'discount_amount', v_order.discount_amount,
    'claim', public.quiz_claim_info(p.id), 'crm', public.game_claim_crm(p.id)
  );
end;
$$;

-- Find a code for the Sales form. Codes are unique inside a game, so a phone number picks
-- the right player when two live games share a code.
create or replace function public.game_check_code(p_code text, p_phone text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_q text := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
  v_code text;
  v_digits text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
  v_count integer;
  p public.quiz_players;
  g public.quiz_games;
  v_problem text;
begin
  if not (public.staff_has_capability('sales.direct.manage') or public.is_marketing_staff()) then
    raise exception 'Not authorized';
  end if;
  if v_q !~ '^(EMT-?)?[0-9]{4}$' then
    raise exception 'A game code looks like EMT-4821.' using errcode = '22023';
  end if;
  v_code := 'EMT-' || right(v_q, 4);

  select count(*) into v_count
  from public.quiz_players qp join public.quiz_games qg on qg.id = qp.game_id
  where qp.claim_code = v_code and qg.phase = 'finished'
    and now() <= qg.finished_at + make_interval(days => qg.claim_days)
    and (length(v_digits) < 10 or right(qp.phone_normalized, 10) = v_digits);
  if v_count = 0 then
    raise exception 'No live game code % found%. Check the code, or it may have expired.', v_code,
      case when length(v_digits) >= 10 then ' for that phone number' else '' end using errcode = 'P0002';
  end if;
  if v_count > 1 then
    raise exception 'Two games use code %. Type the customer''s phone number too.', v_code using errcode = 'P0001';
  end if;

  select qp.* into p
  from public.quiz_players qp join public.quiz_games qg on qg.id = qp.game_id
  where qp.claim_code = v_code and qg.phase = 'finished'
    and now() <= qg.finished_at + make_interval(days => qg.claim_days)
    and (length(v_digits) < 10 or right(qp.phone_normalized, 10) = v_digits);
  select * into g from public.quiz_games where id = p.game_id;

  begin
    perform public.game_assert_code_usable(p, g, 'shop');
  exception when others then
    v_problem := sqlerrm;
  end;

  return jsonb_build_object(
    'player_id', p.id, 'claim_code', p.claim_code, 'name', p.display_name, 'phone', p.phone_normalized,
    'identity_id', p.identity_id, 'game_title', g.title, 'percent', g.discount_shop_percent,
    'expires_at', g.finished_at + make_interval(days => g.claim_days),
    'usable', v_problem is null, 'problem', v_problem
  );
end;
$$;

-- Shop sale with a code: creates the Direct Sale draft with the shop discount. Confirm,
-- payment and handover then follow the normal Direct Sale steps.
create or replace function public.game_create_code_sale_draft(
  p_code text,
  p_phone text,
  p_identity_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_customer_email text,
  p_items jsonb,
  p_sales_staff_name text default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_check jsonb;
  p public.quiz_players;
  g public.quiz_games;
  v_reason text;
  v_lines jsonb;
  v_item jsonb;
  v_order_id uuid;
  v_order public.ops_orders;
begin
  if not public.staff_has_capability('sales.direct.manage') then
    raise exception 'Not authorized';
  end if;
  v_check := public.game_check_code(p_code, p_phone);
  select * into p from public.quiz_players where id = (v_check->>'player_id')::uuid for update;
  select * into g from public.quiz_games where id = p.game_id;
  perform public.game_assert_code_usable(p, g, 'shop');

  v_reason := 'EmmyTechooooo! code ' || p.claim_code || ' (' || trim(to_char(g.discount_shop_percent, 'FM990.##'))
              || '% shop discount, ' || g.title || ')';
  -- Shop lines keep the location the staff picked for each line.
  v_lines := public.game_discounted_lines(p_items, null, g.discount_shop_percent, v_reason);
  for v_item in select * from jsonb_array_elements(v_lines) loop
    if v_item->>'source_location_id' is null and v_item->>'inventory_unit_id' is null then
      raise exception 'Pick the stock location for every line.' using errcode = '22023';
    end if;
  end loop;

  perform public.game_begin_elevation('code_draft', g.id, p.id, null, v_reason);
  v_order_id := public.sales_create_direct_sale_draft(
    p_identity_id, p_customer_name, p_customer_phone, p_customer_email, v_lines, p_sales_staff_name
  );
  perform public.game_end_elevation('code_draft');

  update public.ops_orders
     set source_reference = 'emmytechooooo:' || p.claim_code, discount_reason = v_reason
   where id = v_order_id
  returning * into v_order;
  update public.quiz_players
     set sale_order_id = v_order_id, redeemed_at = now(), redeemed_where = 'shop',
         sale_amount = round(v_order.total_amount)::integer
   where id = p.id;

  return jsonb_build_object('order_id', v_order_id, 'order_code', v_order.order_code,
                            'total_amount', v_order.total_amount, 'discount_amount', v_order.discount_amount,
                            'claim_code', p.claim_code, 'percent', g.discount_shop_percent);
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Event stock
-- ---------------------------------------------------------------------------

-- p_lines: [{"inventory_item_id": "...", "from_location_id": "...", "quantity": 3}
--           or {"inventory_unit_id": "..."} for a serialised unit]
create or replace function public.game_move_stock_to_event(p_game_id uuid, p_lines jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  g public.quiz_games;
  v_line jsonb;
  v_unit public.ops_inventory_units;
  v_item uuid;
  v_from uuid;
  v_qty integer;
  v_transfer uuid;
  v_moved integer := 0;
begin
  if not (public.is_marketing_staff() or public.staff_has_capability('operations.transfer.manage')) then
    raise exception 'Not authorized';
  end if;
  select * into g from public.quiz_games where id = p_game_id for update;
  if not found then
    raise exception 'Game not found.' using errcode = 'P0002';
  end if;
  if g.event_location_id is null then
    raise exception 'Set the event location first.' using errcode = 'P0001';
  end if;
  if g.event_status = 'closed' then
    raise exception 'This event has ended.' using errcode = 'P0001';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Add at least one item to move.' using errcode = '22023';
  end if;

  perform public.game_begin_elevation('event_stock', g.id, null, g.event_location_id, 'EmmyTechooooo! event stock');

  for v_line in select * from jsonb_array_elements(p_lines) loop
    if nullif(v_line->>'inventory_unit_id', '') is not null then
      select * into v_unit from public.ops_inventory_units
      where id = (v_line->>'inventory_unit_id')::uuid for update;
      if not found or v_unit.status <> 'available' then
        raise exception 'A selected unit is not available.' using errcode = 'P0001';
      end if;
      if v_unit.current_location_id = g.event_location_id then
        continue;
      end if;
      -- Serialised stock is tracked by each unit's location (no quantity movement), as in Direct Sale.
      update public.ops_inventory_units
         set current_location_id = g.event_location_id,
             note = trim(coalesce(note, '') || ' Moved to ' || (select name from public.ops_locations where id = g.event_location_id) || ' for EmmyTechooooo! ' || g.title || '.')
       where id = v_unit.id;
      insert into public.game_event_stock (game_id, direction, inventory_item_id, inventory_unit_id, from_location_id, to_location_id, quantity, moved_by)
      values (g.id, 'to_event', v_unit.inventory_item_id, v_unit.id, v_unit.current_location_id, g.event_location_id, 1, auth.uid());
      v_moved := v_moved + 1;
    else
      v_item := nullif(v_line->>'inventory_item_id', '')::uuid;
      v_from := nullif(v_line->>'from_location_id', '')::uuid;
      v_qty := coalesce(nullif(v_line->>'quantity', '')::integer, 0);
      if v_item is null or v_from is null or v_qty <= 0 then
        raise exception 'Each line needs an item, the store it comes from and a quantity.' using errcode = '22023';
      end if;
      v_transfer := public.ops_start_stock_transfer(
        v_item, v_from, g.event_location_id, v_qty, null, null, 'other', auth.uid(), null, null, null,
        'EmmyTechooooo! event stock', 'Sent to the event for ' || g.title
      );
      perform public.ops_receive_stock_transfer(v_transfer, 'Arrived at the event stand');
      insert into public.game_event_stock (game_id, direction, inventory_item_id, from_location_id, to_location_id, quantity, transfer_id, moved_by)
      values (g.id, 'to_event', v_item, v_from, g.event_location_id, v_qty, v_transfer, auth.uid());
      v_moved := v_moved + v_qty;
    end if;
  end loop;

  perform public.game_end_elevation('event_stock');
  return public.game_event_stock_summary(g.id) || jsonb_build_object('moved_now', v_moved);
end;
$$;

-- End event: everything unsold goes back to the store it came from. Serialised units go back
-- to their own store. Quantity stock is shared back in proportion to what each store sent
-- (any odd unit goes to the store that sent the most).
create or replace function public.game_end_event(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  g public.quiz_games;
  r record;
  o record;
  v_available bigint;
  v_left bigint;
  v_back integer;
  v_transfer uuid;
  v_returned integer := 0;
  v_unit record;
begin
  if not (public.is_marketing_staff() or public.staff_has_capability('operations.transfer.manage')) then
    raise exception 'Not authorized';
  end if;
  select * into g from public.quiz_games where id = p_game_id for update;
  if not found then
    raise exception 'Game not found.' using errcode = 'P0002';
  end if;
  if g.event_status = 'closed' then
    raise exception 'This event has already ended.' using errcode = 'P0001';
  end if;

  perform public.game_begin_elevation('event_stock', g.id, null, g.event_location_id, 'EmmyTechooooo! end of event');

  if g.event_location_id is not null then
    -- Serialised units still available at the stand go back to their own store.
    for v_unit in
      select distinct on (s.inventory_unit_id) s.inventory_unit_id, s.inventory_item_id, s.from_location_id
      from public.game_event_stock s
      join public.ops_inventory_units u on u.id = s.inventory_unit_id
      where s.game_id = g.id and s.direction = 'to_event' and s.inventory_unit_id is not null
        and u.current_location_id = g.event_location_id and u.status = 'available'
      order by s.inventory_unit_id, s.created_at desc
    loop
      update public.ops_inventory_units
         set current_location_id = v_unit.from_location_id,
             note = trim(coalesce(note, '') || ' Back from EmmyTechooooo! ' || g.title || '.')
       where id = v_unit.inventory_unit_id;
      insert into public.game_event_stock (game_id, direction, inventory_item_id, inventory_unit_id, from_location_id, to_location_id, quantity, moved_by)
      values (g.id, 'back_to_store', v_unit.inventory_item_id, v_unit.inventory_unit_id, g.event_location_id, v_unit.from_location_id, 1, auth.uid());
      v_returned := v_returned + 1;
    end loop;

    -- Quantity stock, item by item.
    for r in
      select s.inventory_item_id, sum(s.quantity)::bigint as sent
      from public.game_event_stock s
      where s.game_id = g.id and s.direction = 'to_event' and s.inventory_unit_id is null
      group by s.inventory_item_id
    loop
      select coalesce(available, 0) into v_available from public.ops_inventory_availability
      where inventory_item_id = r.inventory_item_id and location_id = g.event_location_id;
      v_available := least(coalesce(v_available, 0), r.sent);
      v_left := v_available;
      continue when v_available <= 0;
      for o in
        select s.from_location_id, sum(s.quantity)::bigint as sent
        from public.game_event_stock s
        where s.game_id = g.id and s.direction = 'to_event' and s.inventory_unit_id is null
          and s.inventory_item_id = r.inventory_item_id
        group by s.from_location_id
        order by sum(s.quantity) desc, s.from_location_id
      loop
        v_back := floor(v_available::numeric * o.sent / r.sent);
        v_back := least(v_back, v_left);
        if v_back > 0 then
          v_transfer := public.ops_start_stock_transfer(
            r.inventory_item_id, g.event_location_id, o.from_location_id, v_back, null, null, 'other', auth.uid(),
            null, null, null, 'EmmyTechooooo! end of event', 'Unsold stock back from ' || g.title
          );
          insert into public.game_event_stock (game_id, direction, inventory_item_id, from_location_id, to_location_id, quantity, transfer_id, moved_by)
          values (g.id, 'back_to_store', r.inventory_item_id, g.event_location_id, o.from_location_id, v_back, v_transfer, auth.uid());
          v_left := v_left - v_back;
          v_returned := v_returned + v_back;
        end if;
      end loop;
      -- Rounding leftovers go to the store that sent the most.
      if v_left > 0 then
        select s.from_location_id into o
        from public.game_event_stock s
        where s.game_id = g.id and s.direction = 'to_event' and s.inventory_unit_id is null
          and s.inventory_item_id = r.inventory_item_id
        group by s.from_location_id
        order by sum(s.quantity) desc, s.from_location_id
        limit 1;
        v_transfer := public.ops_start_stock_transfer(
          r.inventory_item_id, g.event_location_id, o.from_location_id, v_left::integer, null, null, 'other', auth.uid(),
          null, null, null, 'EmmyTechooooo! end of event', 'Unsold stock back from ' || g.title
        );
        insert into public.game_event_stock (game_id, direction, inventory_item_id, from_location_id, to_location_id, quantity, transfer_id, moved_by)
        values (g.id, 'back_to_store', r.inventory_item_id, g.event_location_id, o.from_location_id, v_left::integer, v_transfer, auth.uid());
        v_returned := v_returned + v_left::integer;
      end if;
    end loop;
  end if;

  perform public.game_end_elevation('event_stock');

  update public.quiz_games set event_status = 'closed', event_closed_at = now(), updated_at = now() where id = g.id;
  return public.game_event_stock_summary(g.id) || jsonb_build_object('returned_now', v_returned);
end;
$$;

-- Quantity stock sent back is "In transit" until each store receives it in Operations >
-- Transfers, like any other transfer. That is how the store confirms it arrived.

create or replace function public.game_event_stock_summary(p_game_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'event_status', g.event_status,
    'event_closed_at', g.event_closed_at,
    'event_location_id', g.event_location_id,
    'event_location_name', l.name,
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object(
        'inventory_item_id', x.inventory_item_id, 'name', i.name, 'serial_tracking', i.serial_tracking,
        'store_id', x.store_id, 'store', sl.name, 'sent', x.sent, 'returned', x.returned
      ) order by i.name, sl.name)
      from (
        select s.inventory_item_id,
               case when s.direction = 'to_event' then s.from_location_id else s.to_location_id end as store_id,
               sum(s.quantity) filter (where s.direction = 'to_event') as sent,
               coalesce(sum(s.quantity) filter (where s.direction = 'back_to_store'), 0) as returned
        from public.game_event_stock s
        where s.game_id = g.id
        group by 1, 2
      ) x
      join public.ops_inventory_items i on i.id = x.inventory_item_id
      left join public.ops_locations sl on sl.id = x.store_id
    ), '[]'::jsonb),
    'sold_at_event', coalesce((
      select jsonb_build_object('orders', count(o.id), 'total', coalesce(sum(o.total_amount), 0))
      from public.quiz_players qp join public.ops_orders o on o.id = qp.sale_order_id
      where qp.game_id = g.id and qp.redeemed_where = 'stand'
    ), '{}'::jsonb)
  )
  from public.quiz_games g
  left join public.ops_locations l on l.id = g.event_location_id
  where g.id = p_game_id;
$$;

-- Stock the Marketing team can pick from when filling the stand (active stores only).
create or replace function public.game_store_stock(p_query text default null)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.name, x.location_name), '[]'::jsonb)
  from (
    select i.id as inventory_item_id, i.name, i.sku, i.serial_tracking, i.default_selling_price as price,
           l.id as location_id, l.name as location_name,
           case when i.serial_tracking then (
             select count(*) from public.ops_inventory_units u
             where u.inventory_item_id = i.id and u.current_location_id = l.id and u.status = 'available')
           else coalesce(a.available, 0) end as available,
           case when i.serial_tracking then coalesce((
             select jsonb_agg(jsonb_build_object('id', u.id, 'serial', coalesce(u.serial_number, u.imei_1, u.imei_2)) order by u.created_at)
             from public.ops_inventory_units u
             where u.inventory_item_id = i.id and u.current_location_id = l.id and u.status = 'available'), '[]'::jsonb)
           end as units
    from public.ops_inventory_items i
    cross join public.ops_locations l
    left join public.ops_inventory_availability a on a.inventory_item_id = i.id and a.location_id = l.id
    where i.is_active and l.is_active and l.location_type = 'store'
      and l.code not like 'EVT-%'
      and (nullif(trim(coalesce(p_query, '')), '') is null
           or i.name ilike '%' || trim(p_query) || '%' or i.sku ilike '%' || trim(p_query) || '%')
    limit 400
  ) x
  where x.available > 0;
$$;

-- ---------------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------------

-- Internal helpers: nobody calls these directly.
revoke all on function public.game_elevation_active(text) from public, anon, authenticated;
revoke all on function public.game_begin_elevation(text, uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.game_end_elevation(text) from public, anon, authenticated;
revoke all on function public.game_identity_for_phone(text) from public, anon, authenticated;
revoke all on function public.game_returning_kinds(uuid, uuid) from public, anon, authenticated;
revoke all on function public.game_assert_code_usable(public.quiz_players, public.quiz_games, text) from public, anon, authenticated;
revoke all on function public.game_discounted_lines(jsonb, uuid, numeric, text) from public, anon, authenticated;

-- Called by Emmytech OS's /api/marketing/game route after it checks Marketing access.
revoke all on function public.game_link_player(uuid) from public, anon, authenticated;
revoke all on function public.game_link_players(uuid, integer) from public, anon, authenticated;
revoke all on function public.game_crm_summary(uuid) from public, anon, authenticated;
revoke all on function public.game_event_settings(uuid) from public, anon, authenticated;
revoke all on function public.game_save_event_settings(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.game_stand_stock(uuid) from public, anon, authenticated;
revoke all on function public.game_claim_crm(uuid) from public, anon, authenticated;
revoke all on function public.game_event_stock_summary(uuid) from public, anon, authenticated;
revoke all on function public.game_store_stock(text) from public, anon, authenticated;
grant execute on function public.game_link_player(uuid) to service_role;
grant execute on function public.game_link_players(uuid, integer) to service_role;
grant execute on function public.game_crm_summary(uuid) to service_role;
grant execute on function public.game_event_settings(uuid) to service_role;
grant execute on function public.game_save_event_settings(uuid, jsonb) to service_role;
grant execute on function public.game_stand_stock(uuid) to service_role;
grant execute on function public.game_claim_crm(uuid) to service_role;
grant execute on function public.game_event_stock_summary(uuid) to service_role;
grant execute on function public.game_store_stock(text) to service_role;

-- Run as the signed-in staff member, so Sales and Operations record who did it.
-- Each one checks the role itself.
revoke all on function public.game_record_stand_sale(uuid, jsonb, jsonb) from public, anon;
revoke all on function public.game_check_code(text, text) from public, anon;
revoke all on function public.game_create_code_sale_draft(text, text, uuid, text, text, text, jsonb, text) from public, anon;
revoke all on function public.game_move_stock_to_event(uuid, jsonb) from public, anon;
revoke all on function public.game_end_event(uuid) from public, anon;
grant execute on function public.game_record_stand_sale(uuid, jsonb, jsonb) to authenticated;
grant execute on function public.game_check_code(text, text) to authenticated;
grant execute on function public.game_create_code_sale_draft(text, text, uuid, text, text, text, jsonb, text) to authenticated;
grant execute on function public.game_move_stock_to_event(uuid, jsonb) to authenticated;
grant execute on function public.game_end_event(uuid) to authenticated;
