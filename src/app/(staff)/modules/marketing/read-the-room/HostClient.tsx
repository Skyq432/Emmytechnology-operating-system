'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Eye,
  KeyRound,
  Loader2,
  Maximize2,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Save,
  SkipForward,
  Trash2,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import type { HostGameDetail, HostGameSummary, QuestionDraft, RtrView } from '@/lib/rtr/types';
import { Backdrop, Brand, Confetti, Face, SHAPE_NAMES, ServerClock, Shape, TimerRing, api, useNow, usePolledView } from '../../../../room/ui';

const HOST = '/api/rtr/host';

type Screen = { kind: 'list' } | { kind: 'edit'; id: string | null } | { kind: 'run'; id: string };

export default function HostClient() {
  const [screen, setScreen] = useState<Screen>({ kind: 'list' });
  if (screen.kind === 'edit') return <Editor id={screen.id} onDone={(id) => setScreen(id ? { kind: 'run', id } : { kind: 'list' })} onBack={() => setScreen({ kind: 'list' })} />;
  if (screen.kind === 'run') return <BigScreen id={screen.id} onExit={() => setScreen({ kind: 'list' })} onEdit={() => setScreen({ kind: 'edit', id: screen.id })} />;
  return <GameList onOpen={(id) => setScreen({ kind: 'run', id })} onEdit={(id) => setScreen({ kind: 'edit', id })} />;
}

const PHASE_LABEL: Record<string, string> = {
  lobby: 'Ready',
  picking: 'Playing',
  question: 'Playing',
  reveal: 'Playing',
  board: 'Playing',
  podium: 'Finished',
  finale: 'Finished',
};

// ---------------------------------------------------------------------------------------
// List of games (one per speaker)
// ---------------------------------------------------------------------------------------

