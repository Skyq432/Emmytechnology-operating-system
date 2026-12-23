import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { INTERNAL_ROLES } from '@/lib/auth/roles';
import {
  DEFAULT_ROUND_TITLES,
  LEAD_IN_MS,
  MAX_PICKS,
  pickPosition,
  pickQuestion,
  QUESTION_SECONDS,
  REVEAL_MS,
  cleanQuestion,
  cleanTypedName,
  isHiddenAccount,
  tidyName,
  fastestRight,
  hitPlaces,
  kahootPoints,
  makePin,
  nextStep,
  percentOf,
  pickPlace,
  rankRows,
  speakerTitle,
  type QuestionDraft,
  type RankedRow,
  type RtrPhase,
} from './logic';
import type { HostGameDetail, HostGameSummary, LiveQuestion, PlayerLite, RevealInfo, RtrView, StaffChoice } from './types';

// Read the Room server side: two rounds of 10-second questions; the speaker picks up to
// MAX_PICKS names per question (kept in rtr_picks, see pickPosition).
// Everything goes through the service-role client: the phone routes are public (no
// sign-in), so every phone action proves who it is with a token (player token for staff,
// speaker token for the speaker); the host route checks for signed-in staff with Marketing
// access before it gets here. The game moves itself on (question -> reveal -> next question)
// whenever any screen polls, so no timer has to run on the server.

export class RtrError extends Error {}

interface GameRow {
  id: string;
  pin: string;
  title: string;
  speaker_name: string;
  speaker_token: string;
  question_seconds: number;
  round_titles: string[];
  phase: RtrPhase;
  q_index: number;
  q_started_at: string | null;
  q_ends_at: string | null;
  reveal_until: string | null;
}

interface QuestionRow {
  position: number;
  round: number;
  prompt: string;
  options: string[];
  correct: number;
}

interface PlayerRow {
  id: string;
  name: string;
  token: string;
  joined_at: string;
}

interface AnswerRow {
  position: number;
  player_id: string;
  choice: number;
  correct: boolean;
  points: number;
  ms: number;
}

interface PickRow {
  position: number;
  player_id: string;
  created_at?: string;
}

interface Loaded {
  game: GameRow;
  questions: QuestionRow[];
  players: PlayerRow[];
  answers: AnswerRow[];
  picks: PickRow[];
}

const GAME_COLS = 'id,pin,title,speaker_name,speaker_token,question_seconds,round_titles,phase,q_index,q_started_at,q_ends_at,reveal_until';
const PLAYING: RtrPhase[] = ['question', 'reveal', 'break'];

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

const iso = (ms: number) => new Date(ms).toISOString();
const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

function titles(game: GameRow): [string, string] {
  return [game.round_titles?.[0] || DEFAULT_ROUND_TITLES[0], game.round_titles?.[1] || DEFAULT_ROUND_TITLES[1]];
}

async function loadGame(db: SupabaseClient, by: { id?: string; pin?: string }): Promise<GameRow> {
  let query = db.from('rtr_games').select(GAME_COLS);
  if (by.id && isUuid(by.id)) query = query.eq('id', by.id);
  else if (by.pin && /^[0-9]{6}$/.test(by.pin)) query = query.eq('pin', by.pin);
  else fail('That game code is not right. It has 6 numbers.');
  const game = must(await query.maybeSingle(), 'load the game') as GameRow | null;
  if (!game) fail('No game has that code. Check the code on the big screen.');
  return game;
}

async function loadAll(db: SupabaseClient, game: GameRow): Promise<Loaded> {
  const [questions, players, answers, picks] = await Promise.all([
    db.from('rtr_questions').select('position,round,prompt,options,correct').eq('game_id', game.id).order('position'),
    db.from('rtr_players').select('id,name,token,joined_at').eq('game_id', game.id).order('joined_at'),
    db.from('rtr_answers').select('position,player_id,choice,correct,points,ms').eq('game_id', game.id),
    db.from('rtr_picks').select('position,player_id,created_at').eq('game_id', game.id).order('created_at'),
  ]);
  return {
    game,
    questions: must(questions, 'load the questions') as QuestionRow[],
    players: must(players, 'load the players') as PlayerRow[],
    answers: must(answers, 'load the answers') as AnswerRow[],
    picks: cleanPicks(must(picks, 'load the picks') as PickRow[]),
  };
}

