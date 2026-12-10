-- EmmyTechooooo!: only real Nigerian mobile numbers can join, and players may leave an email.
--
-- Before this, any 8-15 digits got in (the test game took 0803000000, 0803000001 ...).
-- Now a number must be a Nigerian mobile (070, 071, 080, 081, 090, 091 + 8 digits, or the
-- same in +234 form) and must not be an obvious made-up one (all zeros, 1234567,
-- the 0803 000 0000 example on the join form). Email is optional; when given it must look
-- like an email.

alter table public.quiz_players add column if not exists email text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'quiz_players_email_check') then
    alter table public.quiz_players
      add constraint quiz_players_email_check
      check (email is null or (char_length(email) <= 120 and email ~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$'));
  end if;
end $$;

-- True for a Nigerian mobile that is not an obvious made-up number.
-- Takes the output of quiz_normalize_phone (234 + 10 digits).
create or replace function public.quiz_phone_is_real(p_norm text)
returns boolean
language plpgsql
immutable
set search_path to 'public'
as $$
declare
  v_local text;  -- the 10 digits after 234, e.g. 8031234567
  v_sub text;    -- the last 7 digits, after the network prefix
  v_distinct integer;
begin
  if p_norm is null or p_norm !~ '^234[789][01][0-9]{8}$' then
    return false;
  end if;
  v_local := substr(p_norm, 4);
  v_sub := right(v_local, 7);

  -- 0803 000 0000, 0803 111 1111 ...
  if v_sub ~ '^(.)\1{6}$' then
    return false;
  end if;
  -- 1234567 / 7654321 and the like.
  if '01234567890123456789' like '%' || v_sub || '%' or '98765432109876543210' like '%' || v_sub || '%' then
    return false;
  end if;
  -- 0803 000 0001, 0803 000 0010 ...: at most two different digits in the last 8.
  select count(distinct d) into v_distinct from regexp_split_to_table(right(v_local, 8), '') as d;
  if v_distinct <= 2 then
    return false;
  end if;
  -- Common placeholder numbers.
  if v_local in ('8012345678', '8123456789', '9012345678', '7012345678', '8031234567', '8098765432') then
    return false;
  end if;
  return true;
end;
$$;

revoke all on function public.quiz_phone_is_real(text) from public, anon, authenticated;
grant execute on function public.quiz_phone_is_real(text) to service_role;

-- quiz_join gains p_email. The old 5-argument version is dropped so the two cannot clash;
-- the website sends named arguments, so an older page without p_email keeps working.
drop function if exists public.quiz_join(text, text, text, boolean, uuid);

create or replace function public.quiz_join(
  p_pin text,
  p_name text,
  p_phone text,
  p_marketing_consent boolean default false,
  p_player_token uuid default null,
  p_email text default null
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  g public.quiz_games;
  p public.quiz_players;
  v_name text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
  v_phone_norm text;
  v_count integer;
  v_code text;
  v_constraint text;
begin
  select * into g from public.quiz_games where pin = trim(coalesce(p_pin, ''));
  if not found then
    raise exception 'We could not find a game with that PIN.' using errcode = 'P0002';
  end if;

  -- Same device coming back (refresh, lost signal).
  if p_player_token is not null then
    select * into p from public.quiz_players where player_token = p_player_token and game_id = g.id;
    if found then
      return jsonb_build_object('player_token', p.player_token, 'name', p.display_name, 'resumed', true,
                                'state', g.state || jsonb_build_object('server_now', clock_timestamp()));
    end if;
  end if;

  if g.phase = 'finished' then
    raise exception 'This game has ended.' using errcode = 'P0001';
  end if;

  if char_length(v_name) < 2 or char_length(v_name) > 24 then
    raise exception 'Enter a name between 2 and 24 characters.' using errcode = '22023';
  end if;
  if not public.quiz_name_is_clean(v_name) then
    raise exception 'That name will show on the big screen. Please use your real name.' using errcode = '22023';
  end if;

  if p_phone is null or char_length(p_phone) > 30 then
    raise exception 'Enter your real phone number, e.g. 0803 123 4567.' using errcode = '22023';
  end if;
  v_phone_norm := public.quiz_normalize_phone(p_phone);
  if not public.quiz_phone_is_real(v_phone_norm) then
    raise exception 'That phone number is not valid. Enter your real number, e.g. 0803 123 4567. Winners are contacted on it.'
      using errcode = '22023';
  end if;

  if v_email is not null and (char_length(v_email) > 120 or v_email !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$') then
    raise exception 'That email does not look right. Check it or leave it empty.' using errcode = '22023';
  end if;

  -- Same phone on another device: let them back in as the same player.
  select * into p from public.quiz_players where game_id = g.id and phone_normalized = v_phone_norm;
  if found then
    if v_email is not null and p.email is null then
      update public.quiz_players set email = v_email where id = p.id;
    end if;
    return jsonb_build_object('player_token', p.player_token, 'name', p.display_name, 'resumed', true,
                              'state', g.state || jsonb_build_object('server_now', clock_timestamp()));
  end if;

  select count(*) into v_count from public.quiz_players where game_id = g.id;
  if v_count >= g.max_players then
    raise exception 'This game is full.' using errcode = 'P0001';
  end if;

  -- A game holds at most 9,000 codes; with the 1,500-player default a free code turns up
  -- within a few tries.
  for v_attempt in 1..50 loop
    v_code := 'EMT-' || (floor(random() * 9000) + 1000)::integer::text;
    continue when exists (select 1 from public.quiz_players where game_id = g.id and claim_code = v_code);
    begin
      insert into public.quiz_players (game_id, display_name, phone, phone_normalized, marketing_consent, claim_code, email)
      values (g.id, v_name, trim(p_phone), v_phone_norm, coalesce(p_marketing_consent, false), v_code, v_email)
      returning * into p;
      exit;
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'quiz_players_game_claim_code_key' then
        continue;
      end if;
      select * into p from public.quiz_players where game_id = g.id and phone_normalized = v_phone_norm;
      if found then
        return jsonb_build_object('player_token', p.player_token, 'name', p.display_name, 'resumed', true,
                                  'state', g.state || jsonb_build_object('server_now', clock_timestamp()));
      end if;
      raise exception 'Someone already joined with that name. Add your surname or an initial.' using errcode = '23505';
    end;
  end loop;

  if p.id is null then
    raise exception 'This game is full.' using errcode = 'P0001';
  end if;

  return jsonb_build_object('player_token', p.player_token, 'name', p.display_name, 'resumed', false,
                            'state', g.state
                                     || case when g.phase = 'lobby' then jsonb_build_object('player_count', v_count + 1) else '{}'::jsonb end
                                     || jsonb_build_object('server_now', clock_timestamp()));
end;
$$;

revoke all on function public.quiz_join(text, text, text, boolean, uuid, text) from public;
grant execute on function public.quiz_join(text, text, text, boolean, uuid, text) to anon, authenticated, service_role;

-- The leads download now carries the email.
create or replace function public.quiz_host_export(p_game_id uuid)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'rank', r.rn,
    'name', r.display_name,
    'phone', r.phone,
    'phone_normalized', r.phone_normalized,
    'email', r.email,
    'marketing_consent', r.marketing_consent,
    'score', r.score,
    'correct_answers', r.correct_count,
    'joined_at', r.joined_at,
    'claim_code', r.claim_code,
    'messaged_at', r.messaged_at,
    'prize_given', r.prize_given,
    'redeemed_where', r.redeemed_where,
    'redeemed_at', r.redeemed_at,
    'sale_amount', r.sale_amount
  ) order by r.rn), '[]'::jsonb)
  from (
    select p.*, row_number() over (order by score desc, correct_time_ms asc, joined_at asc, id asc) as rn
    from public.quiz_players p
    where p.game_id = p_game_id
  ) r;
$$;
