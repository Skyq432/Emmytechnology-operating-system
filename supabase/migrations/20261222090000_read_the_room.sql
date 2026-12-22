-- Read the Room: the speaker game for the EmmyTech staff retreat (approved by Emmy, Dec 2026).
-- Staff play a normal Kahoot-style quiz on their phones; the guest speaker never answers, and
-- instead picks which staff will get each question right. Each speaker gets their own game.
--
-- New tables only; nothing existing is changed. Every read and write goes through the OS
-- server (service role) in src/lib/rtr/server.ts, so RLS is on with no policies: the browser
-- keys cannot touch these tables directly.

create table if not exists public.rtr_games (
  id uuid primary key default gen_random_uuid(),
  pin text not null unique check (pin ~ '^[0-9]{6}$'),
  title text not null default 'Read the Room' check (char_length(title) between 1 and 80),
  speaker_name text not null check (char_length(speaker_name) between 1 and 60),
  -- The speaker's phone link carries this; staff never see it.
  speaker_token uuid not null default gen_random_uuid(),
  picks_per_question integer not null default 3 check (picks_per_question between 1 and 5),
  seconds_per_question integer not null default 20 check (seconds_per_question between 5 and 120),
  -- lobby -> (picking -> question -> reveal -> board) x N -> podium -> finale
  phase text not null default 'lobby'
    check (phase in ('lobby', 'picking', 'question', 'reveal', 'board', 'podium', 'finale')),
  q_index integer not null default -1,
  q_started_at timestamptz,
  q_ends_at timestamptz,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.rtr_questions (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.rtr_games(id) on delete cascade,
  position integer not null check (position >= 0),
  prompt text not null check (char_length(prompt) between 1 and 200),
  options text[] not null check (cardinality(options) between 2 and 4),
  correct integer not null check (correct >= 0 and correct < cardinality(options)),
  unique (game_id, position)
);

create table if not exists public.rtr_players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.rtr_games(id) on delete cascade,
  user_id uuid references public.users(id) on delete set null,
  name text not null check (char_length(name) between 1 and 60),
  avatar_url text,
  -- The phone keeps this to answer as this player.
  token uuid not null default gen_random_uuid() unique,
  joined_at timestamptz not null default now(),
  unique (game_id, user_id)
);

create table if not exists public.rtr_answers (
  game_id uuid not null references public.rtr_games(id) on delete cascade,
  position integer not null,
  player_id uuid not null references public.rtr_players(id) on delete cascade,
  choice integer not null check (choice between 0 and 3),
  correct boolean not null,
  points integer not null check (points between 0 and 1000),
  ms integer not null check (ms >= 0),
  created_at timestamptz not null default now(),
  primary key (game_id, position, player_id)
);

create table if not exists public.rtr_picks (
  game_id uuid not null references public.rtr_games(id) on delete cascade,
  position integer not null,
  player_id uuid not null references public.rtr_players(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (game_id, position, player_id)
);

create index if not exists rtr_questions_game_idx on public.rtr_questions (game_id, position);
create index if not exists rtr_players_game_idx on public.rtr_players (game_id);
create index if not exists rtr_answers_player_idx on public.rtr_answers (player_id);

alter table public.rtr_games enable row level security;
alter table public.rtr_questions enable row level security;
alter table public.rtr_players enable row level security;
alter table public.rtr_answers enable row level security;
alter table public.rtr_picks enable row level security;

revoke all on public.rtr_games, public.rtr_questions, public.rtr_players, public.rtr_answers, public.rtr_picks
  from anon, authenticated;
