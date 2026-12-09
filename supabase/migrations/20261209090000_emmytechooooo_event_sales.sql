-- EmmyTechooooo! event sales: anyone at the stand can be sold to from the Game room.
--
-- Before: a stand sale could only be recorded on the Claims desk, for a player with a game code.
-- Now the Game room has "Record a sale" for every customer at the stand:
--   * with a game code  -> the same code sale as before (stand discount, code used once);
--   * without a code    -> a walk-in sale at the normal price, matched to the CRM by phone.
-- Both are full Direct Sales (confirmed, paid, handed over) tagged to the event location, through
-- the same one-transaction permission the code sale already uses.

-- ---------------------------------------------------------------------------
-- 1. Look up a code for this game (shows the discount before the sale is confirmed)
-- ---------------------------------------------------------------------------
create or replace function public.game_event_code_check(p_game_id uuid, p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_q text := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
  v_code text;
  p public.quiz_players;
  g public.quiz_games;
  v_problem text;
begin
  if not public.is_marketing_staff() then
    raise exception 'Not authorized: Marketing access is required.';
  end if;
  if v_q !~ '^(EMT-?)?[0-9]{4}$' then
    raise exception 'A game code looks like EMT-4821.' using errcode = '22023';
  end if;
  v_code := 'EMT-' || right(v_q, 4);

  select * into g from public.quiz_games where id = p_game_id;
  if not found then
    raise exception 'Game not found.' using errcode = 'P0002';
  end if;
  select * into p from public.quiz_players where game_id = g.id and claim_code = v_code;
  if not found then
    raise exception 'No player in this game has code %.', v_code using errcode = 'P0002';
  end if;

  begin
    perform public.game_assert_code_usable(p, g, 'stand');
  exception when others then
    v_problem := sqlerrm;
  end;

  return jsonb_build_object(
    'player_id', p.id, 'claim_code', p.claim_code, 'name', p.display_name, 'phone', p.phone_normalized,
    'percent', g.discount_stand_percent, 'usable', v_problem is null, 'problem', v_problem
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Record a sale at the stand, with or without a code
-- p_customer: {"code": "EMT-4821"}  or  {"name": "Ada Okafor", "phone": "0803..."}
-- p_payment:  {"method": "cash|pos|bank_transfer|split|other", "reference": "..."}
-- ---------------------------------------------------------------------------
create or replace function public.game_record_event_sale(
  p_game_id uuid, p_customer jsonb, p_items jsonb, p_payment jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  g public.quiz_games;
  v_code text := upper(regexp_replace(coalesce(p_customer->>'code', ''), '\s', '', 'g'));
  v_player uuid;
  v_name text := left(btrim(regexp_replace(coalesce(p_customer->>'name', ''), '\s+', ' ', 'g')), 80);
  v_phone text := regexp_replace(coalesce(p_customer->>'phone', ''), '\D', '', 'g');
  v_identity uuid;
  v_lines jsonb;
  v_order_id uuid;
  v_order public.ops_orders;
  v_method text := coalesce(nullif(p_payment->>'method', ''), 'cash');
  v_staff text;
  v_reason text;
begin
  if not public.is_marketing_staff() then
    raise exception 'Not authorized: Marketing access is required to record a stand sale.';
  end if;

  select * into g from public.quiz_games where id = p_game_id;
  if not found then
    raise exception 'Game not found.' using errcode = 'P0002';
  end if;
  if g.event_status = 'closed' then
    raise exception 'The event has ended, so stand sales are closed.' using errcode = 'P0001';
  end if;
  if g.event_location_id is null then
    raise exception 'Set and save the event location in the Game room first.' using errcode = 'P0001';
  end if;

  -- With a code: exactly the existing code sale (discount, code used once, claim updated).
  if v_code <> '' then
    if v_code !~ '^(EMT-?)?[0-9]{4}$' then
      raise exception 'A game code looks like EMT-4821.' using errcode = '22023';
    end if;
    v_code := 'EMT-' || right(v_code, 4);
    select id into v_player from public.quiz_players where game_id = g.id and claim_code = v_code;
    if v_player is null then
      raise exception 'No player in this game has code %.', v_code using errcode = 'P0002';
    end if;
    return public.game_record_stand_sale(v_player, p_items, p_payment)
           || jsonb_build_object('walk_in', false);
  end if;

  -- Walk-in: normal price, customer found or created in the CRM by phone.
  if length(v_name) < 2 then
    raise exception 'Type the customer''s name.' using errcode = '22023';
  end if;
  -- Same phone rule as the game's players (0803... and +234 803... become 234803...).
  v_phone := public.quiz_normalize_phone(v_phone);
  if v_phone is null or length(v_phone) < 10 then
    raise exception 'Type the customer''s phone number (at least 10 digits).' using errcode = '22023';
  end if;
  if v_method not in ('bank_transfer', 'pos', 'cash', 'split', 'other') then
    raise exception 'Pick how they paid.' using errcode = '22023';
  end if;

  v_identity := public.game_identity_for_phone(v_phone);
  if v_identity is null then
    v_identity := public.upsert_identity_from_signals(
      jsonb_build_array(jsonb_build_object('type', 'phone', 'value', v_phone)),
      v_name, v_phone, null, 'emmytechooooo_stand'
    );
  end if;

  -- Prices from the product list at full price: drop the computed price so the sale uses the list price.
  select jsonb_agg(e - 'final_unit_price' - 'admin_exception_reason')
    into v_lines
    from jsonb_array_elements(public.game_discounted_lines(p_items, g.event_location_id, 0, null)) e;

  v_reason := 'EmmyTechooooo! stand sale (walk-in), ' || g.title;
  select coalesce(nullif(trim(name), ''), email) into v_staff from public.users where id = auth.uid();

  perform public.game_begin_elevation('stand_sale', g.id, null, g.event_location_id, v_reason);

  v_order_id := public.sales_create_direct_sale_draft(v_identity, v_name, v_phone, null, v_lines, v_staff);
  update public.ops_orders
     set source_reference = 'emmytechooooo-stand:' || g.id
   where id = v_order_id;

  perform public.sales_confirm_direct_sale(v_order_id);
  select * into v_order from public.ops_orders where id = v_order_id;
  perform public.ops_record_order_payment(
    v_order_id, v_order.total_amount, v_method,
    nullif(left(trim(coalesce(p_payment->>'reference', '')), 120), ''), now(),
    v_reason
  );
  perform public.sales_complete_direct_sale_handover(v_order_id);

  perform public.game_end_elevation('stand_sale');

  select * into v_order from public.ops_orders where id = v_order_id;
  return jsonb_build_object(
    'order_id', v_order_id, 'order_code', v_order.order_code, 'total_amount', v_order.total_amount,
    'subtotal', v_order.subtotal, 'discount_amount', v_order.discount_amount, 'walk_in', true
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. The stand summary counts walk-in sales too
-- ---------------------------------------------------------------------------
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
      select jsonb_build_object(
        'orders', count(*),
        'total', coalesce(sum(s.total_amount), 0),
        'with_code', count(*) filter (where not s.walk_in),
        'walk_in', count(*) filter (where s.walk_in)
      )
      from (
        select o.total_amount, false as walk_in
        from public.quiz_players qp join public.ops_orders o on o.id = qp.sale_order_id
        where qp.game_id = g.id and qp.redeemed_where = 'stand'
        union all
        select o.total_amount, true
        from public.ops_orders o
        where o.source_reference = 'emmytechooooo-stand:' || g.id
          and coalesce(o.commercial_state, '') <> 'cancelled'
          and coalesce(o.deletion_status, 'none') <> 'deleted'
      ) s
    ), '{}'::jsonb)
  )
  from public.quiz_games g
  left join public.ops_locations l on l.id = g.event_location_id
  where g.id = p_game_id;
$$;

revoke all on function public.game_event_code_check(uuid, text) from public, anon;
revoke all on function public.game_record_event_sale(uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.game_event_code_check(uuid, text) to authenticated, service_role;
grant execute on function public.game_record_event_sale(uuid, jsonb, jsonb, jsonb) to authenticated;
