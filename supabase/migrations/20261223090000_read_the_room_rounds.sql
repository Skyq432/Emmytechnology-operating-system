-- Read the Room, final format (23 Dec 2026): two rounds of questions (round 1 about the
-- speaker's talk, round 2 about EmmyTech), 10 seconds a question. While the staff answer,
-- the speaker taps the ONE person they think will get it right fastest; the call comes true
-- when that person is right and among the fastest. Names only, no photos.
--
-- Replaces the one-race format from 20261222090000. Only the rtr_* tables are touched, and
-- they held no games when this was written.

alter table public.rtr_games drop constraint if exists rtr_games_phase_check;
update public.rtr_games set phase = 'lobby';

alter table public.rtr_games
  drop column if exists picks,
  drop column if exists race_seconds,
  drop column if exists race_started_at,
  drop column if exists race_ends_at,
  add column if not exists question_seconds integer not null default 10 check (question_seconds between 5 and 60),
  add column if not exists round_titles text[] not null default array['Were you listening?', 'Do you know EmmyTech?']
    check (cardinality(round_titles) = 2),
  -- The question on screen now (position), and its clock.
  add column if not exists q_index integer not null default 0 check (q_index >= 0),
  add column if not exists q_started_at timestamptz,
  add column if not exists q_ends_at timestamptz,
  add column if not exists reveal_until timestamptz;

-- lobby -> question -> reveal -> ... -> break (between rounds) -> ... -> board -> podium -> finale
alter table public.rtr_games add constraint rtr_games_phase_check
  check (phase in ('lobby', 'question', 'reveal', 'break', 'board', 'podium', 'finale'));

alter table public.rtr_questions
  add column if not exists round smallint not null default 1 check (round in (1, 2));

-- Names only.
alter table public.rtr_players drop column if exists avatar_url;

-- One pick per question now (it was one set of picks per game).
drop table if exists public.rtr_picks;
create table public.rtr_picks (
  game_id uuid not null references public.rtr_games(id) on delete cascade,
  position integer not null check (position >= 0),
  player_id uuid not null references public.rtr_players(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (game_id, position)
);

create index if not exists rtr_answers_game_pos_idx on public.rtr_answers (game_id, position);

alter table public.rtr_picks enable row level security;
revoke all on public.rtr_picks from anon, authenticated;
