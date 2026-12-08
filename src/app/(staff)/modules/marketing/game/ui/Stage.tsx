'use client';

import { useMemo, useState } from 'react';
import { Check, EyeOff, Gift, Layers, Trophy, Users } from 'lucide-react';
import { msUntil } from '@/lib/game/clock';
import { FIRST_LEAD_SECONDS, OPTION_LETTERS, SHOUT_ENDS_AT_MS, placeName, type QuizState } from '@/lib/game/types';
import { Backdrop, Emblem, Wordmark } from './Brand';
import { HowToPlay, ShoutIntro } from './Intro';

const LOGO = '/images/emmy-logo-on-dark.png';
const roundTone = (roundNo: number) => (roundNo - 1) % 4;

/** The big-screen frame: brand-blue backdrop, brand bar on top. */
export function StageFrame({ state, children, footer, badge }: { state: QuizState; children: React.ReactNode; footer?: React.ReactNode; badge?: React.ReactNode }) {
  return (
    <main className="qz-screen qz-sky">
      <Backdrop />
      <header className="qz-screen-top">
        <div className="qz-screen-brand">
          <img className="qz-logo" src={LOGO} alt="Emmy Technology" />
          <span className="qz-divider" />
          <Wordmark size="sm" />
        </div>
        <div className="qz-screen-meta">
          {badge}
          {state.partner && <span className="qz-pill qz-pill--glass">with {state.partner}</span>}
          <span className="qz-pill qz-pill--glass qz-mono">PIN {state.pin}</span>
        </div>
      </header>
      {children}
      {footer ?? <span />}
    </main>
  );
}

export function TimerRing({ msLeft, total }: { msLeft: number; total: number }) {
  const r = 44;
  const c = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, msLeft / total));
  return (
    <div className="qz-ring" aria-label={`${Math.ceil(msLeft / 1000)} seconds left`}>
      <svg viewBox="0 0 100 100">
        <circle cx="50" cy="50" r={r} fill="#fff" stroke="#e2e8f0" strokeWidth="8" />
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          stroke={frac < 0.25 ? '#dc2626' : '#032489'}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - frac)}
          style={{ transition: 'stroke-dashoffset 0.1s linear' }}
        />
      </svg>
      <b>{Math.max(0, Math.ceil(msLeft / 1000))}</b>
    </div>
  );
}

function PrizeRow({ prizes }: { prizes: string[] }) {
  const shown = (prizes ?? []).map((p, i) => ({ p: p?.trim(), place: i + 1 })).filter((x) => x.p);
  if (!shown.length) return null;
  return (
    <div className="qz-prizes-row">
      {shown.map((x) => (
        <span key={x.place} className={`qz-prize-pill qz-tone-${x.place === 1 ? 1 : x.place === 2 ? 0 : 3}`}>
          <span className="qz-iconchip">{placeName(x.place)}</span>
          {x.p}
        </span>
      ))}
      <span className="qz-prize-pill qz-tone-2">
        <span className="qz-iconchip">
          <Gift size={18} />
        </span>
        Everyone else: a mystery prize
      </span>
    </div>
  );
}

/** Lobby: how to join, the PIN, the QR code, how to play and who has joined. */
export function LobbyStage({
  state,
  joinHost,
  qr,
  players,
  count,
  onHide,
}: {
  state: QuizState;
  joinHost: string;
  qr: string | null;
  players: { id: string; name: string }[];
  count: number;
  onHide?: (playerId: string) => void;
}) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  return (
    <section className="qz-screen-main">
      <div className="qz-lobby">
        <div>
          <Wordmark size="xl" />
          <p className="qz-join-label">Join on your phone at</p>
          <p className="qz-join-url">
            {joinHost}
            <span>/play</span>
          </p>
          <div className="qz-joinrow">
            <div className="qz-pincard">
              <small>Game PIN</small>
              <span className="qz-pin-digits">{state.pin}</span>
            </div>
            <div className="qz-qr">
              {qr && <img src={qr} alt={`QR code to join game ${state.pin}`} />}
              <p className="qz-qr-caption">Scan to join</p>
            </div>
          </div>
        </div>
        <HowToPlay state={state} variant="screen" />
      </div>
      <PrizeRow prizes={state.prizes} />
      <div className="qz-lobby-foot">
        <div className="qz-lobby-count">
          <b>{count.toLocaleString()}</b>
          <span>{count === 1 ? 'player has joined' : 'players have joined'}</span>
        </div>
        <div className="qz-names">
          {players.map((p) =>
            onHide ? (
              <button
                key={p.id}
                className={`qz-name${confirmId === p.id ? ' qz-name--confirm' : ''}`}
                title="Click to hide this name"
                onClick={() => (confirmId === p.id ? (setConfirmId(null), onHide(p.id)) : setConfirmId(p.id))}
                onBlur={() => setConfirmId((c) => (c === p.id ? null : c))}
              >
                {confirmId === p.id ? (
                  <>
                    <EyeOff size={14} /> Hide “{p.name}”?
                  </>
                ) : (
                  p.name
                )}
              </button>
            ) : (
              <span key={p.id} className="qz-name" style={{ display: 'inline-flex', alignItems: 'center' }}>
                {p.name}
              </span>
            ),
          )}
        </div>
      </div>
    </section>
  );
}

