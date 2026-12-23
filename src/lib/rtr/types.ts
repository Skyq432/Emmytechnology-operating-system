import type { QuestionDraft, RankedRow, RtrPhase } from './logic';

export type { QuestionDraft, RankedRow, RtrPhase };

/** Names only: no photos anywhere in this game. */
export interface PlayerLite {
  id: string;
  name: string;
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

/** The question on screen now. */
export interface LiveQuestion {
  index: number;
  round: 1 | 2;
  round_title: string;
  /** 1-based number inside its round. */
  number: number;
  round_size: number;
  prompt: string;
  options: string[];
  /** When the answers open and close (the question shows alone before that). */
  opens_at: string | null;
  closes_at: string | null;
}

/** What the room sees after a question. */
export interface RevealInfo {
  correct_index: number;
  counts: number[];
  /** Fastest right answers, up to 3. */
  fastest: { id: string; name: string; seconds: number }[];
  /** Care rule: only a call that came true is ever shown to the room. */
  speaker_hit: { name: string; place: number } | null;
}

/** One poll of the game, cut down to what that screen may see. */
export interface RtrView {
  role: 'host' | 'staff' | 'speaker' | 'guest';
  pin: string;
  title: string;
  speaker_name: string;
  phase: RtrPhase;
  q_count: number;
  question_seconds: number;
  round_titles: [string, string];
  /** Questions in each round. */
  round_sizes: [number, number];
  /** The speaker's call counts when their person is in this many of the fastest. */
  hit_places: number;
  question: LiveQuestion | null;
  reveal: RevealInfo | null;
  reveal_until: string | null;
  server_now: string;
  player_count: number;
  /** Answers to the question on screen so far. */
  answered_now: number;
  leaderboard: RankedRow[] | null;
  /** Calls that came true, with how many times (break and finale). Never the misses. */
  calls_true: { id: string; name: string; times: number }[] | null;
  speaker: SpeakerScore | null;
  players: PlayerLite[] | null;
  me: {
    id: string;
    name: string;
    score: number;
    rank: number;
    answered: number;
    correct: number;
    /** This phone's answer to the question on screen: right/wrong only once it closes. */
    answer: { choice: number; correct: boolean | null; points: number | null } | null;
  } | null;
  /** Speaker phone only. */
  speaker_me: {
    /** Their pick for the question on screen. */
    pick: PlayerLite | null;
    /** After the question: where their pick finished among the right answers (null = wrong or no answer). */
    place: number | null;
    /** The call came true (place within hit_places). */
    hit: boolean;
    /** The question has closed and they had picked. */
    closed: boolean;
    hits: number;
    picked: number;
  } | null;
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
  question_seconds: number;
  round_titles: [string, string];
  phase: RtrPhase;
  questions: QuestionDraft[];
}
