// Read the Room: pure game rules, shared by the server and the screens. No imports, so the
// tests run with plain `node --test`.

export type RtrPhase = 'lobby' | 'picking' | 'question' | 'reveal' | 'board' | 'podium' | 'finale';

/** Seconds between the speaker locking in and the answer buttons opening, so every phone is ready. */
export const LEAD_IN_MS = 3000;

/**
 * Normal Kahoot points: a right answer scores 500 to 1000, faster scores more; a wrong or missing
 * answer scores 0.
 */
export function kahootPoints(correct: boolean, ms: number, seconds: number): number {
  if (!correct) return 0;
  const limit = seconds * 1000;
  const used = Math.min(Math.max(ms, 0), limit);
  return Math.round(1000 * (1 - used / limit / 2));
}

/** How many names the speaker picks: the game setting, but never everyone in the room. */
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
}

export interface RankedRow extends ScoreRow {
  rank: number;
}

/** Highest score first; equal scores share a rank; ties listed by name. */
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