/** Before a question opens: the shout (first question), the round card, or the prompt with a countdown. */
export function ReadyStage({ state, now }: { state: QuizState; now: number }) {
  const q = state.question!;
  const toStart = msUntil(state.started_at, now);
  if (state.index === 0 && toStart > SHOUT_ENDS_AT_MS) {
    return <ShoutIntro big elapsedMs={FIRST_LEAD_SECONDS * 1000 - toStart} />;
  }
  const secs = Math.ceil(toStart / 1000);
  const named = state.rounds?.length > 0;
  return (
    <section className="qz-screen-main">
      <div className="qz-ready">
        {q.new_round && named ? (
          <div className={`qz-roundcard qz-tone-${roundTone(q.round_no)}`}>
            <div className="qz-roundcard-kicker">
              <span className="qz-chip qz-chip--lg">
                Round {q.round_no} of {q.round_count}
              </span>
              <Emblem icon={Layers} tone={roundTone(q.round_no) as 0 | 1 | 2 | 3} size={72} />
            </div>
            <h2>{state.rounds[q.round]}</h2>
            <p>
              {q.round_total} {q.round_total === 1 ? 'question' : 'questions'} · scores carry over
            </p>
          </div>
        ) : (
          <>
            <span className="qz-pill qz-pill--glass" style={{ fontSize: 'clamp(14px, 1.2vw, 20px)', height: 'auto', padding: '8px 16px' }}>
              {named ? `Round ${q.round_no} · Question ${q.round_pos} of ${q.round_total}` : `Question ${state.index + 1} of ${state.total}`}
            </span>
            <p className="qz-ready-prompt">{q.prompt}</p>
          </>
        )}
        <div className="qz-countdown">
          <span key={secs}>{secs}</span>
        </div>
      </div>
    </section>
  );
}

function QuestionHead({ state, right }: { state: QuizState; right: React.ReactNode }) {
  const q = state.question!;
  const named = state.rounds?.length > 0;
  return (
    <div className="qz-q-head">
      <div className="qz-row">
        {named && (
          <span className={`qz-chip qz-chip--lg qz-tone-${roundTone(q.round_no)}`} style={{ background: '#fff' }}>
            Round {q.round_no} · {state.rounds[q.round]}
          </span>
        )}
        <span className="qz-pill qz-pill--glass" style={{ height: 34, fontSize: 15 }}>
          {named ? `Question ${q.round_pos} of ${q.round_total}` : `Question ${state.index + 1} of ${state.total}`}
        </span>
      </div>
      {right}
    </div>
  );
}

/** A question is open: prompt, the four answers and (for the host) how many have answered. */
export function QuestionStage({ state, now, answered, players }: { state: QuizState; now: number; answered?: number; players?: number }) {
  const q = state.question!;
  const toEnd = msUntil(state.ends_at, now);
  return (
    <section className="qz-screen-main">
      <QuestionHead state={state} right={<TimerRing msLeft={toEnd} total={q.time_limit * 1000} />} />
      <p className="qz-q-big">{q.prompt}</p>
      <div className="qz-tiles">
        {q.options.map((option, i) => (
          <div key={i} className={`qz-tile qz-tone-${i}`}>
            <span className="qz-iconchip">{OPTION_LETTERS[i]}</span>
            <span className="qz-tile-text">{option}</span>
          </div>
        ))}
      </div>
      {answered !== undefined && players !== undefined && (
        <div className="qz-progress-row">
          <div className="qz-answered">
            <b>{answered.toLocaleString()}</b>
            <span>of {players.toLocaleString()} answered</span>
          </div>
          <div className="qz-bar">
            <i style={{ width: `${players ? Math.min(100, (answered / players) * 100) : 0}%` }} />
          </div>
        </div>
      )}
    </section>
  );
}

