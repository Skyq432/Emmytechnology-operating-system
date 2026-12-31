-- ═══════════════════════════════════════════════════════════════════
-- EmmyTech OS · Finance · Payroll edits and ambassador money
-- ═══════════════════════════════════════════════════════════════════
-- 1. Payroll: change a staff member's pay from a chosen month (increments
--    included), keep every old salary, and keep their payroll name and bank
--    account. Supreme Administrator only, as before.
-- 2. Ambassadors: paying an ambassador happens in Finance, from a named
--    account, and counts as money out everywhere (accounts, Overview, Reports).
--
-- No existing table is changed except one CHECK list, which gains a value.
-- No balance, payout or salary already recorded is altered.
-- ═══════════════════════════════════════════════════════════════════

-- ── 1. Payroll ──────────────────────────────────────────────────────
create table public.finance_pay_details (
  user_id uuid primary key references public.users(id),
  full_name text check (length(full_name) <= 120),
  bank_name text check (length(bank_name) <= 80),
  account_number text check (account_number ~ '^[0-9]{10}$'),
  account_name text check (length(account_name) <= 120),
  updated_by uuid references public.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- One row per change, never edited: the pay for a month is the newest row
-- that starts in or before that month.
create table public.finance_pay_changes (
  seq bigint generated always as identity primary key,
  user_id uuid not null references public.users(id),
  effective_month date not null check (extract(day from effective_month) = 1),
  salary numeric(14,2) not null check (salary >= 0),
  allowance numeric(14,2) not null check (allowance >= 0),
  commission_percent numeric(5,2) not null check (commission_percent between 0 and 20),
  kind text not null check (kind in ('start','increment','change')),
  note text check (length(note) <= 300),
  changed_by uuid references public.users(id) on delete set null,
  changed_at timestamptz not null default now()
);
create index finance_pay_changes_user_idx on public.finance_pay_changes (user_id, effective_month desc, seq desc);

-- Pay already set applies to every month so far, exactly as it did before.
insert into public.finance_pay_changes (user_id, effective_month, salary, allowance, commission_percent, kind, note, changed_by, changed_at)
select p.user_id, date '2000-01-01', p.salary, p.allowance, p.commission_percent, 'start', 'Pay before changes were kept', p.updated_by, p.updated_at
from public.finance_pay_profiles p;

comment on table public.finance_pay_profiles is 'No longer read (2026-12-30). Pay now comes from finance_pay_changes. Kept as the record of pay before that date.';

alter table public.finance_pay_details enable row level security;
alter table public.finance_pay_changes enable row level security;
revoke all on table public.finance_pay_details, public.finance_pay_changes from public, anon, authenticated;
-- The SQL Console can read new tables by default. Salaries and bank accounts stay out of it.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'sales_analytics_readonly') then
    revoke all on table public.finance_pay_details, public.finance_pay_changes from sales_analytics_readonly;
  end if;
end
$$;

create or replace function public.finance_pay_in(p_user_id uuid, p_month date)
returns table (salary numeric, allowance numeric, commission_percent numeric)
language sql stable security definer set search_path = public as $$
  select c.salary, c.allowance, c.commission_percent from public.finance_pay_changes c
  where c.user_id = p_user_id and c.effective_month <= date_trunc('month', p_month)::date
  order by c.effective_month desc, c.seq desc limit 1;
$$;

-- Same as before, except the pay is the one that applied in that month.
create or replace function public.finance_build_pay_lines(p_month date)
returns table (user_id uuid, salary numeric, allowance numeric, sales numeric, commission numeric, deduction numeric, gross numeric, net numeric)
language sql stable security definer set search_path = public as $$
  with m as (
    select date_trunc('month', p_month)::date as m_from,
           (date_trunc('month', p_month) + interval '1 month - 1 day')::date as m_to
  ), base as (
    select s.user_id, p.salary, p.allowance, p.commission_percent,
      coalesce((select sum(o.total_amount) from public.ops_orders o, m
                where o.sales_staff_user_id = s.user_id and o.commercial_state = 'confirmed' and o.deletion_status <> 'deleted'
                  and o.confirmed_at >= public.finance_lagos_day_start(m.m_from)
                  and o.confirmed_at < public.finance_lagos_day_start(m.m_to + 1)), 0) as sales,
      coalesce((select sum(a.per_month) from public.finance_salary_advances a, m where a.user_id = s.user_id and a.advance_date <= m.m_to), 0) as per_month,
      public.finance_advance_left(s.user_id) as advance_left
    from (select distinct c.user_id from public.finance_pay_changes c) s
    cross join lateral public.finance_pay_in(s.user_id, p_month) p
    where p.salary > 0 or p.allowance > 0
  )
  select b.user_id, b.salary, b.allowance, b.sales,
         round(b.sales * b.commission_percent / 100) as commission,
         least(b.per_month, b.advance_left) as deduction,
         b.salary + b.allowance + round(b.sales * b.commission_percent / 100) as gross,
         b.salary + b.allowance + round(b.sales * b.commission_percent / 100) - least(b.per_month, b.advance_left) as net
  from base b;
$$;

