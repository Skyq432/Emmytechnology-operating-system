-- ═══════════════════════════════════════════════════════════════════
-- EmmyTech OS · Operations · Inventory that stays correct
-- ═══════════════════════════════════════════════════════════════════
-- • correct a count, or take out damaged, lost or used items, with a reason
-- • edit an item, archive it, bring it back; full stock history per item
-- • add, rename and close stores
-- • stock taken from a supplier: "paid or owing?", finished as a bill in Payables
-- • sales typed by hand: match them to stock so the count goes down
--
-- New tables and functions only. Nothing already recorded is changed.
-- Every stock change is a new row in ops_stock_movements, never an edit.
-- ═══════════════════════════════════════════════════════════════════

-- ── Items ───────────────────────────────────────────────────────────
create or replace function public.ops_update_inventory_item(
  p_inventory_item_id uuid, p_name text, p_item_type text, p_brand text, p_model text, p_category text, p_condition text,
  p_unit text, p_reorder_level integer, p_unit_cost numeric, p_supplier_id uuid, p_description text
)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.staff_has_capability('operations.inventory.manage') then raise exception 'Not authorized' using errcode = '42501'; end if;
  if nullif(btrim(coalesce(p_name, '')), '') is null then raise exception 'Item name is required'; end if;
  if p_item_type is null or p_item_type not in ('laptop','phone','accessory','solar','other') then raise exception 'Choose the item type'; end if;
  if coalesce(p_reorder_level, 0) < 0 then raise exception 'The reorder level cannot be negative'; end if;
  if p_unit_cost < 0 then raise exception 'The base price cannot be negative'; end if;
  update public.ops_inventory_items set
    name = btrim(p_name), item_type = p_item_type, brand = nullif(btrim(coalesce(p_brand, '')), ''), model = nullif(btrim(coalesce(p_model, '')), ''),
    category = nullif(btrim(coalesce(p_category, '')), ''), default_condition = nullif(btrim(coalesce(p_condition, '')), ''),
    unit = coalesce(nullif(btrim(coalesce(p_unit, '')), ''), 'item'), reorder_level = coalesce(p_reorder_level, 0),
    default_unit_cost = p_unit_cost, preferred_supplier_id = p_supplier_id, description = nullif(btrim(coalesce(p_description, '')), '')
  where id = p_inventory_item_id;
  if not found then raise exception 'Inventory item not found'; end if;
end;
$$;

create or replace function public.ops_set_inventory_item_active(p_inventory_item_id uuid, p_active boolean)
returns void language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.staff_has_capability('operations.inventory.manage') then raise exception 'Not authorized' using errcode = '42501'; end if;
  perform 1 from public.ops_inventory_items where id = p_inventory_item_id for update;
  if not found then raise exception 'Inventory item not found'; end if;
  if not coalesce(p_active, false) and (
       exists (select 1 from public.ops_inventory_availability a where a.inventory_item_id = p_inventory_item_id and (a.on_hand <> 0 or a.reserved <> 0))
    or exists (select 1 from public.ops_inventory_units u where u.inventory_item_id = p_inventory_item_id and u.status not in ('sold','retired'))) then
    raise exception 'This item still has stock. Bring the count to zero before archiving it';
  end if;
  update public.ops_inventory_items set is_active = coalesce(p_active, false) where id = p_inventory_item_id;
end;
$$;

