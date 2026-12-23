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
  Square,
  Trash2,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { GAME_SITE_URL } from '@/lib/game/host-api';
import { DEFAULT_ROUND_TITLES, QUESTION_SECONDS, TITLE_BANDS } from '@/lib/rtr/logic';
import type { HostGameDetail, HostGameSummary, QuestionDraft, RankedRow, RtrView } from '@/lib/rtr/types';
import { Backdrop, Brand, Confetti, SHAPE_NAMES, ServerClock, Shape, TimerRing, api, useNow, usePolledView } from '../../../../room/ui';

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
  question: 'Playing',
  reveal: 'Playing',
  break: 'Playing',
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
          <p className="rtr-ed-sub">The speaker game. Two rounds of quick questions; on each one the speaker guesses who will get it right fastest.</p>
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
          <p className="rtr-ed-sub" style={{ marginBottom: 16 }}>Make one game for each speaker: 10 questions about their talk and 10 about EmmyTech.</p>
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
// Editor: a form for each question, in two rounds (forms first, as the user asked for game editors)
// ---------------------------------------------------------------------------------------

type Draft = Omit<QuestionDraft, 'round'>;
const blankQuestion = (): Draft => ({ prompt: '', options: ['', '', '', ''], correct: -1 });
const blanks = (n: number) => Array.from({ length: n }, blankQuestion);
const isFilled = (q: Draft) => Boolean(q.prompt.trim() || q.options.some((o) => o.trim()));

const ROUND_HINTS = ["Questions about the speaker's talk. Fill them in before the event, or during the talk.", 'Questions about EmmyTech: our shop, products, services and story.'];

