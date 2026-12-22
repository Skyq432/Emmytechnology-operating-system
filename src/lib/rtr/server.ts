import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { INTERNAL_ROLES } from '@/lib/auth/roles';
import {
  FLASH_MS,
  LEAD_IN_MS,
  POINTS_WINDOW_S,
  callsThatCameTrue,
  cleanQuestion,
  kahootPoints,
  makePin,
  percentOf,
  picksAllowed,
  rankRows,
  speakerTitle,
  type QuestionDraft,
  type RankedRow,
  type RtrPhase,
} from './logic';
import type { AnswerResult, HostGameDetail, HostGameSummary, PlayerLite, RtrView, StaffChoice } from './types';

// Read the Room server side: one 60-second race. Everything goes through the service-role
// client: the phone routes are public (no sign-in), so every phone action proves who it is
// with a token (player token for staff, speaker token for the speaker); the host route checks
// for signed-in staff with Marketing access before it gets here.

export class RtrError extends Error {}

interface GameRow {
  id: string;
  pin: string;
  title: string;
  speaker_name: string;
  speaker_token: string;
  picks: number;
  race_seconds: number;
  phase: RtrPhase;
  race_started_at: string | null;
  race_ends_at: string | null;
}

interface QuestionRow {
  position: number;
  prompt: string;
  options: string[];
  correct: number;
}

interface PlayerRow {
  id: string;
  user_id: string | null;
  name: string;
  avatar_url: string | null;
  token: string;
  joined_at: string;
}

interface AnswerRow {
  position: number;
  player_id: string;
  correct: boolean;
  points: number;
  created_at: string;
}

interface Loaded {
  game: GameRow;
  questions: QuestionRow[];
  players: PlayerRow[];
  answers: AnswerRow[];
  picks: string[];
}

const GAME_COLS = 'id,pin,title,speaker_name,speaker_token,picks,race_seconds,phase,race_started_at,race_ends_at';

function fail(message: string): never {
  throw new RtrError(message);
}

function must<T>(result: { data: T | null; error: { message: string } | null }, what: string): T {
  if (result.error) {
    console.error(`[rtr] ${what}:`, result.error.message);
    fail(`Could not ${what}. Try again.`);
  }
  return result.data as T;
}

const nowIso = () => new Date().toISOString();

async function loadGame(db: SupabaseClient, by: { id?: string; pin?: string }): Promise<GameRow> {
  let query = db.from('rtr_games').select(GAME_COLS);
  if (by.id && /^[0-9a-f-]{36}$/i.test(by.id)) query = query.eq('id', by.id);
  else if (by.pin && /^[0-9]{6}$/.test(by.pin)) query = query.eq('pin', by.pin);
  else fail('That game code is not right. It has 6 numbers.');
  const game = must(await query.maybeSingle(), 'load the game') as GameRow | null;
  if (!game) fail('No game has that code. Check the code on the big screen.');
  return game;
}

async function loadAll(db: SupabaseClient, game: GameRow): Promise<Loaded> {
  const [questions, players, answers, picks] = await Promise.all([
    db.from('rtr_questions').select('position,prompt,options,correct').eq('game_id', game.id).order('position'),
    db.from('rtr_players').select('id,user_id,name,avatar_url,token,joined_at').eq('game_id', game.id).order('joined_at'),
    db.from('rtr_answers').select('position,player_id,correct,points,created_at').eq('game_id', game.id),
    db.from('rtr_picks').select('player_id').eq('game_id', game.id),
  ]);
  return {
    game,
    questions: must(questions, 'load the questions') as QuestionRow[],
    players: must(players, 'load the players') as PlayerRow[],
    answers: must(answers, 'load the answers') as AnswerRow[],
    picks: (must(picks, 'load the picks') as { player_id: string }[]).map((p) => p.player_id),
  };
}

/** Ends the race by itself when the clock runs out or everyone has answered every question. */
async function tick(db: SupabaseClient, all: Loaded): Promise<Loaded> {
  const { game, players, answers, questions } = all;
  if (game.phase !== 'race' || !game.race_ends_at) return all;
  const everyone = players.length > 0 && questions.length > 0 && answers.length >= players.length * questions.length;
  const timeUp = Date.now() >= Date.parse(game.race_ends_at) + 400;
  if (!everyone && !timeUp) return all;
  const { data } = await db
    .from('rtr_games')
    .update({ phase: 'board', updated_at: nowIso() })
    .eq('id', game.id)
    .eq('phase', 'race')
    .select(GAME_COLS)
    .maybeSingle();
  return { ...all, game: (data as GameRow | null) ?? { ...game, phase: 'board' } };
}