-- p_kind: 'count' sets the shelf count to p_quantity; the others take p_quantity out.
create or replace function public.ops_adjust_inventory_stock(p_inventory_item_id uuid, p_location_id uuid, p_kind text, p_quantity integer, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_serial boolean;
  v_on_hand bigint;
  v_reserved bigint;
  v_delta bigint;
  v_type text;
begin
  if not public.staff_has_capability('operations.inventory.manage') then raise exception 'Not authorized' using errcode = '42501'; end if;
  -- Locked, so two people correcting the same item cannot both work from the old count.
  select i.serial_tracking into v_serial from public.ops_inventory_items i where i.id = p_inventory_item_id for update;
  if not found then raise exception 'Inventory item not found'; end if;
  if v_serial then raise exception 'This item is tracked by Serial/IMEI. Change the device instead'; end if;
  if not exists (select 1 from public.ops_locations l where l.id = p_location_id and l.is_active and l.location_type <> 'transit') then raise exception 'Choose the store'; end if;
  if p_kind is null or p_kind not in ('count','damaged','lost','used') then raise exception 'Choose what happened'; end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then raise exception 'Write a short reason'; end if;
  if p_quantity is null or p_quantity < 0 or (p_kind <> 'count' and p_quantity = 0) then raise exception 'Enter how many'; end if;

  select a.on_hand, a.reserved into v_on_hand, v_reserved from public.ops_inventory_availability a
  where a.inventory_item_id = p_inventory_item_id and a.location_id = p_location_id;
  v_on_hand := coalesce(v_on_hand, 0);
  v_reserved := coalesce(v_reserved, 0);
  v_delta := case when p_kind = 'count' then p_quantity - v_on_hand else -p_quantity end;
  if v_delta = 0 then raise exception 'The count is already %', v_on_hand; end if;
  if v_on_hand + v_delta < 0 then raise exception 'Only % on hand in this store', v_on_hand; end if;
  if v_delta < 0 and v_on_hand + v_delta < v_reserved then raise exception '% of these are kept for customer orders', v_reserved; end if;

  v_type := case p_kind when 'damaged' then 'damaged' when 'lost' then 'lost' when 'used' then 'other_out'
                        else case when v_delta > 0 then 'adjustment_in' else 'adjustment_out' end end;
  perform public.ops_create_stock_movement(p_inventory_item_id, p_location_id, v_type, v_delta::integer, 'stock_correction', p_inventory_item_id, left(btrim(p_reason), 300));
  return jsonb_build_object('on_hand', v_on_hand + v_delta, 'change', v_delta);
end;
$$;

-- A tracked device: move it, or mark it faulty, returned or retired. Orders own 'reserved', 'sold' and 'in_transit'.
create or replace function public.ops_update_inventory_unit(p_unit_id uuid, p_status text, p_location_id uuid, p_condition text, p_note text)
returns void language plpgsql volatile security definer set search_path = public as $$
declare v_status text;
begin
  if not public.staff_has_capability('operations.inventory.manage') then raise exception 'Not authorized' using errcode = '42501'; end if;
  select u.status into v_status from public.ops_inventory_units u where u.id = p_unit_id for update;
  if not found then raise exception 'Device not found'; end if;
  if v_status in ('reserved','sold','in_transit','repair') then raise exception 'This device is %. Change it from its order, transfer or repair', replace(v_status, '_', ' '); end if;
  if p_status is null or p_status not in ('available','returned','faulty','retired') then raise exception 'Choose the status'; end if;
  if not exists (select 1 from public.ops_locations l where l.id = p_location_id and l.is_active and l.location_type <> 'transit') then raise exception 'Choose the store'; end if;
  update public.ops_inventory_units set status = p_status, current_location_id = p_location_id,
    condition = nullif(btrim(coalesce(p_condition, '')), ''), note = nullif(btrim(coalesce(p_note, '')), '') where id = p_unit_id;
end;
$$;

create or replace function public.ops_inventory_item_history(p_inventory_item_id uuid, p_limit integer default 100)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.staff_has_capability('operations.inventory.read') then raise exception 'Not authorized' using errcode = '42501'; end if;
  return jsonb_build_object(
    'total', (select count(*) from public.ops_stock_movements m where m.inventory_item_id = p_inventory_item_id),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', h.id, 'at', h.created_at, 'type', h.movement_type, 'change', h.quantity_delta,
        'location', h.location, 'balance', h.balance, 'note', h.note, 'by', h.by_name, 'order_id', h.order_id, 'order_code', h.order_code) order by h.created_at desc, h.id desc)
      from (select m.id, m.created_at, m.movement_type, m.quantity_delta, m.note, l.name as location, u.name as by_name, o.id as order_id, o.order_code,
                   sum(m.quantity_delta) over (partition by m.location_id order by m.created_at, m.id rows unbounded preceding) as balance
            from public.ops_stock_movements m
            left join public.ops_locations l on l.id = m.location_id
            left join public.users u on u.id = m.created_by
            left join public.ops_orders o on m.reference_type = 'order' and o.id = m.reference_id
            where m.inventory_item_id = p_inventory_item_id
            order by m.created_at desc, m.id desc limit least(greatest(coalesce(p_limit, 100), 1), 500)) h), '[]'::jsonb));
end;
$$;

-- ── Stores ──────────────────────────────────────────────────────────
create or replace function public.ops_save_location(p_location_id uuid, p_name text, p_type text)
returns uuid language plpgsql volatile security definer set search_path = public as $$
declare
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_base text;
  v_code text;
  v_n integer := 1;
  v_id uuid;
