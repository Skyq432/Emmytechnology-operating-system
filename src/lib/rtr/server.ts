import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { INTERNAL_ROLES } from '@/lib/auth/roles';
import {
  LEAD_IN_MS,
  cleanQuestion,
  kahootPoints,
  makePin,
  percentOf,
  picksAllowed,
  rankRows,
  speakerTitle,
  type QuestionDraft,
  type RtrPhase,
  type ScoreRow,
} from './logic';
import type { HostGameDetail, HostGameSummary, PlayerLite, RtrView, StaffChoice } from './types';

// Read the Room server side. Everything goes through the service-role client: the phone
// routes are public (no sign-in), so every phone action proves who it is with a token
// (player token for staff, speaker token for the speaker) and the host routes are checked
// for a signed-in staff member before they get here.

export class RtrError extends Error {}

interface GameRow {
  id: string;
  pin: string;
  title: string;
  speaker_name: string;
  speaker_token: string;
  picks_per_question: number;
  seconds_per_question: number;
  phase: RtrPhase;
  q_index: number;
  q_started_at: string | null;
  q_ends_at: string | null;
  created_at: string;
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
  choice: number;
  correct: boolean;
  points: number;
}

interface PickRow {
  position: number;
  player_id: string;
}

interface Loaded {
  game: GameRow;
  questions: QuestionRow[];
  players: PlayerRow[];
  answers: AnswerRow[];
  picks: PickRow[];
}

const GAME_COLS =
  'id,pin,title,speaker_name,speaker_token,picks_per_question,seconds_per_question,phase,q_index,q_started_at,q_ends_at,created_at';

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

async function loadGame(db: SupabaseClient, by: { id?: string; pin?: string }): Promise<GameRow> {
  let query = db.from('rtr_games').select(GAME_COLS);
  if (by.id) query = query.eq('id', by.id);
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
    db.from('rtr_answers').select('position,player_id,choice,correct,points').eq('game_id', game.id),
    db.from('rtr_picks').select('position,player_id').eq('game_id', game.id),
  ]);
  return {
    game,
    questions: must(questions, 'load the questions') as QuestionRow[],
    players: must(players, 'load the players') as PlayerRow[],
    answers: must(answers, 'load the answers') as AnswerRow[],
    picks: must(picks, 'load the picks') as PickRow[],
  };
}

/** Moves the game on by itself when the clock runs out or everyone has answered. */
async function tick(db: SupabaseClient, all: Loaded): Promise<Loaded> {
  const { game, players, answers } = all;
  if (game.phase !== 'question' || !game.q_ends_at) return all;
  const answered = answers.filter((a) => a.position === game.q_index).length;
  const everyone = players.length > 0 && answered >= players.length;
  const timeUp = Date.now() >= Date.parse(game.q_ends_at) + 400;
  if (!everyone && !timeUp) return all;
  const { data } = await db
    .from('rtr_games')
    .update({ phase: 'reveal', updated_at: new Date().toISOString() })
    .eq('id', game.id)
    .eq('phase', 'question')
    .eq('q_index', game.q_index)
    .select(GAME_COLS)
    .maybeSingle();
  return { ...all, game: (data as GameRow | null) ?? { ...game, phase: 'reveal' } };
}

function lite(p: PlayerRow): PlayerLite {
  return { id: p.id, name: p.name, avatar_url: p.avatar_url };
}

function scoreRows(all: Loaded): ScoreRow[] {
  return all.players.map((p) => {
    const mine = all.answers.filter((a) => a.player_id === p.id);
    return {
      player_id: p.id,
      name: p.name,
      avatar_url: p.avatar_url,
      score: mine.reduce((s, a) => s + a.points, 0),
      correct: mine.filter((a) => a.correct).length,
    };
  });
}

/** Speaker calls so far: only questions that have been revealed count. */
function speakerTally(all: Loaded) {
  const { game, answers, picks } = all;
  const revealedUpTo = ['reveal', 'board'].includes(game.phase) ? game.q_index : game.phase === 'podium' || game.phase === 'finale' ? Infinity : game.q_index - 1;
  const counted = picks.filter((p) => p.position <= revealedUpTo);
  const right = counted.filter((p) => answers.some((a) => a.position === p.position && a.player_id === p.player_id && a.correct)).length;
  const percent = percentOf(right, counted.length);
  return { right, total: counted.length, percent, ...speakerTitle(percent) };
}