function lite(p: PlayerRow): PlayerLite {
  return { id: p.id, name: p.name, avatar_url: p.avatar_url };
}

function ranking(all: Loaded): RankedRow[] {
  return rankRows(
    all.players.map((p) => {
      const mine = all.answers.filter((a) => a.player_id === p.id);
      return {
        player_id: p.id,
        name: p.name,
        avatar_url: p.avatar_url,
        score: mine.reduce((s, a) => s + a.points, 0),
        correct: mine.filter((a) => a.correct).length,
        answered: mine.length,
      };
    }),
  );
}

type Role = 'host' | 'staff' | 'speaker' | 'guest';

function buildView(all: Loaded, role: Role, me: PlayerRow | null): RtrView {
  const { game, questions, players, answers, picks } = all;
  const phase = game.phase;
  const now = Date.now();
  const ranked = ranking(all);
  const topN = Math.max(1, picks.length);
  const trueIds = callsThatCameTrue(picks, ranked, topN);
  const percent = percentOf(trueIds.length, picks.length);
  const ended = phase === 'board' || phase === 'podium' || phase === 'finale';

  const view: RtrView = {
    role,
    pin: game.pin,
    title: game.title,
    speaker_name: game.speaker_name,
    phase,
    q_count: questions.length,
    race_seconds: game.race_seconds,
    picks_allowed: picksAllowed(game.picks, players.length),
    race_started_at: game.race_started_at,
    race_ends_at: game.race_ends_at,
    server_now: new Date(now).toISOString(),
    player_count: players.length,
    answers_total: answers.length,
    // The big screen shows the live board during the race; phones only get the top 3 at the end.
    leaderboard: role === 'host' ? (phase === 'race' || ended ? ranked : null) : phase === 'podium' || phase === 'finale' ? ranked.slice(0, 3) : null,
    // Care rule: only the picks that came true are ever shown, and only at the finale.
    calls_true: phase === 'finale' ? trueIds.map((id) => players.find((p) => p.id === id)).filter((p): p is PlayerRow => Boolean(p)).map(lite) : null,
    picks_locked: picks.length > 0,
    // No picks (host started without the speaker): no score at all, never a 0%.
    speaker:
      picks.length > 0 && (phase === 'finale' || (role === 'speaker' && phase === 'podium'))
        ? { right: trueIds.length, total: picks.length, percent, ...speakerTitle(percent) }
        : null,
    players: role === 'host' || role === 'speaker' || phase === 'lobby' ? players.map(lite) : null,
    me: null,
    speaker_picks: null,
  };

  if (role === 'staff' && me) {
    const mine = answers.filter((a) => a.player_id === me.id);
    const row = ranked.find((r) => r.player_id === me.id);
    const started = phase === 'race' && game.race_started_at ? now >= Date.parse(game.race_started_at) : false;
    const q = started ? questions.find((x) => x.position === mine.length) : undefined;
    view.me = {
      id: me.id,
      name: me.name,
      avatar_url: me.avatar_url,
      score: row?.score ?? 0,
      rank: row?.rank ?? ranked.length,
      answered: mine.length,
      correct: mine.filter((a) => a.correct).length,
      next: q ? { index: q.position, prompt: q.prompt, options: q.options } : null,
    };
  }
  if (role === 'speaker') {
    view.speaker_picks = picks
      .map((id) => players.find((p) => p.id === id))
      .filter((p): p is PlayerRow => Boolean(p))
      .map((p) => ({ ...lite(p), rank: phase === 'race' ? (ranked.find((r) => r.player_id === p.id)?.rank ?? null) : null }));
  }
  return view;
}

// ---------------------------------------------------------------------------------------
// Phones (public)
// ---------------------------------------------------------------------------------------

export async function phoneState(db: SupabaseClient, pin: string, token?: string | null, speakerToken?: string | null): Promise<RtrView> {
  const game = await loadGame(db, { pin });
  const all = await tick(db, await loadAll(db, game));
  if (speakerToken) {
    if (speakerToken !== game.speaker_token) fail('This speaker link is not for this game. Ask the host for the right one.');
    return buildView(all, 'speaker', null);
  }
  const me = token ? all.players.find((p) => p.token === token) ?? null : null;
  return buildView(all, me ? 'staff' : 'guest', me);
}