begin
  if not public.ops_is_admin() then raise exception 'Only an Administrator can change stores' using errcode = '42501'; end if;
  if length(v_name) not between 2 and 60 then raise exception 'Give the store a name'; end if;
  if p_type is null or p_type not in ('store','warehouse') then raise exception 'Choose shop or storage'; end if;
  if exists (select 1 from public.ops_locations l where lower(l.name) = lower(v_name) and l.id is distinct from p_location_id) then
    raise exception 'There is already a store with that name. It may be closed: you can open it again';
  end if;
  if p_location_id is not null then
    update public.ops_locations set name = v_name, location_type = p_type where id = p_location_id and location_type in ('store','warehouse') returning id into v_id;
    if v_id is null then raise exception 'Store not found'; end if;
    return v_id;
  end if;
  v_base := left(coalesce(nullif(btrim(regexp_replace(upper(v_name), '[^A-Z0-9]+', '-', 'g'), '-'), ''), 'STORE'), 24);
  v_code := v_base;
  while exists (select 1 from public.ops_locations l where l.code = v_code) loop
    v_n := v_n + 1;
    v_code := v_base || '-' || v_n;
  end loop;
  insert into public.ops_locations (code, name, location_type, created_by) values (v_code, v_name, p_type, auth.uid()) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.ops_set_location_active(p_location_id uuid, p_active boolean)
returns void language plpgsql volatile security definer set search_path = public as $$
declare v_count bigint;
begin
  if not public.ops_is_admin() then raise exception 'Only an Administrator can change stores' using errcode = '42501'; end if;
  perform 1 from public.ops_locations l where l.id = p_location_id and l.location_type in ('store','warehouse') for update;
  if not found then raise exception 'Store not found'; end if;
  if not coalesce(p_active, false) then
    select coalesce(sum(abs(a.on_hand)), 0) into v_count from public.ops_inventory_availability a where a.location_id = p_location_id;
    v_count := v_count + (select count(*) from public.ops_inventory_units u where u.current_location_id = p_location_id and u.status not in ('sold','retired'));
    if v_count > 0 then raise exception 'This store still has % items. Transfer them out before closing it', v_count; end if;
    if exists (select 1 from public.ops_stock_transfers t where t.status = 'in_transit' and p_location_id in (t.from_location_id, t.to_location_id)) then
      raise exception 'A transfer to or from this store is still on the way';
    end if;
    select count(*) into v_count from public.users u where u.default_location_id = p_location_id;
    if v_count > 0 then raise exception '% staff work from this store. Give them another store in Administration first', v_count; end if;
  end if;
  update public.ops_locations set is_active = coalesce(p_active, false) where id = p_location_id;
end;
$$;

-- ── Stock taken from a supplier ─────────────────────────────────────
-- Staff say whether it was paid for or is owed. They never see real cost, so the Supreme
-- Administrator adds the price in Payables, which makes the bill (and the payment, if paid).
create table public.finance_stock_receipts (
  id uuid primary key default gen_random_uuid(),
  movement_id uuid not null unique references public.ops_stock_movements(id),
  inventory_item_id uuid not null references public.ops_inventory_items(id),
  supplier_id uuid not null references public.ops_suppliers(id),
  location_id uuid not null references public.ops_locations(id),
  quantity integer not null check (quantity > 0),
  payment text not null check (payment in ('owing','paid')),
  received_on date not null,
  note text,
  bill_id uuid references public.finance_supplier_bills(id),
  dismissed_by uuid references public.users(id) on delete set null,
  dismissed_at timestamptz,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.finance_stock_receipts enable row level security;
revoke all on table public.finance_stock_receipts from public, anon, authenticated;

create or replace function public.ops_receive_supplier_stock(
  p_inventory_item_id uuid, p_location_id uuid, p_quantity integer, p_unit_cost numeric, p_supplier_id uuid, p_note text, p_payment text
)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare v_movement uuid;
begin
  if not public.staff_has_capability('operations.inventory.manage') then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not exists (select 1 from public.ops_locations l where l.id = p_location_id and l.is_active and l.location_type <> 'transit') then raise exception 'Choose the store'; end if;
  if p_supplier_id is not null and (p_payment is null or p_payment not in ('owing','paid')) then raise exception 'Say whether the supplier has been paid'; end if;
  v_movement := public.ops_add_inventory_stock(p_inventory_item_id, p_location_id, p_quantity, p_unit_cost, p_supplier_id, p_note);
  if p_supplier_id is null then return jsonb_build_object('waiting', false); end if;
  insert into public.finance_stock_receipts (movement_id, inventory_item_id, supplier_id, location_id, quantity, payment, received_on, note, created_by)
  values (v_movement, p_inventory_item_id, p_supplier_id, p_location_id, p_quantity, p_payment, public.finance_today(), nullif(btrim(coalesce(p_note, '')), ''), auth.uid());
  return jsonb_build_object('waiting', true);
end;
$$;

create or replace function public.finance_stock_receipts_waiting()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.finance_can_view() then raise exception 'Not authorized' using errcode = '42501'; end if;
  return jsonb_build_object('can_finish', public.finance_is_owner(), 'rows', coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'item', i.name, 'sku', i.sku, 'supplier', s.name, 'store', l.name, 'quantity', r.quantity,
             'payment', r.payment, 'received_on', r.received_on, 'note', r.note, 'by', u.name) order by r.received_on, r.created_at)
    from public.finance_stock_receipts r join public.ops_inventory_items i on i.id = r.inventory_item_id join public.ops_suppliers s on s.id = r.supplier_id
    join public.ops_locations l on l.id = r.location_id left join public.users u on u.id = r.created_by
    where r.bill_id is null and r.dismissed_at is null), '[]'::jsonb));