create or replace function public.finance_save_staff_pay(
  p_user_id uuid, p_full_name text, p_bank_name text, p_account_number text, p_account_name text,
  p_salary numeric, p_allowance numeric, p_commission_percent numeric,
  p_increment numeric, p_increment_is_percent boolean, p_from_month date, p_note text default null
)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_month date := date_trunc('month', coalesce(p_from_month, public.finance_today()))::date;
  v_number text := nullif(regexp_replace(coalesce(p_account_number, ''), '[\s-]', '', 'g'), '');
  v_now record;
  v_had boolean;
  v_salary numeric;
  v_allowance numeric;
  v_commission numeric;
  v_locked date;
begin
  if not public.finance_is_owner() then raise exception 'Not authorized' using errcode = '42501'; end if;
  perform 1 from public.users u where u.id = p_user_id and u.role <> 'ambassador' for update;
  if not found then raise exception 'Choose a staff member'; end if;
  if v_number is not null and v_number !~ '^[0-9]{10}$' then raise exception 'An account number has 10 digits'; end if;

  select * into v_now from public.finance_pay_in(p_user_id, v_month);
  v_had := found;
  v_salary := round(coalesce(p_salary, v_now.salary, 0), 2);
  v_allowance := round(coalesce(p_allowance, 0), 2);
  v_commission := coalesce(p_commission_percent, 0);
  if coalesce(p_increment, 0) < 0 then raise exception 'An increment cannot be negative. To reduce pay, type the new salary'; end if;
  if coalesce(p_increment, 0) > 0 then
    if not v_had then raise exception 'Set their salary first, then add increments'; end if;
    if v_salary <> v_now.salary then raise exception 'Type a new salary or an increment, not both'; end if;
    if coalesce(p_increment_is_percent, false) and p_increment > 100 then raise exception 'An increment above 100%% looks like a mistake. Type the new salary instead'; end if;
    v_salary := round(case when coalesce(p_increment_is_percent, false) then v_now.salary * (1 + p_increment / 100) else v_now.salary + p_increment end, 2);
  end if;
  if v_salary < 0 or v_allowance < 0 then raise exception 'Pay cannot be negative'; end if;
  if v_commission not between 0 and 20 then raise exception 'Commission must be between 0%% and 20%%'; end if;

  insert into public.finance_pay_details as d (user_id, full_name, bank_name, account_number, account_name, updated_by)
  values (p_user_id, nullif(btrim(coalesce(p_full_name, '')), ''), nullif(btrim(coalesce(p_bank_name, '')), ''), v_number,
          nullif(btrim(coalesce(p_account_name, '')), ''), auth.uid())
  on conflict (user_id) do update set full_name = excluded.full_name, bank_name = excluded.bank_name, account_number = excluded.account_number,
    account_name = excluded.account_name, updated_by = excluded.updated_by, updated_at = now();

  if v_had and v_salary = v_now.salary and v_allowance = v_now.allowance and v_commission = v_now.commission_percent then
    return jsonb_build_object('pay_changed', false);
  end if;
  if not v_had and v_salary = 0 and v_allowance = 0 and v_commission = 0 then
    return jsonb_build_object('pay_changed', false);
  end if;

  -- An approved month is locked, so a change can only start after it.
  select max(r.run_month) into v_locked from public.finance_pay_runs r where r.status in ('approved','paid') and r.run_month >= v_month;
  if v_locked is not null then
    raise exception '% salaries are already approved. Start the new pay from % or later',
      to_char(v_locked, 'FMMonth YYYY'), to_char(v_locked + interval '1 month', 'FMMonth YYYY');
  end if;

  insert into public.finance_pay_changes (user_id, effective_month, salary, allowance, commission_percent, kind, note, changed_by)
  values (p_user_id, v_month, v_salary, v_allowance, v_commission,
          case when not v_had then 'start' when v_salary > v_now.salary then 'increment' else 'change' end,
          nullif(btrim(coalesce(p_note, '')), ''), auth.uid());
  return jsonb_build_object('pay_changed', true, 'salary', v_salary, 'from', v_month);
end;
$$;

