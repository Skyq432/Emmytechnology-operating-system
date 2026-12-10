export type QuizPhase = 'lobby' | 'break' | 'round' | 'finished';

/** A question as the phones get it once its round starts (never the answer). */
export interface RoundQuestion {
  /** Position in the game: send it back with the answer. */
  index: number;
  prompt: string;
  options: string[];
}

/** The round being played (phase 'round') or coming up next (phase 'break'). */
export interface RoundPublic {
  /** Index into QuizState.rounds. */
  index: number;
  /** Round number counting only rounds that have questions (1-based), and how many such rounds. */
  no: number;
  count: number;
  name: string;
  size: number;
  seconds: number;
  /** Only once the round has started. */
  questions: RoundQuestion[] | null;
}

export interface LeaderRow {
  rank: number;
  name: string;
  score: number;
}

export interface QuizState {
  v: number;
  pin: string;
  title: string;
  partner: string | null;
  rounds: string[];
  /** Questions in each round; 0 means the round is skipped. */
  round_sizes: number[];
  /** Seconds on each round's clock. */
  round_seconds: number[];
  /** 1st, 2nd and 3rd place prizes ('' when not decided). */
  prizes: string[];
  phase: QuizPhase;
  /** The host is holding the break. */
  paused: boolean;
  total: number;
  started_at: string | null;
  ends_at: string | null;
  round: RoundPublic | null;
  /** The round just played (during a break and at the end). */
  prev_round: { index: number; no: number; name: string } | null;
  leaderboard: LeaderRow[];
  /** Players who have answered every question of the round in play. */
  finished: number;
  player_count: number;
  server_now?: string;
}

/** What the server says about one answer: the phone shows it in green and red at once. */
export interface AnswerResult {
  index: number;
  choice: number;
  correct: boolean;
  correct_index: number;
  points: number;
}

export interface SubmitResult {
  accepted: boolean;
  reason?: 'already_answered' | 'closed' | 'time_up' | 'out_of_order';
  choice?: number;
  correct?: boolean;
  correct_index?: number;
  points?: number;
  score?: number;
  /** For out_of_order: how many of the round's questions the server has from this player. */
  next?: number;
  round_done?: boolean;
}

export interface PlayerResult {
  name: string;
  score: number;
  rank: number | null;
  correct_count: number;
  player_count: number;
  phase: QuizPhase;
  /** The round in play (to pick up after a reload), the one just played (break) or the last one (end). */
  round: {
    index: number;
    size: number;
    answered: number;
    correct: number;
    points: number;
    answers: AnswerResult[];
  } | null;
  /** Only once the game has finished. */
  claim_code: string | null;
  /** Only for the top 3, once the game has finished. */
  prize: string | null;
  /** Correct answers in a row (current and best), the fastest correct answer, and the points to the next player up. */
  streak: number;
  best_streak: number;
  fastest_ms: number | null;
  behind: number | null;
}

export interface QuestionDraft {
  round: number;
  prompt: string;
  options: string[];
  correct_index: number;
  time_limit: number;
}

export interface HostGameSummary {
  id: string;
  pin: string;
  title: string;
  partner_name: string | null;
  phase: QuizPhase;
  current_index: number;
  created_at: string;
  finished_at: string | null;
  question_count: number;
  player_count: number;
  opt_in_count: number;
  messaged_count: number;
  stand_count: number;
  shop_count: number;
  sales_total: number;
}

/** The CEO's decisions, editable at any time. */
export interface GameSettings {
  prizes: string[];
  mystery_prize: string | null;
  mystery_count: number | null;
  discount_stand: string | null;
  discount_shop: string | null;
  claim_days: number;
}

export interface HostGameDetail {
  id: string;
  pin: string;
  title: string;
  partner_name: string | null;
  max_players: number;
  phase: QuizPhase;
  locked: boolean;
  rounds: string[];
  /** Seconds per round, in round order. */
  round_seconds: number[];
  settings: GameSettings;
  questions: QuestionDraft[];
}

