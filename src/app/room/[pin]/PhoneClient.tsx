'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Clock, Eye, Flag, Loader2, Lock, PartyPopper, Pencil, Sparkles, Trophy, X } from 'lucide-react';
import type { RtrView, StaffChoice } from '@/lib/rtr/types';
import { Backdrop, Brand, Confetti, Shape, ServerClock, TimerRing, api, ordinal, useNow, usePolledView } from '../ui';
import { PLAY } from '../config';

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

  // Each question gets a fresh screen, so nothing from the last one lingers.
  const screenKey = view ? `${view.phase}:${view.question?.index ?? ''}` : '';
  let body: React.ReactNode;
  if (!view) {
    body = error ? <p className="rtr-error">{error}</p> : <Loader2 className="rtr-spin" size={36} aria-label="Loading" />;
  } else if (view.role === 'speaker') {
    body = <SpeakerPhone key={screenKey} view={view} pin={pin} speakerToken={speakerToken!} clock={clock} onView={setView} />;
  } else if (view.role === 'guest') {
    body = <JoinScreen view={view} pin={pin} onJoined={saveToken} />;
  } else {
    body = <StaffPhone key={screenKey} view={view} pin={pin} token={token!} clock={clock} />;
  }

  return (
    <div className="rtr">
      <Backdrop />
      <div className="rtr-shell">
        <header className="rtr-top">
          <Brand sub={view?.role === 'speaker' ? 'Speaker' : 'Read the Room'} />
          {view?.me && (
            <span className="rtr-chip">
              {view.me.name.split(' ')[0]} <b>{view.me.score.toLocaleString()}</b>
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

function QuestionHead({ view }: { view: RtrView }) {
  const q = view.question!;
  return (
    <div style={{ width: '100%', maxWidth: 560, textAlign: 'left' }}>
      <p className="rtr-kicker">
        Round {q.round} · Question {q.number} of {q.round_size}
      </p>
      <p style={{ fontWeight: 800, fontSize: 20, marginTop: 4 }}>{q.prompt}</p>
    </div>
  );
}

/** Seconds left on the question; before the answers open, the countdown to opening. */
function useQuestionClock(view: RtrView, clock: ServerClock) {
  const active = view.phase === 'question';
  const now = useNow(clock, active);
  const opens = view.question?.opens_at ? Date.parse(view.question.opens_at) : 0;
  const closes = view.question?.closes_at ? Date.parse(view.question.closes_at) : 0;
  return { now, open: now >= opens, toOpen: Math.max(1, Math.ceil((opens - now) / 1000)), left: Math.max(0, (closes - now) / 1000) };
}

// ---------------------------------------------------------------------------------------
// Join: tap your own name from the OS staff list, or type it if it is not there
// ---------------------------------------------------------------------------------------

function JoinScreen({ view, pin, onJoined }: { view: RtrView; pin: string; onJoined: (token: string) => void }) {
  const [staff, setStaff] = useState<StaffChoice[] | null>(null);
  const [chosen, setChosen] = useState<StaffChoice | null>(null);
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const over = view.phase === 'board' || view.phase === 'podium' || view.phase === 'finale';

  useEffect(() => {
    if (over) return;
    api<StaffChoice[]>(PLAY, 'staff', { pin })
      .then(setStaff)
      .catch((e: Error) => setError(e.message));
  }, [pin, over]);

  if (over) return <p className="rtr-sub">This game has finished. Thank you for playing!</p>;

  if (typing) {
    return (
      <form
        className="rtr-card"
        style={{ display: 'grid', gap: 14, textAlign: 'left' }}
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const r = await api<{ token: string }>(PLAY, 'join', { pin, name: typed });
            onJoined(r.token);
          } catch (err) {
            setError((err as Error).message);
            setBusy(false);
          }
        }}
      >
        <h2 style={{ fontSize: 24 }}>Type your name</h2>
        <p>First name and surname, so the big screen and {view.speaker_name} know who you are.</p>
        <input
          className="rtr-input"
          type="text"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          maxLength={40}
          autoFocus
          autoComplete="name"
          aria-label="Your name"
          placeholder="e.g. Bola Adeyemi"
        />
        {error && (
          <p className="rtr-error" style={{ color: '#b91c1c' }}>
            {error}
          </p>
        )}
        <button className="rtr-btn rtr-btn--gold rtr-btn--block" disabled={busy || typed.trim().length < 2}>
          {busy ? <Loader2 className="rtr-spin" size={18} /> : <Check size={18} />} Join the game
        </button>
        <button
          type="button"
          className="rtr-btn rtr-btn--sm"
          style={{ color: 'var(--primary)' }}
          onClick={() => {
            setTyping(false);
            setError(null);
          }}
          disabled={busy}
        >
          Back to the list
        </button>
      </form>
    );
  }

  if (chosen) {
    return (
      <div className="rtr-card" style={{ display: 'grid', gap: 16, justifyItems: 'center', textAlign: 'center' }}>
        <h2 style={{ fontSize: 26 }}>Are you {chosen.name}?</h2>
        <p>Your name will show on the big screen and on {view.speaker_name}&apos;s phone.</p>
        {error && (
          <p className="rtr-error" style={{ color: '#b91c1c' }}>
            {error}
          </p>
        )}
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
              {s.name}
              {s.taken && <small>Already playing</small>}
            </button>
          ))}
          <button
            className="rtr-person rtr-person--add"
            onClick={() => {
              setTyping(true);
              setError(null);
            }}
          >
            <Pencil size={18} /> My name isn&apos;t here
          </button>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------
