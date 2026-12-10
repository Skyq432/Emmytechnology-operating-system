'use client';

import type { ExportRow, QuestionDraft } from './types';
import type { ServerClock } from './clock';

export class HostAuthError extends Error {}

/** Calls /api/marketing/game as the signed-in staff member (Marketing access required). */
export async function hostCall<T>(action: string, params: Record<string, unknown> = {}, clock?: ServerClock): Promise<T> {
  const sentAt = Date.now();
  let response: Response;
  try {
    response = await fetch('/api/marketing/game', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, params }),
      cache: 'no-store',
    });
  } catch {
    throw new Error('Connection problem. Check the internet on this laptop.');
  }
  const receivedAt = Date.now();
  const json = (await response.json().catch(() => null)) as { ok: boolean; data?: T; error?: string } | null;
  if (response.status === 401) throw new HostAuthError(json?.error ?? 'Your session has ended. Sign in to Emmytech OS again.');
  if (!json?.ok) throw new Error(json?.error ?? `Request failed (${response.status}).`);
  if (clock && json.data && typeof json.data === 'object') {
    const d = json.data as { server_now?: string; state?: { server_now?: string } };
    clock.sample(d.server_now ?? d.state?.server_now, sentAt, receivedAt);
  }
  return json.data as T;
}

/** Where players join and the TV view lives: the public website. */
export const GAME_SITE_URL = (process.env.NEXT_PUBLIC_GAME_SITE_URL || 'https://emmytechnology.com').replace(/\/+$/, '');

export function downloadLeadsCsv(rows: ExportRow[], pin: string, title: string) {
  const header = [
    'Rank', 'Name', 'Phone', 'Phone (234 format)', 'Email', 'WhatsApp opt-in', 'Score', 'Correct answers', 'Joined at',
    'Claim code', 'Messaged us', 'Prize given', 'Discount used', 'Used on', 'Sale (NGN)',
  ];
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '');
  const escape = (value: unknown) => {
    const text = String(value ?? '');
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = rows.map((r) =>
    [
      r.rank, r.name, r.phone, r.phone_normalized, r.email ?? '', r.marketing_consent ? 'Yes' : 'No', r.score, r.correct_answers, when(r.joined_at),
      r.claim_code, when(r.messaged_at), r.prize_given, r.redeemed_where ?? '', when(r.redeemed_at), r.sale_amount ?? '',
    ]
      .map(escape)
      .join(','),
  );
  // BOM so Excel opens names with accents correctly.
  const blob = new Blob(['\uFEFF' + [header.join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'quiz';
  a.href = url;
  a.download = `${slug}-${pin}-leads.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const MAX_ROUNDS = 6;

/**
 * Paste format, one question per block (blank line between questions). A line starting
 * with # starts a round; the questions under it belong to that round.
 *
 *   # Round 3: Emmy Technology
 *
 *   How many bits make one byte?
 *   - 4
 *   * 8          <- the star marks the correct answer
 *   - 16
 *   time: 15     <- optional, seconds
 */
export function parseQuestionText(
  text: string,
  existingRounds: string[],
  defaultRound = 0,
): { questions: QuestionDraft[]; rounds: string[]; errors: string[] } {
  const questions: QuestionDraft[] = [];
  const errors: string[] = [];
  const rounds = [...existingRounds];
  let round = defaultRound;

  const roundFor = (header: string) => {
    const cleaned = header.replace(/^#+\s*/, '').trim();
    const numbered = cleaned.match(/^round\s*(\d+)\s*[:.\-–]?\s*(.*)$/i);
    const name = (numbered ? numbered[2] : cleaned).trim();
    if (name) {
      const known = rounds.findIndex((r) => r.toLowerCase() === name.toLowerCase());
      if (known >= 0) return known;
    }
    if (numbered) {
      const n = Number(numbered[1]) - 1;
      if (n >= 0 && n < MAX_ROUNDS) {
        while (rounds.length <= n) rounds.push(`Round ${rounds.length + 1}`);
        if (name) rounds[n] = name;
        return n;
      }
    }
    if (name && rounds.length < MAX_ROUNDS) {
      rounds.push(name);
      return rounds.length - 1;
    }
    errors.push(`Could not use the round "${cleaned}" (a quiz has at most ${MAX_ROUNDS} rounds).`);
    return round;
  };

  const blocks = text
    .replace(/\r/g, '')
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  blocks.forEach((block) => {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const promptLines: string[] = [];
    const options: string[] = [];
    let correct = -1;
    let time = 20;
    for (const line of lines) {
      const timeMatch = line.match(/^time\s*:\s*(\d+)/i);
      if (line.startsWith('#')) {
        round = roundFor(line);
      } else if (timeMatch) {
        time = Number(timeMatch[1]);
      } else if (/^[*]/.test(line)) {
        correct = options.length;
        options.push(line.replace(/^[*]\s*/, ''));
      } else if (/^[-•]/.test(line)) {
        options.push(line.replace(/^[-•]\s*/, ''));
      } else if (options.length === 0) {
        promptLines.push(line.replace(/^(q(uestion)?\s*\d*[.:)]|\d+[.)])\s*/i, ''));
      }
    }
    if (!promptLines.length && !options.length) return; // a block holding only a round header
    const n = questions.length + errors.length + 1;
    if (!promptLines.length) errors.push(`Question ${n}: missing the question text.`);
    else if (options.length < 2 || options.length > 4) errors.push(`Question ${n}: needs 2 to 4 answers (found ${options.length}).`);
    else if (correct < 0) errors.push(`Question ${n}: mark the correct answer with *.`);
    else
      questions.push({
        round,
        prompt: promptLines.join(' '),
        options,
        correct_index: correct,
        time_limit: Math.min(120, Math.max(5, time || 20)),
      });
  });

  return { questions, rounds, errors };
}

/**
 * Starter questions for the Emmy Technology round, from the facts on the website.
 * Rounds 1 (the CEO's presentation) and 2 (the event) are written once the talk and
 * the event are confirmed.
 */
export const EMMYTECH_ROUND_QUESTIONS: Omit<QuestionDraft, 'round'>[] = [
  { prompt: 'Finish the Emmy Technology tagline: “Empowering lives through…”', options: ['Technology', 'Innovation', 'Solar power', 'Education'], correct_index: 0, time_limit: 20 },
  { prompt: 'Where is the Emmy Technology shop at the University of Ibadan?', options: ['Nnamdi Azikiwe Hall Mini Market (Black Market)', 'Faculty of Science car park', 'Tedder Hall', 'The UI main gate'], correct_index: 0, time_limit: 20 },
  { prompt: 'Which of these does Emmy Technology NOT do?', options: ['Laptop repairs', 'Solar and inverter installation', 'Car repairs', 'Phone sales'], correct_index: 2, time_limit: 15 },
  { prompt: 'Emmy Technology’s second branch is on Poly Road in which part of Ibadan?', options: ['Sango', 'Challenge', 'Iwo Road', 'Mokola'], correct_index: 0, time_limit: 15 },
  { prompt: 'Which days are Emmy Technology shops open?', options: ['Monday to Friday', 'Monday to Saturday', 'Weekends only', 'Every day'], correct_index: 1, time_limit: 15 },
];