export interface HostLive {
  state: QuizState;
  player_count: number;
  finished: number;
  recent_players: { id: string; name: string }[];
}

export interface ExportRow {
  rank: number;
  name: string;
  phone: string;
  phone_normalized: string;
  email: string | null;
  marketing_consent: boolean;
  score: number;
  correct_answers: number;
  joined_at: string;
  claim_code: string;
  messaged_at: string | null;
  prize_given: string | null;
  redeemed_where: 'stand' | 'shop' | null;
  redeemed_at: string | null;
  sale_amount: number | null;
}

export interface OverviewQuestion {
  index: number;
  round: number;
  prompt: string;
  options: string[];
  correct_index: number;
  played: boolean;
  answered: number;
  correct: number;
  avg_ms: number | null;
  counts: number[];
}

export interface HostOverview {
  game: {
    id: string;
    pin: string;
    title: string;
    partner: string | null;
    phase: QuizPhase;
    current_index: number;
    created_at: string;
    finished_at: string | null;
    rounds: string[];
    prizes: string[];
    mystery_prize: string | null;
    mystery_count: number | null;
    discount_stand: string | null;
    discount_shop: string | null;
    claim_days: number;
  };
  players: number;
  opt_in: number;
  joins: { t: string; n: number }[];
  questions: OverviewQuestion[];
  leaderboard: (LeaderRow & { correct: number })[];
  fastest: { name: string; ms: number; index: number } | null;
  claims: { messaged: number; prize_given: number; stand: number; shop: number; sales_total: number };
}

export type ClaimAward = 'not_finished' | 'top3' | 'not_messaged' | 'mystery_unset' | 'mystery' | 'discount';

export interface ClaimInfo {
  player_id: string;
  name: string;
  phone: string;
  phone_normalized: string;
  claim_code: string;
  score: number;
  rank: number;
  marketing_consent: boolean;
  game: {
    id: string;
    title: string;
    pin: string;
    partner: string | null;
    phase: QuizPhase;
    finished_at: string | null;
    player_count: number;
    mystery_prize: string | null;
    mystery_count: number | null;
    discount_stand: string | null;
    discount_shop: string | null;
    claim_days: number;
  };
  prize: string | null;
  award: ClaimAward;
  message_order: number | null;
  messaged_at: string | null;
  prize_given: string | null;
  redeemed_at: string | null;
  redeemed_where: 'stand' | 'shop' | null;
  sale_amount: number | null;
  expires_at: string | null;
  expired: boolean;
}

export const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

export const DEFAULT_ROUNDS = ["The CEO's presentation", 'The event', 'Emmy Technology'];

/** The WhatsApp chat a player opens to claim their prize, with the message already typed. */
export function claimWhatsAppUrl(whatsappBase: string, opts: { name: string; code: string; rank: number | null; prize: string | null }) {
  // "Tunde A." -> "Tunde A" so the message does not read "I'm Tunde A.. I won".
  const first = opts.name.trim().replace(/[.\s]+$/, '');
  const text =
    opts.rank !== null && opts.rank <= 3
      ? `Hi Emmytech! I'm ${first}. I came #${opts.rank} in EmmyTechooooo!${opts.prize ? ` I won ${opts.prize}.` : ''} My code is ${opts.code}. I'd like to claim my prize.`
      : `Hi Emmytech! I'm ${first}. I won a mystery prize in EmmyTechooooo! My code is ${opts.code}. I'd like to claim it.`;
  return `${whatsappBase}?text=${encodeURIComponent(text)}`;
}

export const placeName = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);

/** Round 1 opens with a 12 s break: the EmmyTechooooo! shout, then the round card. */
export const FIRST_BREAK_SECONDS = 12;
/** "Are you ready for Round 2?" */
export const BREAK_SECONDS = 10;
export const DEFAULT_ROUND_SECONDS = 45;
/** How long an answer stays in green and red before the next question. Same as the server. */
export const FEEDBACK_MS = 1200;
/** The shout plays while more than this is left of the first break. */
export const SHOUT_ENDS_AT_MS = 6500;
export const SHOUT_MS = FIRST_BREAK_SECONDS * 1000 - SHOUT_ENDS_AT_MS;