-- The old form keeps working until the new page is live.
create or replace function public.finance_set_pay_profile(p_user_id uuid, p_salary numeric, p_allowance numeric, p_commission_percent numeric)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare v_d public.finance_pay_details;
begin
  if not public.finance_is_owner() then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into v_d from public.finance_pay_details d where d.user_id = p_user_id;
  perform public.finance_save_staff_pay(p_user_id, v_d.full_name, v_d.bank_name, v_d.account_number, v_d.account_name,
    coalesce(p_salary, 0), p_allowance, p_commission_percent, null, false, public.finance_today(), null);
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.finance_payroll(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_runs jsonb;
  v_run public.finance_pay_runs;
  v_this date := date_trunc('month', public.finance_today())::date;
begin
  if not public.finance_can_view() then raise exception 'Not authorized' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'month', r.run_month, 'status', r.status, 'paid_date', r.paid_date,
           'account_name', (select a.name from public.finance_accounts a where a.id = r.account_id),
           'totals', public.finance_pay_run_totals(r.id)) order by r.run_month desc), '[]'::jsonb)
  into v_runs from public.finance_pay_runs r;

  if not public.finance_is_owner() then
    return jsonb_build_object('is_owner', false, 'runs', v_runs);
  end if;

  select * into v_run from public.finance_pay_runs r
  where r.run_month = date_trunc('month', coalesce(p_month, public.finance_today()))::date;
  if v_run.id is null then
    select * into v_run from public.finance_pay_runs r order by r.run_month desc limit 1;
  end if;

  return jsonb_build_object(
    'is_owner', true, 'runs', v_runs,
    'run', case when v_run.id is null then null else jsonb_build_object(
      'id', v_run.id, 'month', v_run.run_month, 'status', v_run.status, 'paid_date', v_run.paid_date,
      'account_name', (select a.name from public.finance_accounts a where a.id = v_run.account_id),
      'totals', public.finance_pay_run_totals(v_run.id),
      'lines', coalesce((select jsonb_agg(jsonb_build_object('user_id', l.user_id, 'name', coalesce(d.full_name, u.name), 'role', u.role, 'salary', l.salary,
                    'allowance', l.allowance, 'sales', l.sales, 'commission', l.commission, 'deduction', l.deduction, 'gross', l.gross, 'net', l.net,
                    'bank_name', d.bank_name, 'account_number', d.account_number, 'account_name', d.account_name)
                    order by coalesce(d.full_name, u.name)) from public.finance_pay_run_lines_for(v_run.id) l
                    join public.users u on u.id = l.user_id left join public.finance_pay_details d on d.user_id = l.user_id), '[]'::jsonb)) end,
    -- Everyone who can be paid, with or without pay set yet.
    'profiles', coalesce((select jsonb_agg(jsonb_build_object('user_id', u.id, 'name', coalesce(d.full_name, u.name), 'role', u.role,
                    'has_pay', p.salary is not null, 'salary', coalesce(p.salary, 0), 'allowance', coalesce(p.allowance, 0),
                    'commission_percent', coalesce(p.commission_percent, 0), 'advance_left', public.finance_advance_left(u.id),
                    'bank_name', d.bank_name, 'account_number', d.account_number, 'account_name', d.account_name,
                    'next', (select jsonb_build_object('from', n.effective_month, 'salary', n.salary, 'allowance', n.allowance)
                             from public.finance_pay_changes n where n.user_id = u.id and n.effective_month > v_this
                             order by n.effective_month, n.seq desc limit 1))
                    order by coalesce(d.full_name, u.name))
                  from public.users u
                  left join public.finance_pay_details d on d.user_id = u.id
                  left join lateral public.finance_pay_in(u.id, v_this) p on true
                  where u.role in ('admin','growth_lead','marketing_manager','front_desk','operations_lead','technician','sales_analyst')
                     or exists (select 1 from public.finance_pay_changes c where c.user_id = u.id)), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('user_id', c.user_id, 'from', c.effective_month, 'salary', c.salary, 'allowance', c.allowance,
                    'commission_percent', c.commission_percent, 'kind', c.kind, 'note', c.note, 'at', c.changed_at,
                    'by', (select x.name from public.users x where x.id = c.changed_by)) order by c.effective_month desc, c.seq desc)
                  from public.finance_pay_changes c), '[]'::jsonb),
    'advances', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', coalesce(d.full_name, u.name), 'amount', a.amount, 'per_month', a.per_month,
                    'date', a.advance_date, 'account_name', (select x.name from public.finance_accounts x where x.id = a.account_id))
                    order by a.advance_date desc) from public.finance_salary_advances a join public.users u on u.id = a.user_id
                    left join public.finance_pay_details d on d.user_id = a.user_id), '[]'::jsonb)
  );
end;
$$;

-- ── 2. Ambassador money ─────────────────────────────────────────────
alter table public.finance_payment_accounts drop constraint finance_payment_accounts_source_type_check;
alter table public.finance_payment_accounts add constraint finance_payment_accounts_source_type_check check (source_type in (
  'order_payment','repair_payment','refund','pos_withdrawal_in','pos_withdrawal_out','pos_deposit_in','pos_deposit_out','ambassador_payout'));