/** Staff who can be picked on the join screen: OS staff, marked if already on another phone. */
export async function staffChoices(db: SupabaseClient, pin: string): Promise<StaffChoice[]> {
  const game = await loadGame(db, { pin });
  const [users, players] = await Promise.all([
    db.from('users').select('id,name,avatar_url,role').in('role', INTERNAL_ROLES as unknown as string[]).order('name'),
    db.from('rtr_players').select('user_id').eq('game_id', game.id),
  ]);
  const taken = new Set((must(players, 'load the players') as { user_id: string | null }[]).map((p) => p.user_id));
  return (must(users, 'load the staff list') as { id: string; name: string | null; avatar_url: string | null }[])
    .filter((u) => u.name && u.name.trim())
    .map((u) => ({ id: u.id, name: u.name!.trim(), avatar_url: u.avatar_url, taken: taken.has(u.id) }));
}

export async function joinAsStaff(db: SupabaseClient, pin: string, userId: string): Promise<{ token: string }> {
  const game = await loadGame(db, { pin });
  if (game.phase !== 'lobby' && game.phase !== 'picking' && game.phase !== 'race') fail('This game has finished.');
  if (!/^[0-9a-f-]{36}$/i.test(userId)) fail('That name is not on the staff list.');
  const user = must(await db.from('users').select('id,name,avatar_url,role').eq('id', userId).maybeSingle(), 'find that staff member') as {
    id: string;
    name: string | null;
    avatar_url: string | null;
    role: string;
  } | null;
  if (!user || !user.name || !(INTERNAL_ROLES as readonly string[]).includes(user.role)) fail('That name is not on the staff list.');
  const { data, error } = await db
    .from('rtr_players')
    .insert({ game_id: game.id, user_id: user.id, name: user.name.trim().slice(0, 60), avatar_url: user.avatar_url })
    .select('token')
    .single();
  if (error) {
    if (error.code === '23505') fail(`${user.name} is already playing on another phone. If that was a mistake, ask the host to free the name.`);
    must({ data: null, error }, 'join the game');
  }
  return { token: (data as { token: string }).token };
}

export async function submitAnswer(db: SupabaseClient, pin: string, token: string, index: number, choice: number): Promise<AnswerResult> {
  if (!/^[0-9a-f-]{36}$/i.test(token)) fail('This phone is not in the game any more. Join again.');
  // Every trip to the database costs time on the clock, so the lookups run side by side.
  const [game, meResult] = await Promise.all([
    loadGame(db, { pin }),
    db.from('rtr_players').select('id,game_id,joined_at').eq('token', token).maybeSingle(),
  ]);
  const me = must(meResult, 'find you') as { id: string; game_id: string; joined_at: string } | null;
  if (!me || me.game_id !== game.id) fail('This phone is not in the game any more. Join again.');
  if (game.phase !== 'race' || !game.race_started_at || !game.race_ends_at) fail("Time's up!");
  const now = Date.now();
  const startedAt = Date.parse(game.race_started_at);
  if (now < startedAt - 300) fail('Wait for the race to start.');
  // A little grace for the trip over the network.
  if (now > Date.parse(game.race_ends_at) + 1500) fail("Time's up!");

  const [qResult, mineResult] = await Promise.all([
    db.from('rtr_questions').select('options,correct').eq('game_id', game.id).eq('position', index).maybeSingle(),
    db.from('rtr_answers').select('created_at').eq('game_id', game.id).eq('player_id', me.id).order('created_at', { ascending: false }),
  ]);
  const q = must(qResult, 'load the question') as { options: string[]; correct: number } | null;
  const mine = must(mineResult, 'load your answers') as { created_at: string }[];
  // Questions go in order; a double tap or an old screen gets told to move on.
  if (index !== mine.length) fail('That question is already answered. Here is the next one.');
  if (!q || !Number.isInteger(choice) || choice < 0 || choice >= q.options.length) fail('That answer is not one of the choices.');

  // When this question appeared: race start, joining late, or the last answer plus its flash.
  const shown = Math.max(startedAt, Date.parse(me.joined_at), mine[0] ? Date.parse(mine[0].created_at) + FLASH_MS : startedAt);
  const ms = Math.min(Math.max(0, now - shown), POINTS_WINDOW_S * 1000);
  const correct = choice === q.correct;
  const points = kahootPoints(correct, ms);
  const { error } = await db.from('rtr_answers').insert({ game_id: game.id, position: index, player_id: me.id, choice, correct, points, ms });
  if (error) {
    if (error.code === '23505') fail('That question is already answered. Here is the next one.');
    must({ data: null, error }, 'save your answer');
  }
  return { correct, correct_index: q.correct, points };
}