/** Rounds that have questions, numbered 1.. in play order. */
export function playedRounds(state: Pick<QuizState, 'rounds' | 'round_sizes'>) {
  return (state.rounds ?? [])
    .map((name, i) => ({ name, index: i, size: state.round_sizes?.[i] ?? 0 }))
    .filter((r) => r.size > 0)
    .map((r, n) => ({ ...r, no: n + 1 }));
}

/* ------------------------- Emmytech OS integration ------------------------- */

export type ReturningKind = 'spinner' | 'customer' | 'lead' | 'game';

export const RETURNING_LABELS: Record<ReturningKind, string> = {
  spinner: 'Spun the wheel',
  customer: 'Bought from us',
  lead: 'Existing lead',
  game: 'Played before',
};

export interface CrmSummary {
  players: number;
  linked: number;
  not_linked: number;
  new_leads: number;
  returning: number;
  spinners: number;
  customers: number;
  existing_leads: number;
  past_players: number;
  sales: number;
  sales_stand: number;
  sales_shop: number;
  sales_total: number;
  crm_linked_at: string | null;
  linked_now?: number;
}

export interface ClaimCrm {
  player_id: string;
  identity_id: string | null;
  lead_id: string | null;
  lead_code: string | null;
  new_lead: boolean | null;
  returning_kinds: ReturningKind[];
  linked_at: string | null;
  sale_order_id: string | null;
  sale_order_code: string | null;
  sale_total: number | null;
  sale_location: string | null;
  event_location_id: string | null;
  event_location_name: string | null;
  event_status: 'open' | 'closed';
  discount_stand_percent: number | null;
  discount_shop_percent: number | null;
}

export interface EventSettings {
  game_id: string;
  event_location_id: string | null;
  event_location_name: string | null;
  event_location_active: boolean | null;
  event_location_created: boolean;
  event_status: 'open' | 'closed';
  event_closed_at: string | null;
  discount_stand_percent: number | null;
  discount_shop_percent: number | null;
  locations: { id: string; name: string; code: string; type: string }[];
}

export interface StandStock {
  location_id: string | null;
  items: {
    inventory_item_id: string;
    name: string;
    sku: string;
    category: string | null;
    serial_tracking: boolean;
    price: number;
    available: number;
    units: { id: string; serial: string | null; condition: string | null }[] | null;
  }[];
}

export interface StoreStockRow {
  inventory_item_id: string;
  name: string;
  sku: string;
  serial_tracking: boolean;
  price: number | null;
  location_id: string;
  location_name: string;
  available: number;
  units: { id: string; serial: string | null }[] | null;
}

export interface EventStockSummary {
  event_status: 'open' | 'closed';
  event_closed_at: string | null;
  event_location_id: string | null;
  event_location_name: string | null;
  lines: { inventory_item_id: string; name: string; serial_tracking: boolean; store_id: string; store: string; sent: number; returned: number }[];
  sold_at_event: { orders: number; total: number; with_code?: number; walk_in?: number };
  moved_now?: number;
  returned_now?: number;
}

/** A game code typed at the stand, looked up before the sale is confirmed. */
export interface EventCodeCheck {
  player_id: string;
  claim_code: string;
  name: string;
  phone: string;
  percent: number | null;
  usable: boolean;
  problem: string | null;
}

/** A sale recorded from the Game room: with a code (discount) or a walk-in at normal price. */
export interface EventSaleResult {
  order_id: string;
  order_code: string;
  total_amount: number;
  subtotal: number;
  discount_amount: number;
  walk_in: boolean;
}

export interface StandSaleResult {
  order_id: string;
  order_code: string;
  total_amount: number;
  subtotal: number;
  discount_amount: number;
  claim: ClaimInfo;
  crm: ClaimCrm;
}
