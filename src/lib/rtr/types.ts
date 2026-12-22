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
  q_count: number;
  race_seconds: number;
  /** How many names the speaker picks = the top N they are guessing. */
  picks_allowed: number;
  race_started_at: string | null;
  race_ends_at: string | null;
  server_now: string;
  player_count: number;
  /** Answers given so far in the race, by everyone. */
  answers_total: number;
  leaderboard: RankedRow[] | null;
  /** The speaker's picks that came true (finale only). Never the ones that didn't. */
  calls_true: PlayerLite[] | null;
  picks_locked: boolean;
  speaker: SpeakerScore | null;
  players: PlayerLite[] | null;
  me: {
    id: string;
    name: string;
    avatar_url: string | null;
    score: number;
    rank: number;
    answered: number;
    correct: number;
    /** The question this phone should show now (in order), while the race runs. */
    next: { index: number; prompt: string; options: string[] } | null;
  } | null;
  /** The speaker's own picks with their place right now (speaker phone only). */
  speaker_picks: (PlayerLite & { rank: number | null })[] | null;
}

export interface AnswerResult {
  correct: boolean;
  correct_index: number;
  points: number;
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
  picks: number;
  race_seconds: number;
  phase: RtrPhase;
  questions: QuestionDraft[];
}
