'use client';

/* eslint-disable react-hooks/set-state-in-effect --
   LiveBoard notes who moved up or down when new standings arrive, then clears the tags. */

import { useEffect, useMemo, useRef, useState } from 'react';
import { EyeOff, Gift, Layers, Pause, Trophy } from 'lucide-react';
import { msUntil } from '@/lib/game/clock';
import { FIRST_BREAK_SECONDS, SHOUT_ENDS_AT_MS, placeName, type LeaderRow, type QuizState } from '@/lib/game/types';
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

/** Between rounds: the shout (before round 1), then "Are you ready for Round N?" with a countdown and the standings so far. */
export function BreakStage({ state, now }: { state: QuizState; now: number }) {
  const round = state.round!;
  const toStart = msUntil(state.ends_at, now);
  if (round.no === 1 && !state.paused && toStart > SHOUT_ENDS_AT_MS) {
    return <ShoutIntro big elapsedMs={FIRST_BREAK_SECONDS * 1000 - toStart} />;
  }
  const secs = Math.max(0, Math.ceil(toStart / 1000));
  const named = state.rounds?.length > 0 && round.name;
  const card = (
    <div className="qz-ready">
      {state.prev_round && <span className="qz-pill qz-pill--glass qz-break-done">Round {state.prev_round.no} done</span>}
      <div className={`qz-roundcard qz-tone-${roundTone(round.no)}`}>
        <div className="qz-roundcard-kicker">
          <span className="qz-chip qz-chip--lg">
            Round {round.no} of {round.count}
          </span>
          <Emblem icon={Layers} tone={roundTone(round.no) as 0 | 1 | 2 | 3} size={72} />
        </div>
        <h2>{round.no === 1 ? (named ? round.name : 'Get ready!') : `Are you ready for Round ${round.no}?`}</h2>
        <p>
          {round.no > 1 && named ? `${round.name} · ` : ''}
          {round.size} {round.size === 1 ? 'question' : 'questions'} · {round.seconds} seconds · scores carry over
        </p>
      </div>
      {state.paused ? (
        <span className="qz-pill qz-pill--glass qz-break-paused">
          <Pause size={20} /> Paused
        </span>
      ) : (
        <div className="qz-countdown">
          <span key={secs}>{secs}</span>
        </div>
      )}
    </div>
  );
  if (!state.prev_round) return <section className="qz-screen-main">{card}</section>;
  return (
    <section className="qz-screen-main qz-screen-main--split">
      <div className="qz-screen-col" style={{ justifyContent: 'center' }}>
        {card}
      </div>
      <aside className="qz-rail">
        <h3>
          <Trophy size={20} /> After round {state.prev_round.no}
        </h3>
        <LiveBoard rows={state.leaderboard} limit={8} compact />
      </aside>
    </section>
  );
}

/** A round in play: the TV never shows the questions, only the clock, who has finished and the live leaderboard. */
export function RoundStage({ state, now }: { state: QuizState; now: number }) {
  const round = state.round!;
  const toEnd = msUntil(state.ends_at, now);
  const named = state.rounds?.length > 0 && round.name;
  const players = state.player_count;
  const finished = Math.min(state.finished ?? 0, players);
  return (
    <section className="qz-screen-main qz-round-stage">
      <div className="qz-q-head">
        <div className="qz-row">
          <span className={`qz-chip qz-chip--lg qz-tone-${roundTone(round.no)}`} style={{ background: '#fff' }}>
            Round {round.no} of {round.count}
            {named ? ` · ${round.name}` : ''}
          </span>
          <span className="qz-pill qz-pill--glass" style={{ height: 34, fontSize: 15 }}>
            {round.size} {round.size === 1 ? 'question' : 'questions'} · answer on your phone
          </span>
        </div>
        <TimerRing msLeft={toEnd} total={round.seconds * 1000} />
      </div>
      <h2 className="qz-board-title">
        Live leaderboard
        <small>moves as people answer</small>
      </h2>
      <LiveBoard rows={state.leaderboard} limit={10} />
      <div className="qz-progress-row">
        <div className="qz-answered">
          <b>{finished.toLocaleString()}</b>
          <span>of {players.toLocaleString()} finished the round</span>
        </div>
        <div className="qz-bar">
          <i style={{ width: `${players ? Math.min(100, (finished / players) * 100) : 0}%` }} />
        </div>
      </div>
    </section>
  );
}

/**
 * The leaderboard as a stack of rows that slide to their new place when the order changes.
 * Rows are kept in a fixed DOM order (by name) and moved with transforms, so every move animates.
 */
export function LiveBoard({ rows, limit = 10, compact = false }: { rows: LeaderRow[]; limit?: number; compact?: boolean }) {
  const shown = rows.slice(0, limit);
  const prev = useRef<Map<string, number> | null>(null);
  const [moves, setMoves] = useState<Record<string, number | 'new'>>({});
  const sig = shown.map((r) => `${r.name}:${r.rank}:${r.score}`).join('|');

  useEffect(() => {
    const before = prev.current;
    prev.current = new Map(shown.map((r) => [r.name, r.rank]));
    if (!before) return;
    const next: Record<string, number | 'new'> = {};
    for (const r of shown) {
      const was = before.get(r.name);
      if (was === undefined) next[r.name] = 'new';
      else if (was !== r.rank) next[r.name] = was - r.rank;
    }
    if (!Object.keys(next).length) return;
    setMoves(next);
    const t = window.setTimeout(() => setMoves({}), 2600);
    return () => window.clearTimeout(t);
    // shown is derived from sig
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  if (!shown.length) {
    return <p style={{ textAlign: 'center', opacity: 0.85, fontWeight: 600 }}>Scores appear as soon as people answer.</p>;
  }
  const ordered = [...shown].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className={`qz-live${compact ? ' qz-live--compact' : ''}`} style={{ ['--rows' as string]: shown.length }}>
      {ordered.map((row) => {
        const move = moves[row.name];
        return (
          <div
            key={row.name}
            className={`qz-live-row${row.rank <= 3 ? ` qz-live-row--top${row.rank}` : ''}${typeof move === 'number' && move > 0 ? ' qz-live-row--up' : ''}`}
            style={{ transform: `translateY(calc(${row.rank - 1} * var(--row-step)))` }}
          >
            <span className="qz-board-rank">{row.rank}</span>
            <span className="qz-live-name">{row.name}</span>
            {move !== undefined && (
              <span className={`qz-live-move${move === 'new' ? ' qz-live-move--new' : typeof move === 'number' && move < 0 ? ' qz-live-move--down' : ''}`}>
                {move === 'new' ? 'NEW' : move > 0 ? `▲ ${move}` : `▼ ${-move}`}
              </span>
            )}
            {move === undefined && <span aria-hidden="true" />}
            <span className="qz-board-score">{row.score.toLocaleString()}</span>
          </div>
        );
      })}
    </div>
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
