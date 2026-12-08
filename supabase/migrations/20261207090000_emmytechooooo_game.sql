-- EmmyTechooooo! live quiz
-- A host runs a game on a big screen; players join on their phones with a 6-digit PIN,
-- their name and phone number (saved as event leads). Every player sees each question at
-- the same moment, answers are scored on the server (correct + speed) and the leaderboard
-- is published between questions. Questions are grouped into rounds (for the event:
-- the CEO's presentation, the event, Emmy Technology) with one leaderboard across them.
--
-- Prizes: the top 3 win the prizes set on the game. Every other player's final screen says
-- they won a mystery prize and opens WhatsApp with a claim message carrying their own code
-- (EMT-1234), so the player messages Emmytech first. Mystery prizes go to the first
-- `mystery_count` players who message; everyone who messages after that gets the discount.
-- Staff record messages and discount use on the host's Claims desk.
--
-- Access model (same as the wheel): tables are closed to anon/authenticated.
--   * Player functions (quiz_join, quiz_get_state, quiz_submit_answer, quiz_player_result)
--     are callable with the publishable key.
--   * Host functions (quiz_host_*) are callable by service_role only, through Emmytech OS's
--     /api/marketing/game route, which checks the staff member has Marketing access.
--   * The CRM, Sales and event-stock integration is in 20261207100000_emmytechooooo_os_integration.sql.

create table if not exists public.quiz_games (
  id uuid primary key default gen_random_uuid(),
  pin text not null unique check (pin ~ '^[0-9]{6}$'),
  title text not null check (char_length(title) between 1 and 120),
  partner_name text check (partner_name is null or char_length(partner_name) <= 120),
  max_players integer not null default 1500 check (max_players between 1 and 10000),
  -- Round names in play order; empty means a single unnamed round.
  rounds text[] not null default '{}' check (coalesce(array_length(rounds, 1), 0) <= 6),
  -- prizes[1..3] = 1st, 2nd and 3rd place.
  prizes text[] not null default '{}' check (coalesce(array_length(prizes, 1), 0) <= 3),
  mystery_prize text check (mystery_prize is null or char_length(mystery_prize) <= 160),
  mystery_count integer check (mystery_count is null or mystery_count between 0 and 100000),
  discount_stand text check (discount_stand is null or char_length(discount_stand) <= 80),
  discount_shop text check (discount_shop is null or char_length(discount_shop) <= 80),
  claim_days integer not null default 7 check (claim_days between 1 and 90),
  phase text not null default 'lobby' check (phase in ('lobby', 'question', 'reveal', 'finished')),
  current_index integer not null default -1,
  phase_started_at timestamptz,
  phase_ends_at timestamptz,
  finished_at timestamptz,
  state jsonb not null default '{}'::jsonb,
  state_version integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.quiz_questions (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.quiz_games(id) on delete cascade,
  position integer not null check (position >= 0),
  round_index integer not null default 0 check (round_index between 0 and 5),
  prompt text not null check (char_length(prompt) between 1 and 300),
  options text[] not null check (array_length(options, 1) between 2 and 4),
  correct_index integer not null,
  time_limit_seconds integer not null default 20 check (time_limit_seconds between 5 and 120),
  unique (game_id, position),
  check (correct_index >= 0 and correct_index < array_length(options, 1))
);

create table if not exists public.quiz_players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.quiz_games(id) on delete cascade,
  player_token uuid not null unique default gen_random_uuid(),
  display_name text not null check (char_length(display_name) between 2 and 24),
  phone text not null,
  phone_normalized text not null,
  marketing_consent boolean not null default false,
  -- The player's own code: in the WhatsApp claim message and used for the discount.
  claim_code text not null check (claim_code ~ '^EMT-[0-9]{4}$'),
  score integer not null default 0,
  correct_count integer not null default 0,
  correct_time_ms bigint not null default 0,
  joined_at timestamptz not null default clock_timestamp(),
  -- Claims desk (staff).
  messaged_at timestamptz,
  prize_given text check (prize_given is null or char_length(prize_given) <= 160),
  redeemed_at timestamptz,
  redeemed_where text check (redeemed_where is null or redeemed_where in ('stand', 'shop')),
  sale_amount integer check (sale_amount is null or sale_amount >= 0),
  constraint quiz_players_game_phone_key unique (game_id, phone_normalized),
  constraint quiz_players_game_claim_code_key unique (game_id, claim_code)
);

create unique index if not exists quiz_players_game_name_uidx
  on public.quiz_players (game_id, lower(display_name));

create index if not exists quiz_players_claim_code_idx on public.quiz_players (claim_code);
create index if not exists quiz_players_phone_idx on public.quiz_players (phone_normalized);

create index if not exists quiz_players_rank_idx
  on public.quiz_players (game_id, score desc, correct_time_ms asc, joined_at asc);

create table if not exists public.quiz_answers (
  player_id uuid not null references public.quiz_players(id) on delete cascade,
  question_id uuid not null references public.quiz_questions(id) on delete cascade,
  game_id uuid not null references public.quiz_games(id) on delete cascade,
  choice_index integer not null,
  is_correct boolean not null,
  points integer not null,
  response_ms integer not null,
  answered_at timestamptz not null default clock_timestamp(),
  primary key (player_id, question_id)
);

create index if not exists quiz_answers_question_idx
  on public.quiz_answers (question_id, choice_index);

alter table public.quiz_games enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.quiz_players enable row level security;
alter table public.quiz_answers enable row level security;

revoke all on table public.quiz_games, public.quiz_questions, public.quiz_players, public.quiz_answers
  from public, anon, authenticated;
grant all on table public.quiz_games, public.quiz_questions, public.quiz_players, public.quiz_answers
  to service_role;

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

-- Nigerian numbers become 234XXXXXXXXXX; other numbers keep their digits.
create or replace function public.quiz_normalize_phone(p_phone text)
returns text
language plpgsql
immutable
set search_path to 'public'
as $$
declare
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if length(v_digits) = 13 and v_digits like '234%' then
    return v_digits;
  elsif length(v_digits) = 11 and v_digits like '0%' then
    return '234' || substr(v_digits, 2);
  elsif length(v_digits) = 10 and v_digits ~ '^[789]' then
    return '234' || v_digits;
  elsif length(v_digits) between 8 and 15 then
    return v_digits;
  end if;
  return null;
end;
$$;

-- Names go up on the big screen, so rude names are refused at join. Letters are compared
-- after undoing number/symbol swaps (f4ck, $hit). Words that hide inside real names
-- (ass in Hassan, sex in Essex, cock in Hancock) only match as whole words.
create or replace function public.quiz_name_is_clean(p_name text)
returns boolean
language plpgsql
immutable
set search_path to 'public'
as $$
declare
  v_text text := translate(lower(coalesce(p_name, '')), '013457@$!|', 'oieastasil');
  v_joined text;
  v_squeezed text;
  v_words text[];
  v_bad text;
  v_inside constant text[] := array[
    'fuck', 'fvck', 'fack', 'bullshit', 'shithead', 'bitch', 'cunt', 'nigger', 'nigga', 'whore', 'pussy', 'asshole',
    'arsehole', 'bastard', 'motherf', 'slut', 'penis', 'vagina', 'porn', 'blowjob', 'dildo', 'wank',
    'dickhead', 'ashawo', 'olosho', 'oloshi', 'werey', 'oloriburuku', 'bokoharam', 'hitler',
    'http', 'www'
  ];
  v_whole constant text[] := array[
    'shit', 'shitty', 'ass', 'arse', 'dick', 'cock', 'sex', 'sexy', 'tit', 'tits', 'boob', 'boobs', 'fag', 'hoe', 'rape',
    'toto', 'prick', 'twat', 'cum', 'nude', 'naked', 'yansh', 'mumu', 'olodo', 'idiot', 'stupid', 'fool'
  ];
begin
  v_joined := regexp_replace(v_text, '[^a-z]', '', 'g');
  -- "fuuuck" and "f u c k" are caught by squeezing repeated letters.
  v_squeezed := regexp_replace(v_joined, '([a-z])\1+', '\1', 'g');
  foreach v_bad in array v_inside loop
    if position(v_bad in v_joined) > 0 then
      return false;
    end if;
    -- Squeezed forms shorter than 4 letters ("www" -> "w") would match ordinary names.
    v_bad := regexp_replace(v_bad, '([a-z])\1+', '\1', 'g');
    if char_length(v_bad) >= 4 and position(v_bad in v_squeezed) > 0 then
      return false;
    end if;
  end loop;

  v_words := regexp_split_to_array(regexp_replace(v_text, '[^a-z]+', ' ', 'g'), ' ');
  -- "s h i t" and "s.h.i.t" join up into one whole word.
  if v_words && v_whole or v_joined = any(v_whole) or v_squeezed = any(v_whole) then
    return false;
  end if;
  return true;
end;
$$;

-- Ordering used everywhere for ranks: points, then faster total time on correct answers,
-- then who joined first.
create or replace function public.quiz_player_rank(p_player_id uuid)
returns integer
language sql
stable
security definer
set search_path to 'public'
as $$
  select (count(*) + 1)::integer
  from public.quiz_players o
  join public.quiz_players me on me.id = p_player_id and o.game_id = me.game_id
  where (-o.score, o.correct_time_ms, o.joined_at, o.id) < (-me.score, me.correct_time_ms, me.joined_at, me.id);
$$;

create or replace function public.quiz_build_state(p_game_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  g public.quiz_games;
  q public.quiz_questions;
  v_total integer;
  v_players integer;
  v_question jsonb := null;
  v_board jsonb := '[]'::jsonb;
  v_counts jsonb;
  v_answered integer;
  v_prev_round integer;
  v_round_pos integer;
  v_round_total integer;
  v_round_no integer;
  v_round_count integer;
begin
  select * into g from public.quiz_games where id = p_game_id;
  if not found then
    return null;
  end if;

  select count(*) into v_total from public.quiz_questions where game_id = g.id;
  select count(*) into v_players from public.quiz_players where game_id = g.id;

  if g.phase in ('question', 'reveal') then
    select * into q from public.quiz_questions where game_id = g.id and position = g.current_index;
    select round_index into v_prev_round from public.quiz_questions where game_id = g.id and position = g.current_index - 1;
    select count(*) filter (where position <= q.position), count(*)
      into v_round_pos, v_round_total
    from public.quiz_questions where game_id = g.id and round_index = q.round_index;
    -- Rounds are numbered by the ones that have questions, so an empty round never shows as "Round 3" first.
    select count(distinct round_index) filter (where round_index <= q.round_index), count(distinct round_index)
      into v_round_no, v_round_count
    from public.quiz_questions where game_id = g.id;

    v_question := jsonb_build_object(
      'index', q.position,
      'prompt', q.prompt,
      'options', to_jsonb(q.options),
      'time_limit', q.time_limit_seconds,
      'round', q.round_index,
      'round_pos', v_round_pos,
      'round_total', v_round_total,
      'round_no', v_round_no,
      'round_count', v_round_count,
      -- The first question of a round opens with the round's title card.
      'new_round', v_prev_round is null or v_prev_round <> q.round_index
    );

    if g.phase = 'reveal' then
      select jsonb_agg(coalesce(c.n, 0) order by i.i)
        into v_counts
      from generate_series(0, array_length(q.options, 1) - 1) as i(i)
      left join (
        select choice_index, count(*)::integer as n
        from public.quiz_answers
        where question_id = q.id
        group by choice_index
      ) c on c.choice_index = i.i;

      select count(*) into v_answered from public.quiz_answers where question_id = q.id;

      v_question := v_question || jsonb_build_object(
        'correct_index', q.correct_index,
        'counts', v_counts,
        'answered', v_answered
      );
    end if;
  end if;

  -- Standings after the last revealed question; the TV view shows them all game long.
  if g.phase in ('question', 'reveal', 'finished') then
    select coalesce(jsonb_agg(jsonb_build_object('rank', r.rn, 'name', r.display_name, 'score', r.score) order by r.rn), '[]'::jsonb)
      into v_board
    from (
      select display_name, score,
             row_number() over (order by score desc, correct_time_ms asc, joined_at asc, id asc) as rn
      from public.quiz_players
      where game_id = g.id
      order by score desc, correct_time_ms asc, joined_at asc, id asc
      limit 10
    ) r;
  end if;

  return jsonb_build_object(
    'v', g.state_version,
    'pin', g.pin,
    'title', g.title,
    'partner', g.partner_name,
    'rounds', to_jsonb(g.rounds),
    -- Questions in each round (0 = the round is skipped), for the how-to-play cards.
    'round_sizes', coalesce((
      select jsonb_agg((select count(*) from public.quiz_questions q2 where q2.game_id = g.id and q2.round_index = i.i) order by i.i)
      from generate_series(0, coalesce(array_length(g.rounds, 1), 0) - 1) as i(i)
    ), '[]'::jsonb),
    'prizes', to_jsonb(g.prizes),
    'phase', g.phase,
    'index', g.current_index,
    'total', v_total,
    'started_at', g.phase_started_at,
    'ends_at', g.phase_ends_at,
    'question', v_question,
    'leaderboard', v_board,
    'player_count', v_players
  );
end;
$$;

-- Rebuild the cached state, store it on the game row and broadcast it to every player
-- on the Realtime channel "quiz-<pin>". Players also poll quiz_get_state as a fallback,
-- so a failed broadcast never stops the game.
create or replace function public.quiz_publish_state(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_state jsonb;
begin
  update public.quiz_games
     set state_version = state_version + 1,
         updated_at = now()
   where id = p_game_id;

  v_state := public.quiz_build_state(p_game_id);

  update public.quiz_games set state = v_state where id = p_game_id;

  begin
    perform realtime.send(v_state, 'state', 'quiz-' || (v_state ->> 'pin'), false);
  exception when others then
    null;
  end;

  return v_state || jsonb_build_object('server_now', clock_timestamp());
end;
$$;

-- ---------------------------------------------------------------------------
-- Player functions (publishable key)
-- ---------------------------------------------------------------------------

create or replace function public.quiz_get_state(p_pin text)
returns jsonb
language sql
security definer
set search_path to 'public'
as $$
  -- The cached state is rebuilt on host actions only. While the game waits in the lobby,
  -- count the players live so phones and the TV see the room fill up.
  select g.state
         || case when g.phase = 'lobby'
                 then jsonb_build_object('player_count', (select count(*) from public.quiz_players x where x.game_id = g.id))
                 else '{}'::jsonb end
         || jsonb_build_object('server_now', clock_timestamp())
  from public.quiz_games g
  where g.pin = trim(p_pin);
$$;

create or replace function public.quiz_join(
  p_pin text,
  p_name text,
  p_phone text,
  p_marketing_consent boolean default false,
  p_player_token uuid default null
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  g public.quiz_games;
  p public.quiz_players;
  v_name text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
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
    raise exception 'Enter a valid phone number.' using errcode = '22023';
  end if;

  v_phone_norm := public.quiz_normalize_phone(p_phone);
  if v_phone_norm is null then
    raise exception 'Enter a valid phone number.' using errcode = '22023';
  end if;

  -- Same phone on another device: let them back in as the same player.
  select * into p from public.quiz_players where game_id = g.id and phone_normalized = v_phone_norm;
  if found then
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
      insert into public.quiz_players (game_id, display_name, phone, phone_normalized, marketing_consent, claim_code)
      values (g.id, v_name, trim(p_phone), v_phone_norm, coalesce(p_marketing_consent, false), v_code)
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

create or replace function public.quiz_submit_answer(
  p_player_token uuid,
  p_question_index integer,
  p_choice integer
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  p public.quiz_players;
  g public.quiz_games;
  q public.quiz_questions;
  v_now timestamptz := clock_timestamp();
  v_limit_ms integer;
  v_ms integer;
  v_correct boolean;
  v_points integer;
begin
  select * into p from public.quiz_players where player_token = p_player_token;
  if not found then
    raise exception 'Player not found. Join the game again.' using errcode = 'P0002';
  end if;

  -- Shared lock: many answers run together, but the host's reveal waits for them,
  -- so the reveal counts always match the scores.
  select * into g from public.quiz_games where id = p.game_id for share;

  if g.phase <> 'question' or g.current_index <> p_question_index then
    return jsonb_build_object('accepted', false, 'reason', 'closed');
  end if;
  if v_now < g.phase_started_at then
    return jsonb_build_object('accepted', false, 'reason', 'not_open');
  end if;
  -- 1.5 s grace for the network; the score still uses the capped time.
  if v_now > g.phase_ends_at + interval '1500 milliseconds' then
    return jsonb_build_object('accepted', false, 'reason', 'time_up');
  end if;

  select * into q from public.quiz_questions where game_id = g.id and position = g.current_index;
  if p_choice is null or p_choice < 0 or p_choice >= array_length(q.options, 1) then
    raise exception 'Invalid answer.' using errcode = '22023';
  end if;

  v_limit_ms := q.time_limit_seconds * 1000;
  v_ms := least(greatest(floor(extract(epoch from (v_now - g.phase_started_at)) * 1000)::integer, 0), v_limit_ms);
  v_correct := p_choice = q.correct_index;
  -- Correct answers earn 1000 points when instant, sliding to 500 at the buzzer.
  v_points := case when v_correct then round(1000 * (1 - (v_ms::numeric / v_limit_ms) / 2))::integer else 0 end;

  insert into public.quiz_answers (player_id, question_id, game_id, choice_index, is_correct, points, response_ms, answered_at)
  values (p.id, q.id, g.id, p_choice, v_correct, v_points, v_ms, v_now)
  on conflict (player_id, question_id) do nothing;

  if not found then
    return jsonb_build_object('accepted', false, 'reason', 'already_answered');
  end if;

  update public.quiz_players
     set score = score + v_points,
         correct_count = correct_count + case when v_correct then 1 else 0 end,
         correct_time_ms = correct_time_ms + case when v_correct then v_ms else 0 end
   where id = p.id;

  return jsonb_build_object('accepted', true, 'response_ms', v_ms);
end;
$$;

create or replace function public.quiz_player_result(p_player_token uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  p public.quiz_players;
  g public.quiz_games;
  a public.quiz_answers;
  v_last jsonb := null;
  v_players integer;
  v_rank integer;
  v_streak integer := 0;
  v_best integer := 0;
  v_fastest integer;
  v_behind integer;
  r record;
begin
  select * into p from public.quiz_players where player_token = p_player_token;
  if not found then
    raise exception 'Player not found. Join the game again.' using errcode = 'P0002';
  end if;

  select * into g from public.quiz_games where id = p.game_id;
  select count(*) into v_players from public.quiz_players where game_id = g.id;

  if g.current_index >= 0 then
    select a2.* into a
    from public.quiz_answers a2
    join public.quiz_questions q on q.id = a2.question_id
    where a2.player_id = p.id and q.game_id = g.id and q.position = g.current_index;

    if g.phase = 'question' then
      -- Never leak correctness while the question is open.
      v_last := jsonb_build_object('index', g.current_index, 'answered', a.player_id is not null,
                                   'choice', a.choice_index);
    elsif g.phase in ('reveal', 'finished') then
      v_last := jsonb_build_object('index', g.current_index, 'answered', a.player_id is not null,
                                   'choice', a.choice_index, 'correct', coalesce(a.is_correct, false),
                                   'points', coalesce(a.points, 0));
    end if;
  end if;

  if g.phase <> 'question' then
    v_rank := public.quiz_player_rank(p.id);

    -- Streaks over the questions played so far; a missed question breaks the streak.
    for r in
      select coalesce(a2.is_correct, false) as ok
      from public.quiz_questions q
      left join public.quiz_answers a2 on a2.question_id = q.id and a2.player_id = p.id
      where q.game_id = g.id and q.position <= g.current_index
      order by q.position
    loop
      v_streak := case when r.ok then v_streak + 1 else 0 end;
      v_best := greatest(v_best, v_streak);
    end loop;

    select min(a3.response_ms) into v_fastest
    from public.quiz_answers a3 where a3.player_id = p.id and a3.is_correct;

    if v_rank > 1 then
      select coalesce(min(o.score), p.score) - p.score into v_behind
      from public.quiz_players o where o.game_id = g.id and o.score > p.score;
    end if;
  end if;

  return jsonb_build_object(
    'name', p.display_name,
    'score', case when g.phase = 'question' then null else p.score end,
    'rank', v_rank,
    'correct_count', case when g.phase = 'question' then null else p.correct_count end,
    'player_count', v_players,
    'phase', g.phase,
    'last', v_last,
    'streak', v_streak,
    'best_streak', v_best,
    'fastest_ms', v_fastest,
    'behind', v_behind,
    -- The claim code and prize only appear once the game is over.
    'claim_code', case when g.phase = 'finished' then p.claim_code end,
    'prize', case when g.phase = 'finished' and v_rank <= 3 then nullif(trim(g.prizes[v_rank]), '') end
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Host functions (service_role only, via /api/quiz/host)
-- ---------------------------------------------------------------------------

-- Text array from a JSON array of strings: trimmed, empty strings kept as '' so positions hold.
create or replace function public.quiz_text_array(p_json jsonb, p_max_len integer)
returns text[]
language sql
immutable
set search_path to 'public'
as $$
  select coalesce(array_agg(left(trim(x), p_max_len) order by ord), '{}')
  from jsonb_array_elements_text(case when jsonb_typeof(p_json) = 'array' then p_json else '[]'::jsonb end)
       with ordinality as t(x, ord);
$$;

-- Saves a game. p_settings holds the CEO's decisions:
--   { prizes: [1st, 2nd, 3rd], mystery_prize, mystery_count, discount_stand, discount_shop, claim_days }
-- Questions and rounds can only change before the game starts; title, partner and
-- settings can change at any time (prizes are often decided late).
create or replace function public.quiz_host_save_game(
  p_game_id uuid,
  p_title text,
  p_partner_name text default null,
  p_questions jsonb default null,
  p_max_players integer default 1500,
  p_rounds jsonb default null,
  p_settings jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  g public.quiz_games;
  v_pin text;
  v_item jsonb;
  v_pos integer := 0;
  v_options text[];
  v_rounds text[] := public.quiz_text_array(p_rounds, 60);
  v_settings jsonb := coalesce(p_settings, '{}'::jsonb);
  v_prizes text[];
  v_round integer;
  v_locked boolean := false;
begin
  if char_length(trim(coalesce(p_title, ''))) = 0 then
    raise exception 'Give the quiz a title.' using errcode = '22023';
  end if;

  v_rounds := array(select r from unnest(v_rounds) r where r <> '');
  v_prizes := public.quiz_text_array(v_settings -> 'prizes', 160);
  if coalesce(array_length(v_prizes, 1), 0) > 3 then
    v_prizes := v_prizes[1:3];
  end if;

  if p_game_id is not null then
    select * into g from public.quiz_games where id = p_game_id for update;
    if not found then
      raise exception 'Game not found.' using errcode = 'P0002';
    end if;
    v_locked := g.phase <> 'lobby' or exists (select 1 from public.quiz_answers where game_id = g.id);
  end if;

  if not v_locked then
    if p_questions is null or jsonb_typeof(p_questions) <> 'array' or jsonb_array_length(p_questions) = 0 then
      raise exception 'Add at least one question.' using errcode = '22023';
    end if;
    if jsonb_array_length(p_questions) > 100 then
      raise exception 'A game can have at most 100 questions.' using errcode = '22023';
    end if;
  end if;

  if p_game_id is null then
    loop
      v_pin := lpad((floor(random() * 900000) + 100000)::integer::text, 6, '0');
      exit when not exists (select 1 from public.quiz_games where pin = v_pin);
    end loop;

    insert into public.quiz_games (pin, title, partner_name, max_players)
    values (v_pin, trim(p_title), nullif(trim(coalesce(p_partner_name, '')), ''), coalesce(p_max_players, 1500))
    returning * into g;
  end if;

  update public.quiz_games
     set title = trim(p_title),
         partner_name = nullif(trim(coalesce(p_partner_name, '')), ''),
         max_players = coalesce(p_max_players, max_players),
         rounds = case when v_locked then rounds else v_rounds end,
         prizes = v_prizes,
         mystery_prize = nullif(trim(coalesce(v_settings ->> 'mystery_prize', '')), ''),
         mystery_count = nullif(v_settings ->> 'mystery_count', '')::integer,
         discount_stand = nullif(trim(coalesce(v_settings ->> 'discount_stand', '')), ''),
         discount_shop = nullif(trim(coalesce(v_settings ->> 'discount_shop', '')), ''),
         claim_days = coalesce(nullif(v_settings ->> 'claim_days', '')::integer, claim_days),
         updated_at = now()
   where id = g.id
  returning * into g;

  if not v_locked then
    delete from public.quiz_questions where game_id = g.id;

    for v_item in select value from jsonb_array_elements(p_questions)
    loop
      v_options := public.quiz_text_array(v_item -> 'options', 120);
      v_round := coalesce((v_item ->> 'round')::integer, 0);
      if v_round < 0 or v_round >= greatest(coalesce(array_length(v_rounds, 1), 0), 1) then
        raise exception 'Question % is in a round that does not exist.', v_pos + 1 using errcode = '22023';
      end if;

      insert into public.quiz_questions (game_id, position, round_index, prompt, options, correct_index, time_limit_seconds)
      values (
        g.id,
        v_pos,
        v_round,
        trim(v_item ->> 'prompt'),
        v_options,
        coalesce((v_item ->> 'correct_index')::integer, 0),
        coalesce((v_item ->> 'time_limit')::integer, 20)
      );
      v_pos := v_pos + 1;
    end loop;
  end if;

  perform public.quiz_publish_state(g.id);
  return jsonb_build_object('id', g.id, 'pin', g.pin, 'questions_locked', v_locked);
end;
$$;

create or replace function public.quiz_host_list_games()
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.created_at desc), '[]'::jsonb)
  from (
    select g.id, g.pin, g.title, g.partner_name, g.phase, g.current_index, g.created_at, g.finished_at,
           (select count(*) from public.quiz_questions q where q.game_id = g.id) as question_count,
           s.player_count, s.opt_in_count, s.messaged_count, s.stand_count, s.shop_count, s.sales_total
    from public.quiz_games g
    cross join lateral (
      -- The "did the game pay off?" numbers: players -> messaged -> used the discount.
      select count(*) as player_count,
             count(*) filter (where p.marketing_consent) as opt_in_count,
             count(*) filter (where p.messaged_at is not null) as messaged_count,
             count(*) filter (where p.redeemed_where = 'stand') as stand_count,
             count(*) filter (where p.redeemed_where = 'shop') as shop_count,
             coalesce(sum(p.sale_amount), 0) as sales_total
      from public.quiz_players p
      where p.game_id = g.id
    ) s
  ) x;
$$;

create or replace function public.quiz_host_get_game(p_game_id uuid)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  select jsonb_build_object(
    'id', g.id,
    'pin', g.pin,
    'title', g.title,
    'partner_name', g.partner_name,
    'max_players', g.max_players,
    'phase', g.phase,
    'locked', g.phase <> 'lobby' or exists (select 1 from public.quiz_answers a where a.game_id = g.id),
    'rounds', to_jsonb(g.rounds),
    'settings', jsonb_build_object(
      'prizes', to_jsonb(g.prizes),
      'mystery_prize', g.mystery_prize,
      'mystery_count', g.mystery_count,
      'discount_stand', g.discount_stand,
      'discount_shop', g.discount_shop,
      'claim_days', g.claim_days
    ),
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'round', q.round_index,
        'prompt', q.prompt,
        'options', to_jsonb(q.options),
        'correct_index', q.correct_index,
        'time_limit', q.time_limit_seconds
      ) order by q.position)
      from public.quiz_questions q where q.game_id = g.id
    ), '[]'::jsonb)
  )
  from public.quiz_games g
  where g.id = p_game_id;
$$;

create or replace function public.quiz_host_start_question(
  p_game_id uuid,
  p_index integer,
  p_lead_seconds integer default 5
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  g public.quiz_games;
  q public.quiz_questions;
  v_start timestamptz;
begin
  select * into g from public.quiz_games where id = p_game_id for update;
  if not found then
    raise exception 'Game not found.' using errcode = 'P0002';
  end if;
  if g.phase = 'finished' then
    raise exception 'This game has finished. Reset it to play again.' using errcode = 'P0001';
  end if;

  select * into q from public.quiz_questions where game_id = g.id and position = p_index;
  if not found then
    raise exception 'Question % does not exist.', p_index + 1 using errcode = 'P0002';
  end if;

  -- The lead time lets every phone receive the question before it opens,
  -- so everyone starts at the same instant.
  v_start := clock_timestamp() + make_interval(secs => greatest(least(coalesce(p_lead_seconds, 5), 15), 2));

  update public.quiz_games
     set phase = 'question',
         current_index = p_index,
         phase_started_at = v_start,
         phase_ends_at = v_start + make_interval(secs => q.time_limit_seconds)
   where id = g.id;

  return public.quiz_publish_state(g.id);
end;
$$;

create or replace function public.quiz_host_reveal(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  g public.quiz_games;
begin
  select * into g from public.quiz_games where id = p_game_id for update;
  if not found then
    raise exception 'Game not found.' using errcode = 'P0002';
  end if;
  if g.phase <> 'question' then
    return public.quiz_build_state(g.id) || jsonb_build_object('server_now', clock_timestamp());
  end if;

  update public.quiz_games
     set phase = 'reveal',
         phase_ends_at = least(phase_ends_at, clock_timestamp())
   where id = g.id;

  return public.quiz_publish_state(g.id);
end;
$$;

create or replace function public.quiz_host_finish(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  update public.quiz_games
     set phase = 'finished',
         phase_ends_at = coalesce(least(phase_ends_at, clock_timestamp()), clock_timestamp()),
         -- The discount window (claim_days) counts from here.
         finished_at = coalesce(finished_at, now())
   where id = p_game_id;
  if not found then
    raise exception 'Game not found.' using errcode = 'P0002';
  end if;
  return public.quiz_publish_state(p_game_id);
end;
$$;

create or replace function public.quiz_host_reset(p_game_id uuid, p_remove_players boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform 1 from public.quiz_games where id = p_game_id for update;
  if not found then
    raise exception 'Game not found.' using errcode = 'P0002';
  end if;

  delete from public.quiz_answers where game_id = p_game_id;
  if coalesce(p_remove_players, false) then
    delete from public.quiz_players where game_id = p_game_id;
  else
    update public.quiz_players
       set score = 0, correct_count = 0, correct_time_ms = 0,
           messaged_at = null, prize_given = null, redeemed_at = null, redeemed_where = null, sale_amount = null
     where game_id = p_game_id;
  end if;

  update public.quiz_games
     set phase = 'lobby', current_index = -1, phase_started_at = null, phase_ends_at = null, finished_at = null
   where id = p_game_id;

  return public.quiz_publish_state(p_game_id);
end;
$$;

create or replace function public.quiz_host_live(p_game_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  g public.quiz_games;
  v_answered integer := 0;
begin
  select * into g from public.quiz_games where id = p_game_id;
  if not found then
    raise exception 'Game not found.' using errcode = 'P0002';
  end if;

  if g.current_index >= 0 then
    select count(*) into v_answered
    from public.quiz_answers a
    join public.quiz_questions q on q.id = a.question_id
    where q.game_id = g.id and q.position = g.current_index;
  end if;

  return jsonb_build_object(
    'state', g.state || jsonb_build_object('server_now', clock_timestamp()),
    'player_count', (select count(*) from public.quiz_players where game_id = g.id),
    'answered', v_answered,
    'recent_players', coalesce((
      select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.display_name) order by r.joined_at desc)
      from (
        select id, display_name, joined_at from public.quiz_players
        where game_id = g.id order by joined_at desc limit 60
      ) r
    ), '[]'::jsonb)
  );
end;
$$;

-- Everything the game room shows: players, joins over time, every question's numbers,
-- the standings, the fastest answer and what the claims desk has recorded.
create or replace function public.quiz_host_overview(p_game_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  g public.quiz_games;
  v_players integer;
begin
  select * into g from public.quiz_games where id = p_game_id;
  if not found then
    raise exception 'Game not found.' using errcode = 'P0002';
  end if;
  select count(*) into v_players from public.quiz_players where game_id = g.id;

  return jsonb_build_object(
    'game', jsonb_build_object(
      'id', g.id, 'pin', g.pin, 'title', g.title, 'partner', g.partner_name, 'phase', g.phase,
      'current_index', g.current_index, 'created_at', g.created_at, 'finished_at', g.finished_at,
      'rounds', to_jsonb(g.rounds), 'prizes', to_jsonb(g.prizes),
      'mystery_prize', g.mystery_prize, 'mystery_count', g.mystery_count,
      'discount_stand', g.discount_stand, 'discount_shop', g.discount_shop, 'claim_days', g.claim_days
    ),
    'players', v_players,
    'opt_in', (select count(*) from public.quiz_players where game_id = g.id and marketing_consent),
    'joins', coalesce((
      select jsonb_agg(jsonb_build_object('t', m.minute, 'n', m.n) order by m.minute)
      from (
        select date_trunc('minute', joined_at) as minute, count(*)::integer as n
        from public.quiz_players where game_id = g.id group by 1
      ) m
    ), '[]'::jsonb),
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'index', q.position, 'round', q.round_index, 'prompt', q.prompt, 'options', to_jsonb(q.options),
        'correct_index', q.correct_index, 'played', q.position <= g.current_index,
        'answered', s.answered, 'correct', s.correct, 'avg_ms', s.avg_ms,
        'counts', (
          select jsonb_agg(coalesce(c.n, 0) order by i.i)
          from generate_series(0, array_length(q.options, 1) - 1) as i(i)
          left join (
            select choice_index, count(*)::integer as n from public.quiz_answers
            where question_id = q.id group by choice_index
          ) c on c.choice_index = i.i
        )
      ) order by q.position)
      from public.quiz_questions q
      cross join lateral (
        select count(*)::integer as answered,
               count(*) filter (where a.is_correct)::integer as correct,
               round(avg(a.response_ms))::integer as avg_ms
        from public.quiz_answers a where a.question_id = q.id
      ) s
      where q.game_id = g.id
    ), '[]'::jsonb),
    'leaderboard', coalesce((
      select jsonb_agg(jsonb_build_object('rank', r.rn, 'name', r.display_name, 'score', r.score,
                                          'correct', r.correct_count) order by r.rn)
      from (
        select display_name, score, correct_count,
               row_number() over (order by score desc, correct_time_ms asc, joined_at asc, id asc) as rn
        from public.quiz_players where game_id = g.id
        order by score desc, correct_time_ms asc, joined_at asc, id asc
        limit 10
      ) r
    ), '[]'::jsonb),
    'fastest', (
      select jsonb_build_object('name', p.display_name, 'ms', a.response_ms, 'index', q.position)
      from public.quiz_answers a
      join public.quiz_players p on p.id = a.player_id
      join public.quiz_questions q on q.id = a.question_id
      where a.game_id = g.id and a.is_correct
      order by a.response_ms asc limit 1
    ),
    'claims', (
      select jsonb_build_object(
        'messaged', count(*) filter (where messaged_at is not null),
        'prize_given', count(*) filter (where prize_given is not null),
        'stand', count(*) filter (where redeemed_where = 'stand'),
        'shop', count(*) filter (where redeemed_where = 'shop'),
        'sales_total', coalesce(sum(sale_amount), 0)
      )
      from public.quiz_players where game_id = g.id
    )
  );
end;
$$;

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

create or replace function public.quiz_host_delete_game(p_game_id uuid)
returns jsonb
language sql
security definer
set search_path to 'public'
as $$
  with d as (delete from public.quiz_games where id = p_game_id returning id)
  select jsonb_build_object('deleted', count(*)) from d;
$$;

-- The host clicks a name on the big screen to hide it: the player keeps playing (and stays
-- a lead) as "Player 4821", the digits of their claim code.
create or replace function public.quiz_host_hide_player(p_game_id uuid, p_player_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  p public.quiz_players;
  g public.quiz_games;
begin
  select * into p from public.quiz_players where id = p_player_id and game_id = p_game_id for update;
  if not found then
    raise exception 'Player not found.' using errcode = 'P0002';
  end if;
  begin
    update public.quiz_players set display_name = 'Player ' || right(p.claim_code, 4) where id = p.id;
  exception when unique_violation then
    update public.quiz_players set display_name = 'Player ' || left(replace(p.id::text, '-', ''), 6) where id = p.id;
  end;
  select * into g from public.quiz_games where id = p_game_id;
  if g.phase in ('reveal', 'finished') then
    perform public.quiz_publish_state(p_game_id);
  end if;
  return jsonb_build_object('hidden', true);
end;
$$;

-- Everything the claims desk needs to know about one player's code.
create or replace function public.quiz_claim_info(p_player_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  p public.quiz_players;
  g public.quiz_games;
  v_rank integer;
  v_order integer;
  v_expires timestamptz;
  v_award text;
begin
  select * into p from public.quiz_players where id = p_player_id;
  if not found then
    return null;
  end if;
  select * into g from public.quiz_games where id = p.game_id;
  v_rank := public.quiz_player_rank(p.id);
  v_expires := g.finished_at + make_interval(days => g.claim_days);

  -- Place in the queue for mystery prizes: messages in arrival order, top 3 not counted.
  if p.messaged_at is not null and v_rank > 3 then
    select count(*) into v_order
    from public.quiz_players o
    where o.game_id = g.id
      and o.messaged_at is not null
      and (o.messaged_at, o.id) <= (p.messaged_at, p.id)
      and o.id not in (
        select t.id from public.quiz_players t where t.game_id = g.id
        order by t.score desc, t.correct_time_ms asc, t.joined_at asc, t.id asc limit 3
      );
  end if;

  v_award := case
    when g.phase <> 'finished' then 'not_finished'
    -- Messaging us on WhatsApp is compulsory: no prize, top 3 included, until it arrives.
    when p.messaged_at is null then 'not_messaged'
    when v_rank <= 3 then 'top3'
    when g.mystery_count is null then 'mystery_unset'
    when v_order <= g.mystery_count then 'mystery'
    else 'discount'
  end;

  return jsonb_build_object(
    'player_id', p.id,
    'name', p.display_name,
    'phone', p.phone,
    'phone_normalized', p.phone_normalized,
    'claim_code', p.claim_code,
    'score', p.score,
    'rank', v_rank,
    'marketing_consent', p.marketing_consent,
    'game', jsonb_build_object(
      'id', g.id, 'title', g.title, 'pin', g.pin, 'partner', g.partner_name, 'phase', g.phase,
      'finished_at', g.finished_at, 'player_count', (select count(*) from public.quiz_players x where x.game_id = g.id),
      'mystery_prize', g.mystery_prize, 'mystery_count', g.mystery_count,
      'discount_stand', g.discount_stand, 'discount_shop', g.discount_shop, 'claim_days', g.claim_days
    ),
    'prize', case when v_rank <= 3 then nullif(trim(g.prizes[v_rank]), '') end,
    'award', v_award,
    'message_order', v_order,
    'messaged_at', p.messaged_at,
    'prize_given', p.prize_given,
    'redeemed_at', p.redeemed_at,
    'redeemed_where', p.redeemed_where,
    'sale_amount', p.sale_amount,
    'expires_at', v_expires,
    'expired', v_expires is not null and now() > v_expires,
    'server_now', clock_timestamp()
  );
end;
$$;

-- Find a code (EMT-4821, emt 4821 or 4821) or a phone number across all games, newest first.
create or replace function public.quiz_host_find_claims(p_query text)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_q text := upper(regexp_replace(coalesce(p_query, ''), '\s', '', 'g'));
  v_code text;
  v_phone text;
begin
  if v_q ~ '^(EMT-?)?[0-9]{4}$' then
    v_code := 'EMT-' || right(v_q, 4);
  else
    v_phone := public.quiz_normalize_phone(p_query);
  end if;
  if v_code is null and v_phone is null then
    raise exception 'Type a code like EMT-4821, or the phone number they played with.' using errcode = '22023';
  end if;

  return coalesce((
    select jsonb_agg(public.quiz_claim_info(x.id) order by x.created_at desc, x.joined_at desc)
    from (
      select p.id, g.created_at, p.joined_at
      from public.quiz_players p
      join public.quiz_games g on g.id = p.game_id
      where (v_code is not null and p.claim_code = v_code)
         or (v_phone is not null and p.phone_normalized = v_phone)
      order by g.created_at desc, p.joined_at desc
      limit 20
    ) x
  ), '[]'::jsonb);
end;
$$;

-- Claims desk actions:
--   messaged     they sent the WhatsApp claim message (sets their place in the mystery-prize queue)
--   unmessaged   undo the above
--   prize_given  record what was handed over (p_note)
--   redeem       discount used: p_where 'stand' or 'shop', p_amount = sale in naira (optional)
--   undo_redeem  undo the above
create or replace function public.quiz_host_claim_action(
  p_player_id uuid,
  p_action text,
  p_where text default null,
  p_amount integer default null,
  p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  p public.quiz_players;
  g public.quiz_games;
begin
  select * into p from public.quiz_players where id = p_player_id for update;
  if not found then
    raise exception 'Player not found.' using errcode = 'P0002';
  end if;
  select * into g from public.quiz_games where id = p.game_id;
  if g.phase <> 'finished' and p_action not in ('unmessaged', 'undo_redeem') then
    raise exception 'This game has not finished yet. Codes can be used once the game is over.' using errcode = 'P0001';
  end if;

  if p_action = 'messaged' then
    update public.quiz_players set messaged_at = coalesce(messaged_at, now()) where id = p.id;
  elsif p_action = 'unmessaged' then
    update public.quiz_players set messaged_at = null, prize_given = null where id = p.id;
  elsif p_action = 'prize_given' then
    if p.messaged_at is null then
      raise exception 'They must message us on WhatsApp first. Mark the message, then give the prize.' using errcode = 'P0001';
    end if;
    update public.quiz_players
       set prize_given = coalesce(nullif(left(trim(coalesce(p_note, '')), 160), ''), 'Given')
     where id = p.id;
  elsif p_action = 'redeem' then
    if p_where not in ('stand', 'shop') then
      raise exception 'Say where the discount was used: stand or shop.' using errcode = '22023';
    end if;
    if p.redeemed_at is not null then
      raise exception 'This code was already used (%).', p.redeemed_where using errcode = 'P0001';
    end if;
    if now() > g.finished_at + make_interval(days => g.claim_days) then
      raise exception 'This code expired % days after the game.', g.claim_days using errcode = 'P0001';
    end if;
    if p_amount is not null and p_amount < 0 then
      raise exception 'The sale amount cannot be negative.' using errcode = '22023';
    end if;
    update public.quiz_players
       set redeemed_at = now(), redeemed_where = p_where, sale_amount = p_amount
     where id = p.id;
  elsif p_action = 'undo_redeem' then
    update public.quiz_players set redeemed_at = null, redeemed_where = null, sale_amount = null where id = p.id;
  else
    raise exception 'Unknown action.' using errcode = '22023';
  end if;

  return public.quiz_claim_info(p.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function public.quiz_normalize_phone(text) from public, anon, authenticated;
revoke all on function public.quiz_name_is_clean(text) from public, anon, authenticated;
revoke all on function public.quiz_text_array(jsonb, integer) from public, anon, authenticated;
revoke all on function public.quiz_player_rank(uuid) from public, anon, authenticated;
revoke all on function public.quiz_build_state(uuid) from public, anon, authenticated;
revoke all on function public.quiz_publish_state(uuid) from public, anon, authenticated;
revoke all on function public.quiz_claim_info(uuid) from public, anon, authenticated;
revoke all on function public.quiz_host_save_game(uuid, text, text, jsonb, integer, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.quiz_host_hide_player(uuid, uuid) from public, anon, authenticated;
revoke all on function public.quiz_host_find_claims(text) from public, anon, authenticated;
revoke all on function public.quiz_host_claim_action(uuid, text, text, integer, text) from public, anon, authenticated;
revoke all on function public.quiz_host_list_games() from public, anon, authenticated;
revoke all on function public.quiz_host_get_game(uuid) from public, anon, authenticated;
revoke all on function public.quiz_host_start_question(uuid, integer, integer) from public, anon, authenticated;
revoke all on function public.quiz_host_reveal(uuid) from public, anon, authenticated;
revoke all on function public.quiz_host_finish(uuid) from public, anon, authenticated;
revoke all on function public.quiz_host_reset(uuid, boolean) from public, anon, authenticated;
revoke all on function public.quiz_host_live(uuid) from public, anon, authenticated;
revoke all on function public.quiz_host_overview(uuid) from public, anon, authenticated;
revoke all on function public.quiz_host_export(uuid) from public, anon, authenticated;
revoke all on function public.quiz_host_delete_game(uuid) from public, anon, authenticated;

grant execute on function public.quiz_normalize_phone(text) to service_role;
grant execute on function public.quiz_name_is_clean(text) to service_role;
grant execute on function public.quiz_text_array(jsonb, integer) to service_role;
grant execute on function public.quiz_player_rank(uuid) to service_role;
grant execute on function public.quiz_build_state(uuid) to service_role;
grant execute on function public.quiz_publish_state(uuid) to service_role;
grant execute on function public.quiz_claim_info(uuid) to service_role;
grant execute on function public.quiz_host_save_game(uuid, text, text, jsonb, integer, jsonb, jsonb) to service_role;
grant execute on function public.quiz_host_hide_player(uuid, uuid) to service_role;
grant execute on function public.quiz_host_find_claims(text) to service_role;
grant execute on function public.quiz_host_claim_action(uuid, text, text, integer, text) to service_role;
grant execute on function public.quiz_host_list_games() to service_role;
grant execute on function public.quiz_host_get_game(uuid) to service_role;
grant execute on function public.quiz_host_start_question(uuid, integer, integer) to service_role;
grant execute on function public.quiz_host_reveal(uuid) to service_role;
grant execute on function public.quiz_host_finish(uuid) to service_role;
grant execute on function public.quiz_host_reset(uuid, boolean) to service_role;
grant execute on function public.quiz_host_live(uuid) to service_role;
grant execute on function public.quiz_host_overview(uuid) to service_role;
grant execute on function public.quiz_host_export(uuid) to service_role;
grant execute on function public.quiz_host_delete_game(uuid) to service_role;

revoke all on function public.quiz_get_state(text) from public;
revoke all on function public.quiz_join(text, text, text, boolean, uuid) from public;
revoke all on function public.quiz_submit_answer(uuid, integer, integer) from public;
revoke all on function public.quiz_player_result(uuid) from public;

grant execute on function public.quiz_get_state(text) to anon, authenticated, service_role;
grant execute on function public.quiz_join(text, text, text, boolean, uuid) to anon, authenticated, service_role;
grant execute on function public.quiz_submit_answer(uuid, integer, integer) to anon, authenticated, service_role;
grant execute on function public.quiz_player_result(uuid) to anon, authenticated, service_role;