// Staff phone: answer each question within 10 seconds
// ---------------------------------------------------------------------------------------

function StaffPhone({ view, pin, token, clock }: { view: RtrView; pin: string; token: string; clock: ServerClock }) {
  const [sent, setSent] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qc = useQuestionClock(view, clock);
  const me = view.me!;
  const first = view.speaker_name.split(' ')[0];
  const [t1, t2] = view.round_titles;
  const [n1, n2] = view.round_sizes;

  switch (view.phase) {
    case 'lobby':
      return (
        <>
          <div className="rtr-result-icon is-right">
            <Check size={50} strokeWidth={3} />
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            <p className="rtr-kicker">You&apos;re in</p>
            <h1 className="rtr-h1">Welcome, {me.name.split(' ')[0]}!</h1>
            <p className="rtr-sub">
              {n1 > 0 && n2 > 0 ? `Two rounds: “${t1}” and “${t2}”. ` : ''}
              {view.question_seconds} seconds a question. Right and fast scores more.
            </p>
          </div>
        </>
      );

    case 'question': {
      const q = view.question!;
      if (!qc.open) {
        return (
          <>
            <QuestionHead view={view} />
            <div className="rtr-bignum" key={qc.toOpen} style={{ fontSize: 96 }}>
              {qc.toOpen}
            </div>
            <p className="rtr-sub">Read the question…</p>
          </>
        );
      }
      const chosen = me.answer?.choice ?? sent;
      if (chosen !== null && chosen !== undefined) {
        return (
          <>
            <TimerRing left={qc.left} total={view.question_seconds} size={64} />
            <div className="rtr-result">
              <div className="rtr-result-icon is-wrong">
                <Lock size={44} color="#ffb100" />
              </div>
              <h1 className="rtr-h1">Locked in!</h1>
              <div className={`rtr-answer rtr-o${chosen}`} style={{ minHeight: 0, flexDirection: 'row', alignItems: 'center', width: 'auto' }}>
                <Shape i={chosen} />
                {q.options[chosen]}
              </div>
              <p className="rtr-sub">Wait for the answer…</p>
            </div>
          </>
        );
      }
      const closed = qc.left <= 0;
      return (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, width: '100%', maxWidth: 560 }}>
            <TimerRing left={qc.left} total={view.question_seconds} size={64} />
            <QuestionHead view={view} />
          </div>
          <div className="rtr-answers">
            {q.options.map((o, i) => (
              <button
                key={i}
                className={`rtr-answer rtr-o${i}`}
                disabled={closed || sending}
                onClick={async () => {
                  setSending(true);
                  setError(null);
                  try {
                    await api(PLAY, 'answer', { pin, token, index: q.index, choice: i });
                    setSent(i);
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setSending(false);
                  }
                }}
              >
                <Shape i={i} />
                {o}
              </button>
            ))}
          </div>
          {closed && <p className="rtr-sub">Time&apos;s up!</p>}
          {error && <p className="rtr-error">{error}</p>}
        </>
      );
    }

    case 'reveal': {
      const q = view.question!;
      const a = me.answer;
      const right = a?.correct === true;
      const answerText = view.reveal ? q.options[view.reveal.correct_index] : '';
      return (
        <div className="rtr-result">
          <div className={`rtr-result-icon ${right ? 'is-right' : 'is-wrong'}`}>
            {right ? <Check size={52} strokeWidth={3} /> : a ? <X size={52} strokeWidth={3} /> : <Clock size={48} />}
          </div>
          <h1 className="rtr-h1">{right ? 'Correct!' : a ? 'Not this one' : 'No answer this time'}</h1>
          {right ? (
            <p className="rtr-points">+{(a?.points ?? 0).toLocaleString()}</p>
          ) : (
            <p className="rtr-sub">
              Answer: <b>{answerText}</b>
            </p>
          )}
          <p className="rtr-sub">
            You&apos;re {ordinal(me.rank)} with {me.score.toLocaleString()} points.
          </p>
        </div>
      );
    }

    case 'break':
      return (
        <div className="rtr-result">
          <div className="rtr-result-icon is-wrong">
            <Flag size={46} color="#ffb100" />
          </div>
          <p className="rtr-kicker">End of round 1</p>
          <h1 className="rtr-h1">You&apos;re {ordinal(me.rank)}!</h1>
          <p className="rtr-points">{me.score.toLocaleString()} points</p>
          <p className="rtr-sub">
            Next: round 2, “{t2}”. Look at the big screen.
          </p>
        </div>
      );

    case 'board':
      return (
        <div className="rtr-result">
          <div className="rtr-result-icon is-wrong">
            <Flag size={48} color="#ffb100" />
          </div>
          <h1 className="rtr-h1">That&apos;s all the questions!</h1>
          <div className="rtr-stat">
            <div>
              <small>Score</small>
              <b>{me.score.toLocaleString()}</b>
            </div>
            <div>
              <small>Right</small>
              <b>
                {me.correct}/{view.q_count}
              </b>
            </div>
          </div>
          <p className="rtr-sub">Look at the big screen.</p>
        </div>
      );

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
        </div>
      );

    case 'finale':
      return (
        <div className="rtr-result">
          <div className="rtr-result-icon is-wrong">
            <PartyPopper size={50} color="#ffb100" />
          </div>
          <p className="rtr-kicker">Thank you for playing</p>
          {view.speaker ? (
            <>
              <h1 className="rtr-h1">
                {first} read the room {view.speaker.percent}%!
              </h1>
              <p className="rtr-sub">Title: {view.speaker.title}</p>
            </>
          ) : (
            <h1 className="rtr-h1">Thank you, {first}!</h1>
          )}
          <p className="rtr-sub">
            You finished {ordinal(me.rank)} with {me.score.toLocaleString()} points.
          </p>
        </div>
      );

    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------