/** Picks per question (slot positions folded back to the question), each name once. */
function cleanPicks(rows: PickRow[]): PickRow[] {
  const seen = new Set<string>();
  const out: PickRow[] = [];
  for (const row of rows) {
    const position = pickQuestion(row.position);
    const key = `${position}:${row.player_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...row, position });
  }
  return out;
}

/** Clock for a question that starts now: it shows alone first, then the answers open. */
function questionTimes(seconds: number, now = Date.now()) {
  const opens = now + LEAD_IN_MS;
  return { q_started_at: iso(opens), q_ends_at: iso(opens + seconds * 1000), reveal_until: null };
}

/** What follows the reveal of the question on screen. */
function afterReveal(all: Loaded): Partial<GameRow> {
  const step = nextStep(all.questions.map((q) => q.round), all.game.q_index);
  if (step.kind === 'board') return { phase: 'board', reveal_until: null };
  if (step.kind === 'break') return { phase: 'break', q_index: step.index, q_started_at: null, q_ends_at: null, reveal_until: null };
  return { phase: 'question', q_index: step.index, ...questionTimes(all.game.question_seconds) };
}

/**
 * Moves the game on only if nobody else already has (same phase and question), so two
 * screens polling at once can never skip a question.
 */
async function move(db: SupabaseClient, game: GameRow, patch: Partial<GameRow>): Promise<GameRow | null> {
  const { data, error } = await db
    .from('rtr_games')
    .update({ ...patch, updated_at: iso(Date.now()) })
    .eq('id', game.id)
    .eq('phase', game.phase)
    .eq('q_index', game.q_index)
    .select(GAME_COLS)
    .maybeSingle();
  if (error) must({ data: null, error }, 'move the game on');
  return (data as GameRow | null) ?? null;
}

/** Closes a question when its time is up (or everyone has answered and the speaker has picked), and ends the reveal. */
async function tick(db: SupabaseClient, all: Loaded): Promise<Loaded> {
  const { game } = all;
  const now = Date.now();
  let patch: Partial<GameRow> | null = null;
  if (game.phase === 'question' && game.q_ends_at && game.q_started_at) {
    const answered = all.answers.filter((a) => a.position === game.q_index).length;
    // Closes early only once everyone has answered and the speaker has used all their picks.
    const picked = all.picks.filter((p) => p.position === game.q_index).length;
    const full = picked >= Math.min(MAX_PICKS, all.players.length);
    const everyone = all.players.length > 0 && answered >= all.players.length && full && now >= Date.parse(game.q_started_at);
    if (everyone || now >= Date.parse(game.q_ends_at) + 400) patch = { phase: 'reveal', reveal_until: iso(now + REVEAL_MS) };
  } else if (game.phase === 'reveal' && game.reveal_until && now >= Date.parse(game.reveal_until)) {
    patch = afterReveal(all);
  }
  if (!patch) return all;
  const moved = (await move(db, game, patch)) ?? (await loadGame(db, { id: game.id }));
  return { ...all, game: moved };
}

function lite(p: PlayerRow): PlayerLite {
  return { id: p.id, name: p.name };
}

function ranking(all: Loaded): RankedRow[] {
  // Points for the question still open don't count yet: a score that jumps would give the answer away.
  const open = all.game.phase === 'question' ? all.game.q_index : -1;
  return rankRows(
    all.players.map((p) => {
      const mine = all.answers.filter((a) => a.player_id === p.id && a.position !== open);
      return {
        player_id: p.id,
        name: p.name,
        score: mine.reduce((s, a) => s + a.points, 0),
        correct: mine.filter((a) => a.correct).length,
        answered: mine.length,
      };
    }),
  );
}

/** The last question that has closed (its answer shown), or -1. */
function closedThrough(game: GameRow, count: number): number {
  switch (game.phase) {
    case 'lobby':
      return -1;
    case 'question':
    case 'break':
      return game.q_index - 1;
    case 'reveal':
      return game.q_index;
    default:
      return count - 1;
  }
}

interface CallResult {
  position: number;
  player_id: string;
  place: number | null;
  hit: boolean;
}

/** The speaker's calls on every closed question. */
function speakerCalls(all: Loaded): CallResult[] {
  const last = closedThrough(all.game, all.questions.length);
  const places = hitPlaces(all.players.length);
  return all.picks
    .filter((p) => p.position <= last)
    .map((p) => {
      const place = pickPlace(p.player_id, all.answers.filter((a) => a.position === p.position));
      return { position: p.position, player_id: p.player_id, place, hit: place !== null && place <= places };
    });
}

type Role = 'host' | 'staff' | 'speaker' | 'guest';

function buildView(all: Loaded, role: Role, me: PlayerRow | null): RtrView {
  const { game, questions, players, answers, picks } = all;
  const phase = game.phase;
  const ranked = ranking(all);
  const names = new Map(players.map((p) => [p.id, p.name]));
  const roundTitles = titles(game);
  const roundSizes: [number, number] = [questions.filter((q) => q.round === 1).length, questions.filter((q) => q.round === 2).length];
  const live = phase === 'question' || phase === 'reveal' ? questions.find((q) => q.position === game.q_index) : undefined;
  const liveAnswers = live ? answers.filter((a) => a.position === live.position) : [];
  const calls = speakerCalls(all);
  const hits = calls.filter((c) => c.hit);
  const ended = phase === 'board' || phase === 'podium' || phase === 'finale';

  let question: LiveQuestion | null = null;
  if (live) {
    const round: 1 | 2 = live.round === 2 ? 2 : 1;
    const inRound = questions.filter((q) => q.round === live.round);
    question = {
      index: live.position,
      round,
      round_title: roundTitles[round - 1],
      number: inRound.findIndex((q) => q.position === live.position) + 1,
      round_size: inRound.length,
      prompt: live.prompt,
      options: live.options,
      opens_at: game.q_started_at,
      closes_at: game.q_ends_at,
    };
  }

  let reveal: RevealInfo | null = null;
  if (phase === 'reveal' && live) {
    const liveHits = calls.filter((c) => c.position === live.position && c.hit).sort((a, b) => a.place! - b.place!);
    reveal = {
      correct_index: live.correct,
      counts: live.options.map((_, i) => liveAnswers.filter((a) => a.choice === i).length),
      fastest: fastestRight(liveAnswers)
        .slice(0, 3)
        .map((a) => ({ id: a.player_id, name: names.get(a.player_id) ?? '', seconds: Math.round(a.ms / 100) / 10 })),
      speaker_hits: liveHits.map((c) => ({ name: names.get(c.player_id) ?? '', place: c.place! })),
    };
  }

  // Calls that came true, grouped by person. Never the misses.
  const callsTrue = [...new Set(hits.map((h) => h.player_id))].map((id) => ({ id, name: names.get(id) ?? '', times: hits.filter((h) => h.player_id === id).length }));
  const showCalls = phase === 'finale' || (phase === 'break' && (role === 'host' || role === 'speaker'));
  // The percent counts the questions the speaker picked on; no picks at all = no score, never 0%.
  const percent = percentOf(hits.length, calls.length);
  const showScore = calls.length > 0 && (phase === 'finale' || (role === 'speaker' && phase === 'podium'));

  const view: RtrView = {
    role,
    pin: game.pin,
    title: game.title,
    speaker_name: game.speaker_name,
    phase,
    q_count: questions.length,
    question_seconds: game.question_seconds,
    round_titles: roundTitles,
    round_sizes: roundSizes,
    hit_places: hitPlaces(players.length),
    question,
    reveal,
    reveal_until: phase === 'reveal' ? game.reveal_until : null,
    server_now: iso(Date.now()),
    player_count: players.length,
    answered_now: liveAnswers.length,
    // Big screen: the board between rounds and at the end. Phones: their own place, plus the top 3 at the end.
    leaderboard: role === 'host' ? (phase === 'break' || ended ? ranked : null) : phase === 'podium' || phase === 'finale' ? ranked.slice(0, 3) : null,
    calls_true: showCalls ? callsTrue : null,
    speaker: showScore ? { right: hits.length, total: calls.length, percent, ...speakerTitle(percent) } : null,
    players: role === 'host' || role === 'speaker' || phase === 'lobby' ? [...players].sort((a, b) => a.name.localeCompare(b.name)).map(lite) : null,
    me: null,
    speaker_me: null,
  };

  if (role === 'staff' && me) {
    const mine = answers.filter((a) => a.player_id === me.id);
    const row = ranked.find((r) => r.player_id === me.id);
    const now = live ? mine.find((a) => a.position === live.position) : undefined;
    view.me = {
      id: me.id,
      name: me.name,
      score: row?.score ?? 0,
      rank: row?.rank ?? ranked.length,
      answered: mine.length,
      correct: mine.filter((a) => a.correct).length,
      // Right or wrong stays hidden until the question closes, so nobody can tell the next person.
      answer: now ? { choice: now.choice, correct: phase === 'reveal' ? now.correct : null, points: phase === 'reveal' ? now.points : null } : null,
    };
  }
  if (role === 'speaker') {
    const mine = live ? picks.filter((p) => p.position === live.position).map((p) => ({ id: p.player_id, name: names.get(p.player_id) ?? '' })) : [];
    const results = phase === 'reveal' && live ? calls.filter((c) => c.position === live.position) : [];
    view.speaker_me = {
      picks: mine,
      pick: mine[0] ?? null,
      max_picks: MAX_PICKS,
      results: results
        .map((c) => ({ id: c.player_id, name: names.get(c.player_id) ?? '', place: c.place, hit: c.hit }))
        .sort((a, b) => (a.place ?? 99) - (b.place ?? 99)),
      hit: results.some((c) => c.hit),
      closed: results.length > 0,
      hits: hits.length,
      picked: calls.length,
    };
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
    db.from('users').select('id,name,role').in('role', INTERNAL_ROLES as unknown as string[]).order('name'),
    db.from('rtr_players').select('user_id').eq('game_id', game.id),
  ]);
  const taken = new Set((must(players, 'load the players') as { user_id: string | null }[]).map((p) => p.user_id));
  return (must(users, 'load the staff list') as { id: string; name: string | null }[])
    .filter((u) => u.name && !isHiddenAccount(u.name))
    .map((u) => ({ id: u.id, name: tidyName(u.name!), taken: taken.has(u.id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function joinAsStaff(db: SupabaseClient, pin: string, userId: string): Promise<{ token: string }> {
  const game = await loadGame(db, { pin });
  if (game.phase !== 'lobby' && !PLAYING.includes(game.phase)) fail('This game has finished.');
  if (!isUuid(userId)) fail('That name is not on the staff list.');
  const user = must(await db.from('users').select('id,name,role').eq('id', userId).maybeSingle(), 'find that staff member') as {
    id: string;
    name: string | null;
    role: string;
  } | null;
  if (!user || !user.name || isHiddenAccount(user.name) || !(INTERNAL_ROLES as readonly string[]).includes(user.role)) fail('That name is not on the staff list.');
  return insertPlayer(db, game.id, user.id, tidyName(user.name).slice(0, 60));
}

/** Staff with no OS login type their own name. */
export async function joinByName(db: SupabaseClient, pin: string, typed: string): Promise<{ token: string }> {
  const game = await loadGame(db, { pin });
  if (game.phase !== 'lobby' && !PLAYING.includes(game.phase)) fail('This game has finished.');
  const result = cleanTypedName(typed);
  if (!result.ok) fail(result.error);
  return insertPlayer(db, game.id, null, result.name);
}

async function insertPlayer(db: SupabaseClient, gameId: string, userId: string | null, name: string): Promise<{ token: string }> {
  // Two phones with the same name would confuse the speaker and the board.
  const same = must(await db.from('rtr_players').select('id').eq('game_id', gameId).ilike('name', name.replace(/[%_\\]/g, '\\$&')), 'check the name') as unknown[];
  if (same.length) fail(`${name} is already playing on another phone. If that was a mistake, ask the host to free the name.`);
  const { data, error } = await db.from('rtr_players').insert({ game_id: gameId, user_id: userId, name }).select('token').single();
  if (error) {
    if (error.code === '23505') fail(`${name} is already playing on another phone. If that was a mistake, ask the host to free the name.`);
    must({ data: null, error }, 'join the game');
  }
  return { token: (data as { token: string }).token };
}

/** Saves a staff answer. Right or wrong is only shown when the question closes. */
export async function submitAnswer(db: SupabaseClient, pin: string, token: string, index: number, choice: number): Promise<{ choice: number }> {
  if (!isUuid(token)) fail('This phone is not in the game any more. Join again.');
  // Every trip to the database costs time on the clock, so the lookups run side by side.
  const [game, meResult] = await Promise.all([loadGame(db, { pin }), db.from('rtr_players').select('id,game_id').eq('token', token).maybeSingle()]);
  const me = must(meResult, 'find you') as { id: string; game_id: string } | null;
  if (!me || me.game_id !== game.id) fail('This phone is not in the game any more. Join again.');
  if (game.phase !== 'question' || game.q_index !== index || !game.q_started_at || !game.q_ends_at) fail("Time's up for that question.");
  const now = Date.now();
  const opens = Date.parse(game.q_started_at);
  if (now < opens - 300) fail('Wait for the answers to open.');
  // A little grace for the trip over the network.
  if (now > Date.parse(game.q_ends_at) + 1500) fail("Time's up for that question.");

  const q = must(await db.from('rtr_questions').select('options,correct').eq('game_id', game.id).eq('position', index).maybeSingle(), 'load the question') as {
    options: string[];
    correct: number;
  } | null;
  if (!q || !Number.isInteger(choice) || choice < 0 || choice >= q.options.length) fail('That answer is not one of the choices.');
  const ms = Math.min(Math.max(0, now - opens), game.question_seconds * 1000);
  const correct = choice === q.correct;
  const { error } = await db
    .from('rtr_answers')
    .insert({ game_id: game.id, position: index, player_id: me.id, choice, correct, points: kahootPoints(correct, ms, game.question_seconds), ms });
  if (error) {
    if (error.code === '23505') fail('You already answered this one.');
    must({ data: null, error }, 'save your answer');
  }
  return { choice };
}

/**
 * The speaker taps a name for the question on screen: on if it was off, off if it was on.
 * Up to MAX_PICKS names; they can change them until the question closes.
 */
export async function speakerPick(db: SupabaseClient, pin: string, speakerToken: string, index: number, playerId: string): Promise<void> {
  const game = await loadGame(db, { pin });
  if (speakerToken !== game.speaker_token) fail('This speaker link is not for this game.');
  if (game.phase !== 'question' || game.q_index !== index || !game.q_ends_at) fail('That question has closed.');
  if (Date.now() > Date.parse(game.q_ends_at) + 1500) fail('That question has closed.');
  if (!isUuid(playerId)) fail('Pick someone from the list.');
  const player = must(await db.from('rtr_players').select('id').eq('game_id', game.id).eq('id', playerId).maybeSingle(), 'find that person');
  if (!player) fail('That person is not in the game any more.');
  const slots = Array.from({ length: MAX_PICKS }, (_, slot) => pickPosition(index, slot));
  const current = must(await db.from('rtr_picks').select('position,player_id').eq('game_id', game.id).in('position', slots), 'load your picks') as PickRow[];
  const theirs = current.filter((c) => c.player_id === playerId);
  if (theirs.length) {
    // Tapped again: take that name off.
    must(await db.from('rtr_picks').delete().eq('game_id', game.id).in('position', theirs.map((c) => c.position)).select('position'), 'take off your pick');
    return;
  }
  const used = new Set(current.map((c) => c.position));
  const free = slots.filter((s) => !used.has(s));
  if (!free.length) fail(`You can pick ${MAX_PICKS} people at most. Tap a name again to take it off.`);
  for (const position of free) {
    const { error } = await db.from('rtr_picks').insert({ game_id: game.id, position, player_id: playerId, created_at: iso(Date.now()) });
    if (!error) return;
    // Another tap took this slot at the same moment: try the next one.
    if (error.code !== '23505') must({ data: null, error }, 'save your pick');
  }
  fail('Could not save your pick. Tap the name again.');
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
    await db.from('rtr_questions').select('position,round,prompt,options,correct').eq('game_id', game.id).order('position'),
    'load the questions',
  ) as QuestionRow[];
  return {
    id: game.id,
    pin: game.pin,
    title: game.title,
    speaker_name: game.speaker_name,
    speaker_token: game.speaker_token,
    question_seconds: game.question_seconds,
    round_titles: titles(game),
    phase: game.phase,
    questions: questions.map((q) => ({ prompt: q.prompt, options: q.options, correct: q.correct, round: q.round === 2 ? 2 : 1 })),
  };
}

export interface SaveInput {
  id?: string | null;
  title?: string;
  speaker_name: string;
  question_seconds?: number;
  round_titles?: string[];
  questions: QuestionDraft[];
}

export async function hostSave(db: SupabaseClient, input: SaveInput, userId: string): Promise<{ id: string }> {
  const speaker = String(input.speaker_name ?? '').trim();
  if (!speaker) fail("Type the speaker's name.");
  if (speaker.length > 60) fail("The speaker's name is too long.");
  const title = String(input.title ?? '').trim().slice(0, 80) || 'Read the Room';
  const seconds = Math.round(Number(input.question_seconds ?? QUESTION_SECONDS));
  if (!(seconds >= 5 && seconds <= 60)) fail('Seconds per question must be 5 to 60.');
  const roundTitles = [0, 1].map((i) => String(input.round_titles?.[i] ?? '').trim().slice(0, 60) || DEFAULT_ROUND_TITLES[i]!);
  const list = Array.isArray(input.questions) ? input.questions : [];
  const cleaned: QuestionDraft[] = [];
  const counts = [0, 0];
  for (const q of list) {
    const round = q?.round === 2 ? 2 : 1;
    counts[round - 1]++;
    const result = cleanQuestion({ ...q, round }, `Round ${round}, question ${counts[round - 1]}`);
    if (!result.ok) fail(result.error);
    cleaned.push(result.value);
  }
  if (counts[0]! > 40 || counts[1]! > 40) fail('40 questions a round at most.');
  // Round 1 is played first.
  cleaned.sort((a, b) => a.round - b.round);

  let id = input.id ?? null;
  const fields = { title, speaker_name: speaker, question_seconds: seconds, round_titles: roundTitles, updated_at: iso(Date.now()) };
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
        .insert(cleaned.map((q, position) => ({ game_id: id, position, round: q.round, prompt: q.prompt, options: q.options, correct: q.correct })))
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

async function moveOrFail(db: SupabaseClient, game: GameRow, patch: Partial<GameRow>): Promise<void> {
  if (!(await move(db, game, patch))) fail('The game has already moved on. The screen will catch up.');
}

export type HostAction = 'start' | 'skip' | 'next_round' | 'end_now' | 'podium' | 'finale' | 'reset' | 'free_player';

export async function hostAct(db: SupabaseClient, gameId: string, action: HostAction, params: { player_id?: string; keep_players?: boolean } = {}): Promise<void> {
  const game = await loadGame(db, { id: gameId });

  switch (action) {
    case 'start': {
      if (game.phase !== 'lobby') fail('The game has already started.');
      const [qs, ps] = await Promise.all([
        db.from('rtr_questions').select('position').eq('game_id', game.id),
        db.from('rtr_players').select('id').eq('game_id', game.id),
      ]);
      if ((must(qs, 'count the questions') as unknown[]).length === 0) fail('Add questions first.');
      if ((must(ps, 'count the players') as unknown[]).length < 2) fail('Wait for at least 2 staff to join.');
      return moveOrFail(db, game, { phase: 'question', q_index: 0, ...questionTimes(game.question_seconds) });
    }
    case 'skip': {
      // Question: close it now. Reveal: go straight to what comes next.
      if (game.phase === 'question') return moveOrFail(db, game, { phase: 'reveal', reveal_until: iso(Date.now() + REVEAL_MS) });
      if (game.phase === 'reveal') return moveOrFail(db, game, afterReveal(await loadAll(db, game)));
      fail('No question is running.');
      break;
    }
    case 'next_round':
      if (game.phase !== 'break') fail('Round 2 is not waiting to start.');
      return moveOrFail(db, game, { phase: 'question', ...questionTimes(game.question_seconds) });
    case 'end_now':
      if (!PLAYING.includes(game.phase)) fail('The game is not running.');
      return moveOrFail(db, game, { phase: 'board', reveal_until: null });
    case 'podium':
      if (game.phase !== 'board') fail('Finish the questions first.');
      return moveOrFail(db, game, { phase: 'podium' });
    case 'finale':
      if (game.phase !== 'podium') fail('Show the winners first.');
      return moveOrFail(db, game, { phase: 'finale' });
    case 'reset': {
      must(await db.from('rtr_answers').delete().eq('game_id', game.id).select('player_id'), 'clear the answers');
      must(await db.from('rtr_picks').delete().eq('game_id', game.id).select('position'), 'clear the picks');
      if (!params.keep_players) must(await db.from('rtr_players').delete().eq('game_id', game.id).select('id'), 'clear the players');
      must(
        await db
          .from('rtr_games')
          .update({ phase: 'lobby', q_index: 0, q_started_at: null, q_ends_at: null, reveal_until: null, updated_at: iso(Date.now()) })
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