end;
$$;

create or replace function public.finance_finish_stock_receipt(p_receipt_id uuid, p_ref text, p_unit_cost numeric, p_due_date date, p_account_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_r public.finance_stock_receipts;
  v_name text;
  v_bill jsonb;
begin
  if not public.finance_is_owner() then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into v_r from public.finance_stock_receipts r where r.id = p_receipt_id for update;
  if v_r.id is null then raise exception 'Delivery not found'; end if;
  if v_r.bill_id is not null or v_r.dismissed_at is not null then raise exception 'This delivery is already finished'; end if;
  if coalesce(p_unit_cost, 0) <= 0 then raise exception 'Enter the real cost of each'; end if;
  if v_r.payment = 'owing' and p_due_date is null then raise exception 'Enter the pay-by date'; end if;
  if v_r.payment = 'paid' and p_account_id is null then raise exception 'Choose the account it was paid from'; end if;
  select i.name into v_name from public.ops_inventory_items i where i.id = v_r.inventory_item_id;
  v_bill := public.finance_add_supplier_bill(v_r.supplier_id, null, coalesce(nullif(btrim(coalesce(p_ref, '')), ''), 'STOCK-' || upper(left(v_r.id::text, 8))),
    v_r.received_on, case when v_r.payment = 'paid' then v_r.received_on else p_due_date end,
    jsonb_build_array(jsonb_build_object('product_id', public.finance_cost_product_for(v_name, v_r.inventory_item_id), 'name', v_name, 'quantity', v_r.quantity, 'unit_cost', p_unit_cost)),
    v_r.note);
  if v_r.payment = 'paid' then
    perform public.finance_pay_supplier_bill((v_bill ->> 'id')::uuid, (v_bill ->> 'amount')::numeric, v_r.received_on, p_account_id, 'Paid on delivery');
  end if;
  update public.finance_stock_receipts set bill_id = (v_bill ->> 'id')::uuid where id = v_r.id;
  return v_bill;
end;
$$;

create or replace function public.finance_dismiss_stock_receipt(p_receipt_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.finance_is_owner() then raise exception 'Not authorized' using errcode = '42501'; end if;
  update public.finance_stock_receipts set dismissed_at = now(), dismissed_by = auth.uid() where id = p_receipt_id and bill_id is null and dismissed_at is null;
  if not found then raise exception 'This delivery is already finished'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- ── Sales typed by hand ─────────────────────────────────────────────
create table public.ops_sale_stock_reviews (
  order_item_id uuid primary key references public.ops_order_items(id) on delete cascade,
  decided_by uuid references public.users(id) on delete set null,
  decided_at timestamptz not null default now()
);
comment on table public.ops_sale_stock_reviews is 'Sold items someone marked "not from stock" (a service, or bought in for that customer).';
alter table public.ops_sale_stock_reviews enable row level security;
revoke all on table public.ops_sale_stock_reviews from public, anon, authenticated;

create or replace function public.ops_sales_not_from_stock(p_from timestamptz, p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.staff_has_capability('operations.inventory.read') then raise exception 'Not authorized' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('order_item_id', x.id, 'order_id', x.order_id, 'order_code', x.order_code, 'sold_at', x.sold_at,
      'item_name', x.item_name, 'quantity', x.quantity, 'branch_id', x.branch_location_id, 'branch', x.branch, 'suggested_item_id', x.suggested) order by x.sold_at desc)
    from (select oi.id, oi.order_id, o.order_code, coalesce(o.confirmed_at, o.created_at) as sold_at, oi.item_name, oi.quantity, o.branch_location_id, l.name as branch,
                 (select i.id from public.ops_inventory_items i where i.is_active and not i.serial_tracking
                    and lower(btrim(regexp_replace(i.name, '\s+', ' ', 'g'))) = lower(btrim(regexp_replace(oi.item_name, '\s+', ' ', 'g'))) order by i.created_at limit 1) as suggested
          from public.ops_order_items oi join public.ops_orders o on o.id = oi.order_id left join public.ops_locations l on l.id = o.branch_location_id
          where oi.inventory_item_id is null and o.commercial_state = 'confirmed' and o.deletion_status <> 'deleted'
            and coalesce(o.confirmed_at, o.created_at) >= p_from and coalesce(o.confirmed_at, o.created_at) < p_to
            and not exists (select 1 from public.ops_sale_stock_reviews r where r.order_item_id = oi.id)
          order by coalesce(o.confirmed_at, o.created_at) desc limit 200) x), '[]'::jsonb);