-- Everything Finance knows about ambassador money. The balance is the one Marketing and the
-- ambassador see. "worked_out" is earned minus paid; where they differ, the page says so.
create or replace function public.finance_ambassadors(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_start timestamptz := public.finance_lagos_day_start(p_from);
  v_end timestamptz := public.finance_lagos_day_start(p_to + 1);
  v jsonb;
begin
  if not public.finance_can_view() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Invalid period'; end if;
  with people as (
    select a.id, coalesce(nullif(btrim(a.display_name), ''), u.name, a.ambassador_tag) as name, a.ambassador_tag as tag, a.status,
           a.bank_name, a.bank_account_number, a.bank_account_name, coalesce(a.available_balance, 0) as balance,
           coalesce((select sum(c.commission_amount) from public.conversions c where c.ambassador_id = a.id and coalesce(c.is_commissionable, true)), 0) as commissions,
           coalesce((select sum(b.amount) from public.ambassador_bonuses b where b.ambassador_id = a.id), 0) as bonuses,
           coalesce((select sum(p.amount) from public.payouts p where p.ambassador_id = a.id and p.status = 'paid'), 0) as paid
    from public.ambassadors a left join public.users u on u.id = a.user_id
  ), activity as (
    select 'commission'::text as kind, c.id, c.ambassador_id, c.approved_at as at, c.commission_amount as amount,
           'Commission on a sale of ₦' || to_char(c.amount, 'FM999,999,999,990') as note, null::text as account_name, false as unplaced
    from public.conversions c where coalesce(c.is_commissionable, true) and c.commission_amount > 0
    union all
    select 'bonus', b.id, b.ambassador_id, b.created_at, b.amount, b.reason, null, false from public.ambassador_bonuses b
    union all
    select 'payment', p.id, p.ambassador_id, coalesce(p.paid_at, p.created_at), p.amount, p.notes, f.name,
           m.account_id is null and public.finance_lagos_date(coalesce(p.paid_at, p.created_at)) >= public.finance_start_date()
    from public.payouts p
    left join public.finance_payment_accounts m on m.source_type = 'ambassador_payout' and m.source_id = p.id
    left join public.finance_accounts f on f.id = m.account_id
    where p.status = 'paid'
  ), shown as (
    select a.* from activity a where a.at >= v_start and a.at < v_end
  )
  select jsonb_build_object(
    'can_manage', public.finance_can_manage(),
    'owed', (select coalesce(sum(greatest(p.balance, 0)), 0) from people p),
    'owed_count', (select count(*) from people p where p.balance > 0),
    'earned_in_period', (select coalesce(sum(s.amount), 0) from shown s where s.kind = 'commission'),
    'bonuses_in_period', (select coalesce(sum(s.amount), 0) from shown s where s.kind = 'bonus'),
    'paid_in_period', (select coalesce(sum(s.amount), 0) from shown s where s.kind = 'payment'),
    'paid_all_time', (select coalesce(sum(p.paid), 0) from people p),
    'unplaced', (select jsonb_build_object('count', count(*), 'amount', coalesce(sum(a.amount), 0)) from activity a where a.unplaced),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'tag', p.tag, 'status', p.status,
        'bank_name', case when public.finance_can_manage() then p.bank_name end,
        'account_number', case when public.finance_can_manage() then p.bank_account_number end,
        'account_name', case when public.finance_can_manage() then p.bank_account_name end,
        'commissions', p.commissions, 'bonuses', p.bonuses, 'paid', p.paid, 'balance', p.balance,
        'worked_out', p.commissions + p.bonuses - p.paid) order by p.balance desc, p.name)
        from people p where p.status <> 'deleted' or p.balance <> 0 or p.paid <> 0), '[]'::jsonb),
    'activity', coalesce((select jsonb_agg(jsonb_build_object('kind', s.kind, 'id', s.id, 'at', s.at, 'amount', s.amount, 'note', s.note,
        'account_name', s.account_name, 'unplaced', s.unplaced, 'ambassador_id', s.ambassador_id, 'name', p.name) order by s.at desc)
        from (select * from shown order by at desc limit 500) s join people p on p.id = s.ambassador_id), '[]'::jsonb),
    'activity_count', (select count(*) from shown)
  ) into v;
  return v;
end;
$$;

