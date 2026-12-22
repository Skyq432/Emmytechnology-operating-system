import type { QuestionDraft, RankedRow, RtrPhase } from './logic';

export type { QuestionDraft, RankedRow, RtrPhase };

export interface PlayerLite {
  id: string;
  name: string;
  avatar_url: string | null;
}

export interface StaffChoice extends PlayerLite {
  taken: boolean;
}

export interface SpeakerScore {
  right: number;
  total: number;
  percent: number;
  title: string;
  line: string;
}

/** One poll of the game, cut down to what that screen may see. */
export interface RtrView {
  role: 'host' | 'staff' | 'speaker' | 'guest';
  pin: string;
  title: string;
  speaker_name: string;
  phase: RtrPhase;
  /** 0-based question in play (-1 in the lobby). */
  q_index: number;
  q_count: number;
  seconds: number;
  picks_allowed: number;
  q_started_at: string | null;
  q_ends_at: string | null;
  server_now: string;
  player_count: number;
  answered_count: number;
  question: { prompt: string; options: string[] | null } | null;
  correct: number | null;
  option_counts: number[] | null;
  /** The speaker's picks that came true this question. Never the ones that didn't. */
  calls_true: PlayerLite[] | null;
  picks_locked: boolean;
  leaderboard: RankedRow[] | null;
  speaker: SpeakerScore | null;
  players: PlayerLite[] | null;
  me: {
    id: string;
    name: string;
    avatar_url: string | null;
    score: number;
    rank: number;
    /** The choice this phone made for the question in play. */
    answered: number | null;
    last: { correct: boolean; points: number; answered: boolean } | null;
  } | null;
  /** The speaker's own locked picks for this question (speaker phone only). */
  speaker_picks: string[] | null;
}

export interface HostGameSummary {
  id: string;
  pin: string;
  title: string;
  speaker_name: string;
  phase: RtrPhase;
  created_at: string;
  question_count: number;
}

export interface HostGameDetail {
  id: string;
  pin: string;
  title: string;
  speaker_name: string;
  speaker_token: string;
  picks_per_question: number;
  seconds_per_question: number;
  phase: RtrPhase;
  questions: QuestionDraft[];
}