end;
$$;

-- p_inventory_item_id null = "not from stock".
create or replace function public.ops_settle_sold_item(p_order_item_id uuid, p_inventory_item_id uuid, p_location_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_line public.ops_order_items%rowtype;
  v_code text;
  v_serial boolean;
  v_available bigint;
begin
  if not public.staff_has_capability('operations.inventory.manage') then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into v_line from public.ops_order_items where id = p_order_item_id for update;
  if v_line.id is null then raise exception 'Sold item not found'; end if;
  select o.order_code into v_code from public.ops_orders o where o.id = v_line.order_id and o.commercial_state = 'confirmed' and o.deletion_status <> 'deleted';
  if v_code is null then raise exception 'This sale is not confirmed'; end if;
  if v_line.inventory_item_id is not null then raise exception 'This sale is already linked to stock'; end if;
  if exists (select 1 from public.ops_sale_stock_reviews r where r.order_item_id = p_order_item_id) then raise exception 'This sale was already marked as not from stock'; end if;
  if p_inventory_item_id is null then
    insert into public.ops_sale_stock_reviews (order_item_id, decided_by) values (p_order_item_id, auth.uid());
    return jsonb_build_object('taken', 0);
  end if;
  select i.serial_tracking into v_serial from public.ops_inventory_items i where i.id = p_inventory_item_id for update;
  if not found then raise exception 'Choose the stock item'; end if;
  if v_serial then raise exception 'Items tracked by Serial/IMEI must be picked during the sale'; end if;
  select a.available into v_available from public.ops_inventory_availability a
  join public.ops_locations l on l.id = a.location_id and l.is_active and l.location_type <> 'transit'
  where a.inventory_item_id = p_inventory_item_id and a.location_id = p_location_id;
  if v_available is null then raise exception 'Choose the store it came from'; end if;
  if v_available < v_line.quantity then raise exception 'Only % available in that store. Correct the count first', v_available; end if;
  perform public.ops_create_stock_movement(p_inventory_item_id, p_location_id, 'sold', -v_line.quantity, 'order', v_line.order_id, 'Sale ' || v_code || ' matched to stock');
  -- Linked, so a customer return puts it back into the same store.
  update public.ops_order_items set inventory_item_id = p_inventory_item_id, source_location_id = p_location_id where id = p_order_item_id;
  return jsonb_build_object('taken', v_line.quantity);
end;
$$;

-- ── Grants ──────────────────────────────────────────────────────────
do $$
declare f text;
begin
  foreach f in array array[
    'public.ops_update_inventory_item(uuid, text, text, text, text, text, text, text, integer, numeric, uuid, text)',
    'public.ops_set_inventory_item_active(uuid, boolean)', 'public.ops_adjust_inventory_stock(uuid, uuid, text, integer, text)',
    'public.ops_update_inventory_unit(uuid, text, uuid, text, text)', 'public.ops_inventory_item_history(uuid, integer)',
    'public.ops_save_location(uuid, text, text)', 'public.ops_set_location_active(uuid, boolean)',
    'public.ops_receive_supplier_stock(uuid, uuid, integer, numeric, uuid, text, text)', 'public.finance_stock_receipts_waiting()',
    'public.finance_finish_stock_receipt(uuid, text, numeric, date, uuid)', 'public.finance_dismiss_stock_receipt(uuid)',
    'public.ops_sales_not_from_stock(timestamptz, timestamptz)', 'public.ops_settle_sold_item(uuid, uuid, uuid)'] loop
    execute 'revoke all on function ' || f || ' from public, anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end
$$;
