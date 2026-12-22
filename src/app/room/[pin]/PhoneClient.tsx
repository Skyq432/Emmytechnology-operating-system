'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Eye, Hourglass, Loader2, Lock, PartyPopper, Sparkles, ThumbsUp, Trophy } from 'lucide-react';
import type { RtrView, StaffChoice } from '@/lib/rtr/types';
import { Backdrop, Brand, Confetti, Face, Shape, ServerClock, TimerRing, api, ordinal, useNow, usePolledView } from '../ui';

const PLAY = '/api/rtr/play';

export default function PhoneClient({ pin, speakerToken }: { pin: string; speakerToken: string | null }) {
  const clock = useMemo(() => new ServerClock(), []);
  const storeKey = `rtr:${pin}`;
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  // localStorage only exists in the browser, so it is read after the first render.
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(storeKey);
    } catch {}
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one read of browser storage after mount
    setToken(saved);
    setReady(true);
  }, [storeKey]);

  const fetchView = useCallback(async () => {
    const next = await api<RtrView>(PLAY, 'state', { pin, token, speaker: speakerToken }, clock);
    // A phone whose player was removed by the host goes back to the name list.
    if (token && next.role === 'guest') {
      try {
        localStorage.removeItem(storeKey);
      } catch {}
      setToken(null);
    }
    return next;
  }, [pin, token, speakerToken, clock, storeKey]);
  const { view, setView, error } = usePolledView(ready ? fetchView : null);

  const saveToken = (t: string) => {
    try {
      localStorage.setItem(storeKey, t);
    } catch {}
    setToken(t);
  };

  let body: React.ReactNode;
  if (!view) {
    body = error ? <p className="rtr-error">{error}</p> : <Loader2 className="rtr-spin" size={36} aria-label="Loading" />;
  } else if (view.role === 'speaker') {
    body = <SpeakerPhone key={`${view.q_index}-${view.phase}`} view={view} pin={pin} speakerToken={speakerToken!} clock={clock} onView={setView} />;
  } else if (view.role === 'guest') {
    body = <JoinScreen view={view} pin={pin} onJoined={saveToken} />;
  } else {
    body = <StaffPhone key={`${view.q_index}-${view.phase}`} view={view} pin={pin} token={token!} clock={clock} onView={setView} />;
  }

  return (
    <div className="rtr">
      <Backdrop />
      <div className="rtr-shell">
        <header className="rtr-top">
          <Brand sub={view?.role === 'speaker' ? 'Speaker' : 'Read the Room'} />
          {view?.me && (
            <span className="rtr-chip">
              <Face name={view.me.name} src={view.me.avatar_url} size={24} />
              <b>{view.me.score.toLocaleString()}</b>
            </span>
          )}
        </header>
        <main className="rtr-main" aria-live="polite">
          {body}
          {view && error && <p className="rtr-error">{error}</p>}
        </main>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// Join: tap your own name and photo from the OS staff list
// ---------------------------------------------------------------------------------------

function JoinScreen({ view, pin, onJoined }: { view: RtrView; pin: string; onJoined: (token: string) => void }) {
  const [staff, setStaff] = useState<StaffChoice[] | null>(null);
  const [chosen, setChosen] = useState<StaffChoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<StaffChoice[]>(PLAY, 'staff', { pin })
      .then(setStaff)
      .catch((e: Error) => setError(e.message));
  }, [pin]);

  if (view.phase === 'finale') {
    return <p className="rtr-sub">This game has finished. Thank you for playing!</p>;
  }

  if (chosen) {
    return (
      <div className="rtr-card" style={{ display: 'grid', gap: 16, justifyItems: 'center', textAlign: 'center' }}>
        <Face name={chosen.name} src={chosen.avatar_url} size={96} />
        <h2 style={{ fontSize: 24 }}>Are you {chosen.name}?</h2>
        <p>Your name and photo will show on the big screen and on {view.speaker_name}&apos;s phone.</p>
        {error && <p className="rtr-error" style={{ color: '#b91c1c' }}>{error}</p>}
        <button
          className="rtr-btn rtr-btn--gold rtr-btn--block"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              const r = await api<{ token: string }>(PLAY, 'join', { pin, user_id: chosen.id });
              onJoined(r.token);
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          {busy ? <Loader2 className="rtr-spin" size={18} /> : <Check size={18} />} Yes, that&apos;s me
        </button>
        <button className="rtr-btn rtr-btn--sm" style={{ color: 'var(--primary)' }} onClick={() => setChosen(null)} disabled={busy}>
          No, go back
        </button>
      </div>
    );
  }

  return (
    <>
      <div style={{ display: 'grid', gap: 6 }}>
        <p className="rtr-kicker">Game {view.pin}</p>
        <h1 className="rtr-h1">Who are you?</h1>
        <p className="rtr-sub">Tap your name to join {view.speaker_name}&apos;s game.</p>
      </div>
      {error && <p className="rtr-error">{error}</p>}
      {!staff && !error && <Loader2 className="rtr-spin" size={30} aria-label="Loading names" />}
      {staff && (
        <div className="rtr-list">
          {staff.map((s) => (
            <button key={s.id} className="rtr-person" disabled={s.taken} onClick={() => setChosen(s)}>
              <Face name={s.name} src={s.avatar_url} />
              {s.name}
              {s.taken && <small>Already playing</small>}
            </button>
          ))}
          {staff.length === 0 && <p className="rtr-sub">No staff names found in the OS.</p>}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------
// Staff phone: normal Kahoot
// ---------------------------------------------------------------------------------------

function StaffPhone({ view, pin, token, clock, onView }: { view: RtrView; pin: string; token: string; clock: ServerClock; onView: (v: RtrView) => void }) {
  const [sending, setSending] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const timed = view.phase === 'question';
  const now = useNow(clock, timed);
  const me = view.me!;
  const startsAt = view.q_started_at ? Date.parse(view.q_started_at) : 0;
  const endsAt = view.q_ends_at ? Date.parse(view.q_ends_at) : 0;

  const qLabel = `Question ${view.q_index + 1} of ${view.q_count}`;

  switch (view.phase) {
    case 'lobby':
      return (
        <>
          <Face name={me.name} src={me.avatar_url} size={110} />
          <div style={{ display: 'grid', gap: 8 }}>
            <p className="rtr-kicker">You&apos;re in</p>
            <h1 className="rtr-h1">Welcome, {me.name.split(' ')[0]}!</h1>
            <p className="rtr-sub">Look at the big screen. The game starts soon.</p>
          </div>
        </>
      );
    case 'picking':
      return (
        <>
          <div className="rtr-eye">
            <Eye size={56} />
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            <p className="rtr-kicker">{qLabel}</p>
            <h1 className="rtr-h1">{view.speaker_name} is reading the room…</h1>
            <p className="rtr-sub">They are guessing who will get this one right. Get ready!</p>
          </div>
        </>
      );
    case 'question': {
      if (now < startsAt) {
        const n = Math.ceil((startsAt - now) / 1000);
        return (
          <>
            <p className="rtr-kicker">{qLabel}</p>
            <div className="rtr-bignum" key={n}>{Math.max(1, n)}</div>
            <p className="rtr-sub">Get ready…</p>
          </>
        );
      }
      const chosen = me.answered ?? sending;
      if (chosen !== null && chosen !== undefined) {
        return (
          <>
            <div className="rtr-answers" style={{ maxWidth: 220, gridTemplateColumns: '1fr' }}>
              <div className={`rtr-answer rtr-o${chosen}`} style={{ minHeight: 100 }}>
                <Shape i={chosen} />
                {view.question?.options?.[chosen]}
              </div>
            </div>
            <div style={{ display: 'grid', gap: 8 }}>
              <h1 className="rtr-h1">{me.answered !== null ? 'Answer locked in' : 'Sending…'}</h1>
              <p className="rtr-sub">Waiting for everyone else ({view.answered_count} of {view.player_count} answered).</p>
            </div>
          </>
        );
      }
      const left = Math.max(0, (endsAt - now) / 1000);
      return (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, width: '100%', maxWidth: 560, textAlign: 'left' }}>
            <TimerRing left={left} total={view.seconds} size={64} />
            <div>
              <p className="rtr-kicker">{qLabel}</p>
              <p style={{ fontWeight: 800, fontSize: 18 }}>{view.question?.prompt}</p>
            </div>
          </div>
          <div className="rtr-answers">
            {view.question?.options?.map((o, i) => (
              <button
                key={i}
                className={`rtr-answer rtr-o${i}`}
                disabled={left <= 0 || sending !== null}
                onClick={async () => {
                  setSending(i);
                  setError(null);
                  try {
                    onView(await api<RtrView>(PLAY, 'answer', { pin, token, q_index: view.q_index, choice: i }, clock));
                  } catch (e) {
                    setError((e as Error).message);
                    setSending(null);
                  }
                }}
              >
                <Shape i={i} />
                {o}
              </button>
            ))}
          </div>
          {error && <p className="rtr-error">{error}</p>}
        </>
      );
    }
    case 'reveal':
    case 'board': {
      const last = me.last;
      const right = Boolean(last?.correct);
      return (
        <div className="rtr-result">
          <div className={`rtr-result-icon ${right ? 'is-right' : 'is-wrong'}`}>
            {right ? <Check size={56} strokeWidth={3} /> : last?.answered ? <ThumbsUp size={48} /> : <Hourglass size={48} />}
          </div>
          <h1 className="rtr-h1">{right ? 'Correct!' : last?.answered ? 'Not this time' : 'Time ran out'}</h1>
          {right ? <p className="rtr-points">+{last!.points.toLocaleString()}</p> : <p className="rtr-sub">Keep going, the next one is yours.</p>}
          <div className="rtr-stat">
            <div>
              <small>Score</small>
              <b>{me.score.toLocaleString()}</b>
            </div>
            <div>
              <small>Place</small>
              <b>{ordinal(me.rank)}</b>
            </div>
          </div>
        </div>
      );
    }
    case 'podium':
      return (
        <div className="rtr-result">
          {me.rank <= 3 && <Confetti count={60} />}
          <div className="rtr-result-icon is-right" style={{ background: me.rank <= 3 ? 'var(--gold)' : undefined }}>
            <Trophy size={52} color={me.rank <= 3 ? '#1a1300' : '#fff'} />
          </div>
          <p className="rtr-kicker">Final result</p>
          <h1 className="rtr-h1">You finished {ordinal(me.rank)}!</h1>
          <p className="rtr-points">{me.score.toLocaleString()} points</p>
          <p className="rtr-sub">Look at the big screen for the winners.</p>
        </div>
      );
    case 'finale':
      return (
        <div className="rtr-result">
          <div className="rtr-result-icon is-wrong">
            <PartyPopper size={50} color="#ffb100" />
          </div>
          <p className="rtr-kicker">Thank you for playing</p>
          <h1 className="rtr-h1">{view.speaker_name} read the room {view.speaker?.percent ?? 0}%!</h1>
          {view.speaker && <p className="rtr-sub">Title: {view.speaker.title}</p>}
          <p className="rtr-sub">You finished {ordinal(me.rank)} with {me.score.toLocaleString()} points.</p>
        </div>
      );
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------
// Speaker phone: pick who will get it right, never answers
// ---------------------------------------------------------------------------------------

function SpeakerPhone({ view, pin, speakerToken, clock, onView }: { view: RtrView; pin: string; speakerToken: string; clock: ServerClock; onView: (v: RtrView) => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timed = view.phase === 'question';
  const now = useNow(clock, timed);
  const players = view.players ?? [];
  const need = view.picks_allowed;
  const first = view.speaker_name.split(' ')[0];

  const qLabel = `Question ${view.q_index + 1} of ${view.q_count}`;
  const tally = view.speaker;

  switch (view.phase) {
    case 'lobby':
      return (
        <>
          <div className="rtr-eye">
            <Eye size={56} />
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            <p className="rtr-kicker">Welcome, {first}</p>
            <h1 className="rtr-h1">Your job: read the room</h1>
            <p className="rtr-sub">
              The team answers each question. You never answer. Before each one, pick the {need || 3} people you think will get it right.
            </p>
          </div>
          {players.length > 0 && (
            <div className="rtr-qbox" style={{ textAlign: 'center' }}>
              <p style={{ fontSize: 14, color: 'rgba(255,255,255,0.7)', fontWeight: 700 }}>{players.length} staff have joined</p>
              <div className="rtr-calls-row" style={{ marginTop: 10 }}>
                {players.map((p) => (
                  <Face key={p.id} name={p.name} src={p.avatar_url} size={38} />
                ))}
              </div>
            </div>
          )}
        </>
      );
    case 'picking': {
      const full = picked.length === need;
      return (
        <>
          <div style={{ display: 'grid', gap: 4 }}>
            <p className="rtr-kicker">{qLabel}</p>
            <h1 className="rtr-h1" style={{ fontSize: 26 }}>Who will get this one right?</h1>
          </div>
          {view.question && (
            <div className="rtr-qbox">
              <p>{view.question.prompt}</p>
              {view.question.options && (
                <ul>
                  {view.question.options.map((o, i) => (
                    <li key={i}>
                      <Shape i={i} /> {o}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="rtr-pick-grid">
            {players.map((p) => {
              const on = picked.includes(p.id);
              return (
                <button
                  key={p.id}
                  className={`rtr-pick${on ? ' is-on' : ''}`}
                  aria-pressed={on}
                  disabled={busy || (!on && full)}
                  onClick={() => setPicked((cur) => (on ? cur.filter((x) => x !== p.id) : [...cur, p.id]))}
                >
                  <Face name={p.name} src={p.avatar_url} size={38} />
                  <span className="rtr-pick-name">{p.name}</span>
                  <Check className="rtr-tick" size={20} strokeWidth={3} />
                </button>
              );
            })}
          </div>
          <p className="rtr-sub" style={{ fontSize: 14 }}>
            {picked.length} of {need} picked
          </p>
          {error && <p className="rtr-error">{error}</p>}
          <button
            className="rtr-btn rtr-btn--gold rtr-btn--block"
            style={{ maxWidth: 480 }}
            disabled={!full || busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                onView(await api<RtrView>(PLAY, 'lock', { pin, speaker: speakerToken, q_index: view.q_index, player_ids: picked }, clock));
              } catch (e) {
                setError((e as Error).message);
                setBusy(false);
              }
            }}
          >
            {busy ? <Loader2 className="rtr-spin" size={18} /> : <Lock size={18} />} LOCK IN
          </button>
        </>
      );
    }
    case 'question': {
      const mine = (view.speaker_picks ?? []).map((id) => players.find((p) => p.id === id)).filter(Boolean);
      const endsAt = view.q_ends_at ? Date.parse(view.q_ends_at) : 0;
      const left = Math.max(0, (endsAt - now) / 1000);
      return (
        <>
          <TimerRing left={left} total={view.seconds} size={84} />
          <div style={{ display: 'grid', gap: 8 }}>
            <p className="rtr-kicker">{qLabel}</p>
            <h1 className="rtr-h1">{mine.length ? 'Locked in. Watch the room!' : 'The team is answering'}</h1>
            <p className="rtr-sub">{view.answered_count} of {view.player_count} have answered.</p>
          </div>
          {mine.length > 0 && (
            <div className="rtr-calls">
              <p style={{ fontSize: 13, fontWeight: 700, color: 'rgba(255,255,255,0.75)' }}>Your picks (only you can see this)</p>
              <div className="rtr-calls-row">
                {mine.map((p) => (
                  <span key={p!.id} className="rtr-call" style={{ color: '#fff' }}>
                    <Face name={p!.name} src={p!.avatar_url} size={30} /> {p!.name.split(' ')[0]}
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      );
    }
    case 'reveal':
    case 'board': {
      const calls = view.calls_true ?? [];
      return (
        <>
          <div className="rtr-result">
            <div className={`rtr-result-icon ${calls.length ? 'is-right' : 'is-wrong'}`}>
              {calls.length ? <Sparkles size={50} /> : <Eye size={50} />}
            </div>
            <h1 className="rtr-h1">{calls.length ? `You called it on ${calls.length}!` : 'This room kept you guessing'}</h1>
            {calls.length > 0 && (
              <div className="rtr-calls-row">
                {calls.map((p, i) => (
                  <span key={p.id} className="rtr-call" style={{ ['--i' as string]: i }}>
                    <Face name={p.name} src={p.avatar_url} size={30} /> {p.name.split(' ')[0]} <Check size={18} strokeWidth={3} />
                  </span>
                ))}
              </div>
            )}
          </div>
          {tally && tally.total > 0 && (
            <div className="rtr-stat">
              <div>
                <small>Calls so far</small>
                <b>
                  {tally.right} / {tally.total}
                </b>
              </div>
              <div>
                <small>Reading</small>
                <b>{tally.percent}%</b>
              </div>
            </div>
          )}
        </>
      );
    }
    case 'podium':
    case 'finale':
      return (
        <div className="rtr-result">
          {view.phase === 'finale' && <Confetti count={70} />}
          <p className="rtr-kicker">Thank you, {first}</p>
          <p className="rtr-pct" style={{ fontSize: 110 }}>{tally?.percent ?? 0}%</p>
          <h1 className="rtr-h1">{tally?.title ?? 'Thank you!'}</h1>
          <p className="rtr-sub">
            {tally ? `${tally.right} of your ${tally.total} calls came true. ${tally.line}` : ''}
          </p>
        </div>
      );
    default:
      return null;
  }
}
