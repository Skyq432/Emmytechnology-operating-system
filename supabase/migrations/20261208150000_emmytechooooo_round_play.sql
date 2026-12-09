-- EmmyTechooooo! round play (2026-12-08)
--
-- The game is played round by round instead of question by question:
--   * Each round has one clock (round_seconds, 45 s unless set in the editor).
--   * Every player gets the round's questions and answers them at their own pace. Each
--     answer comes back right or wrong at once (the phone shows green and red), then the
--     next question follows. Nobody waits for anyone until the round is over.
--   * Points: up to 1,000 for a right answer, sliding to 500 at 20 s, timed from when the
--     question appeared on that phone (round start, joining late, or the previous answer
--     plus the 1.2 s green/red flash). Wrong or missing answers score 0.
--   * The leaderboard moves live while the round runs; the TV shows only the leaderboard,
--     the round and its clock, never the questions.
--   * A round ends when every player has finished it or its clock runs out. Then a 10 s
--     break ("Are you ready for Round 2?") and the next round starts by itself. After the
--     last round the game finishes and the winners show.
--   * The host starts round 1 (a 12 s break with the EmmyTechooooo! shout), can pause a
--     break (for a speech), start the next round early or end a round early.
--
-- Nothing runs on a timer in the database: quiz_tick() moves the game on whenever a phone,
-- the TV, the host screen or an answer touches it after the round or break is due, and
-- broadcasts the new state. Phones only check the clock; the TV, the host screen and the
-- last answer of a player's round also check whether everyone has finished.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

alter table public.quiz_games drop constraint if exists quiz_games_phase_check;
-- No game can be mid-question once the question-by-question functions are gone.
update public.quiz_games
   set phase = 'lobby', current_index = -1, phase_started_at = null, phase_ends_at = null
 where phase in ('question', 'reveal');
alter table public.quiz_games
  add constraint quiz_games_phase_check check (phase in ('lobby', 'break', 'round', 'finished'));

-- The round being played (during 'round') or coming up next (during 'break'): a round_index.
alter table public.quiz_games add column if not exists current_round integer not null default -1;
-- Seconds per round, in round order (missing = 45).
alter table public.quiz_games add column if not exists round_seconds integer[] not null default '{}';
-- Set while the host holds a break.
alter table public.quiz_games add column if not exists paused_at timestamptz;

create index if not exists quiz_answers_game_player_idx on public.quiz_answers (game_id, player_id);

drop function if exists public.quiz_host_start_question(uuid, integer, integer);
drop function if exists public.quiz_host_reveal(uuid);

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

create or replace function public.quiz_round_secs(g public.quiz_games, p_round integer)
returns integer
language sql
stable
set search_path to 'public'
as $$
  select least(greatest(coalesce(g.round_seconds[p_round + 1], 45), 10), 600);
$$;

-- Live top of the leaderboard.
create or replace function public.quiz_board(p_game_id uuid, p_limit integer default 10)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce(jsonb_agg(jsonb_build_object('rank', r.rn, 'name', r.display_name, 'score', r.score) order by r.rn), '[]'::jsonb)
  from (
    select display_name, score,
           row_number() over (order by score desc, correct_time_ms asc, joined_at asc, id asc) as rn
    from public.quiz_players
    where game_id = p_game_id
    order by score desc, correct_time_ms asc, joined_at asc, id asc
    limit p_limit
  ) r;
$$;

-- Players who have answered every question of a round.
create or replace function public.quiz_round_finished(p_game_id uuid, p_round integer)
returns integer
language sql
stable
security definer
set search_path to 'public'
as $$
  select count(*)::integer
  from (
    select a.player_id
    from public.quiz_answers a
    join public.quiz_questions q on q.id = a.question_id
    where a.game_id = p_game_id and q.round_index = p_round
    group by a.player_id
    having count(*) >= (select count(*) from public.quiz_questions q2 where q2.game_id = p_game_id and q2.round_index = p_round)
  ) x;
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
  v_total integer;
  v_players integer;
  v_order integer[];
  v_round jsonb := null;
  v_prev jsonb := null;
  v_prev_idx integer;
  v_size integer;