export function RevealStage({ state }: { state: QuizState }) {
  const q = state.question!;
  const counts = q.counts ?? q.options.map(() => 0);
  const max = Math.max(1, ...counts);
  const correctCount = counts[q.correct_index ?? 0] ?? 0;
  const answered = q.answered ?? 0;
  return (
    <section className="qz-screen-main">
      <QuestionHead
        state={state}
        right={
          <span className="qz-chip qz-chip--lg qz-tone-2" style={{ background: '#fff' }}>
            <Check size={18} strokeWidth={3} /> {correctCount.toLocaleString()} of {answered.toLocaleString()} got it right
          </span>
        }
      />
      <p className="qz-q-big" style={{ fontSize: 'clamp(22px, 2.5vw, 50px)' }}>
        {q.prompt}
      </p>
      <div className="qz-tiles">
        {q.options.map((option, i) => {
          const right = i === q.correct_index;
          return (
            <div key={i} className={`qz-tile qz-tone-${i} ${right ? 'qz-tile--right' : 'qz-tile--dim'}`}>
              <div className="qz-tile-bar" style={{ width: `${(counts[i] / max) * 100}%` }} />
              <span className="qz-iconchip">{right ? <Check size={24} strokeWidth={3} /> : OPTION_LETTERS[i]}</span>
              <span className="qz-tile-text">{option}</span>
              <span className="qz-tile-count">
                <Users size={20} /> {counts[i].toLocaleString()}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function Board({ state, limit = 10, rail = false }: { state: QuizState; limit?: number; rail?: boolean }) {
  const rows = state.leaderboard.slice(0, limit);
  return (
    <div className={`qz-board${rail ? ' qz-board--rail' : ''}`}>
      {rows.length === 0 && <p style={{ textAlign: 'center', opacity: 0.85 }}>Scores appear after the first question.</p>}
      {rows.map((row, i) => (
        <div key={row.rank} className="qz-board-row" style={{ animationDelay: `${i * 50}ms` }}>
          <span className="qz-board-rank">{row.rank}</span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{row.name}</span>
          <span className="qz-board-score">{row.score.toLocaleString()}</span>
        </div>
      ))}
    </div>
  );
}

export function BoardStage({ state }: { state: QuizState }) {
  const q = state.question;
  const named = state.rounds?.length > 0;
  return (
    <section className="qz-screen-main">
      <h2 className="qz-board-title">
        Leaderboard
        <small>{q ? (named ? `after round ${q.round_no}, question ${q.round_pos}` : `after question ${state.index + 1}`) : ''}</small>
      </h2>
      <Board state={state} />
    </section>
  );
}

/** The TV's leaderboard rail, shown beside the question all game long. */
export function LeaderRail({ state }: { state: QuizState }) {
  return (
    <aside className="qz-rail">
      <h3>
        <Trophy size={20} /> Top players
      </h3>
      <Board state={state} limit={8} rail />
    </aside>
  );
}

/* Calm, on-brand confetti: thin gold, white and light-blue strips. */
const CONFETTI_COLORS = ['#ffb100', '#ffffff', '#93c5fd', '#ffc640'];

const initials = (name: string) =>
  name
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

export function PodiumStage({ state }: { state: QuizState }) {
  const [first, second, third] = state.leaderboard;
  const rest = state.leaderboard.slice(3, 10);
  const confetti = useMemo(
    () =>
      Array.from({ length: 34 }, (_, i) => ({
        left: `${(i * 37 + 3) % 100}%`,
        delay: `${(i % 11) * 0.45}s`,
        duration: `${6 + (i % 4)}s`,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        tilt: `${(i * 47) % 180}deg`,
      })),
    [],
  );
  const col = (row: (typeof state.leaderboard)[number] | undefined, place: 1 | 2 | 3) => {
    const prize = state.prizes?.[place - 1]?.trim();
    return (
      <div className={`qz-podium-col qz-podium-col--${place}`}>
        <div className="qz-podium-card">
          <span className="qz-podium-medal">
            {place === 1 ? <Trophy size={16} strokeWidth={2.4} /> : null}
            {placeName(place)} place
          </span>
          <span className="qz-podium-avatar" aria-hidden>
            {row ? initials(row.name) : '–'}
          </span>
          <div className="qz-podium-name">{row?.name ?? 'Nobody yet'}</div>
          <div className="qz-podium-score">{row ? `${row.score.toLocaleString()} pts` : '—'}</div>
          {prize && (
            <div className="qz-podium-prize">
              <Gift size={16} /> {prize}
            </div>
          )}
        </div>
        <div className="qz-podium-step" aria-hidden />
      </div>
    );
  };
  return (
    <section className="qz-screen-main qz-podium-stage">
      <div className="qz-confetti" aria-hidden>
        {confetti.map((c, i) => (
          <i key={i} style={{ left: c.left, animationDelay: c.delay, animationDuration: c.duration, background: c.color, rotate: c.tilt }} />
        ))}
      </div>
      <header className="qz-podium-head">
        <span className="qz-podium-kicker">Final results{state.player_count ? ` · ${state.player_count} players` : ''}</span>
        <h2 className="qz-board-title">The winners</h2>
      </header>
      <div className="qz-podium">
        {col(second, 2)}
        {col(first, 1)}
        {col(third, 3)}
      </div>
      {rest.length > 0 && (
        <div className="qz-podium-rest">
          <h3 className="qz-podium-rest-title">Leaderboard</h3>
          <ol className="qz-podium-rest-list">
            {rest.map((row, i) => (
              <li key={row.rank} className="qz-podium-rest-row" style={{ animationDelay: `${2 + i * 0.06}s` }}>
                <span className="qz-podium-rest-rank">{row.rank}</span>
                <span className="qz-podium-rest-name">{row.name}</span>
                <span className="qz-podium-rest-score">{row.score.toLocaleString()}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      <p className="qz-podium-callout">
        <span className="qz-podium-callout-icon">
          <Gift size={20} />
        </span>
        Check your phone and message us on WhatsApp now to secure your prize.
      </p>
    </section>
  );
}