type Role = 'host' | 'staff' | 'speaker' | 'guest';

function buildView(all: Loaded, role: Role, me: PlayerRow | null): RtrView {
  const { game, questions, players, answers, picks } = all;
  const q = game.q_index >= 0 ? questions.find((x) => x.position === game.q_index) ?? null : null;
  const phase = game.phase;
  const inQuestion = phase === 'question';
  const revealed = phase === 'reveal' || phase === 'board';
  const now = Date.now();
  const started = inQuestion && game.q_started_at ? now >= Date.parse(game.q_started_at) : false;
  const hereAnswers = q ? answers.filter((a) => a.position === q.position) : [];
  const herePicks = q ? picks.filter((p) => p.position === q.position) : [];

  // What each screen may see of the question. Staff phones never get the text while the
  // speaker is picking, and nobody gets the right answer before the reveal.
  // The big screen shows the text while the speaker picks (answers appear when the clock
  // starts); staff phones get nothing until the buttons open.
  let question: RtrView['question'] = null;
  if (q && phase !== 'lobby' && phase !== 'podium' && phase !== 'finale') {
    const full = { prompt: q.prompt, options: q.options };
    if (role === 'speaker') question = full;
    else if (role === 'staff') question = (inQuestion && started) || revealed ? full : null;
    else question = phase === 'picking' ? { prompt: q.prompt, options: null } : full;
  }

  const ranked = rankRows(scoreRows(all));
  const showBoard = phase === 'board' || phase === 'podium' || phase === 'finale';

  const view: RtrView = {
    role,
    pin: game.pin,
    title: game.title,
    speaker_name: game.speaker_name,
    phase,
    q_index: game.q_index,
    q_count: questions.length,
    seconds: game.seconds_per_question,
    picks_allowed: picksAllowed(game.picks_per_question, players.length),
    q_started_at: game.q_started_at,
    q_ends_at: game.q_ends_at,
    server_now: new Date(now).toISOString(),
    player_count: players.length,
    answered_count: hereAnswers.length,
    question,
    correct: revealed && q ? q.correct : null,
    option_counts: revealed && q ? q.options.map((_, i) => hereAnswers.filter((a) => a.choice === i).length) : null,
    // Care rule: only the picks that came true are ever shown.
    calls_true: revealed
      ? herePicks
          .filter((p) => hereAnswers.some((a) => a.player_id === p.player_id && a.correct))
          .map((p) => players.find((x) => x.id === p.player_id))
          .filter((x): x is PlayerRow => Boolean(x))
          .map(lite)
      : null,
    picks_locked: herePicks.length > 0 || inQuestion || revealed,
    leaderboard: !showBoard ? null : role === 'host' ? ranked : ranked.slice(0, 3),
    speaker: phase === 'finale' || role === 'speaker' ? speakerTally(all) : null,
    players: role === 'host' || role === 'speaker' || phase === 'lobby' ? players.map(lite) : null,
    me: null,
    speaker_picks: null,
  };

  if (role === 'staff' && me) {
    const mine = hereAnswers.find((a) => a.player_id === me.id) ?? null;
    const row = ranked.find((r) => r.player_id === me.id);
    view.me = {
      id: me.id,
      name: me.name,
      avatar_url: me.avatar_url,
      score: row?.score ?? 0,
      rank: row?.rank ?? ranked.length,
      answered: mine ? mine.choice : null,
      last: revealed && q ? { correct: Boolean(mine?.correct), points: mine?.points ?? 0, answered: Boolean(mine) } : null,
    };
  }
  if (role === 'speaker') {
    view.speaker_picks = herePicks.map((p) => p.player_id);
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

/** Staff who can still be picked on the join screen: OS staff not already on another phone. */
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
  if (game.phase === 'finale') fail('This game has finished.');
  const user = must(
    await db.from('users').select('id,name,avatar_url,role').eq('id', userId).maybeSingle(),
    'find that staff member',
  ) as { id: string; name: string | null; avatar_url: string | null; role: string } | null;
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

export async function submitAnswer(db: SupabaseClient, pin: string, token: string, qIndex: number, choice: number): Promise<void> {
  const game = await loadGame(db, { pin });
  const me = must(await db.from('rtr_players').select('id').eq('game_id', game.id).eq('token', token).maybeSingle(), 'find you') as {
    id: string;
  } | null;
  if (!me) fail('This phone is not in the game any more. Join again.');
  if (game.phase !== 'question' || game.q_index !== qIndex || !game.q_started_at || !game.q_ends_at) fail('Too late, this question has closed.');
  const now = Date.now();
  const startedAt = Date.parse(game.q_started_at);
  if (now < startedAt - 300) fail('Wait for the question to open.');
  // A little grace for the trip over the network; the score still stops at the time limit.
  if (now > Date.parse(game.q_ends_at) + 1500) fail('Too late, time is up.');
  const q = must(
    await db.from('rtr_questions').select('options,correct').eq('game_id', game.id).eq('position', qIndex).maybeSingle(),
    'load the question',
  ) as { options: string[]; correct: number } | null;
  if (!q || !Number.isInteger(choice) || choice < 0 || choice >= q.options.length) fail('That answer is not one of the choices.');
  const ms = Math.max(0, now - startedAt);
  const correct = choice === q.correct;
  const { error } = await db.from('rtr_answers').insert({
    game_id: game.id,
    position: qIndex,
    player_id: me.id,
    choice,
    correct,
    points: kahootPoints(correct, ms, game.seconds_per_question),
    ms,
  });
  if (error && error.code !== '23505') must({ data: null, error }, 'save your answer');
}

/** The speaker locks in their names; the question then opens for everyone after a short lead-in. */
export async function speakerLock(db: SupabaseClient, pin: string, speakerToken: string, qIndex: number, playerIds: string[]): Promise<void> {
  const game = await loadGame(db, { pin });
  if (speakerToken !== game.speaker_token) fail('This speaker link is not for this game.');
  if (game.phase !== 'picking' || game.q_index !== qIndex) fail('Picking for this question has closed.');
  const players = must(await db.from('rtr_players').select('id').eq('game_id', game.id), 'load the players') as { id: string }[];
  const ids = [...new Set(playerIds)].filter((id) => players.some((p) => p.id === id));
  const allowed = picksAllowed(game.picks_per_question, players.length);
  if (ids.length !== allowed) fail(`Pick ${allowed} ${allowed === 1 ? 'name' : 'names'}.`);
  await openQuestion(db, game, ids);
}

async function openQuestion(db: SupabaseClient, game: GameRow, pickIds: string[]): Promise<void> {
  const start = Date.now() + LEAD_IN_MS;
  const { data, error } = await db
    .from('rtr_games')
    .update({
      phase: 'question',
      q_started_at: new Date(start).toISOString(),
      q_ends_at: new Date(start + game.seconds_per_question * 1000).toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', game.id)
    .eq('phase', 'picking')
    .eq('q_index', game.q_index)
    .select('id')
    .maybeSingle();
  if (error) must({ data: null, error }, 'start the question');
  if (!data) fail('This question has already started.');
  if (pickIds.length) {
    const { error: pickError } = await db
      .from('rtr_picks')
      .insert(pickIds.map((player_id) => ({ game_id: game.id, position: game.q_index, player_id })));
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
  const qs = must(await db.from('rtr_questions').select('game_id').in('game_id', games.map((g) => g.id)), 'count the questions') as {
    game_id: string;
  }[];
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
    picks_per_question: game.picks_per_question,
    seconds_per_question: game.seconds_per_question,
    phase: game.phase,
    questions: questions.map((q) => ({ prompt: q.prompt, options: q.options, correct: q.correct })),
  };
}

export interface SaveInput {
  id?: string | null;
  title?: string;
  speaker_name: string;
  picks_per_question?: number;
  seconds_per_question?: number;
  questions: QuestionDraft[];
}

export async function hostSave(db: SupabaseClient, input: SaveInput, userId: string): Promise<{ id: string }> {
  const speaker = String(input.speaker_name ?? '').trim();
  if (!speaker) fail("Type the speaker's name.");
  if (speaker.length > 60) fail("The speaker's name is too long.");
  const title = String(input.title ?? '').trim() || 'Read the Room';
  const picks = Math.round(Number(input.picks_per_question ?? 3));
  const seconds = Math.round(Number(input.seconds_per_question ?? 20));
  if (!(picks >= 1 && picks <= 5)) fail('Names per question must be 1 to 5.');
  if (!(seconds >= 5 && seconds <= 120)) fail('Seconds per question must be 5 to 120.');
  const list = Array.isArray(input.questions) ? input.questions : [];
  if (list.length > 40) fail('40 questions at most.');
  const cleaned: QuestionDraft[] = [];
  for (let i = 0; i < list.length; i++) {
    const result = cleanQuestion(list[i], i + 1);
    if (!result.ok) fail(result.error);
    cleaned.push(result.value);
  }

  let id = input.id ?? null;
  if (id) {
    const game = await loadGame(db, { id });
    if (game.phase !== 'lobby') fail('This game is being played. Press "Start again" before changing the questions.');
    must(
      await db.from('rtr_games').update({ title, speaker_name: speaker, picks_per_question: picks, seconds_per_question: seconds, updated_at: new Date().toISOString() }).eq('id', id).select('id'),
      'save the game',
    );
  } else {
    let created: { id: string } | null = null;
    for (let attempt = 0; attempt < 5 && !created; attempt++) {
      const { data, error } = await db
        .from('rtr_games')
        .insert({ pin: makePin(), title, speaker_name: speaker, picks_per_question: picks, seconds_per_question: seconds, created_by: userId })
        .select('id')
        .single();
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
  must(await db.from('rtr_games').delete().eq('id', gameId).select('id'), 'delete the game');
}

export async function hostView(db: SupabaseClient, gameId: string): Promise<RtrView> {
  const game = await loadGame(db, { id: gameId });
  return buildView(await tick(db, await loadAll(db, game)), 'host', null);
}

async function setPhase(db: SupabaseClient, game: GameRow, from: RtrPhase[], patch: Partial<GameRow>): Promise<void> {
  const { data, error } = await db
    .from('rtr_games')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', game.id)
    .in('phase', from)
    .eq('q_index', game.q_index)
    .select('id')
    .maybeSingle();
  if (error) must({ data: null, error }, 'move the game on');
  if (!data) fail('The game has already moved on. The screen will catch up.');
}

export type HostAction = 'next' | 'start_now' | 'reveal_now' | 'board' | 'finale' | 'reset' | 'free_player';

export async function hostAct(db: SupabaseClient, gameId: string, action: HostAction, params: { player_id?: string; keep_players?: boolean } = {}): Promise<void> {
  const game = await loadGame(db, { id: gameId });
  const count = (must(await db.from('rtr_questions').select('position').eq('game_id', game.id), 'count the questions') as unknown[]).length;

  switch (action) {
    case 'next': {
      // Lobby or leaderboard -> the speaker picks for the next question, or the podium after the last.
      if (!['lobby', 'board', 'reveal'].includes(game.phase)) fail('Finish this question first.');
      if (game.phase === 'lobby' && count === 0) fail('Add at least one question first.');
      if (game.phase === 'lobby') {
        const players = (must(await db.from('rtr_players').select('id').eq('game_id', game.id), 'count the players') as unknown[]).length;
        if (players < 2) fail('Wait for at least 2 staff to join.');
      }
      const nextIndex = game.q_index + 1;
      if (nextIndex >= count) return setPhase(db, game, ['board', 'reveal'], { phase: 'podium' });
      return setPhase(db, game, ['lobby', 'board', 'reveal'], { phase: 'picking', q_index: nextIndex, q_started_at: null, q_ends_at: null });
    }
    case 'start_now':
      // The speaker's phone died or they are taking too long: open the question without picks.
      if (game.phase !== 'picking') fail('There is no question waiting for the speaker.');
      return openQuestion(db, game, []);
    case 'reveal_now':
      if (game.phase !== 'question') fail('No question is running.');
      return setPhase(db, game, ['question'], { phase: 'reveal' });
    case 'board':
      if (game.phase !== 'reveal') fail('Show the answer first.');
      return setPhase(db, game, ['reveal'], { phase: 'board' });
    case 'finale':
      if (game.phase !== 'podium') fail('Show the winners first.');
      return setPhase(db, game, ['podium'], { phase: 'finale' });
    case 'reset': {
      must(await db.from('rtr_answers').delete().eq('game_id', game.id).select('player_id'), 'clear the answers');
      must(await db.from('rtr_picks').delete().eq('game_id', game.id).select('player_id'), 'clear the picks');
      if (!params.keep_players) must(await db.from('rtr_players').delete().eq('game_id', game.id).select('id'), 'clear the players');
      must(
        await db
          .from('rtr_games')
          .update({ phase: 'lobby', q_index: -1, q_started_at: null, q_ends_at: null, updated_at: new Date().toISOString() })
          .eq('id', game.id)
          .select('id'),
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