/** The speaker locks in their top-3 guess; the race starts on every screen after a 3-2-1. */
export async function speakerLock(db: SupabaseClient, pin: string, speakerToken: string, playerIds: string[]): Promise<void> {
  const game = await loadGame(db, { pin });
  if (speakerToken !== game.speaker_token) fail('This speaker link is not for this game.');
  if (game.phase !== 'picking') fail('Picking has closed.');
  const players = must(await db.from('rtr_players').select('id').eq('game_id', game.id), 'load the players') as { id: string }[];
  const ids = [...new Set(playerIds)].filter((id) => players.some((p) => p.id === id));
  const allowed = picksAllowed(game.picks, players.length);
  if (ids.length !== allowed) fail(`Pick ${allowed} ${allowed === 1 ? 'name' : 'names'}.`);
  await startRace(db, game, ids);
}

async function startRace(db: SupabaseClient, game: GameRow, pickIds: string[]): Promise<void> {
  const start = Date.now() + LEAD_IN_MS;
  const { data, error } = await db
    .from('rtr_games')
    .update({
      phase: 'race',
      race_started_at: new Date(start).toISOString(),
      race_ends_at: new Date(start + game.race_seconds * 1000).toISOString(),
      updated_at: nowIso(),
    })
    .eq('id', game.id)
    .eq('phase', 'picking')
    .select('id')
    .maybeSingle();
  if (error) must({ data: null, error }, 'start the race');
  if (!data) fail('The race has already started.');
  if (pickIds.length) {
    const { error: pickError } = await db.from('rtr_picks').insert(pickIds.map((player_id) => ({ game_id: game.id, player_id })));
    if (pickError && pickError.code !== '23505') console.error('[rtr] save picks:', pickError.message);
  }
}

// ---------------------------------------------------------------------------------------
// Host (signed-in staff)
// ---------------------------------------------------------------------------------------

export async function hostList(db: SupabaseClient): Promise<HostGameSummary[]> {
  const games = must(
    await db.from('rtr_games').select('id,pin,title,speaker_name,phase,created_at').order('created_at', { ascending: false }).limit(50),
    'load the games',
  ) as { id: string; pin: string; title: string; speaker_name: string; phase: RtrPhase; created_at: string }[];
  if (!games.length) return [];
  const qs = must(await db.from('rtr_questions').select('game_id').in('game_id', games.map((g) => g.id)), 'count the questions') as { game_id: string }[];
  return games.map((g) => ({ ...g, question_count: qs.filter((q) => q.game_id === g.id).length }));
}

export async function hostDetail(db: SupabaseClient, gameId: string): Promise<HostGameDetail> {
  const game = await loadGame(db, { id: gameId });
  const questions = must(
    await db.from('rtr_questions').select('position,prompt,options,correct').eq('game_id', game.id).order('position'),
    'load the questions',
  ) as QuestionRow[];
  return {
    id: game.id,
    pin: game.pin,
    title: game.title,
    speaker_name: game.speaker_name,
    speaker_token: game.speaker_token,
    picks: game.picks,
    race_seconds: game.race_seconds,
    phase: game.phase,
    questions: questions.map((q) => ({ prompt: q.prompt, options: q.options, correct: q.correct })),
  };
}

export interface SaveInput {
  id?: string | null;
  title?: string;
  speaker_name: string;
  picks?: number;
  race_seconds?: number;
  questions: QuestionDraft[];
}