begin
  select * into g from public.quiz_games where id = p_game_id;
  if not found then
    return null;
  end if;

  select count(*) into v_total from public.quiz_questions where game_id = g.id;
  select count(*) into v_players from public.quiz_players where game_id = g.id;
  -- Rounds that have questions, in play order; empty rounds are skipped.
  select coalesce(array_agg(distinct round_index order by round_index), '{}') into v_order
  from public.quiz_questions where game_id = g.id;

  if g.phase in ('break', 'round') and g.current_round >= 0 then
    select count(*) into v_size from public.quiz_questions where game_id = g.id and round_index = g.current_round;
    v_round := jsonb_build_object(
      'index', g.current_round,
      'no', array_position(v_order, g.current_round),
      'count', cardinality(v_order),
      'name', coalesce(g.rounds[g.current_round + 1], ''),
      'size', v_size,
      'seconds', public.quiz_round_secs(g, g.current_round),
      -- The questions only go out once the round has started. Never the answers.
      'questions', case when g.phase = 'round' then (
        select jsonb_agg(jsonb_build_object('index', q.position, 'prompt', q.prompt, 'options', to_jsonb(q.options)) order by q.position)
        from public.quiz_questions q
        where q.game_id = g.id and q.round_index = g.current_round
      ) end
    );
  end if;

  -- The round just played: summed up during the break and at the end.
  if g.phase = 'break' then
    select max(r) into v_prev_idx from unnest(v_order) as r where r < g.current_round;
  elsif g.phase = 'finished' and cardinality(v_order) > 0 then
    v_prev_idx := v_order[cardinality(v_order)];
  end if;
  if v_prev_idx is not null then
    v_prev := jsonb_build_object(
      'index', v_prev_idx,
      'no', array_position(v_order, v_prev_idx),
      'name', coalesce(g.rounds[v_prev_idx + 1], '')
    );
  end if;

  return jsonb_build_object(
    'v', g.state_version,
    'pin', g.pin,
    'title', g.title,
    'partner', g.partner_name,
    'rounds', to_jsonb(g.rounds),
    -- Questions and seconds in each round (0 questions = the round is skipped).
    'round_sizes', coalesce((
      select jsonb_agg((select count(*) from public.quiz_questions q2 where q2.game_id = g.id and q2.round_index = i.i) order by i.i)
      from generate_series(0, coalesce(array_length(g.rounds, 1), 0) - 1) as i(i)
    ), '[]'::jsonb),
    'round_seconds', coalesce((
      select jsonb_agg(public.quiz_round_secs(g, i.i) order by i.i)
      from generate_series(0, greatest(coalesce(array_length(g.rounds, 1), 0), 1) - 1) as i(i)
    ), '[]'::jsonb),
    'prizes', to_jsonb(g.prizes),
    'phase', g.phase,
    'paused', g.paused_at is not null,
    'total', v_total,
    'started_at', g.phase_started_at,
    'ends_at', g.phase_ends_at,
    'round', v_round,
    'prev_round', v_prev,
    'leaderboard', case when g.phase = 'lobby' then '[]'::jsonb else public.quiz_board(g.id, 10) end,
    'finished', case when g.phase = 'round' then public.quiz_round_finished(g.id, g.current_round) else 0 end,
    'player_count', v_players
  );
end;
$$;

-- Moves the game on when its round or break is due. p_check_all also ends a round early
-- when every player has finished it (the TV, the host screen and each player's last answer
-- of a round ask for that; phones only check the clock, to keep their polls cheap).
-- Returns true when it moved the game on (and broadcast the new state).
create or replace function public.quiz_tick(p_game_id uuid, p_check_all boolean default false)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  g public.quiz_games;
  v_now timestamptz := clock_timestamp();
  v_due boolean := false;
  v_players integer;
  v_next integer;
  v_last integer;