// Speaker phone: on every question, tap up to 3 people who will get it right fastest
// ---------------------------------------------------------------------------------------

function SpeakerPhone({ view, pin, speakerToken, clock, onView }: { view: RtrView; pin: string; speakerToken: string; clock: ServerClock; onView: (v: RtrView) => void }) {
  // Names tapped on this phone, shown at once while the server catches up.
  const [tapped, setTapped] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const qc = useQuestionClock(view, clock);
  const players = view.players ?? [];
  const first = view.speaker_name.split(' ')[0];
  const sm = view.speaker_me;
  const max = sm?.max_picks ?? 3;
  const top = view.hit_places;
  const topText = top === 1 ? 'the fastest' : `in the top ${top} fastest`;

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
              On every question, tap up to {max} people you think will get it right fastest. Each name is a call, and it comes true if that
              person is right and {topText}. Only the calls that come true are shown to the room.
            </p>
          </div>
          {players.length > 0 && (
            <div className="rtr-qbox" style={{ textAlign: 'center' }}>
              <p style={{ fontSize: 14, color: 'rgba(255,255,255,0.7)', fontWeight: 700 }}>{players.length} staff have joined</p>
              <div className="rtr-calls-row" style={{ marginTop: 10, gap: 8 }}>
                {players.map((p) => (
                  <span key={p.id} className="rtr-name">
                    {p.name}
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      );

    case 'question': {
      const q = view.question!;
      const current = tapped ?? (sm?.picks ?? (sm?.pick ? [sm.pick] : [])).map((p) => p.id);
      const closed = qc.open && qc.left <= 0;
      return (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, width: '100%', maxWidth: 520 }}>
            {qc.open ? (
              <TimerRing left={qc.left} total={view.question_seconds} size={60} />
            ) : (
              <div className="rtr-timer" style={{ ['--s' as string]: '60px' }}>
                <span style={{ color: 'var(--gold)' }}>{qc.toOpen}</span>
              </div>
            )}
            <div style={{ textAlign: 'left', flex: 1 }}>
              <p className="rtr-kicker">
                Round {q.round} · Question {q.number} of {q.round_size}
              </p>
              <p style={{ fontWeight: 800, fontSize: 17, marginTop: 2 }}>{q.prompt}</p>
            </div>
          </div>
          <p style={{ fontWeight: 800, fontSize: 18 }}>
            Who will get this right fastest? <span style={{ color: 'var(--gold)' }}>{current.length} of {max} picked</span>
          </p>
          <div className="rtr-pick-grid">
            {players.map((p) => {
              const on = current.includes(p.id);
              return (
                <button
                  key={p.id}
                  className={`rtr-pick${on ? ' is-on' : ''}`}
                  aria-pressed={on}
                  disabled={closed || (!on && current.length >= max)}
                  onClick={async () => {
                    setTapped(on ? current.filter((id) => id !== p.id) : [...current, p.id]);
                    setError(null);
                    try {
                      const next = await api<RtrView>(PLAY, 'pick', { pin, speaker: speakerToken, index: q.index, player_id: p.id }, clock);
                      setTapped(null);
                      onView(next);
                    } catch (e) {
                      setTapped(null);
                      setError((e as Error).message);
                    }
                  }}
                >
                  <span className="rtr-pick-name">{p.name}</span>
                  <Check className="rtr-tick" size={20} strokeWidth={3} />
                </button>
              );
            })}
          </div>
          {error && <p className="rtr-error">{error}</p>}
          <p className="rtr-sub" style={{ fontSize: 14 }}>
            {current.length ? 'Tap a name again to take it off, until the time runs out.' : 'Only you can see your picks.'} {view.answered_now} of {view.player_count} have
            answered.
          </p>
        </>
      );
    }

    case 'reveal': {
      const results = sm?.results ?? [];
      const hitCount = results.filter((r) => r.hit).length;
      let icon: React.ReactNode = <Clock size={48} />;
      let headline = 'No pick on this one';
      if (sm?.closed && hitCount) {
        icon = <Check size={52} strokeWidth={3} />;
        headline = hitCount > 1 ? `You called ${hitCount}!` : 'You called it!';
      } else if (sm?.closed && results.some((r) => r.place)) {
        icon = <X size={52} strokeWidth={3} />;
        headline = 'So close';
      } else if (sm?.closed) {
        icon = <X size={52} strokeWidth={3} />;
        headline = 'Not this time';
      }
      const lineFor = (r: (typeof results)[number]) => {
        const name = r.name.split(' ')[0];
        if (r.hit) return `${name} was ${r.place === 1 ? 'the fastest' : `${ordinal(r.place!)} fastest`}.`;
        if (r.place) return `${name} was right, but ${ordinal(r.place)} fastest.`;
        return `${name} didn't get this one right.`;
      };
      return (
        <div className="rtr-result">
          <div className={`rtr-result-icon ${sm?.hit ? 'is-right' : 'is-wrong'}`}>{icon}</div>
          <h1 className="rtr-h1">{headline}</h1>
          {results.length === 0 && <p className="rtr-sub">Get ready for the next question.</p>}
          {results.map((r) => (
            <p key={r.id} className="rtr-sub" style={r.hit ? { color: 'var(--gold)', fontWeight: 800 } : undefined}>
              {r.hit ? '✓ ' : ''}
              {lineFor(r)}
            </p>
          ))}
          <p className="rtr-sub" style={{ fontSize: 14 }}>
            Calls so far: {sm?.hits ?? 0} of {sm?.picked ?? 0} (only you can see this)
          </p>
        </div>
      );
    }

    case 'break':
      return (
        <div className="rtr-result">
          <div className="rtr-eye">
            <Eye size={52} />
          </div>
          <p className="rtr-kicker">End of round 1</p>
          <h1 className="rtr-h1">
            {sm?.hits ?? 0} {sm?.hits === 1 ? 'call' : 'calls'} came true
          </h1>
          <p className="rtr-sub">Next: round 2, “{view.round_titles[1]}”. The host starts it.</p>
        </div>
      );

    case 'board':
      return (
        <div className="rtr-result">
          <div className="rtr-result-icon is-wrong">
            <Flag size={48} color="#ffb100" />
          </div>
          <h1 className="rtr-h1">That&apos;s all the questions!</h1>
          <p className="rtr-sub">Your result comes at the end, on the big screen.</p>
        </div>
      );

    case 'podium':
    case 'finale': {
      const s = view.speaker;
      return (
        <div className="rtr-result">
          {view.phase === 'finale' && <Confetti count={70} />}
          <p className="rtr-kicker">Thank you, {first}</p>
          {s ? (
            <>
              <p className="rtr-pct" style={{ fontSize: 110 }}>
                {s.percent}%
              </p>
              <h1 className="rtr-h1">{s.title}</h1>
              <p className="rtr-sub">
                {s.right} of your {s.total} calls came true. {s.line}
              </p>
            </>
          ) : (
            <>
              <Sparkles size={56} color="#ffb100" />
              <h1 className="rtr-h1">Thank you for coming!</h1>
            </>
          )}
        </div>
      );
    }

    default:
      return null;
  }
}