function Editor({ id, onDone, onBack }: { id: string | null; onDone: (id: string | null) => void; onBack: () => void }) {
  const [loading, setLoading] = useState(Boolean(id));
  const [title, setTitle] = useState('Read the Room');
  const [speaker, setSpeaker] = useState('');
  const [seconds, setSeconds] = useState(QUESTION_SECONDS);
  const [roundTitles, setRoundTitles] = useState<[string, string]>([...DEFAULT_ROUND_TITLES]);
  const [rounds, setRounds] = useState<[Draft[], Draft[]]>(() => [blanks(10), blanks(10)]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!id) return;
    api<HostGameDetail>(HOST, 'detail', { id })
      .then((d) => {
        setTitle(d.title);
        setSpeaker(d.speaker_name);
        setSeconds(d.question_seconds);
        setRoundTitles(d.round_titles);
        const pad = (r: 1 | 2) => {
          const list = d.questions.filter((q) => q.round === r).map((q) => ({ prompt: q.prompt, options: [...q.options, '', '', ''].slice(0, 4), correct: q.correct }));
          return list.length ? list : blanks(1);
        };
        setRounds([pad(1), pad(2)]);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, [id]);

  const setRound = (r: 0 | 1, fn: (qs: Draft[]) => Draft[]) => setRounds((cur) => (r === 0 ? [fn(cur[0]), cur[1]] : [cur[0], fn(cur[1])]));
  const update = (r: 0 | 1, i: number, patch: Partial<Draft>) => setRound(r, (qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const move = (r: 0 | 1, i: number, d: number) =>
    setRound(r, (qs) => {
      const next = [...qs];
      const [q] = next.splice(i, 1);
      next.splice(i + d, 0, q!);
      return next;
    });

  // Untouched blank questions are left out, so empty slots never block saving.
  const filled = [rounds[0].filter(isFilled), rounds[1].filter(isFilled)] as const;
  const total = filled[0].length + filled[1].length;

  const save = async (open: boolean) => {
    setSaving(true);
    setError(null);
    try {
      const r = await api<{ id: string }>(HOST, 'save', {
        id,
        title,
        speaker_name: speaker,
        question_seconds: seconds,
        round_titles: roundTitles,
        questions: [...filled[0].map((q) => ({ ...q, round: 1 })), ...filled[1].map((q) => ({ ...q, round: 2 }))],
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
          <p className="rtr-ed-sub">One game for each speaker. Keep questions and answers short: everyone has {seconds} seconds to read and answer.</p>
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
          Seconds per question
          <input type="number" min={5} max={60} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} />
        </label>
      </div>

      {([0, 1] as const).map((r) => (
        <section key={r} style={{ display: 'grid', gap: 12 }}>
          <div className="rtr-ed-card rtr-ed-round">
            <span className="rtr-ed-roundno">Round {r + 1}</span>
            <label style={{ flex: 1 }}>
              Round name (shown on the big screen)
              <input
                type="text"
                value={roundTitles[r]}
                maxLength={60}
                onChange={(e) => setRoundTitles((cur) => (r === 0 ? [e.target.value, cur[1]] : [cur[0], e.target.value]))}
              />
            </label>
            <p className="rtr-ed-sub" style={{ flexBasis: '100%', margin: 0 }}>
              {ROUND_HINTS[r]} {filled[r].length} ready.
            </p>
          </div>

          {rounds[r].map((q, i) => (
            <div key={i} className="rtr-ed-card rtr-ed-q">
              <div className="rtr-ed-qhead">
                Round {r + 1} · Question {i + 1}
                <span className="rtr-ed-tools">
                  <button className="rtr-ed-icon" onClick={() => move(r, i, -1)} disabled={i === 0} aria-label="Move up">
                    <ArrowUp size={16} />
                  </button>
                  <button className="rtr-ed-icon" onClick={() => move(r, i, 1)} disabled={i === rounds[r].length - 1} aria-label="Move down">
                    <ArrowDown size={16} />
                  </button>
                  <button className="rtr-ed-icon" onClick={() => setRound(r, (qs) => qs.filter((_, j) => j !== i))} disabled={rounds[r].length === 1} aria-label="Delete question">
                    <Trash2 size={16} />
                  </button>
                </span>
              </div>
              <label>
                Question
                <input type="text" value={q.prompt} maxLength={200} onChange={(e) => update(r, i, { prompt: e.target.value })} />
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
                      onChange={(e) => update(r, i, { options: q.options.map((x, m) => (m === k ? e.target.value : x)) })}
                    />
                    <label className="rtr-ed-right">
                      <input type="radio" name={`right-${r}-${i}`} checked={q.correct === k} onChange={() => update(r, i, { correct: k })} />
                      Right
                    </label>
                  </div>
                ))}
              </div>
            </div>
          ))}

          <button className="rtr-ed-btn" style={{ justifySelf: 'start' }} onClick={() => setRound(r, (qs) => [...qs, blankQuestion()])} disabled={rounds[r].length >= 40}>
            <Plus size={16} /> Add a question to round {r + 1}
          </button>
        </section>
      ))}

      <p className="rtr-ed-sub" style={{ fontSize: 13 }}>
        Fill 2 to 4 answers and tick the right one. Empty answers and empty questions are left out. If a round has no questions, the game skips it.
      </p>

      {error && <p className="rtr-ed-error">{error}</p>}
      <div className="rtr-ed-row" style={{ position: 'sticky', bottom: 0, background: 'var(--background, #fff)', padding: '12px 0', borderTop: '1px solid #e2e8f0' }}>
        <span className="rtr-ed-sub" style={{ marginRight: 'auto' }}>
          {total} question{total === 1 ? '' : 's'} ready ({filled[0].length} + {filled[1].length})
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

  // Phones play on the public website, next to EmmyTechooooo! (emmytechnology.com/play).
  const joinUrl = view ? `${GAME_SITE_URL}/play/room/${view.pin}` : null;
  const speakerUrl = view && detail ? `${GAME_SITE_URL}/play/room/${view.pin}?s=${detail.speaker_token}` : null;
  const playing = view && (view.phase === 'question' || view.phase === 'reveal' || view.phase === 'break');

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
        </header>
        {!view ? (
          <main className="rtr-stage">{error ? <p className="rtr-error">{error}</p> : <Loader2 className="rtr-spin" size={40} />}</main>
        ) : (
          <Stage key={`${view.phase}:${view.question?.index ?? ''}`} view={view} clock={clock} joinUrl={joinUrl} />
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
          {playing && (
            <button className="rtr-btn rtr-btn--ghost rtr-btn--sm" onClick={() => act('end_now')} disabled={busy} title="Stop here and go to the results">
              <Square size={14} /> End game
            </button>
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
  const gold = (label: string, action: string, icon: React.ReactNode, disabled = false) => (
    <button className="rtr-btn rtr-btn--gold rtr-btn--sm" onClick={() => act(action)} disabled={busy || disabled}>
      {busy ? <Loader2 className="rtr-spin" size={15} /> : icon} {label}
    </button>
  );
  const ghost = (label: string, action: string) => (
    <button className="rtr-btn rtr-btn--ghost rtr-btn--sm" onClick={() => act(action)} disabled={busy}>
      <SkipForward size={15} /> {label}
    </button>
  );
  switch (view.phase) {
    case 'lobby':
      return gold('Start the game', 'start', <Play size={15} />, view.player_count < 2 || view.q_count === 0);
    case 'question':
      return ghost('Close this question', 'skip');
    case 'reveal':
      return ghost('Next now', 'skip');
    case 'break':
      return gold(`Start round 2`, 'next_round', <Play size={15} />);
    case 'board':
      return gold('See the winners', 'podium', <Trophy size={15} />);
    case 'podium':
      return gold("Speaker's score", 'finale', <Eye size={15} />);
    default:
      return null;
  }
}

function Board({ rows }: { rows: RankedRow[] }) {
  return (
    <div className="rtr-board">
      {rows.slice(0, 8).map((r, i) => (
        <div key={r.player_id} className={`rtr-row${r.rank === 1 && r.score > 0 ? ' is-top' : ''}`} style={{ ['--i' as string]: i }}>
          <span className="rtr-rank">{r.rank}</span>
          {r.name}
          <span style={{ marginLeft: 'auto', fontSize: '0.7em', opacity: 0.7, fontWeight: 600 }}>{r.correct} right</span>
          <span className="rtr-score" style={{ marginLeft: 18 }}>
            {r.score.toLocaleString()}
          </span>
        </div>
      ))}
    </div>
  );
}

function Stage({ view, clock, joinUrl }: { view: RtrView; clock: ServerClock; joinUrl: string | null }) {
  const now = useNow(clock, view.phase === 'question');
  const qr = useQr(view.phase === 'lobby' ? joinUrl : null);
  const first = view.speaker_name.split(' ')[0];
  const [t1, t2] = view.round_titles;
  const [n1, n2] = view.round_sizes;

  switch (view.phase) {
    case 'lobby':
      return (
        <main className="rtr-stage">
          <div className="rtr-join">
            <div className="rtr-qr">
              {/* eslint-disable-next-line @next/next/no-img-element -- QR is a data URL */}
              {qr ? <img src={qr} alt="QR code to join" /> : <div style={{ aspectRatio: '1' }} />}
            </div>
            <div style={{ display: 'grid', gap: 14 }}>
              <p className="rtr-kicker">After the talk with {view.speaker_name}</p>
              <h1 style={{ fontSize: 'clamp(36px, 5vw, 76px)', lineHeight: 1.02 }}>
                Read the <span style={{ color: 'var(--gold)' }}>Room</span>
              </h1>
              <p className="rtr-url">Scan the code, or go to {joinUrl?.replace(/^https?:\/\//, '').replace(/\/room\/.*/, '/room')} and type</p>
              <p className="rtr-pin">{view.pin}</p>
              <p className="rtr-sub" style={{ maxWidth: 'none' }}>
                {[n1 > 0 ? `Round 1: ${t1} (${n1})` : '', n2 > 0 ? `Round 2: ${t2} (${n2})` : ''].filter(Boolean).join(' · ')} · {view.question_seconds} seconds a question
              </p>
            </div>
          </div>
          <div className="rtr-faces">
            {(view.players ?? []).map((p) => (
              <span key={p.id} className="rtr-tag">
                {p.name}
              </span>
            ))}
            {(view.players ?? []).length === 0 && (
              <p className="rtr-sub" style={{ maxWidth: 'none' }}>
                Waiting for the team to join…
              </p>
            )}
          </div>
        </main>
      );

    case 'question': {
      const q = view.question!;
      const opens = q.opens_at ? Date.parse(q.opens_at) : 0;
      const closes = q.closes_at ? Date.parse(q.closes_at) : 0;
      if (now < opens) {
        // The question on its own first; the first question of a round also shows the round name.
        return (
          <main className="rtr-stage">
            {q.number === 1 ? (
              <p className="rtr-round-title">
                Round {q.round}: <span>{q.round_title}</span>
              </p>
            ) : (
              <p className="rtr-kicker">
                Round {q.round} · Question {q.number} of {q.round_size}
              </p>
            )}
            <p className="rtr-stage-q">{q.prompt}</p>
            <div className="rtr-loadbar" style={{ ['--d' as string]: `${Math.max(0, opens - now)}ms` }} />
          </main>
        );
      }
      return (
        <main className="rtr-stage" style={{ justifyContent: 'flex-start', paddingTop: '2vh' }}>
          <p className="rtr-kicker">
            Round {q.round} · Question {q.number} of {q.round_size}
          </p>
          <p className="rtr-stage-q" style={{ animation: 'none' }}>
            {q.prompt}
          </p>
          <div className="rtr-qmeta">
            <TimerRing left={Math.max(0, (closes - now) / 1000)} total={view.question_seconds} size={120} />
            <div className="rtr-stat">
              <div>
                <small>Answers</small>
                <b>
                  {view.answered_now}/{view.player_count}
                </b>
              </div>
            </div>
          </div>
          <div className="rtr-answers">
            {q.options.map((o, i) => (
              <div key={i} className={`rtr-answer rtr-o${i}`} style={{ ['--i' as string]: i }}>
                <Shape i={i} />
                {o}
              </div>
            ))}
          </div>
          <p className="rtr-sub" style={{ maxWidth: 'none' }}>
            {first} is calling who gets this right fastest…
          </p>
        </main>
      );
    }

    case 'reveal': {
      const q = view.question!;
      const r = view.reveal;
      if (!r) return <main className="rtr-stage" />;
      return (
        <main className="rtr-stage" style={{ justifyContent: 'flex-start', paddingTop: '2vh' }}>
          <p className="rtr-stage-q" style={{ fontSize: 'clamp(24px, 3vw, 44px)', animation: 'none' }}>
            {q.prompt}
          </p>
          <div className="rtr-answers">
            {q.options.map((o, i) => (
              <div key={i} className={`rtr-answer rtr-o${i}${i === r.correct_index ? ' is-right' : ' is-dim'}`} style={{ ['--i' as string]: 0, animation: 'none' }}>
                <Shape i={i} />
                {o}
                <span className="rtr-count">
                  {i === r.correct_index && <Check size={28} strokeWidth={3} style={{ verticalAlign: 'middle', marginRight: 6 }} />}
                  {r.counts[i] ?? 0}
                </span>
              </div>
            ))}
          </div>
          <div className="rtr-reveal-row">
            <div className="rtr-fastest">
              <p className="rtr-kicker">Fastest right</p>
              {r.fastest.length === 0 && <p style={{ fontWeight: 700 }}>Nobody got this one!</p>}
              {r.fastest.map((f, i) => (
                <div key={f.id} className="rtr-fast" style={{ ['--i' as string]: i }}>
                  <span className="rtr-rank">{i + 1}</span>
                  {f.name}
                  <span className="rtr-mono" style={{ marginLeft: 'auto', color: 'var(--gold)' }}>
                    {f.seconds.toFixed(1)}s
                  </span>
                </div>
              ))}
            </div>
            {(r.speaker_hits ?? []).length > 0 && (
              <div className="rtr-hit">
                <Eye size={34} />
                <div>
                  <p className="rtr-kicker">{first} called it!</p>
                  <p style={{ fontWeight: 800, fontSize: 'clamp(22px, 2.4vw, 36px)' }}>
                    {r.speaker_hits.map((h) => h.name).join(' & ')}{' '}
                    <Check size={30} strokeWidth={3} style={{ verticalAlign: 'middle', color: 'var(--gold)' }} />
                  </p>
                </div>
              </div>
            )}
          </div>
        </main>
      );
    }

    case 'break': {
      const calls = view.calls_true ?? [];
      const hitCount = calls.reduce((s, c) => s + c.times, 0);
      return (
        <main className="rtr-stage" style={{ justifyContent: 'flex-start', paddingTop: '2vh' }}>
          <p className="rtr-kicker">End of round 1</p>
          <Board rows={view.leaderboard ?? []} />
          <p className="rtr-sub" style={{ maxWidth: 'none', fontSize: 'clamp(16px, 1.5vw, 24px)' }}>
            {hitCount > 0 ? `${first} has called it ${hitCount} ${hitCount === 1 ? 'time' : 'times'} so far.` : `${first} is still reading the room…`}
          </p>
          <p className="rtr-round-title">
            Next, round 2: <span>{t2}</span>
          </p>
        </main>
      );
    }

    case 'board':
      return (
        <main className="rtr-stage">
          <p className="rtr-stage-q" style={{ fontSize: 'clamp(30px, 4vw, 60px)' }}>
            That&apos;s all the questions!
          </p>
          <Board rows={view.leaderboard ?? []} />
        </main>
      );

    case 'podium': {
      const rows = view.leaderboard ?? [];
      const step = (place: 1 | 2 | 3) => {
        const people = rows.filter((r) => r.rank === place);
        if (!people.length) return null;
        return (
          <div className={`rtr-step rtr-step--${place}`}>
            <b style={{ fontSize: place === 1 ? 'clamp(24px, 2.6vw, 40px)' : undefined }}>{people.map((p) => p.name).join(' & ')}</b>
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
      const calls = view.calls_true ?? [];
      if (!s) {
        return (
          <main className="rtr-stage">
            <Confetti count={120} />
            <h1 style={{ fontSize: 'clamp(36px, 5vw, 76px)', lineHeight: 1.05 }}>
              Thank you, <span style={{ color: 'var(--gold)' }}>{view.speaker_name}</span>
            </h1>
          </main>
        );
      }
      const pct = s.percent;
      return (
        <main className="rtr-stage">
          <Confetti count={120} />
          <div className="rtr-finale">
            <div style={{ display: 'grid', gap: 10, justifyItems: 'center' }}>
              <p className="rtr-kicker">The finale</p>
              <CountUp to={pct} />
              <p className="rtr-sub" style={{ fontSize: 'clamp(18px, 1.6vw, 26px)', maxWidth: 'none' }}>
                &ldquo;Our speaker read the room!&rdquo;
              </p>
            </div>
            <div style={{ display: 'grid', gap: 14 }}>
              <h1 style={{ fontSize: 'clamp(30px, 3.6vw, 58px)', lineHeight: 1.05 }}>
                Thank you, <span style={{ color: 'var(--gold)' }}>{view.speaker_name}</span>
              </h1>
              {calls.length > 0 ? (
                <div className="rtr-calls" style={{ alignItems: 'flex-start' }}>
                  <p style={{ fontSize: 'clamp(16px, 1.5vw, 22px)', color: 'rgba(255,255,255,0.85)', fontWeight: 700 }}>{first} called it on</p>
                  <div className="rtr-calls-row" style={{ justifyContent: 'flex-start' }}>
                    {calls.map((p, i) => (
                      <span key={p.id} className="rtr-call" style={{ ['--i' as string]: i, fontSize: 'clamp(18px, 1.8vw, 28px)' }}>
                        {p.name} {p.times > 1 && <small style={{ fontSize: '0.7em', opacity: 0.85 }}>×{p.times}</small>} <Check size={24} strokeWidth={3} />
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="rtr-sub" style={{ maxWidth: 'none', fontSize: 'clamp(16px, 1.4vw, 22px)' }}>
                  The room kept {first} guessing!
                </p>
              )}
              <div className="rtr-titles">
                {TITLE_BANDS.map((b) => (
                  <div key={b.title} className={`rtr-title${b.title === s.title ? ' is-on' : ''}`}>
                    <b>{b.title}</b>
                    <small>{b.label}</small>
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