begin
  select * into g from public.quiz_games where id = p_game_id;
  if not found or g.paused_at is not null or g.phase not in ('break', 'round') then
    return false;
  end if;

  if g.phase_ends_at is not null and v_now >= g.phase_ends_at then
    v_due := true;
  elsif g.phase = 'round' and p_check_all then
    select count(*) into v_players from public.quiz_players where game_id = g.id;
    v_due := v_players > 0 and public.quiz_round_finished(g.id, g.current_round) >= v_players;
  end if;
  if not v_due then
    return false;
  end if;

  -- One caller moves the game on; everyone else who arrives at the same moment skips.
  perform 1 from public.quiz_games
   where id = g.id and phase = g.phase and current_round = g.current_round
     and phase_ends_at is not distinct from g.phase_ends_at and paused_at is null
   for update skip locked;
  if not found then
    return false;
  end if;

  if g.phase = 'round' then
    select min(round_index) into v_next from public.quiz_questions where game_id = g.id and round_index > g.current_round;
    if v_next is null then
      update public.quiz_games
         set phase = 'finished',
             phase_ends_at = least(coalesce(phase_ends_at, v_now), v_now),
             -- The discount window (claim_days) counts from here.
             finished_at = coalesce(finished_at, now())
       where id = g.id;
    else
      update public.quiz_games
         set phase = 'break',
             current_round = v_next,
             phase_started_at = v_now,
             phase_ends_at = v_now + interval '10 seconds'
       where id = g.id;
    end if;
  else
    -- current_index = the last question of the round in play, so the Game room counts it as played.
    select max(position) into v_last from public.quiz_questions where game_id = g.id and round_index = g.current_round;
    update public.quiz_games
       set phase = 'round',
           current_index = coalesce(v_last, current_index),
           phase_started_at = v_now,
           phase_ends_at = v_now + make_interval(secs => public.quiz_round_secs(g, g.current_round))
     where id = g.id;
  end if;

  perform public.quiz_publish_state(g.id);
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Player functions (publishable key)
-- ---------------------------------------------------------------------------

