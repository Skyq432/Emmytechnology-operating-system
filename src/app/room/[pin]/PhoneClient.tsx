'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Eye, Flag, Loader2, Lock, PartyPopper, Sparkles, Trophy, X } from 'lucide-react';
import { FLASH_MS } from '@/lib/rtr/logic';
import type { AnswerResult, RtrView, StaffChoice } from '@/lib/rtr/types';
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
    body = <SpeakerPhone key={view.phase} view={view} pin={pin} speakerToken={speakerToken!} clock={clock} onView={setView} />;
  } else if (view.role === 'guest') {
    body = <JoinScreen view={view} pin={pin} onJoined={saveToken} />;
  } else {
    body = <StaffPhone key={view.phase} view={view} pin={pin} token={token!} clock={clock} onView={setView} />;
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

function Countdown({ startsAt, now, label }: { startsAt: number; now: number; label: string }) {
  const n = Math.max(1, Math.ceil((startsAt - now) / 1000));
  return (
    <>
      <p className="rtr-kicker">{label}</p>
      <div className="rtr-bignum" key={n}>
        {n}
      </div>
      <p className="rtr-sub">Get ready…</p>
    </>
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
  const over = view.phase === 'board' || view.phase === 'podium' || view.phase === 'finale';

  useEffect(() => {
    if (over) return;
    api<StaffChoice[]>(PLAY, 'staff', { pin })
      .then(setStaff)
      .catch((e: Error) => setError(e.message));
  }, [pin, over]);

  if (over) return <p className="rtr-sub">This game has finished. Thank you for playing!</p>;

  if (chosen) {
    return (
      <div className="rtr-card" style={{ display: 'grid', gap: 16, justifyItems: 'center', textAlign: 'center' }}>
        <Face name={chosen.name} src={chosen.avatar_url} size={96} />
        <h2 style={{ fontSize: 24 }}>Are you {chosen.name}?</h2>
        <p>Your name and photo will show on the big screen and on {view.speaker_name}&apos;s phone.</p>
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
// Staff phone: one 60-second race, questions one after another
// ---------------------------------------------------------------------------------------

interface Flash extends AnswerResult {
  choice: number;
  prompt: string;
  options: string[];
  until: number;
}

function StaffPhone({ view, pin, token, clock, onView }: { view: RtrView; pin: string; token: string; clock: ServerClock; onView: (v: RtrView) => void }) {
  const [sending, setSending] = useState(false);
  const [flash, setFlash] = useState<Flash | null>(null);
  const [doneUpTo, setDoneUpTo] = useState(-1);
  const [error, setError] = useState<string | null>(null);
  const now = useNow(clock, view.phase === 'race');
  const me = view.me!;
  const first = view.speaker_name.split(' ')[0];

  switch (view.phase) {
    case 'lobby':
      return (
        <>
          <Face name={me.name} src={me.avatar_url} size={110} />
          <div style={{ display: 'grid', gap: 8 }}>
            <p className="rtr-kicker">You&apos;re in</p>
            <h1 className="rtr-h1">Welcome, {me.name.split(' ')[0]}!</h1>
            <p className="rtr-sub">
              One {view.race_seconds}-second race: answer as many questions as you can. Right and fast scores more.
            </p>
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
            <p className="rtr-kicker">Get ready</p>
            <h1 className="rtr-h1">{first} is reading the room…</h1>
            <p className="rtr-sub">They are guessing who will finish in the top {view.picks_allowed}. Prove them right!</p>
          </div>
        </>
      );
    case 'race': {
      const startsAt = view.race_started_at ? Date.parse(view.race_started_at) : 0;
      const endsAt = view.race_ends_at ? Date.parse(view.race_ends_at) : 0;
      if (now < startsAt) return <Countdown startsAt={startsAt} now={now} label="The race starts in" />;
      const left = Math.max(0, (endsAt - now) / 1000);
      const timer = (
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, width: '100%', maxWidth: 560, justifyContent: 'space-between' }}>
          <TimerRing left={left} total={view.race_seconds} size={64} />
          <div className="rtr-stat">
            <div>
              <small>Right</small>
              <b>
                {me.correct}/{me.answered}
              </b>
            </div>
          </div>
        </div>
      );

      if (flash && now < flash.until) {
        const right = flash.correct;
        return (
          <>
            {timer}
            <div className="rtr-result" style={{ gap: 8 }}>
              <div className={`rtr-result-icon ${right ? 'is-right' : 'is-wrong'}`} style={{ width: 80, height: 80 }}>
                {right ? <Check size={46} strokeWidth={3} /> : <X size={46} strokeWidth={3} />}
              </div>
              <h1 className="rtr-h1">{right ? 'Correct!' : 'Not this one'}</h1>
              {right ? (
                <p className="rtr-points">+{flash.points.toLocaleString()}</p>
              ) : (
                <p className="rtr-sub">
                  Answer: <b>{flash.options[flash.correct_index]}</b>
                </p>
              )}
            </div>
          </>
        );
      }

      const q = me.next;
      // The answer went through but the next question has not arrived yet: never show the old one again.
      if (q && q.index <= doneUpTo) {
        return (
          <>
            {timer}
            <Loader2 className="rtr-spin" size={36} aria-label="Next question" />
          </>
        );
      }
      if (!q) {
        return (
          <>
            {timer}
            <div className="rtr-result">
              <div className="rtr-result-icon is-right">
                <Flag size={46} />
              </div>
              <h1 className="rtr-h1">You answered them all!</h1>
              <p className="rtr-sub">Wait for the clock. Look at the big screen.</p>
            </div>
          </>
        );
      }
      return (
        <>
          {timer}
          <div style={{ width: '100%', maxWidth: 560, textAlign: 'left' }}>
            <p className="rtr-kicker">
              Question {q.index + 1} of {view.q_count}
            </p>
            <p style={{ fontWeight: 800, fontSize: 20, marginTop: 4 }}>{q.prompt}</p>
          </div>
          <div className="rtr-answers" key={q.index}>
            {q.options.map((o, i) => (
              <button
                key={i}
                className={`rtr-answer rtr-o${i}`}
                disabled={left <= 0 || sending}
                onClick={async () => {
                  setSending(true);
                  setError(null);
                  try {
                    const result = await api<AnswerResult>(PLAY, 'answer', { pin, token, index: q.index, choice: i });
                    setFlash({ ...result, choice: i, prompt: q.prompt, options: q.options, until: clock.now() + FLASH_MS });
                    setDoneUpTo(q.index);
                    // The next question loads while the green/red shows.
                    api<RtrView>(PLAY, 'state', { pin, token }, clock).then(onView).catch(() => {});
                  } catch (e) {
                    setError((e as Error).message);
                    api<RtrView>(PLAY, 'state', { pin, token }, clock).then(onView).catch(() => {});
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
          {error && <p className="rtr-error">{error}</p>}
        </>
      );
    }
    case 'board':
      return (
        <div className="rtr-result">
          <div className="rtr-result-icon is-wrong">
            <Flag size={48} color="#ffb100" />
          </div>
          <h1 className="rtr-h1">Time&apos;s up!</h1>
          <div className="rtr-stat">
            <div>
              <small>Score</small>
              <b>{me.score.toLocaleString()}</b>
            </div>
            <div>
              <small>Right</small>
              <b>
                {me.correct}/{me.answered}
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
// Speaker phone: one pick before the race (who finishes top 3), never answers
// ---------------------------------------------------------------------------------------

function SpeakerPhone({ view, pin, speakerToken, clock, onView }: { view: RtrView; pin: string; speakerToken: string; clock: ServerClock; onView: (v: RtrView) => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = useNow(clock, view.phase === 'race');
  const players = view.players ?? [];
  const need = view.picks_allowed;
  const first = view.speaker_name.split(' ')[0];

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
              The team races for {view.race_seconds} seconds on a quiz. You never answer. Before it starts, you pick the {need || 3} people you
              think will finish in the top {need || 3}.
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
            <p className="rtr-kicker">Your call</p>
            <h1 className="rtr-h1" style={{ fontSize: 26 }}>
              Who will finish in the top {need}?
            </h1>
            <p className="rtr-sub" style={{ fontSize: 14, margin: '0 auto' }}>
              Nobody sees your picks until the end, and only the ones that come true are shown.
            </p>
          </div>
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
                onView(await api<RtrView>(PLAY, 'lock', { pin, speaker: speakerToken, player_ids: picked }, clock));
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
    case 'race': {
      const startsAt = view.race_started_at ? Date.parse(view.race_started_at) : 0;
      const endsAt = view.race_ends_at ? Date.parse(view.race_ends_at) : 0;
      if (now < startsAt) return <Countdown startsAt={startsAt} now={now} label="Locked in. The race starts in" />;
      const mine = view.speaker_picks ?? [];
      return (
        <>
          <TimerRing left={Math.max(0, (endsAt - now) / 1000)} total={view.race_seconds} size={84} />
          <div style={{ display: 'grid', gap: 8 }}>
            <h1 className="rtr-h1">Watch the room!</h1>
            <p className="rtr-sub">{view.answers_total} answers so far.</p>
          </div>
          {mine.length > 0 && (
            <div className="rtr-calls">
              <p style={{ fontSize: 13, fontWeight: 700, color: 'rgba(255,255,255,0.75)' }}>Your picks right now (only you can see this)</p>
              <div className="rtr-calls-row">
                {mine.map((p) => (
                  <span key={p.id} className="rtr-call" style={{ color: '#fff', animation: 'none' }}>
                    <Face name={p.name} src={p.avatar_url} size={30} /> {p.name.split(' ')[0]}
                    {p.rank !== null && <b style={{ color: 'var(--gold)' }}>{ordinal(p.rank)}</b>}
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      );
    }
    case 'board':
      return (
        <div className="rtr-result">
          <div className="rtr-result-icon is-wrong">
            <Flag size={48} color="#ffb100" />
          </div>
          <h1 className="rtr-h1">Time&apos;s up!</h1>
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
                {s.right} of your {s.total} picks finished in the top {s.total}. {s.line}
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
