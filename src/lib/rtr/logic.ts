// Read the Room: pure game rules, shared by the server and the screens. No imports, so the
// tests run with plain `node --test`.

export type RtrPhase = 'lobby' | 'picking' | 'race' | 'board' | 'podium' | 'finale';

/** 3-2-1 on every screen between the speaker locking in and the race starting. */
export const LEAD_IN_MS = 3000;

/** How long a phone flashes green/red after an answer before the next question shows. */
export const FLASH_MS = 1200;

/** Points slide from 1,000 (instant) to 500 at this many seconds, as in EmmyTechooooo! */
export const POINTS_WINDOW_S = 20;

/**
 * Kahoot points: a right answer scores 500 to 1000, faster scores more; a wrong answer scores
 * 0. The time is measured from when that question appeared on the phone.
 */
export function kahootPoints(correct: boolean, ms: number, windowSeconds = POINTS_WINDOW_S): number {
  if (!correct) return 0;
  const limit = windowSeconds * 1000;
  const used = Math.min(Math.max(ms, 0), limit);
  return Math.round(1000 * (1 - used / limit / 2));
}

/** How many names the speaker picks (and so the top N they guess): never everyone in the room. */
export function picksAllowed(setting: number, players: number): number {
  if (players <= 1) return players;
  return Math.max(1, Math.min(setting, players - 1));
}

export interface SpeakerTitle {
  title: string;
  line: string;
}

/** Every title is a compliment (approved plan, page 3). */
export function speakerTitle(percent: number): SpeakerTitle {
  if (percent >= 80) return { title: 'Mind Reader', line: 'Knew this team before the talk was over.' };
  if (percent >= 50) return { title: 'Sharp Eye', line: 'Spotted who was paying attention.' };
  return { title: 'Still Learning Us', line: 'The team kept you guessing. Come back soon!' };
}

export function percentOf(right: number, total: number): number {
  return total > 0 ? Math.round((right / total) * 100) : 0;
}

export interface ScoreRow {
  player_id: string;
  name: string;
  avatar_url: string | null;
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

export function makePin(random: () => number = Math.random): string {
  return String(Math.floor(100000 + random() * 900000));
}

export interface QuestionDraft {
  prompt: string;
  options: string[];
  correct: number;
}

/** Checks a question from the form; returns the cleaned question or a plain error. */
export function cleanQuestion(q: QuestionDraft, n: number): { ok: true; value: QuestionDraft } | { ok: false; error: string } {
  const prompt = String(q?.prompt ?? '').trim();
  const raw = Array.isArray(q?.options) ? q.options.map((o) => String(o ?? '').trim()) : [];
  if (!prompt) return { ok: false, error: `Question ${n} has no question text.` };
  if (prompt.length > 200) return { ok: false, error: `Question ${n} is too long (200 letters at most).` };
  const correctText = raw[q?.correct];
  if (!correctText) return { ok: false, error: `Question ${n}: tick the right answer.` };
  const options = raw.filter(Boolean);
  if (options.length < 2) return { ok: false, error: `Question ${n} needs at least 2 answers.` };
  if (options.some((o) => o.length > 60)) return { ok: false, error: `Question ${n}: each answer must be 60 letters or fewer.` };
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) {
    return { ok: false, error: `Question ${n} has the same answer twice.` };
  }
  return { ok: true, value: { prompt, options, correct: options.indexOf(correctText) } };
}

/** A speaker's call comes true when the staff member finishes inside the top N (ties count). */
export function callsThatCameTrue(picks: string[], ranked: RankedRow[], topN: number): string[] {
  return picks.filter((id) => {
    const row = ranked.find((r) => r.player_id === id);
    return Boolean(row && row.rank <= topN);
  });
}