create or replace function public.quiz_get_state(p_pin text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_id uuid;
begin
  select id into v_id from public.quiz_games where pin = trim(coalesce(p_pin, ''));
  if v_id is null then
    return null;
  end if;
  perform public.quiz_tick(v_id, false);
  -- While the game waits in the lobby, count the players live so phones see the room fill up.
  return (
    select g.state
           || case when g.phase = 'lobby'
                   then jsonb_build_object('player_count', (select count(*) from public.quiz_players x where x.game_id = g.id))
                   else '{}'::jsonb end
           || jsonb_build_object('server_now', clock_timestamp())
    from public.quiz_games g
    where g.id = v_id
  );
end;
$$;

-- The TV: the same public state with the leaderboard, player count and "finished" counted
-- live, so names move up and down while the round runs. The TV polls about once a second.
create or replace function public.quiz_tv_state(p_pin text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_id uuid;
begin
  select id into v_id from public.quiz_games where pin = trim(coalesce(p_pin, ''));
  if v_id is null then
    return null;
  end if;
  perform public.quiz_tick(v_id, true);
  return (
    select g.state
           || jsonb_build_object(
                'leaderboard', case when g.phase = 'lobby' then '[]'::jsonb else public.quiz_board(g.id, 10) end,
                'finished', case when g.phase = 'round' then public.quiz_round_finished(g.id, g.current_round) else 0 end,
                'player_count', (select count(*) from public.quiz_players x where x.game_id = g.id),
                'server_now', clock_timestamp()
              )
    from public.quiz_games g
    where g.id = v_id
  );
end;
$$;

-- p_question_index is the question's position in the game (round.questions[].index).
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
  a public.quiz_answers;
  v_now timestamptz := clock_timestamp();
  v_before integer;
  v_done integer;
  v_size integer;
  v_prev timestamptz;
  v_shown timestamptz;
  v_ms integer;
  v_correct boolean;
  v_points integer;
begin
  select * into p from public.quiz_players where player_token = p_player_token;
  if not found then
    raise exception 'Player not found. Join the game again.' using errcode = 'P0002';
  end if;
  select * into g from public.quiz_games where id = p.game_id;

  select * into q from public.quiz_questions where game_id = g.id and position = p_question_index;
  if not found then
    raise exception 'Invalid question.' using errcode = '22023';
  end if;

  -- A retry after a dropped connection gets the same result back.
  select * into a from public.quiz_answers where player_id = p.id and question_id = q.id;
  if found then
    return jsonb_build_object('accepted', false, 'reason', 'already_answered', 'choice', a.choice_index,
                              'correct', a.is_correct, 'correct_index', q.correct_index, 'points', a.points, 'score', p.score);
  end if;

  if g.phase <> 'round' or g.paused_at is not null or q.round_index <> g.current_round then
    return jsonb_build_object('accepted', false, 'reason', 'closed');
  end if;
  -- 1.5 s grace for the network.
  if v_now > g.phase_ends_at + interval '1500 milliseconds' then
    return jsonb_build_object('accepted', false, 'reason', 'time_up');
  end if;
  if p_choice is null or p_choice < 0 or p_choice >= array_length(q.options, 1) then
    raise exception 'Invalid answer.' using errcode = '22023';
  end if;

  -- Questions are answered in order inside a round.
  select count(*) into v_before
  from public.quiz_questions where game_id = g.id and round_index = q.round_index and position < q.position;
  select count(*), max(a2.answered_at) into v_done, v_prev
  from public.quiz_answers a2
  join public.quiz_questions q2 on q2.id = a2.question_id
  where a2.game_id = g.id and a2.player_id = p.id and q2.round_index = q.round_index;
  if v_done <> v_before then
    return jsonb_build_object('accepted', false, 'reason', 'out_of_order', 'next', v_done);
  end if;
  select count(*) into v_size from public.quiz_questions where game_id = g.id and round_index = q.round_index;

  -- When this question appeared on the phone: round start, joining late, or the previous
  -- answer plus the green/red flash.
  v_shown := greatest(g.phase_started_at, p.joined_at, coalesce(v_prev + interval '1200 milliseconds', g.phase_started_at));
  v_ms := least(greatest(floor(extract(epoch from (v_now - v_shown)) * 1000)::integer, 0), 20000);
  v_correct := p_choice = q.correct_index;
  -- 1,000 points when instant, sliding to 500 at 20 s.
  v_points := case when v_correct then round(1000 * (1 - (v_ms::numeric / 20000) / 2))::integer else 0 end;

  insert into public.quiz_answers (player_id, question_id, game_id, choice_index, is_correct, points, response_ms, answered_at)
  values (p.id, q.id, g.id, p_choice, v_correct, v_points, v_ms, v_now)
  on conflict (player_id, question_id) do nothing;

  if not found then
    select * into a from public.quiz_answers where player_id = p.id and question_id = q.id;
    return jsonb_build_object('accepted', false, 'reason', 'already_answered', 'choice', a.choice_index,
                              'correct', a.is_correct, 'correct_index', q.correct_index, 'points', a.points, 'score', p.score);
  end if;

  update public.quiz_players
     set score = score + v_points,
         correct_count = correct_count + case when v_correct then 1 else 0 end,
         correct_time_ms = correct_time_ms + case when v_correct then v_ms else 0 end
   where id = p.id
  returning * into p;

  -- This player's last question of the round: if everyone is done, end the round now.
  if v_done + 1 >= v_size then
    perform public.quiz_tick(g.id, true);
  end if;

  return jsonb_build_object(
    'accepted', true,
    'choice', p_choice,
    'correct', v_correct,
    'correct_index', q.correct_index,
    'points', v_points,
    'score', p.score,
    'response_ms', v_ms,
    'round_done', v_done + 1 >= v_size
  );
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
  v_players integer;
  v_rank integer;
  v_round integer;
  v_size integer;
  v_answers jsonb;
  v_answered integer;
  v_right integer;
  v_points integer;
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

  -- The round this is about: the one being played (to pick up after a reload), the one just
  -- played (the break's summary) or the last one (the end).
  if g.phase = 'round' then
    v_round := g.current_round;
  elsif g.phase = 'break' then
    select max(round_index) into v_round from public.quiz_questions where game_id = g.id and round_index < g.current_round;
  elsif g.phase = 'finished' then
    select max(round_index) into v_round from public.quiz_questions where game_id = g.id;
  end if;

  if v_round is not null then
    select count(*) into v_size from public.quiz_questions where game_id = g.id and round_index = v_round;
    select coalesce(jsonb_agg(jsonb_build_object('index', q.position, 'choice', a.choice_index, 'correct', a.is_correct,
                                                 'correct_index', q.correct_index, 'points', a.points) order by q.position), '[]'::jsonb),
           count(*), count(*) filter (where a.is_correct), coalesce(sum(a.points), 0)
      into v_answers, v_answered, v_right, v_points
    from public.quiz_answers a
    join public.quiz_questions q on q.id = a.question_id
    where a.player_id = p.id and q.game_id = g.id and q.round_index = v_round;
  end if;

  if g.phase <> 'lobby' then
    v_rank := public.quiz_player_rank(p.id);

    -- Streaks over the questions played so far; a missed question breaks the streak.
    -- Questions still ahead in the round being played do not count yet.
    for r in
      select coalesce(a2.is_correct, false) as ok
      from public.quiz_questions q
      left join public.quiz_answers a2 on a2.question_id = q.id and a2.player_id = p.id
      where q.game_id = g.id and q.position <= g.current_index
        and (a2.player_id is not null or g.phase <> 'round' or q.round_index <> g.current_round)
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
    'score', p.score,
    'rank', v_rank,
    'correct_count', p.correct_count,
    'player_count', v_players,
    'phase', g.phase,
    'round', case when v_round is null then null else jsonb_build_object(
      'index', v_round, 'size', v_size, 'answered', v_answered, 'correct', v_right, 'points', v_points, 'answers', v_answers
    ) end,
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
-- Host functions (service_role only, via Emmytech OS /api/marketing/game)
-- ---------------------------------------------------------------------------

-- Saves a game. p_settings also takes round_seconds: [45, 60, 45] (seconds per round, in order).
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
         -- Seconds per round (10 to 600; missing = 45). Locked with the rounds once played.
         round_seconds = case when v_locked then round_seconds else coalesce((
           select array_agg(least(greatest(coalesce(nullif(x, '')::integer, 45), 10), 600) order by ord)
           from jsonb_array_elements_text(case when jsonb_typeof(v_settings -> 'round_seconds') = 'array'
                                               then v_settings -> 'round_seconds' else '[]'::jsonb end) with ordinality as t(x, ord)
         ), '{}') end,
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
    'round_seconds', coalesce((
      select jsonb_agg(public.quiz_round_secs(g, i.i) order by i.i)
      from generate_series(0, greatest(coalesce(array_length(g.rounds, 1), 0), 1) - 1) as i(i)
    ), '[]'::jsonb),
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

-- Starts the game: a 12 s break (the EmmyTechooooo! shout, then "Round 1") before round 1.
create or replace function public.quiz_host_start_game(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  g public.quiz_games;
  v_first integer;
begin
  select * into g from public.quiz_games where id = p_game_id for update;
  if not found then
    raise exception 'Game not found.' using errcode = 'P0002';
  end if;
  if g.phase <> 'lobby' then
    raise exception 'This game has already started. Reset it to play again.' using errcode = 'P0001';
  end if;
  select min(round_index) into v_first from public.quiz_questions where game_id = g.id;
  if v_first is null then
    raise exception 'Add at least one question first.' using errcode = 'P0001';
  end if;

  update public.quiz_games
     set phase = 'break',
         current_round = v_first,
         paused_at = null,
         phase_started_at = clock_timestamp(),
         phase_ends_at = clock_timestamp() + interval '12 seconds'
   where id = g.id;

  return public.quiz_publish_state(g.id);
end;
$$;

-- During a round: end it now. During a break: start the next round now (also ends a pause).
create or replace function public.quiz_host_skip(p_game_id uuid)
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
  if g.phase in ('break', 'round') then
    update public.quiz_games
       set paused_at = null,
           phase_ends_at = least(coalesce(phase_ends_at, clock_timestamp()), clock_timestamp())
     where id = g.id;
    perform public.quiz_tick(g.id, false);
  end if;
  return public.quiz_build_state(g.id) || jsonb_build_object('server_now', clock_timestamp());
end;
$$;

-- Holds a break (for a speech) or lets it carry on: the countdown starts again from 10 s.
create or replace function public.quiz_host_pause(p_game_id uuid, p_pause boolean)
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
  if g.phase <> 'break' then
    raise exception 'You can pause between rounds only.' using errcode = 'P0001';
  end if;

  if coalesce(p_pause, false) then
    update public.quiz_games set paused_at = coalesce(paused_at, clock_timestamp()) where id = g.id;
  elsif g.paused_at is not null then
    update public.quiz_games
       set paused_at = null,
           phase_started_at = clock_timestamp(),
           phase_ends_at = clock_timestamp() + interval '10 seconds'
     where id = g.id;
  end if;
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
         paused_at = null,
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
     set phase = 'lobby', current_index = -1, current_round = -1, paused_at = null,
         phase_started_at = null, phase_ends_at = null, finished_at = null
   where id = p_game_id;

  return public.quiz_publish_state(p_game_id);
end;
$$;

-- The host screen's poll (about every 1.5 s): moves the game on when due, with the
-- leaderboard and counts live.
create or replace function public.quiz_host_live(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  g public.quiz_games;
  v_players integer;
  v_finished integer := 0;
begin
  perform public.quiz_tick(p_game_id, true);
  select * into g from public.quiz_games where id = p_game_id;
  if not found then
    raise exception 'Game not found.' using errcode = 'P0002';
  end if;
  select count(*) into v_players from public.quiz_players where game_id = g.id;
  if g.phase = 'round' then
    v_finished := public.quiz_round_finished(g.id, g.current_round);
  end if;

  return jsonb_build_object(
    'state', g.state || jsonb_build_object(
      'leaderboard', case when g.phase = 'lobby' then '[]'::jsonb else public.quiz_board(g.id, 10) end,
      'finished', v_finished,
      'player_count', v_players,
      'server_now', clock_timestamp()
    ),
    'player_count', v_players,
    'finished', v_finished,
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

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------

revoke all on function public.quiz_round_secs(public.quiz_games, integer) from public, anon, authenticated;
revoke all on function public.quiz_board(uuid, integer) from public, anon, authenticated;
revoke all on function public.quiz_round_finished(uuid, integer) from public, anon, authenticated;
revoke all on function public.quiz_tick(uuid, boolean) from public, anon, authenticated;
revoke all on function public.quiz_host_start_game(uuid) from public, anon, authenticated;
revoke all on function public.quiz_host_skip(uuid) from public, anon, authenticated;
revoke all on function public.quiz_host_pause(uuid, boolean) from public, anon, authenticated;
revoke all on function public.quiz_host_live(uuid) from public, anon, authenticated;

grant execute on function public.quiz_round_secs(public.quiz_games, integer) to service_role;
grant execute on function public.quiz_board(uuid, integer) to service_role;
grant execute on function public.quiz_round_finished(uuid, integer) to service_role;
grant execute on function public.quiz_tick(uuid, boolean) to service_role;
grant execute on function public.quiz_host_start_game(uuid) to service_role;
grant execute on function public.quiz_host_skip(uuid) to service_role;
grant execute on function public.quiz_host_pause(uuid, boolean) to service_role;
grant execute on function public.quiz_host_live(uuid) to service_role;

revoke all on function public.quiz_tv_state(text) from public;
grant execute on function public.quiz_tv_state(text) to anon, authenticated, service_role;

-- Rebuild the saved snapshot of games that already exist, so phones and the TV get the new shape.
select public.quiz_publish_state(id) from public.quiz_games;