function GameList({ onOpen, onEdit }: { onOpen: (id: string) => void; onEdit: (id: string | null) => void }) {
  const [games, setGames] = useState<HostGameSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<HostGameSummary[]>(HOST, 'list', {})
      .then(setGames)
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  return (
    <div className="rtr-ed">
      <div className="rtr-ed-row" style={{ justifyContent: 'space-between', marginBottom: 18 }}>
        <div>
          <h1>Read the Room</h1>
          <p className="rtr-ed-sub">The speaker game. Staff play a normal quiz; the speaker guesses who will get each question right.</p>
        </div>
        <button className="rtr-ed-btn rtr-ed-btn--primary" onClick={() => onEdit(null)}>
          <Plus size={16} /> New game
        </button>
      </div>
      {error && <p className="rtr-ed-error">{error}</p>}
      {!games && !error && <Loader2 className="rtr-spin" size={24} />}
      {games && games.length === 0 && (
        <div className="rtr-ed-card" style={{ textAlign: 'center', padding: 36 }}>
          <p style={{ fontWeight: 700, fontSize: 17 }}>No games yet</p>
          <p className="rtr-ed-sub" style={{ marginBottom: 16 }}>Make one game for each speaker: their name and about 10 questions.</p>
          <button className="rtr-ed-btn rtr-ed-btn--primary" onClick={() => onEdit(null)}>
            <Plus size={16} /> New game
          </button>
        </div>
      )}
      <div className="rtr-ed-games">
        {games?.map((g) => (
          <div key={g.id} className="rtr-ed-card rtr-ed-game">
            <span className="rtr-ed-emblem">
              <Eye size={22} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <b>{g.speaker_name}</b>
              <small>
                {g.title} · {g.question_count} question{g.question_count === 1 ? '' : 's'} · code {g.pin}
              </small>
            </div>
            <span className={`rtr-ed-badge${PHASE_LABEL[g.phase] === 'Playing' ? ' is-live' : ''}`}>{PHASE_LABEL[g.phase]}</span>
            <button className="rtr-ed-btn" onClick={() => onEdit(g.id)} disabled={g.phase !== 'lobby'} title={g.phase !== 'lobby' ? 'Start again first to change questions' : undefined}>
              <Pencil size={15} /> Edit
            </button>
            <button className="rtr-ed-btn rtr-ed-btn--gold" onClick={() => onOpen(g.id)}>
              <Play size={15} /> Open big screen
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// Editor: a form for each question (forms first, as the user asked for game editors)
// ---------------------------------------------------------------------------------------

const blankQuestion = (): QuestionDraft => ({ prompt: '', options: ['', '', '', ''], correct: -1 });

function Editor({ id, onDone, onBack }: { id: string | null; onDone: (id: string | null) => void; onBack: () => void }) {
  const [loading, setLoading] = useState(Boolean(id));
  const [title, setTitle] = useState('Read the Room');
  const [speaker, setSpeaker] = useState('');
  const [picks, setPicks] = useState(3);
  const [seconds, setSeconds] = useState(20);
  const [questions, setQuestions] = useState<QuestionDraft[]>(() => Array.from({ length: 10 }, blankQuestion));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!id) return;
    api<HostGameDetail>(HOST, 'detail', { id })
      .then((d) => {
        setTitle(d.title);
        setSpeaker(d.speaker_name);
        setPicks(d.picks_per_question);
        setSeconds(d.seconds_per_question);
        setQuestions(d.questions.length ? d.questions.map((q) => ({ ...q, options: [...q.options, '', '', ''].slice(0, 4) })) : [blankQuestion()]);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, [id]);

  const update = (i: number, patch: Partial<QuestionDraft>) => setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const move = (i: number, d: number) =>
    setQuestions((qs) => {
      const next = [...qs];
      const [q] = next.splice(i, 1);
      next.splice(i + d, 0, q!);
      return next;
    });

  // Untouched blank questions are left out, so 10 empty slots never block saving.
  const filled = questions.filter((q) => q.prompt.trim() || q.options.some((o) => o.trim()));

  const save = async (open: boolean) => {
    setSaving(true);
    setError(null);
    try {
      const r = await api<{ id: string }>(HOST, 'save', {
        id,
        title,
        speaker_name: speaker,
        picks_per_question: picks,
        seconds_per_question: seconds,
        questions: filled,
      });
      onDone(open ? r.id : null);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="rtr-ed">
        <Loader2 className="rtr-spin" size={24} />
      </div>
    );
  }

  return (
    <div className="rtr-ed" style={{ display: 'grid', gap: 16 }}>
      <div className="rtr-ed-row">
        <button className="rtr-ed-icon" onClick={onBack} aria-label="Back to games">
          <ArrowLeft size={18} />
        </button>
        <div>
          <h1>{id ? 'Edit game' : 'New game'}</h1>
          <p className="rtr-ed-sub">One game for each speaker. Questions can be about the talk, EmmyTech, or just for fun.</p>
        </div>
      </div>

      <div className="rtr-ed-card rtr-ed-grid">
        <label>
          Speaker&apos;s name
          <input type="text" value={speaker} onChange={(e) => setSpeaker(e.target.value)} maxLength={60} autoFocus={!id} />
        </label>
        <label>
          Game title
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} />
        </label>
        <label>
          Names the speaker picks each question
          <input type="number" min={1} max={5} value={picks} onChange={(e) => setPicks(Number(e.target.value))} />
        </label>
        <label>
          Seconds to answer
          <input type="number" min={5} max={120} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} />
        </label>
      </div>

      {questions.map((q, i) => (
        <div key={i} className="rtr-ed-card rtr-ed-q">
          <div className="rtr-ed-qhead">
            Question {i + 1}
            <span className="rtr-ed-tools">
              <button className="rtr-ed-icon" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">
                <ArrowUp size={16} />
              </button>
              <button className="rtr-ed-icon" onClick={() => move(i, 1)} disabled={i === questions.length - 1} aria-label="Move down">
                <ArrowDown size={16} />
              </button>
              <button className="rtr-ed-icon" onClick={() => setQuestions((qs) => qs.filter((_, j) => j !== i))} disabled={questions.length === 1} aria-label="Delete question">
                <Trash2 size={16} />
              </button>
            </span>
          </div>
          <label>
            Question
            <input type="text" value={q.prompt} maxLength={200} onChange={(e) => update(i, { prompt: e.target.value })} />
          </label>
          <div className="rtr-ed-opts">
            {q.options.map((o, k) => (
              <div key={k} className={`rtr-ed-opt${q.correct === k ? ' is-right' : ''}`}>
                <span className={`rtr-o${k}`} style={{ borderRadius: 8, width: 30, height: 30, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
                  <Shape i={k} />
                </span>
                <input
                  type="text"
                  value={o}
                  maxLength={60}
                  aria-label={`Answer ${k + 1} (${SHAPE_NAMES[k]})`}
                  onChange={(e) => update(i, { options: q.options.map((x, m) => (m === k ? e.target.value : x)) })}
                />
                <label className="rtr-ed-right">
                  <input type="radio" name={`right-${i}`} checked={q.correct === k} onChange={() => update(i, { correct: k })} />
                  Right
                </label>
              </div>
            ))}
          </div>
          <p className="rtr-ed-sub" style={{ fontSize: 12 }}>Fill 2 to 4 answers and tick the right one. Empty answers are left out.</p>
        </div>
      ))}

      <button className="rtr-ed-btn" style={{ justifySelf: 'start' }} onClick={() => setQuestions((qs) => [...qs, blankQuestion()])} disabled={questions.length >= 40}>
        <Plus size={16} /> Add a question
      </button>

      {error && <p className="rtr-ed-error">{error}</p>}
      <div className="rtr-ed-row" style={{ position: 'sticky', bottom: 0, background: 'var(--background, #fff)', padding: '12px 0', borderTop: '1px solid #e2e8f0' }}>
        <span className="rtr-ed-sub" style={{ marginRight: 'auto' }}>
          {filled.length} question{filled.length === 1 ? '' : 's'} ready
        </span>
        {id && !confirmDelete && (
          <button className="rtr-ed-btn rtr-ed-btn--danger" onClick={() => setConfirmDelete(true)} disabled={saving}>
            <Trash2 size={15} /> Delete game
          </button>
        )}
        {id && confirmDelete && (
          <button
            className="rtr-ed-btn rtr-ed-btn--danger"
            onClick={async () => {
              setSaving(true);
              try {
                await api(HOST, 'delete', { id });
                onBack();
              } catch (e) {
                setError((e as Error).message);
                setSaving(false);
              }
            }}
          >
            <Trash2 size={15} /> Yes, delete it
          </button>
        )}
        <button className="rtr-ed-btn" onClick={() => save(false)} disabled={saving}>
          <Save size={15} /> Save
        </button>
        <button className="rtr-ed-btn rtr-ed-btn--primary" onClick={() => save(true)} disabled={saving}>
          {saving ? <Loader2 className="rtr-spin" size={15} /> : <Play size={15} />} Save and open big screen
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// Big screen (projector) with a small host dock at the bottom
// ---------------------------------------------------------------------------------------

function useQr(text: string | null) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!text) return;
    QRCode.toDataURL(text, { margin: 1, width: 520, color: { dark: '#032489', light: '#ffffff' } })
      .then(setSrc)
      .catch(() => setSrc(null));
  }, [text]);
  return src;
}

function BigScreen({ id, onExit, onEdit }: { id: string; onExit: () => void; onEdit: () => void }) {
  const clock = useMemo(() => new ServerClock(), []);
  const fetchView = useCallback(() => api<RtrView>(HOST, 'view', { id }, clock), [id, clock]);
  const { view, setView, error, setError } = usePolledView(fetchView);
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<null | 'speaker' | 'players' | 'reset'>(null);
  const [detail, setDetail] = useState<HostGameDetail | null>(null);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  useEffect(() => {
    api<HostGameDetail>(HOST, 'detail', { id }).then(setDetail).catch(() => {});
  }, [id]);

  const act = async (action: string, params: Record<string, unknown> = {}) => {
    setBusy(true);
    try {
      setView(await api<RtrView>(HOST, action, { id, ...params }, clock));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const fullscreen = () => {
    const el = document.documentElement;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else el.requestFullscreen?.().catch(() => {});
  };

  const joinUrl = view ? `${origin}/room/${view.pin}` : null;
  const speakerUrl = view && detail ? `${origin}/room/${view.pin}?s=${detail.speaker_token}` : null;

  return (
    <div className="rtr">
      <Backdrop />
      <div className="rtr-shell">
        <header className="rtr-top">
          <Brand />
          {view && view.phase !== 'lobby' && (
            <span className="rtr-chip">
              Join: <b>{view.pin}</b>
            </span>
          )}
          {view && view.phase !== 'lobby' && view.phase !== 'podium' && view.phase !== 'finale' && view.q_index >= 0 && (
            <span className="rtr-chip">
              Question <b>{view.q_index + 1}</b> of {view.q_count}
            </span>
          )}
        </header>
        {!view ? (
          <main className="rtr-stage">{error ? <p className="rtr-error">{error}</p> : <Loader2 className="rtr-spin" size={40} />}</main>
        ) : (
          <Stage view={view} clock={clock} joinUrl={joinUrl} />
        )}
      </div>

      {view && (
        <div className="rtr-dock" role="toolbar" aria-label="Host controls">
          <button className="rtr-btn rtr-btn--ghost rtr-btn--sm" onClick={onExit} aria-label="Back to games">
            <ArrowLeft size={16} />
          </button>
          <DockMain view={view} busy={busy} act={act} />
          {view.phase === 'lobby' && (
            <>
              <button className="rtr-btn rtr-btn--ghost rtr-btn--sm" onClick={() => setModal('speaker')}>
                <KeyRound size={15} /> Speaker&apos;s link
              </button>
              <button className="rtr-btn rtr-btn--ghost rtr-btn--sm" onClick={onEdit}>
                <Pencil size={15} /> Questions
              </button>
            </>
          )}
          <button className="rtr-btn rtr-btn--ghost rtr-btn--sm" onClick={() => setModal('players')}>
            <Users size={15} /> {view.player_count}
          </button>
          {view.phase !== 'lobby' && (
            <button className="rtr-btn rtr-btn--ghost rtr-btn--sm" onClick={() => setModal('reset')} aria-label="Start again">
              <RotateCcw size={15} />
            </button>
          )}
          <button className="rtr-btn rtr-btn--ghost rtr-btn--sm" onClick={fullscreen} aria-label="Full screen">
            <Maximize2 size={15} />
          </button>
          {error && <span className="rtr-note" style={{ color: '#fecaca' }}>{error}</span>}
        </div>
      )}

      {modal && view && (
        <div className="rtr-modal-back" onClick={() => setModal(null)}>
          <div className="rtr-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="rtr-ed-row" style={{ justifyContent: 'space-between' }}>
              <h3>{modal === 'speaker' ? "The speaker's link" : modal === 'players' ? `Players (${view.player_count})` : 'Start again?'}</h3>
              <button className="rtr-ed-icon" onClick={() => setModal(null)} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            {modal === 'speaker' && <SpeakerLink url={speakerUrl} name={view.speaker_name} />}
            {modal === 'players' && (
              <div>
                {(view.players ?? []).length === 0 && <p>Nobody has joined yet.</p>}
                {(view.players ?? []).map((p) => (
                  <div key={p.id} className="rtr-modal-row">
                    <Face name={p.name} src={p.avatar_url} size={34} />
                    {p.name}
                    <button onClick={() => act('free_player', { player_id: p.id })} disabled={busy}>
                      Free this name
                    </button>
                  </div>
                ))}
                <p style={{ fontSize: 13, marginTop: 10 }}>Free a name if someone tapped the wrong person. Their points for this game are removed and they can join again.</p>
              </div>
            )}
            {modal === 'reset' && (
              <>
                <p>All answers, picks and points for this game are cleared and it goes back to the join screen.</p>
                <button
                  className="rtr-btn rtr-btn--gold"
                  onClick={async () => {
                    await act('reset', { keep_players: true });
                    setModal(null);
                  }}
                  disabled={busy}
                >
                  <RotateCcw size={16} /> Start again, keep the players
                </button>
                <button
                  className="rtr-btn rtr-btn--ghost"
                  onClick={async () => {
                    await act('reset', { keep_players: false });
                    setModal(null);
                  }}
                  disabled={busy}
                >
                  Start again with nobody joined
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function SpeakerLink({ url, name }: { url: string | null; name: string }) {
  const qr = useQr(url);
  const [copied, setCopied] = useState(false);
  if (!url) return <Loader2 className="rtr-spin" size={24} />;
  return (
    <>
      <p>
        Show this only to <b>{name}</b>. Whoever opens it plays as the speaker, so don&apos;t put it on the big screen.
      </p>
      <div className="rtr-qr">{/* eslint-disable-next-line @next/next/no-img-element -- QR is a data URL */}
        {qr && <img src={qr} alt="QR code for the speaker's link" />}</div>
      <div className="rtr-linkbox">{url}</div>
      <button
        className="rtr-btn rtr-btn--ghost rtr-btn--sm"
        onClick={() => {
          navigator.clipboard?.writeText(url).then(() => setCopied(true)).catch(() => {});
        }}
      >
        {copied ? <Check size={15} /> : null} {copied ? 'Copied' : 'Copy link'}
      </button>
    </>
  );
}

function DockMain({ view, busy, act }: { view: RtrView; busy: boolean; act: (a: string) => void }) {
  const last = view.q_index + 1 >= view.q_count;
  const b = (label: string, action: string, icon: React.ReactNode, disabled = false) => (
    <button className="rtr-btn rtr-btn--gold rtr-btn--sm" onClick={() => act(action)} disabled={busy || disabled}>
      {busy ? <Loader2 className="rtr-spin" size={15} /> : icon} {label}
    </button>
  );
  switch (view.phase) {
    case 'lobby':
      return b('Start the game', 'next', <Play size={15} />, view.player_count < 2 || view.q_count === 0);
    case 'picking':
      return (
        <>
          <span className="rtr-note">Waiting for the speaker…</span>
          <button className="rtr-btn rtr-btn--ghost rtr-btn--sm" onClick={() => act('start_now')} disabled={busy}>
            <SkipForward size={15} /> Start without picks
          </button>
        </>
      );
    case 'question':
      return (
        <button className="rtr-btn rtr-btn--ghost rtr-btn--sm" onClick={() => act('reveal_now')} disabled={busy}>
          <SkipForward size={15} /> End question now
        </button>
      );
    case 'reveal':
      return b('Leaderboard', 'board', <Trophy size={15} />);
    case 'board':
      return b(last ? 'See the winners' : 'Next question', 'next', <Play size={15} />);
    case 'podium':
      return b("Speaker's score", 'finale', <Eye size={15} />);
    default:
      return null;
  }
}

function Stage({ view, clock, joinUrl }: { view: RtrView; clock: ServerClock; joinUrl: string | null }) {
  const now = useNow(clock, view.phase === 'question');
  const qr = useQr(view.phase === 'lobby' ? joinUrl : null);
  const first = view.speaker_name.split(' ')[0];

  switch (view.phase) {
    case 'lobby':
      return (
        <main className="rtr-stage">
          <div className="rtr-join">
            <div className="rtr-qr">{/* eslint-disable-next-line @next/next/no-img-element -- QR is a data URL */}
              {qr ? <img src={qr} alt="QR code to join" /> : <div style={{ aspectRatio: '1' }} />}</div>
            <div style={{ display: 'grid', gap: 14 }}>
              <p className="rtr-kicker">After the talk with {view.speaker_name}</p>
              <h1 style={{ fontSize: 'clamp(36px, 5vw, 76px)', lineHeight: 1.02 }}>
                Read the <span style={{ color: 'var(--gold)' }}>Room</span>
              </h1>
              <p className="rtr-url">Scan the code, or go to {joinUrl?.replace(/^https?:\/\//, '').replace(/\/room\/.*/, '/room')} and type</p>
              <p className="rtr-pin">{view.pin}</p>
            </div>
          </div>
          <div className="rtr-faces">
            {(view.players ?? []).map((p) => (
              <span key={p.id} className="rtr-tag">
                <Face name={p.name} src={p.avatar_url} size={40} /> {p.name.split(' ')[0]}
              </span>
            ))}
            {(view.players ?? []).length === 0 && <p className="rtr-sub" style={{ maxWidth: 'none' }}>Waiting for the team to join…</p>}
          </div>
        </main>
      );

    case 'picking':
      return (
        <main className="rtr-stage">
          <div className="rtr-eye">
            <Eye size={60} />
          </div>
          <p className="rtr-stage-q">{view.question?.prompt}</p>
          <p className="rtr-sub" style={{ maxWidth: 'none', fontSize: 'clamp(18px, 1.8vw, 28px)' }}>
            {first} is reading the room: who will get this one right?
          </p>
        </main>
      );

    case 'question': {
      const startsAt = view.q_started_at ? Date.parse(view.q_started_at) : 0;
      const endsAt = view.q_ends_at ? Date.parse(view.q_ends_at) : 0;
      if (now < startsAt) {
        const n = Math.max(1, Math.ceil((startsAt - now) / 1000));
        return (
          <main className="rtr-stage">
            <p className="rtr-stage-q">{view.question?.prompt}</p>
            <div className="rtr-bignum" key={n}>{n}</div>
          </main>
        );
      }
      return (
        <main className="rtr-stage">
          <div className="rtr-qmeta">
            <TimerRing left={Math.max(0, (endsAt - now) / 1000)} total={view.seconds} size={110} />
            <div className="rtr-stat">
              <div>
                <small>Answers</small>
                <b>
                  {view.answered_count} / {view.player_count}
                </b>
              </div>
            </div>
          </div>
          <p className="rtr-stage-q">{view.question?.prompt}</p>
          <div className="rtr-answers">
            {view.question?.options?.map((o, i) => (
              <div key={i} className={`rtr-answer rtr-o${i}`} style={{ ['--i' as string]: i }}>
                <Shape i={i} /> {o}
              </div>
            ))}
          </div>
        </main>
      );
    }

    case 'reveal': {
      const counts = view.option_counts ?? [];
      const calls = view.calls_true ?? [];
      return (
        <main className="rtr-stage">
          <p className="rtr-stage-q" style={{ fontSize: 'clamp(26px, 3.2vw, 48px)' }}>{view.question?.prompt}</p>
          <div className="rtr-answers">
            {view.question?.options?.map((o, i) => (
              <div key={i} className={`rtr-answer rtr-o${i}${i === view.correct ? ' is-right' : ' is-dim'}`} style={{ ['--i' as string]: i }}>
                <Shape i={i} /> {o}
                {i === view.correct && <Check size={34} strokeWidth={3} />}
                <span className="rtr-count">{counts[i] ?? 0}</span>
              </div>
            ))}
          </div>
          {calls.length > 0 ? (
            <div className="rtr-calls">
              <p style={{ fontSize: 'clamp(16px, 1.5vw, 22px)', color: 'rgba(255,255,255,0.85)', fontWeight: 700 }}>{first} called it on</p>
              <div className="rtr-calls-row">
                {calls.map((p, i) => (
                  <span key={p.id} className="rtr-call" style={{ ['--i' as string]: i, fontSize: 'clamp(18px, 1.8vw, 28px)' }}>
                    <Face name={p.name} src={p.avatar_url} size={44} /> {p.name.split(' ')[0]} <Check size={24} strokeWidth={3} />
                  </span>
                ))}
              </div>
            </div>
          ) : (
            view.picks_locked && <p className="rtr-sub" style={{ maxWidth: 'none', fontSize: 'clamp(16px, 1.5vw, 22px)' }}>A tricky one! The room kept {first} guessing.</p>
          )}
        </main>
      );
    }

    case 'board': {
      const rows = (view.leaderboard ?? []).slice(0, 8);
      return (
        <main className="rtr-stage">
          <p className="rtr-kicker">Leaderboard after question {view.q_index + 1}</p>
          <div className="rtr-board">
            {rows.map((r, i) => (
              <div key={r.player_id} className={`rtr-row${r.rank === 1 ? ' is-top' : ''}`} style={{ ['--i' as string]: i }}>
                <span className="rtr-rank">{r.rank}</span>
                <Face name={r.name} src={r.avatar_url} size={44} />
                {r.name}
                <span className="rtr-score">{r.score.toLocaleString()}</span>
              </div>
            ))}
          </div>
        </main>
      );
    }

    case 'podium': {
      const rows = view.leaderboard ?? [];
      const top = (rank: number) => rows.filter((r) => r.rank === rank);
      const step = (place: 1 | 2 | 3) => {
        const people = top(place);
        if (!people.length) return null;
        return (
          <div className={`rtr-step rtr-step--${place}`}>
            <div className="rtr-calls-row">
              {people.map((p) => (
                <Face key={p.player_id} name={p.name} src={p.avatar_url} size={place === 1 ? 110 : 84} />
              ))}
            </div>
            <b>{people.map((p) => p.name.split(' ')[0]).join(' & ')}</b>
            <small>{people[0]!.score.toLocaleString()}</small>
            <div className="rtr-step-block">{place}</div>
          </div>
        );
      };
      return (
        <main className="rtr-stage" style={{ justifyContent: 'flex-end', paddingBottom: 90 }}>
          <Confetti />
          <p className="rtr-kicker">The winners</p>
          <div className="rtr-podium">
            {step(2)}
            {step(1)}
            {step(3)}
          </div>
        </main>
      );
    }

    case 'finale': {
      const s = view.speaker;
      const pct = s?.percent ?? 0;
      return (
        <main className="rtr-stage">
          <Confetti count={120} />
          <div className="rtr-finale">
            <div style={{ display: 'grid', gap: 10, justifyItems: 'center' }}>
              <p className="rtr-kicker">The finale</p>
              <CountUp to={pct} />
              <p className="rtr-sub" style={{ fontSize: 'clamp(18px, 1.6vw, 26px)', maxWidth: 'none' }}>&ldquo;Our speaker read the room!&rdquo;</p>
            </div>
            <div>
              <h1 style={{ fontSize: 'clamp(30px, 3.6vw, 58px)', lineHeight: 1.05 }}>
                Thank you, <span style={{ color: 'var(--gold)' }}>{view.speaker_name}</span>
              </h1>
              <p className="rtr-sub" style={{ maxWidth: 'none', marginTop: 10, fontSize: 'clamp(16px, 1.4vw, 22px)' }}>
                {s ? `${s.right} of ${s.total} calls came true. ${s.line}` : ''}
              </p>
              <div className="rtr-titles">
                {[
                  ['Mind Reader', '80% and up', pct >= 80],
                  ['Sharp Eye', '50% to 79%', pct >= 50 && pct < 80],
                  ['Still Learning Us', 'under 50%', pct < 50],
                ].map(([t, sub, on]) => (
                  <div key={t as string} className={`rtr-title${on ? ' is-on' : ''}`}>
                    <b>{t}</b>
                    <small>{sub}</small>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </main>
      );
    }
    default:
      return null;
  }
}

function CountUp({ to }: { to: number }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const start = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / 2200);
      setN(Math.round(to * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return <p className="rtr-pct">{n}%</p>;
}