create or replace function public.finance_pay_ambassador(p_ambassador_id uuid, p_amount numeric, p_date date, p_account_id uuid, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_balance numeric;
  v_amount numeric := round(p_amount, 2);
  v_paid_at timestamptz;
  v_id uuid;
begin
  if not public.finance_can_manage() then raise exception 'Not authorized' using errcode = '42501'; end if;
  -- Locked, so two people paying at the same moment cannot both pass the balance check.
  select coalesce(a.available_balance, 0) into v_balance from public.ambassadors a where a.id = p_ambassador_id for update;
  if not found then raise exception 'Choose the ambassador'; end if;
  if coalesce(v_amount, 0) <= 0 then raise exception 'Enter an amount'; end if;
  if v_amount > v_balance then raise exception 'That is more than the ₦% they are owed', to_char(v_balance, 'FM999,999,999,990'); end if;
  if p_date is null then raise exception 'Enter the date'; end if;
  if p_date > public.finance_today() then raise exception 'The payment date is in the future'; end if;
  if not exists (select 1 from public.finance_accounts a where a.id = p_account_id and a.is_active) then raise exception 'Choose the account it was paid from'; end if;
  if exists (select 1 from public.payouts p where p.ambassador_id = p_ambassador_id and p.amount = v_amount and p.created_at > now() - interval '30 seconds') then
    raise exception 'This payment was just saved. Wait a moment if you really want to pay the same amount again';
  end if;
  v_paid_at := case when p_date = public.finance_today() then now() else public.finance_noon(p_date) end;
  insert into public.payouts (ambassador_id, amount, points_paid, status, notes, paid_by, paid_at, created_at)
  values (p_ambassador_id, v_amount, 0, 'paid', nullif(btrim(coalesce(p_note, '')), ''), auth.uid(), v_paid_at, now()) returning id into v_id;
  update public.ambassadors set available_balance = v_balance - v_amount, total_cashed_out = coalesce(total_cashed_out, 0) + v_amount where id = p_ambassador_id;
  insert into public.finance_payment_accounts (source_type, source_id, account_id, assigned_by) values ('ambassador_payout', v_id, p_account_id, auth.uid());
  return jsonb_build_object('id', v_id, 'left', v_balance - v_amount);
end;
$$;

-- ── Money out now includes ambassador payments ──────────────────────
-- The functions below are the current ones with that single addition.


create or replace function public.finance_money_movements()
returns table (account_id uuid, moved_at timestamptz, day date, amount numeric, kind text, label text, source_type text, source_id uuid)
language sql stable security definer set search_path = public as $$
  with st as (
    select public.finance_start_date() as d, public.finance_lagos_day_start(public.finance_start_date()) as ts
  ),
  pay as (
    select case p.source_type when 'order' then 'order_payment' else 'repair_payment' end as stype,
           p.source_payment_id as sid, p.amount, p.payment_method, p.paid_at, p.source_code,
           coalesce(o.branch_location_id, r.branch_location_id) as branch,
           coalesce(o.customer_name, r.customer_name) as customer
    from public.sales_unified_payments p
    left join public.ops_orders o on p.source_type = 'order' and o.id = p.source_id
    left join public.ops_repairs r on p.source_type = 'repair' and r.id = p.source_id
    cross join st
    where not p.is_void and p.paid_at >= st.ts
  ),
  pos_w as (
    select w.id, w.amount_withdrawn as amount, coalesce(w.date, public.finance_lagos_date(w.created_at)) as d, w.client_name, u.default_location_id as branch
    from public.referral_tracker_pos_withdrawals w left join public.users u on u.id = w.created_by
  ),
  pos_d as (
    select x.id, x.amount, coalesce(x.date, public.finance_lagos_date(x.created_at)) as d, x.client_name, u.default_location_id as branch
    from public.referral_tracker_pos_deposits x left join public.users u on u.id = x.created_by
  )
  -- customer payments (orders, direct sales, repairs)
  select coalesce(m.account_id, public.finance_rule_account(pay.branch, pay.payment_method)), pay.paid_at, public.finance_lagos_date(pay.paid_at),
         pay.amount, 'payment', 'Customer payment · ' || pay.source_code || coalesce(' · ' || pay.customer, ''), pay.stype, pay.sid
  from pay left join public.finance_payment_accounts m on m.source_type = pay.stype and m.source_id = pay.sid
  union all
  -- refunds paid back
  select coalesce(m.account_id, public.finance_rule_account(o.branch_location_id, f.payment_method)), f.refunded_at, public.finance_lagos_date(f.refunded_at),
         -f.amount, 'refund', 'Refund · ' || coalesce(o.order_code, f.refund_code), 'refund', f.id
  from public.sales_refunds f
  left join public.ops_orders o on o.id = f.order_id
  left join public.finance_payment_accounts m on m.source_type = 'refund' and m.source_id = f.id
  cross join st
  where f.status = 'recorded' and f.refunded_at >= st.ts
  union all
  -- approved expenses (incl. approved petty cash)
  select e.account_id, public.finance_noon(e.expense_date), e.expense_date, -e.amount, 'expense',
         'Expense · ' || c.name || ' · ' || e.payee, 'expense', e.id
  from public.finance_expenses e join public.finance_expense_categories c on c.id = e.category_id cross join st
  where e.status = 'approved' and e.expense_date >= st.d
  union all
  -- supplier payments
  select p.account_id, public.finance_noon(p.paid_date), p.paid_date, -p.amount, 'supplier',
         'Supplier · ' || s.name || ' · ' || b.bill_ref, 'supplier_payment', p.id
  from public.finance_supplier_payments p
  join public.finance_supplier_bills b on b.id = p.bill_id
  join public.ops_suppliers s on s.id = b.supplier_id
  cross join st
  where not p.is_void and p.paid_date >= st.d
  union all
  -- transfers between EmmyTech accounts (both sides)
  select t.from_account_id, public.finance_noon(t.transfer_date), t.transfer_date, -t.amount, 'transfer',
         'Transfer to ' || a.name || coalesce(' · ' || t.note, ''), 'transfer', t.id
  from public.finance_transfers t join public.finance_accounts a on a.id = t.to_account_id cross join st
  where not t.is_void and t.transfer_date >= st.d
  union all
  select t.to_account_id, public.finance_noon(t.transfer_date), t.transfer_date, t.amount, 'transfer',
         'Transfer from ' || a.name || coalesce(' · ' || t.note, ''), 'transfer', t.id
  from public.finance_transfers t join public.finance_accounts a on a.id = t.from_account_id cross join st
  where not t.is_void and t.transfer_date >= st.d
  union all
  -- Free POS: withdrawal = card into the POS, cash out of the drawer
  select coalesce(m.account_id, public.finance_rule_account(w.branch, 'pos')), public.finance_noon(w.d), w.d, w.amount, 'pos',
         'Free POS withdrawal · ' || coalesce(w.client_name, ''), 'pos_withdrawal_in', w.id
  from pos_w w left join public.finance_payment_accounts m on m.source_type = 'pos_withdrawal_in' and m.source_id = w.id cross join st
  where w.d >= st.d
  union all
  select coalesce(m.account_id, public.finance_rule_account(w.branch, 'cash')), public.finance_noon(w.d), w.d, -w.amount, 'pos',
         'Free POS withdrawal · ' || coalesce(w.client_name, ''), 'pos_withdrawal_out', w.id
  from pos_w w left join public.finance_payment_accounts m on m.source_type = 'pos_withdrawal_out' and m.source_id = w.id cross join st
  where w.d >= st.d
  union all
  -- Free POS: deposit = cash into the drawer, transfer out of the bank
  select coalesce(m.account_id, public.finance_rule_account(x.branch, 'cash')), public.finance_noon(x.d), x.d, x.amount, 'pos',
         'Free POS deposit · ' || coalesce(x.client_name, ''), 'pos_deposit_in', x.id
  from pos_d x left join public.finance_payment_accounts m on m.source_type = 'pos_deposit_in' and m.source_id = x.id cross join st
  where x.d >= st.d
  union all
  select coalesce(m.account_id, public.finance_rule_account(x.branch, 'bank_transfer')), public.finance_noon(x.d), x.d, -x.amount, 'pos',
         'Free POS deposit · ' || coalesce(x.client_name, ''), 'pos_deposit_out', x.id
  from pos_d x left join public.finance_payment_accounts m on m.source_type = 'pos_deposit_out' and m.source_id = x.id cross join st
  where x.d >= st.d
  union all
  -- salary advances paid out
  select a.account_id, public.finance_noon(a.advance_date), a.advance_date, -a.amount, 'advance',
         'Salary advance · ' || u.name, 'advance', a.id
  from public.finance_salary_advances a join public.users u on u.id = a.user_id cross join st
  where a.advance_date >= st.d
  union all
  -- salaries paid (take-home total of the run)
  select r.account_id, public.finance_noon(r.paid_date), r.paid_date,
         -(select coalesce(sum(l.net), 0) from public.finance_pay_run_lines l where l.run_id = r.id), 'payroll',
         'Salaries · ' || to_char(r.run_month, 'FMMonth YYYY'), 'pay_run', r.id
  from public.finance_pay_runs r cross join st
  where r.status = 'paid' and r.paid_date >= st.d
  union all
  -- ambassadors paid (payments made before Finance took over have no account until one is chosen)
  select m.account_id, coalesce(p.paid_at, p.created_at), public.finance_lagos_date(coalesce(p.paid_at, p.created_at)), -p.amount, 'ambassador',
         'Ambassador · ' || coalesce(nullif(btrim(a.display_name), ''), u.name, a.ambassador_tag), 'ambassador_payout', p.id
  from public.payouts p join public.ambassadors a on a.id = p.ambassador_id left join public.users u on u.id = a.user_id
  left join public.finance_payment_accounts m on m.source_type = 'ambassador_payout' and m.source_id = p.id cross join st
  where p.status = 'paid' and coalesce(p.paid_at, p.created_at) >= st.ts;
$$;

create or replace function public.finance_assign_payment_account(p_source_type text, p_source_id uuid, p_account_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
begin
  if not public.finance_can_manage() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not exists (select 1 from public.finance_accounts a where a.id = p_account_id and a.is_active) then raise exception 'Choose an active account'; end if;
  if not (
       (p_source_type = 'order_payment' and exists (select 1 from public.ops_order_payments x where x.id = p_source_id))
    or (p_source_type = 'repair_payment' and exists (select 1 from public.ops_repair_payments x where x.id = p_source_id))
    or (p_source_type = 'ambassador_payout' and exists (select 1 from public.payouts x where x.id = p_source_id and x.status = 'paid'))
    or (p_source_type = 'refund' and exists (select 1 from public.sales_refunds x where x.id = p_source_id))
    or (p_source_type in ('pos_withdrawal_in','pos_withdrawal_out') and exists (select 1 from public.referral_tracker_pos_withdrawals x where x.id = p_source_id))
    or (p_source_type in ('pos_deposit_in','pos_deposit_out') and exists (select 1 from public.referral_tracker_pos_deposits x where x.id = p_source_id))
  ) then
    raise exception 'Payment not found';
  end if;
  insert into public.finance_payment_accounts (source_type, source_id, account_id, assigned_by)
  values (p_source_type, p_source_id, p_account_id, auth.uid())
  on conflict (source_type, source_id) do update set account_id = excluded.account_id, assigned_by = excluded.assigned_by, assigned_at = now();
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.finance_position(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_pay jsonb;
  v_budget jsonb;
  v jsonb;
begin
  if not public.finance_can_view() then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Invalid period'; end if;
  v_pay := public.finance_payables(null);
  v_budget := public.finance_budgets(public.finance_today());
  with mv as (select * from public.finance_money_movements())
  select jsonb_build_object(
    'money_out', jsonb_build_object(
      'expenses', (select coalesce(sum(e.amount), 0) from public.finance_expenses e where e.status = 'approved' and e.expense_date between p_from and p_to),
      'suppliers', (select coalesce(sum(p.amount), 0) from public.finance_supplier_payments p where not p.is_void and p.paid_date between p_from and p_to),
      'salaries', (select coalesce(sum(l.net), 0) from public.finance_pay_runs r join public.finance_pay_run_lines l on l.run_id = r.id
                   where r.status = 'paid' and r.paid_date between p_from and p_to),
      'ambassadors', (select coalesce(sum(p.amount), 0) from public.payouts p where p.status = 'paid'
                      and public.finance_lagos_date(coalesce(p.paid_at, p.created_at)) between p_from and p_to)),
    'accounts_total', (select coalesce(sum(a.opening_balance), 0) from public.finance_accounts a)
                    + (select coalesce(sum(mv.amount), 0) from mv where mv.account_id is not null),
    'account_count', (select count(*) from public.finance_accounts a where a.is_active),
    'unassigned', jsonb_build_object('amount', (select coalesce(sum(mv.amount), 0) from mv where mv.account_id is null),
                                     'count', (select count(*) from mv where mv.account_id is null)),
    'payables', jsonb_build_object('owed', v_pay -> 'owed', 'overdue', v_pay -> 'overdue', 'other', v_pay -> 'other_total'),
    'budget', jsonb_build_object('month', v_budget -> 'month', 'budgeted', v_budget -> 'budgeted', 'spent', v_budget -> 'spent', 'over', v_budget -> 'over'),
    'pending_petty', jsonb_build_object('amount', (select coalesce(sum(e.amount), 0) from public.finance_expenses e where e.status = 'pending'),
                                        'count', (select count(*) from public.finance_expenses e where e.status = 'pending'))
  ) into v;
  return v || jsonb_build_object('money_out_total',
    (v #>> '{money_out,expenses}')::numeric + (v #>> '{money_out,suppliers}')::numeric + (v #>> '{money_out,salaries}')::numeric
    + (v #>> '{money_out,ambassadors}')::numeric);
end;
$$;

create or replace function public.finance_profit_and_loss(p_month date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_from date := date_trunc('month', coalesce(p_month, public.finance_today()))::date;
  v_to date := (date_trunc('month', coalesce(p_month, public.finance_today())) + interval '1 month - 1 day')::date;
  v_start timestamptz;
  v_end timestamptz;
  v jsonb;
begin
  if not public.finance_can_view() then raise exception 'Not authorized' using errcode = '42501'; end if;
  v_start := public.finance_lagos_day_start(v_from);
  v_end := public.finance_lagos_day_start(v_to + 1);
  with cols as (
    select l.id::text as key, l.name, 1 as ord from public.ops_locations l where l.is_active and l.location_type in ('store','repair','warehouse')
    union all select 'company', 'Company-wide', 2
  ), sold as (
    select o.* from public.ops_orders o
    where o.commercial_state = 'confirmed' and o.deletion_status <> 'deleted' and o.confirmed_at >= v_start and o.confirmed_at < v_end
  ), sold_lines as (
    select * from public.finance_sold_lines(v_from, v_to)
  ), fixed as (
    select r.* from public.ops_repairs r
    where r.status in ('ready_collection','collected')
      and coalesce(r.completed_at, r.collected_at, r.received_at) >= v_start and coalesce(r.completed_at, r.collected_at, r.received_at) < v_end
  ), raw as (
    select 'sales'::text as line, 'Sales confirmed'::text as label, s.branch_location_id::text as key, s.total_amount as amount from sold s
    union all
    select 'cogs', 'Cost of goods and repair parts', sl.branch_id::text, sl.unit_cost * sl.quantity from sold_lines sl where sl.unit_cost is not null
    union all
    select 'repairs', 'Repairs finished', f.branch_location_id::text, f.amount_charged from fixed f
    union all
    select 'cogs', 'Cost of goods and repair parts', f.branch_location_id::text, f.parts_cost + f.labour_cost from fixed f
    union all
    select 'refunds', 'Refunds', o.branch_location_id::text, r.amount
    from public.sales_refunds r left join public.ops_orders o on o.id = r.order_id
    where r.status = 'recorded' and r.refunded_at >= v_start and r.refunded_at < v_end
    union all
    select 'expense', c.name, e.branch_location_id::text, e.amount
    from public.finance_expenses e join public.finance_expense_categories c on c.id = e.category_id
    where e.status = 'approved' and e.expense_date between v_from and v_to
    union all
    select 'expense', 'Ambassador payments', null, p.amount
    from public.payouts p where p.status = 'paid' and public.finance_lagos_date(coalesce(p.paid_at, p.created_at)) between v_from and v_to
    union all
    select 'salaries', 'Salaries', u.default_location_id::text, l.gross
    from public.finance_pay_runs pr join public.finance_pay_run_lines l on l.run_id = pr.id join public.users u on u.id = l.user_id
    where pr.run_month = v_from and pr.status in ('approved','paid')
  ), keyed as (
    select r.line, r.label, case when r.key in (select cols.key from cols) then r.key else 'company' end as key, r.amount from raw r
  ), summed as (
    select k.line, k.label, k.key, sum(k.amount) as amount from keyed k group by k.line, k.label, k.key
  )
  select jsonb_build_object(
    'month', v_from,
    'columns', (select jsonb_agg(jsonb_build_object('key', c.key, 'name', c.name) order by c.ord, c.name) from cols c),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('line', g.line, 'label', g.label, 'values', g.vals) order by g.line, g.label)
                       from (select s.line, s.label, jsonb_object_agg(s.key, s.amount) as vals from summed s group by s.line, s.label) g), '[]'::jsonb),
    'payroll_status', (select pr.status from public.finance_pay_runs pr where pr.run_month = v_from),
    'cost_missing', (select jsonb_build_object('count', count(*), 'value', coalesce(sum(sl.line_total), 0))
                     from sold_lines sl where sl.unit_cost is null)
  ) into v;
  return v;
end;
$$;

create or replace function public.finance_payables(p_today date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := coalesce(p_today, public.finance_today());
  v_cost boolean := public.finance_can_see_cost();
  v jsonb;
begin
  if not public.finance_can_view() then raise exception 'Not authorized' using errcode = '42501'; end if;
  with bills as (
    select b.*, s.name as supplier_name,
           coalesce((select sum(p.amount) from public.finance_supplier_payments p where p.bill_id = b.id and not p.is_void), 0) as paid
    from public.finance_supplier_bills b join public.ops_suppliers s on s.id = b.supplier_id
    where not b.is_void
  ), scored as (
    select b.*, greatest(b.amount - b.paid, 0) as left_to_pay,
           case when b.amount - b.paid <= 0 then 'paid'
                when b.due_date < v_today then 'overdue'
                when b.paid > 0 then 'part_paid' else 'unpaid' end as status,
           case when b.amount - b.paid > 0 then greatest(v_today - b.due_date, 0) else 0 end as days_late
    from bills b
  )
  select jsonb_build_object(
    'today', v_today,
    'owed', (select coalesce(sum(left_to_pay), 0) from scored),
    'overdue', (select coalesce(sum(left_to_pay), 0) from scored where status = 'overdue'),
    'open_count', (select count(*) from scored where left_to_pay > 0),
    'bills', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'supplier_id', s.supplier_id, 'supplier_name', s.supplier_name, 'ref', s.bill_ref, 'bill_date', s.bill_date,
        'due_date', s.due_date, 'amount', s.amount, 'paid', s.paid, 'left', s.left_to_pay, 'status', s.status, 'days_late', s.days_late, 'note', s.note,
        'lines', case when v_cost then (select jsonb_agg(jsonb_build_object('product_name', p.name, 'quantity', bl.quantity, 'unit_cost', bl.unit_cost) order by bl.line_no)
                                        from public.finance_supplier_bill_lines bl join public.finance_cost_products p on p.id = bl.product_id where bl.bill_id = s.id) end)
        order by (s.left_to_pay > 0) desc, s.due_date) from scored s), '[]'::jsonb),
    'by_supplier', coalesce((select jsonb_agg(jsonb_build_object('supplier_name', g.supplier_name, 'owed', g.owed, 'open', g.open, 'overdue', g.overdue) order by g.owed desc)
        from (select supplier_name, sum(left_to_pay) as owed, count(*) filter (where left_to_pay > 0) as open, bool_or(status = 'overdue') as overdue
              from scored group by supplier_name having sum(left_to_pay) > 0) g), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'date', p.paid_date, 'amount', p.amount, 'supplier_name', s.name, 'ref', b.bill_ref,
        'account_name', (select a.name from public.finance_accounts a where a.id = p.account_id))
        order by p.paid_date desc, p.created_at desc)
        from public.finance_supplier_payments p join public.finance_supplier_bills b on b.id = p.bill_id
        join public.ops_suppliers s on s.id = b.supplier_id where not p.is_void), '[]'::jsonb),
    'suppliers', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name)
        from public.ops_suppliers s where s.is_active), '[]'::jsonb),
    'can_add_bill', public.finance_is_owner(),
    'cost_products', case when v_cost then coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name)
        from public.finance_cost_products p), '[]'::jsonb) else '[]'::jsonb end,
    -- Owed elsewhere; shown so the full picture is here. Ambassadors: their balances, paid in Finance › Ambassadors.
    'other', jsonb_build_object(
      'ambassador_payouts', jsonb_build_object('amount', (select coalesce(sum(x.available_balance), 0) from public.ambassadors x where x.available_balance > 0),
                                               'count', (select count(*) from public.ambassadors x where x.available_balance > 0)),
      'commissions_earned', jsonb_build_object('amount', (select coalesce(sum(o.commission_amount), 0) from public.ops_orders o where o.commission_status = 'earned' and o.deletion_status <> 'deleted'),
                                               'count', (select count(*) from public.ops_orders o where o.commission_status = 'earned' and o.deletion_status <> 'deleted')),
      'spin_cashouts', jsonb_build_object('amount', (select coalesce(sum(x.amount), 0) from public.spin_cashout_requests x where x.status = 'pending'),
                                          'count', (select count(*) from public.spin_cashout_requests x where x.status = 'pending')))
  ) into v;
  return v || jsonb_build_object('other_total',
    (v #>> '{other,ambassador_payouts,amount}')::numeric + (v #>> '{other,commissions_earned,amount}')::numeric + (v #>> '{other,spin_cashouts,amount}')::numeric);
end;
$$;

-- ── Grants ──────────────────────────────────────────────────────────
do $$
declare f text;
begin
  execute 'revoke all on function public.finance_pay_in(uuid, date) from public, anon, authenticated';
  foreach f in array array[
    'public.finance_save_staff_pay(uuid, text, text, text, text, numeric, numeric, numeric, numeric, boolean, date, text)',
    'public.finance_ambassadors(date, date)', 'public.finance_pay_ambassador(uuid, numeric, date, uuid, text)'] loop
    execute 'revoke all on function ' || f || ' from public, anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end
$$;
