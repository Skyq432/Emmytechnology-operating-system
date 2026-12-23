// Read the Room: pure game rules, shared by the server and the screens. No imports, so the
// tests run with plain `node --test`.
//
// Format (23 Dec 2026): two rounds of questions, 10 seconds each. Round 1 is about the
// speaker's talk, round 2 about EmmyTech. While the staff answer, the speaker taps up to
// three people they think will get it right fastest (each name is its own call). Names only,
// no photos.

export type RtrPhase = 'lobby' | 'question' | 'reveal' | 'break' | 'board' | 'podium' | 'finale';

/** The question shows on its own for this long before the answers open (time to read it). */
export const LEAD_IN_MS = 3000;

/** How long the answer, the fastest names and the speaker's call stay up after a question. */
export const REVEAL_MS = 5000;

export const QUESTION_SECONDS = 10;

/** The speaker can pick up to this many names on each question (user, 23 Dec 2026). */
export const MAX_PICKS = 3;

/**
 * Picks are kept in rtr_picks, whose key is (game, position): pick number `slot` (0, 1, 2) for
 * question `index` is saved at position index + slot * PICK_STRIDE. Slot 0 is the plain question
 * number, as in the one-pick version. A game has at most 80 questions, well under the stride.
 */
export const PICK_STRIDE = 1000;

export function pickPosition(index: number, slot: number): number {
  return index + slot * PICK_STRIDE;
}

/** The question a saved pick belongs to. */
export function pickQuestion(position: number): number {
  return position % PICK_STRIDE;
}

export const DEFAULT_ROUND_TITLES: [string, string] = ['Were you listening?', 'Do you know EmmyTech?'];

/**
 * Kahoot points: a right answer scores 500 to 1000, faster scores more; a wrong answer scores
 * 0. The time is measured from when the answers opened.
 */
export function kahootPoints(correct: boolean, ms: number, windowSeconds = QUESTION_SECONDS): number {
  if (!correct) return 0;
  const limit = windowSeconds * 1000;
  const used = Math.min(Math.max(ms, 0), limit);
  return Math.round(1000 * (1 - used / limit / 2));
}

/**
 * A speaker's call comes true when the person they picked is right and among this many of
 * the fastest: top 3 in a full room, never more than a third of the room.
 */
export function hitPlaces(players: number): number {
  return Math.max(1, Math.min(3, Math.floor(players / 3)));
}

export interface TimedAnswer {
  player_id: string;
  correct: boolean;
  ms: number;
}

/** Right answers for one question, fastest first. */
export function fastestRight<T extends TimedAnswer>(answers: T[]): T[] {
  return answers.filter((a) => a.correct).sort((a, b) => a.ms - b.ms);
}

/** Where the speaker's pick finished among the right answers (1 = fastest), or null if they missed it. */
export function pickPlace(pick: string | null | undefined, answers: TimedAnswer[]): number | null {
  if (!pick) return null;
  const i = fastestRight(answers).findIndex((a) => a.player_id === pick);
  return i === -1 ? null : i + 1;
}

export interface SpeakerTitle {
  title: string;
  line: string;
}

/**
 * Every title is a compliment. Guessing the fastest of a whole room is hard, so the bands sit
 * lower than in the first plan (80/50): a pure guess lands around 15%.
 */
export const TITLE_BANDS = [
  { title: 'Mind Reader', from: 60, label: '60% and up', line: 'Knew this team before the talk was over.' },
  { title: 'Sharp Eye', from: 30, label: '30% to 59%', line: 'Spotted who was paying attention.' },
  { title: 'Still Learning Us', from: 0, label: 'under 30%', line: 'The team kept you guessing. Come back soon!' },
] as const;

export function speakerTitle(percent: number): SpeakerTitle {
  const band = TITLE_BANDS.find((b) => percent >= b.from) ?? TITLE_BANDS[TITLE_BANDS.length - 1];
  return { title: band.title, line: band.line };
}