export async function hostSave(db: SupabaseClient, input: SaveInput, userId: string): Promise<{ id: string }> {
  const speaker = String(input.speaker_name ?? '').trim();
  if (!speaker) fail("Type the speaker's name.");
  if (speaker.length > 60) fail("The speaker's name is too long.");
  const title = String(input.title ?? '').trim().slice(0, 80) || 'Read the Room';
  const picks = Math.round(Number(input.picks ?? 3));
  const seconds = Math.round(Number(input.race_seconds ?? 60));
  if (!(picks >= 1 && picks <= 5)) fail('Names the speaker picks must be 1 to 5.');
  if (!(seconds >= 15 && seconds <= 600)) fail('The race must be 15 to 600 seconds.');
  const list = Array.isArray(input.questions) ? input.questions : [];
  if (list.length > 80) fail('80 questions at most.');
  const cleaned: QuestionDraft[] = [];
  for (let i = 0; i < list.length; i++) {
    const result = cleanQuestion(list[i], i + 1);
    if (!result.ok) fail(result.error);
    cleaned.push(result.value);
  }

  let id = input.id ?? null;
  const fields = { title, speaker_name: speaker, picks, race_seconds: seconds, updated_at: nowIso() };
  if (id) {
    const game = await loadGame(db, { id });
    if (game.phase !== 'lobby') fail('This game has been played. Press "Start again" before changing the questions.');
    must(await db.from('rtr_games').update(fields).eq('id', id).select('id'), 'save the game');
  } else {
    let created: { id: string } | null = null;
    for (let attempt = 0; attempt < 5 && !created; attempt++) {
      const { data, error } = await db.from('rtr_games').insert({ ...fields, pin: makePin(), created_by: userId }).select('id').single();
      if (error && error.code !== '23505') must({ data: null, error }, 'create the game');
      created = (data as { id: string } | null) ?? null;
    }
    if (!created) fail('Could not create the game. Try again.');
    id = created.id;
  }

  must(await db.from('rtr_questions').delete().eq('game_id', id).select('id'), 'save the questions');
  if (cleaned.length) {
    must(
      await db
        .from('rtr_questions')
        .insert(cleaned.map((q, position) => ({ game_id: id, position, prompt: q.prompt, options: q.options, correct: q.correct })))
        .select('id'),
      'save the questions',
    );
  }
  return { id: id! };
}

export async function hostDelete(db: SupabaseClient, gameId: string): Promise<void> {
  const game = await loadGame(db, { id: gameId });
  must(await db.from('rtr_games').delete().eq('id', game.id).select('id'), 'delete the game');
}

export async function hostView(db: SupabaseClient, gameId: string): Promise<RtrView> {
  const game = await loadGame(db, { id: gameId });
  return buildView(await tick(db, await loadAll(db, game)), 'host', null);
}

async function setPhase(db: SupabaseClient, game: GameRow, from: RtrPhase, phase: RtrPhase): Promise<void> {
  const { data, error } = await db
    .from('rtr_games')
    .update({ phase, updated_at: nowIso() })
    .eq('id', game.id)
    .eq('phase', from)
    .select('id')
    .maybeSingle();
  if (error) must({ data: null, error }, 'move the game on');
  if (!data) fail('The game has already moved on. The screen will catch up.');
}

export type HostAction = 'start' | 'start_now' | 'end_now' | 'podium' | 'finale' | 'reset' | 'free_player';

export async function hostAct(db: SupabaseClient, gameId: string, action: HostAction, params: { player_id?: string; keep_players?: boolean } = {}): Promise<void> {
  const game = await loadGame(db, { id: gameId });

  switch (action) {
    case 'start': {
      // Lobby -> the speaker picks their top 3.
      if (game.phase !== 'lobby') fail('The game has already started.');
      const [qs, ps] = await Promise.all([
        db.from('rtr_questions').select('position').eq('game_id', game.id),
        db.from('rtr_players').select('id').eq('game_id', game.id),
      ]);
      if ((must(qs, 'count the questions') as unknown[]).length === 0) fail('Add questions first.');
      if ((must(ps, 'count the players') as unknown[]).length < 2) fail('Wait for at least 2 staff to join.');
      return setPhase(db, game, 'lobby', 'picking');
    }
    case 'start_now':
      // The speaker's phone died or they are taking too long: race without picks.
      if (game.phase !== 'picking') fail('The speaker is not picking right now.');
      return startRace(db, game, []);
    case 'end_now':
      if (game.phase !== 'race') fail('The race is not running.');
      return setPhase(db, game, 'race', 'board');
    case 'podium':
      if (game.phase !== 'board') fail('Finish the race first.');
      return setPhase(db, game, 'board', 'podium');
    case 'finale':
      if (game.phase !== 'podium') fail('Show the winners first.');
      return setPhase(db, game, 'podium', 'finale');
    case 'reset': {
      must(await db.from('rtr_answers').delete().eq('game_id', game.id).select('player_id'), 'clear the answers');
      must(await db.from('rtr_picks').delete().eq('game_id', game.id).select('player_id'), 'clear the picks');
      if (!params.keep_players) must(await db.from('rtr_players').delete().eq('game_id', game.id).select('id'), 'clear the players');
      must(
        await db.from('rtr_games').update({ phase: 'lobby', race_started_at: null, race_ends_at: null, updated_at: nowIso() }).eq('id', game.id).select('id'),
        'start again',
      );
      return;
    }
    case 'free_player':
      if (!params.player_id) fail('Choose who to remove.');
      must(await db.from('rtr_players').delete().eq('game_id', game.id).eq('id', params.player_id).select('id'), 'free that name');
      return;
    default:
      fail('Unknown action.');
  }
}