export function percentOf(right: number, total: number): number {
  return total > 0 ? Math.round((right / total) * 100) : 0;
}

export interface ScoreRow {
  player_id: string;
  name: string;
  score: number;
  correct: number;
  answered: number;
}

export interface RankedRow extends ScoreRow {
  rank: number;
}

/** Highest score first; equal scores share a place; ties listed by name. */
export function rankRows(rows: ScoreRow[]): RankedRow[] {
  const sorted = [...rows].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  let rank = 0;
  let last = Number.NaN;
  return sorted.map((row, i) => {
    if (row.score !== last) {
      rank = i + 1;
      last = row.score;
    }
    return { ...row, rank };
  });
}

export type NextStep = { kind: 'question'; index: number } | { kind: 'break'; index: number } | { kind: 'board' };

/**
 * What comes after question `index`: the next question, a break before round 2 (the host
 * starts it), or the final board. `rounds` lists each question's round in play order.
 */
export function nextStep(rounds: number[], index: number): NextStep {
  const next = index + 1;
  if (next >= rounds.length) return { kind: 'board' };
  if (rounds[next] !== rounds[index]) return { kind: 'break', index: next };
  return { kind: 'question', index: next };
}

/**
 * OS accounts that are not real players: test logins, the shared stand account and admin
 * logins. They never show on the join list.
 */
export function isHiddenAccount(name: string): boolean {
  const n = name.trim().toLowerCase();
  return !n || n.includes('@') || /\btest/.test(n) || /\badmin\b/.test(n) || n === 'event stand';
}

/** "MUDASHIRU IBRAHIM" and "grace kayode" show as "Mudashiru Ibrahim" and "Grace Kayode". */
export function tidyName(raw: string): string {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim();
  // Each word in all capitals or all small letters gets a capital first letter; "McDonald" stays.
  return name
    .split(' ')
    .map((word) => {
      const letters = word.replace(/[^A-Za-z]/g, '');
      if (!letters || (letters !== letters.toUpperCase() && letters !== letters.toLowerCase())) return word;
      return word.toLowerCase().replace(/(^|['-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
    })
    .join(' ');
}

/** A name typed on the phone by staff who have no OS login. */
export function cleanTypedName(raw: string): { ok: true; name: string } | { ok: false; error: string } {
  const name = tidyName(raw).slice(0, 40);
  if (name.replace(/[^\p{L}]/gu, '').length < 2) return { ok: false, error: 'Type your name (at least 2 letters).' };
  if (!/^[\p{L}][\p{L} .'-]*$/u.test(name)) return { ok: false, error: 'Use letters only in your name.' };
  return { ok: true, name };
}

export function makePin(random: () => number = Math.random): string {
  return String(Math.floor(100000 + random() * 900000));
}

export interface QuestionDraft {
  prompt: string;
  options: string[];
  correct: number;
  round: 1 | 2;
}

/** Checks a question from the form; returns the cleaned question or a plain error. */
export function cleanQuestion(q: QuestionDraft, label: string): { ok: true; value: QuestionDraft } | { ok: false; error: string } {
  const prompt = String(q?.prompt ?? '').trim();
  const raw = Array.isArray(q?.options) ? q.options.map((o) => String(o ?? '').trim()) : [];
  const round: 1 | 2 = q?.round === 2 ? 2 : 1;
  if (!prompt) return { ok: false, error: `${label} has no question text.` };
  if (prompt.length > 200) return { ok: false, error: `${label} is too long (200 letters at most).` };
  const correctText = raw[q?.correct];
  if (!correctText) return { ok: false, error: `${label}: tick the right answer.` };
  const options = raw.filter(Boolean);
  if (options.length < 2) return { ok: false, error: `${label} needs at least 2 answers.` };
  if (options.some((o) => o.length > 60)) return { ok: false, error: `${label}: each answer must be 60 letters or fewer.` };
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) {
    return { ok: false, error: `${label} has the same answer twice.` };
  }
  return { ok: true, value: { prompt, options, correct: options.indexOf(correctText), round } };
}
