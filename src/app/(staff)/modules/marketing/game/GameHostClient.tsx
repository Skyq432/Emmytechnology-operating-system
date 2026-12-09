'use client';

/* eslint-disable react-hooks/set-state-in-effect, react-hooks/refs, react-hooks/immutability --
   Ported unchanged from the website's tested game host (emmytech-Website-V2 app/play). These
   effects load data and follow the server clock; rewriting them is not part of this change. */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Banknote,
  Check,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Download,
  Expand,
  ExternalLink,
  Gamepad2,
  Gift,
  Loader2,
  MessageCircle,
  MonitorPlay,
  Pause,
  Pencil,
  Percent,
  Play,
  Plus,
  RotateCcw,
  Search,
  Smartphone,
  Square,
  Store,
  Target,
  Ticket,
  Timer,
  Trash2,
  Trophy,
  Tv,
  Users,
  Zap,
} from 'lucide-react';
import { ServerClock, useServerNow } from '@/lib/game/clock';
import { EMMYTECH_ROUND_QUESTIONS, GAME_SITE_URL, HostAuthError, MAX_ROUNDS, downloadLeadsCsv, hostCall, parseQuestionText } from '@/lib/game/host-api';
import {
  DEFAULT_ROUNDS,
  DEFAULT_ROUND_SECONDS,
  OPTION_LETTERS,
  placeName,
  type ClaimInfo,
  type HostOverview,
  type ExportRow,
  type GameSettings,
  type HostGameDetail,
  type HostGameSummary,
  type HostLive,
  type QuestionDraft,
  type QuizState,
} from '@/lib/game/types';
import { Backdrop, Wordmark } from './ui/Brand';
import { ClaimSaleBox, CrmPanel, EventPanel } from './GameOsPanels';
import { BreakStage, LobbyStage, PodiumStage, RoundStage, StageFrame } from './ui/Stage';

type View =
  | { name: 'games' }
  | { name: 'room'; gameId: string }
  | { name: 'edit'; gameId: string | null }
  | { name: 'live'; gameId: string }
  | { name: 'claims' };

// Staff sign in to Emmytech OS; the Marketing layout and /api/marketing/game check access,
// so there is no separate host password here.
export default function GameHostClient() {
  const [checked, setChecked] = useState(false);
  const [view, setView] = useState<View>({ name: 'games' });
  const [authMessage, setAuthMessage] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const live = params.get('live');
    const room = params.get('room');
    if (live) setView({ name: 'live', gameId: live });
    else if (room) setView({ name: 'room', gameId: room });
    else if (params.get('claims')) setView({ name: 'claims' });
    setChecked(true);
  }, []);

  const go = useCallback((next: View) => {
    setView(next);
    const url =
      next.name === 'live' ? `?live=${next.gameId}` : next.name === 'room' ? `?room=${next.gameId}` : next.name === 'claims' ? '?claims=1' : window.location.pathname;
    window.history.replaceState(null, '', url);
  }, []);

  const onAuthError = useCallback((e: unknown) => {
    if (e instanceof HostAuthError) setAuthMessage(e.message);
  }, []);

  if (!checked) return null;
  if (authMessage)
    return (
      <div className="qz-root qz-in-os">
      <main className="qz-login">
        <div className="qz-login-card">
          <div className="qz-sky">
            <Backdrop />
            <img className="qz-logo" src="/images/emmy-logo-on-dark.png" alt="Emmy Technology" />
            <Wordmark size="md" />
          </div>
          <div style={{ padding: 24 }}>
            <p className="qz-error">{authMessage}</p>
            <p className="qz-hint">Sign in again, or ask an admin for Marketing access.</p>
            <button className="qz-btn qz-btn--block" onClick={() => window.location.reload()}>
              Try again
            </button>
          </div>
        </div>
      </main>
      </div>
    );

  // The presenter covers the whole screen (for the projector); every other view sits inside
  // the Emmytech OS page.
  if (view.name === 'live')
    return (
      <div className="qz-root">
        <Presenter gameId={view.gameId} onExit={() => go({ name: 'room', gameId: view.gameId })} onAuthError={onAuthError} />
      </div>
    );
  return (
    <div className="qz-root qz-in-os">
      {view.name === 'edit' ? (
        <Editor gameId={view.gameId} onDone={() => go({ name: 'games' })} onAuthError={onAuthError} />
      ) : view.name === 'room' ? (
        <GameRoom gameId={view.gameId} go={go} onAuthError={onAuthError} />
      ) : view.name === 'claims' ? (
        <ClaimsDesk onExit={() => go({ name: 'games' })} onAuthError={onAuthError} />
      ) : (
        <Games go={go} onAuthError={onAuthError} />
      )}
    </div>
  );
}

/* ------------------------------- games list ------------------------------- */

function Games({
  go,
  onAuthError,
}: {
  go: (v: View) => void;
  onAuthError: (e: unknown) => void;
}) {
  const [games, setGames] = useState<HostGameSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setGames(await hostCall<HostGameSummary[]>('list'));
      setError(null);
    } catch (e) {
      onAuthError(e);
      setError(e instanceof Error ? e.message : 'Could not load games.');
    }
  }, [onAuthError]);

  useEffect(() => {
    void load();
  }, [load]);

  const exportGame = async (g: HostGameSummary) => {
    setBusyId(g.id);
    try {
      const rows = await hostCall<ExportRow[]>('export', { p_game_id: g.id });
      downloadLeadsCsv(rows, g.pin, g.title);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed.');
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (g: HostGameSummary) => {
    if (confirmDelete !== g.id) return setConfirmDelete(g.id);
    setBusyId(g.id);
    try {
      await hostCall('delete', { p_game_id: g.id });
      setConfirmDelete(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Delete failed.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <main className="qz-console">
      <div className="qz-console-head">
        <div className="qz-console-title">
          <img className="qz-logo" src="/images/emmy-logo-on-light.png" alt="Emmy Technology" />
          <Wordmark size="sm" tone="dark" />
        </div>
        <div className="qz-row">
          <button className="qz-btn qz-btn--small" onClick={() => go({ name: 'edit', gameId: null })}>
            <Plus size={17} /> New game
          </button>
          <button className="qz-btn qz-btn--small qz-btn--ghost" onClick={() => go({ name: 'claims' })}>
            <Ticket size={16} /> Claims desk
          </button>
        </div>
      </div>

      <section className="qz-panel">
        <div className="qz-panel-head">
          <div>
            <h2>Your games</h2>
            <p className="qz-hint">Open a game room to see its numbers, links and players.</p>
          </div>
        </div>
        {error && <p className="qz-error">{error}</p>}
        {!games && !error && <Loader2 className="qz-spin" />}
        {games && games.length === 0 && (
          <p className="qz-hint">No games yet. Create one, add your questions, then open it on the big screen.</p>
        )}
        <div className="qz-games">
          {games?.map((g) => (
            <div key={g.id} className="qz-game-row">
              <span className="qz-iconchip qz-tone-0">
                <Gamepad2 size={18} />
              </span>
              <div>
                <h3>
                  <button onClick={() => go({ name: 'room', gameId: g.id })}>{g.title}</button>
                </h3>
                <div className="qz-game-meta">
                  <span className={`qz-chip qz-chip--${g.phase}`}>{g.phase === 'round' || g.phase === 'break' ? 'live' : g.phase}</span>
                  <span>PIN {g.pin}</span>
                  <span>{g.question_count} questions</span>
                  <span>{g.player_count} players</span>
                  {g.partner_name && <span>with {g.partner_name}</span>}
                </div>
                {g.player_count > 0 && (
                  <div className="qz-game-meta qz-game-stats">
                    <span>{pct(g.opt_in_count, g.player_count)} WhatsApp opt-in</span>
                    <span>
                      {g.messaged_count} messaged us ({pct(g.messaged_count, g.player_count)})
                    </span>
                    <span>
                      {g.stand_count + g.shop_count} used the discount ({g.stand_count} stand · {g.shop_count} shop)
                    </span>
                    <span>₦{Number(g.sales_total).toLocaleString()} sales from codes</span>
                  </div>
                )}
              </div>
              <div className="qz-game-actions">
                <button className="qz-btn qz-btn--small" onClick={() => go({ name: 'room', gameId: g.id })}>
                  <Gamepad2 size={16} /> Game room
                </button>
                <button className="qz-btn qz-btn--small qz-btn--ghost" onClick={() => go({ name: 'live', gameId: g.id })}>
                  <Play size={15} /> Present
                </button>
                <button className="qz-btn qz-btn--small qz-btn--ghost" onClick={() => go({ name: 'edit', gameId: g.id })}>
                  <Pencil size={15} /> Edit
                </button>
                <button className="qz-btn qz-btn--small qz-btn--ghost" disabled={busyId === g.id || g.player_count === 0} onClick={() => exportGame(g)}>
                  <Download size={15} /> Leads CSV
                </button>
                <button
                  className={`qz-btn qz-btn--small ${confirmDelete === g.id ? 'qz-btn--danger' : 'qz-btn--ghost'}`}
                  disabled={busyId === g.id}
                  onClick={() => remove(g)}
                  onBlur={() => setConfirmDelete(null)}
                >
                  <Trash2 size={15} /> {confirmDelete === g.id ? 'Click again to delete' : 'Delete'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}

const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : '0%');

/* ------------------------------- editor ------------------------------- */

const emptyQuestion = (round = 0): QuestionDraft => ({ round, prompt: '', options: ['', '', '', ''], correct_index: 0, time_limit: 20 });
const padOptions = (q: QuestionDraft): QuestionDraft => ({ ...q, options: [...q.options, '', '', ''].slice(0, Math.max(4, q.options.length)) });

interface SettingsDraft {
  prizes: [string, string, string];
  mystery_prize: string;
  mystery_count: string;
  discount_stand: string;
  discount_shop: string;
  claim_days: number;
}

const emptySettings = (): SettingsDraft => ({ prizes: ['', '', ''], mystery_prize: '', mystery_count: '', discount_stand: '', discount_shop: '', claim_days: 7 });

const settingsFrom = (s: GameSettings): SettingsDraft => ({
  prizes: [s.prizes[0] ?? '', s.prizes[1] ?? '', s.prizes[2] ?? ''],
  mystery_prize: s.mystery_prize ?? '',
  mystery_count: s.mystery_count === null ? '' : String(s.mystery_count),
  discount_stand: s.discount_stand ?? '',
  discount_shop: s.discount_shop ?? '',
  claim_days: s.claim_days,
});

const ROUND_HINTS: Record<string, string> = {
  "the ceo's presentation": 'Write these from the CEO’s talk once it is final.',
  'the event': 'Questions about the event and its partner.',
  'emmy technology': 'Our products, services and shops.',
};

function Editor({
  gameId,
  onDone,
  onAuthError,
}: {
  gameId: string | null;
  onDone: () => void;
  onAuthError: (e: unknown) => void;
}) {
  const [title, setTitle] = useState(gameId ? '' : 'EmmyTechooooo!');
  const [partner, setPartner] = useState('');
  const [maxPlayers, setMaxPlayers] = useState(1500);
  const [rounds, setRounds] = useState<string[]>(gameId ? [] : [...DEFAULT_ROUNDS]);
  // Seconds on each round's clock, in round order.
  const [roundSecs, setRoundSecs] = useState<number[]>([]);
  const [settings, setSettings] = useState<SettingsDraft>(emptySettings);
  const [questions, setQuestions] = useState<QuestionDraft[]>(() => (gameId ? [] : [emptyQuestion(0)]));
  const [loading, setLoading] = useState(!!gameId);
  // The question to put the cursor in once it is on screen (after "Add a question").
  const focusNext = useRef<number | null>(null);
  const [locked, setLocked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importErrors, setImportErrors] = useState<string[]>([]);

  useEffect(() => {
    if (!gameId) return;
    hostCall<HostGameDetail>('get', { p_game_id: gameId })
      .then((g) => {
        setTitle(g.title);
        setPartner(g.partner_name ?? '');
        setMaxPlayers(g.max_players);
        setRounds(g.rounds);
        setRoundSecs(g.round_seconds ?? []);
        setSettings(settingsFrom(g.settings));
        setQuestions(g.questions.length ? g.questions.map(padOptions) : [emptyQuestion(0)]);
        setLocked(g.locked);
      })
      .catch((e) => {
        onAuthError(e);
        setError(e instanceof Error ? e.message : 'Could not load this game.');
      })
      .finally(() => setLoading(false));
  }, [gameId, onAuthError]);

  const groups = rounds.length ? rounds.map((name, r) => ({ r, name })) : [{ r: 0, name: '' }];

  const update = (i: number, patch: Partial<QuestionDraft>) => setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));

  // Swap with the nearest question in the same round.
  const move = (i: number, dir: -1 | 1) =>
    setQuestions((qs) => {
      let j = i + dir;
      while (j >= 0 && j < qs.length && qs[j].round !== qs[i].round) j += dir;
      if (j < 0 || j >= qs.length) return qs;
      const next = [...qs];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const addQuestion = (round: number) => {
    focusNext.current = questions.length;
    setQuestions((qs) => [...qs, emptyQuestion(round)]);
  };
  useEffect(() => {
    if (focusNext.current == null) return;
    const el = document.getElementById(`qz-q-${focusNext.current}`);
    focusNext.current = null;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      (el as HTMLTextAreaElement).focus({ preventScroll: true });
    }
  }, [questions.length]);
  // The round being worked on: that of the last question in the list.
  const workingRound = questions.length ? questions[questions.length - 1].round : 0;

  const secsFor = (r: number) => roundSecs[r] ?? DEFAULT_ROUND_SECONDS;
  const setSecs = (r: number, secs: number) =>
    setRoundSecs((xs) => Array.from({ length: Math.max(xs.length, r + 1) }, (_, k) => (k === r ? secs : (xs[k] ?? DEFAULT_ROUND_SECONDS))));
  const renameRound = (r: number, name: string) => setRounds((rs) => rs.map((x, k) => (k === r ? name : x)));
  const addRound = () => setRounds((rs) => (rs.length < MAX_ROUNDS ? [...rs, `Round ${rs.length + 1}`] : rs));
  const removeRound = (r: number) => {
    setRounds((rs) => rs.filter((_, k) => k !== r));
    setRoundSecs((xs) => xs.filter((_, k) => k !== r));
    setQuestions((qs) => qs.map((q) => (q.round > r ? { ...q, round: q.round - 1 } : q)));
  };

  const addStarter = () => {
    // Into the Emmy Technology round, or the last round if there is none by that name.
    const emmy = rounds.findIndex((r) => /emmy/i.test(r));
    const round = emmy >= 0 ? emmy : Math.max(0, rounds.length - 1);
    setQuestions((qs) => [...qs.filter((q) => q.prompt.trim()), ...EMMYTECH_ROUND_QUESTIONS.map((q) => padOptions({ ...q, round }))]);
  };

  const runImport = (replace: boolean) => {
    const { questions: parsed, rounds: nextRounds, errors } = parseQuestionText(importText, rounds);
    setImportErrors(errors);
    if (errors.length || !parsed.length) return;
    setRounds(nextRounds);
    setQuestions((qs) => [...(replace ? [] : qs.filter((q) => q.prompt.trim())), ...parsed.map(padOptions)]);
    setImportText('');
    setImportOpen(false);
  };

  const save = async () => {
    setError(null);
    if (!title.trim()) return setError('Give the game a title.');
    const cleanRounds = rounds.map((r) => r.trim());
    if (cleanRounds.some((r) => !r)) return setError('Every round needs a name.');
    const cleaned: QuestionDraft[] = [];
    if (!locked) {
      // Play order: round by round, keeping the order inside each round.
      const ordered = questions.map((q, i) => ({ q, i })).sort((a, b) => a.q.round - b.q.round || a.i - b.i);
      for (const { q } of ordered) {
        if (!q.prompt.trim() && q.options.every((o) => !o.trim())) continue;
        const n = cleaned.length + 1;
        const kept = q.options.map((o, idx) => ({ o: o.trim(), idx })).filter((x) => x.o);
        if (!q.prompt.trim()) return setError(`Question ${n} has no question text.`);
        if (kept.length < 2) return setError(`Question ${n} (“${q.prompt.slice(0, 40)}”) needs at least 2 answers.`);
        const correct = kept.findIndex((x) => x.idx === q.correct_index);
        if (correct < 0) return setError(`Question ${n} (“${q.prompt.slice(0, 40)}”): the answer marked correct is empty.`);
        cleaned.push({ round: q.round, prompt: q.prompt.trim(), options: kept.map((x) => x.o), correct_index: correct, time_limit: q.time_limit });
      }
      if (!cleaned.length) return setError('Add at least one question.');
    }
    const mysteryCount = settings.mystery_count.trim();
    if (mysteryCount && !/^\d+$/.test(mysteryCount)) return setError('“How many mystery prizes” must be a whole number.');
    setSaving(true);
    try {
      await hostCall('save', {
        p_game_id: gameId,
        p_title: title.trim(),
        p_partner_name: partner.trim() || null,
        p_questions: cleaned,
        p_max_players: maxPlayers,
        p_rounds: cleanRounds,
        p_settings: {
          prizes: settings.prizes.map((p) => p.trim()),
          mystery_prize: settings.mystery_prize.trim() || null,
          mystery_count: mysteryCount ? Number(mysteryCount) : null,
          discount_stand: settings.discount_stand.trim() || null,
          discount_shop: settings.discount_shop.trim() || null,
          claim_days: settings.claim_days,
          round_seconds: Array.from({ length: Math.max(cleanRounds.length, 1) }, (_, r) => secsFor(r)),
        },
      });
      onDone();
    } catch (e) {
      onAuthError(e);
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  if (loading)
    return (
      <main className="qz-console">
        <Loader2 className="qz-spin" />
      </main>
    );

  const setSetting = (patch: Partial<SettingsDraft>) => setSettings((s) => ({ ...s, ...patch }));
  const filled = questions.filter((q) => q.prompt.trim()).length;

  return (
    <main className="qz-console">
      <div className="qz-console-head">
        <button className="qz-btn qz-btn--small qz-btn--ghost" onClick={onDone}>
          <ArrowLeft size={16} /> All games
        </button>
        <img className="qz-logo" src="/images/emmy-logo-on-light.png" alt="Emmy Technology" />
      </div>

      {locked && (
        <p className="qz-error">
          This game has been played, so the rounds and questions are locked (reset it on the presenter screen to change them). Prizes and
          the discount can still be changed.
        </p>
      )}

      <section className="qz-panel">
        <h2>{gameId ? 'Edit game' : 'New game'}</h2>
        <div className="qz-editor-grid">
          <div className="qz-field">
            <label htmlFor="qz-title">Game title</label>
            <input id="qz-title" className="qz-input" maxLength={120} placeholder="EmmyTechooooo!" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="qz-field">
            <label htmlFor="qz-partner">Event / partner (optional)</label>
            <input id="qz-partner" className="qz-input" maxLength={120} placeholder="Shown as “Emmy Technology × …”" value={partner} onChange={(e) => setPartner(e.target.value)} />
          </div>
        </div>
        <div className="qz-row">
          <label className="qz-hint" htmlFor="qz-max">
            Player limit
          </label>
          <input
            id="qz-max"
            className="qz-select"
            type="number"
            min={1}
            max={10000}
            value={maxPlayers}
            onChange={(e) => setMaxPlayers(Math.max(1, Math.min(10000, Number(e.target.value) || 1)))}
            style={{ width: 110 }}
          />
        </div>
      </section>

      <section className="qz-panel">
        <h2>Prizes and discount</h2>
        <p className="qz-hint" style={{ marginTop: -6, marginBottom: 14 }}>
          The CEO decides these. Leave a box empty until it is decided; you can change them at any time, even after the game.
        </p>
        <div className="qz-editor-grid qz-editor-grid--3">
          {(['1st place', '2nd place', '3rd place'] as const).map((label, k) => (
            <div key={label} className="qz-field">
              <label htmlFor={`qz-prize-${k}`}>{label} prize</label>
              <input
                id={`qz-prize-${k}`}
                className="qz-input"
                maxLength={160}
                placeholder="e.g. A power bank"
                value={settings.prizes[k]}
                onChange={(e) => {
                  const prizes = [...settings.prizes] as SettingsDraft['prizes'];
                  prizes[k] = e.target.value;
                  setSetting({ prizes });
                }}
              />
            </div>
          ))}
        </div>
        <p className="qz-hint">The top 3 prizes show on the big screen before the game and on the winners’ phones.</p>
        <div className="qz-editor-grid" style={{ marginTop: 14 }}>
          <div className="qz-field">
            <label htmlFor="qz-mystery">Mystery prize (what we give)</label>
            <input id="qz-mystery" className="qz-input" maxLength={160} placeholder="e.g. Earbuds" value={settings.mystery_prize} onChange={(e) => setSetting({ mystery_prize: e.target.value })} />
            <small>Never shown to players. They find out in the WhatsApp chat.</small>
          </div>
          <div className="qz-field">
            <label htmlFor="qz-mystery-count">How many mystery prizes</label>
            <input
              id="qz-mystery-count"
              className="qz-input"
              inputMode="numeric"
              placeholder="e.g. 50"
              value={settings.mystery_count}
              onChange={(e) => setSetting({ mystery_count: e.target.value.replace(/\D/g, '').slice(0, 6) })}
            />
            <small>First to message, first to claim. After these run out, everyone who messages gets the discount.</small>
          </div>
          <div className="qz-field">
            <label>Discounts and event location</label>
            <p className="qz-hint">
              {settings.discount_stand || settings.discount_shop
                ? [settings.discount_stand, settings.discount_shop].filter(Boolean).join(' · ')
                : 'Not set yet.'}{' '}
              Set the stand and shop percentages and the event location in this game’s Game room (Event, discounts and stand stock), so
              Sales applies them exactly.
            </p>
          </div>
        </div>
        <div className="qz-row" style={{ marginTop: 6 }}>
          <label className="qz-hint" htmlFor="qz-days">
            Codes can be used for
          </label>
          <input
            id="qz-days"
            className="qz-select"
            type="number"
            min={1}
            max={90}
            value={settings.claim_days}
            onChange={(e) => setSetting({ claim_days: Math.max(1, Math.min(90, Number(e.target.value) || 7)) })}
            style={{ width: 80 }}
          />
          <span className="qz-hint">days after the game</span>
        </div>
      </section>

      <fieldset disabled={locked} className="qz-fieldset">
        <section className="qz-panel">
          <div className="qz-qcard-head" style={{ marginBottom: 10 }}>
            <h2 style={{ margin: 0 }}>Rounds</h2>
            <div className="qz-row">
              {rounds.length < MAX_ROUNDS && (
                <button className="qz-btn qz-btn--small qz-btn--ghost" onClick={addRound}>
                  <Plus size={15} /> Add round
                </button>
              )}
              {rounds.length === 0 && (
                <button className="qz-btn qz-btn--small qz-btn--ghost" onClick={() => (setRounds([...DEFAULT_ROUNDS]), setRoundSecs([]))}>
                  Use the 3 event rounds
                </button>
              )}
            </div>
          </div>
          <p className="qz-hint" style={{ marginBottom: 12 }}>
            Rounds are played in this order with one leaderboard. Each round has one clock: players answer its questions at their own
            speed, and the round ends when everyone is done or the clock runs out. Then a 10-second break and the next round starts by
            itself.
          </p>
          {rounds.length === 0 && (
            <div className="qz-row">
              <span className="qz-hint">No rounds: the questions play as one round with a clock of</span>
              <RoundSecsSelect value={secsFor(0)} onChange={(v) => setSecs(0, v)} />
            </div>
          )}
          <div style={{ display: 'grid', gap: 8 }}>
            {rounds.map((name, r) => {
              const used = questions.filter((q) => q.round === r && q.prompt.trim()).length;
              return (
                <div key={r} className="qz-row qz-round-edit">
                  <span className="qz-round-num">{r + 1}</span>
                  <input className="qz-input" maxLength={60} value={name} onChange={(e) => renameRound(r, e.target.value)} aria-label={`Round ${r + 1} name`} />
                  <RoundSecsSelect value={secsFor(r)} onChange={(v) => setSecs(r, v)} label={`Round ${r + 1} clock`} />
                  <span className="qz-hint" style={{ minWidth: 150 }}>
                    {used} {used === 1 ? 'question' : 'questions'}
                    {used > 0 ? ` · about ${Math.round(secsFor(r) / used)} s each` : ''}
                  </span>
                  <button
                    className="qz-icon-btn"
                    aria-label={`Remove round ${r + 1}`}
                    title={used ? 'Move or delete this round’s questions first' : 'Remove round'}
                    disabled={used > 0}
                    onClick={() => removeRound(r)}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        <section className="qz-panel">
          <div className="qz-qcard-head" style={{ marginBottom: 14 }}>
            <h2 style={{ margin: 0 }}>Questions ({filled})</h2>
            <div className="qz-row">
              <button className="qz-btn qz-btn--small" onClick={() => addQuestion(workingRound)}>
                <Plus size={16} /> Add a question
              </button>
              <button className="qz-link qz-link--quiet" onClick={() => setImportOpen((v) => !v)}>
                <ClipboardPaste size={14} /> {importOpen ? 'Close paste box' : 'Paste many at once'}
              </button>
              {!questions.some((q) => EMMYTECH_ROUND_QUESTIONS.some((s) => s.prompt === q.prompt)) && (
                <button className="qz-btn qz-btn--small qz-btn--ghost" onClick={addStarter}>
                  <Store size={15} /> Add Emmy Technology questions
                </button>
              )}
            </div>
          </div>

          <p className="qz-hint" style={{ marginTop: -6, marginBottom: 14 }}>
            Type each question, fill in 2 to 4 answers, tick the right one and pick its round. Answers show on phones in the order you type them.
          </p>

          {importOpen && (
            <div className="qz-qcard" style={{ marginBottom: 14 }}>
              <p className="qz-hint">
                For many questions at once, e.g. from a document. Put each answer on its own line starting with <code>-</code>, the right one with{' '}
                <code>*</code>, and a blank line between questions. A line like <code># Round 2: The event</code> starts a round.
              </p>
              <small className="qz-paste-example-label">Example</small>
              <pre className="qz-paste-example">{'Liquid spilled on your laptop. What do you do first?\n- Test if it still works\n* Switch it off immediately\n- Plug in the charger'}</pre>
              <textarea
                className="qz-input"
                style={{ minHeight: 200, fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 14 }}
                placeholder="Paste your questions here"
                aria-label="Paste questions"
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
              />
              {importErrors.map((err) => (
                <p key={err} className="qz-error" style={{ margin: 0 }}>
                  {err}
                </p>
              ))}
              <div className="qz-row">
                <button className="qz-btn qz-btn--small" onClick={() => runImport(false)} disabled={!importText.trim()}>
                  Add these questions
                </button>
                <button className="qz-btn qz-btn--small qz-btn--ghost" onClick={() => runImport(true)} disabled={!importText.trim()}>
                  Replace all questions
                </button>
              </div>
            </div>
          )}

          {groups.map(({ r, name }) => {
            const inRound = questions.map((q, i) => ({ q, i })).filter((x) => x.q.round === r);
            return (
              <div key={r} className="qz-round-group">
                {name && (
                  <div className="qz-round-group-head">
                    <span className={`qz-chip qz-tone-${r % 4}`}>
                      Round {r + 1} · {name}
                    </span>
                    {inRound.length === 0 && <span className="qz-hint">{ROUND_HINTS[name.toLowerCase()] ?? 'No questions yet.'} A round with no questions is skipped.</span>}
                  </div>
                )}
                <div style={{ display: 'grid', gap: 14 }}>
                  {inRound.map(({ q, i }, k) => (
                    <div key={i} className="qz-qcard">
                      <div className="qz-qcard-head">
                        <strong>Question {k + 1}</strong>
                        <div className="qz-row" style={{ gap: 6 }}>
                          {rounds.length > 0 && (
                            <label className="qz-round-pick">
                              <span>Round</span>
                              <select className="qz-select" aria-label="Round" value={q.round} onChange={(e) => update(i, { round: Number(e.target.value) })}>
                                {rounds.map((rn, ri) => (
                                  <option key={ri} value={ri}>
                                    {ri + 1} · {rn || `Round ${ri + 1}`}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                          <button className="qz-icon-btn" aria-label="Move up" disabled={k === 0} onClick={() => move(i, -1)}>
                            <ArrowUp size={16} />
                          </button>
                          <button className="qz-icon-btn" aria-label="Move down" disabled={k === inRound.length - 1} onClick={() => move(i, 1)}>
                            <ArrowDown size={16} />
                          </button>
                          <button className="qz-icon-btn" aria-label="Delete question" onClick={() => setQuestions((qs) => qs.filter((_, j) => j !== i))}>
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </div>
                      <textarea
                        id={`qz-q-${i}`}
                        className="qz-input"
                        maxLength={300}
                        placeholder="Type the question, e.g. What should you do first when liquid spills on your laptop?"
                        value={q.prompt}
                        onChange={(e) => update(i, { prompt: e.target.value })}
                      />
                      <span className="qz-hint" style={{ fontSize: 13 }}>
                        Answers: tick the right one
                      </span>
                      {q.options.map((opt, o) => (
                        <div key={o} className={`qz-optrow qz-tone-${o}`}>
                          <span className="qz-iconchip">{OPTION_LETTERS[o]}</span>
                          <input
                            className="qz-input"
                            maxLength={120}
                            placeholder={o < 2 ? `Answer ${OPTION_LETTERS[o]}` : `Answer ${OPTION_LETTERS[o]} (optional)`}
                            value={opt}
                            onChange={(e) => update(i, { options: q.options.map((x, m) => (m === o ? e.target.value : x)) })}
                          />
                          <button
                            className="qz-correct-toggle"
                            aria-pressed={q.correct_index === o}
                            aria-label={`Answer ${OPTION_LETTERS[o]} is the right answer`}
                            onClick={() => update(i, { correct_index: o })}
                          >
                            <Check size={14} /> {q.correct_index === o ? 'Right answer' : 'Mark right'}
                          </button>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
                <button className="qz-btn qz-btn--small qz-btn--ghost" style={{ marginTop: 12 }} onClick={() => addQuestion(r)}>
                  <Plus size={16} /> Add question{name ? ` to round ${r + 1}` : ''}
                </button>
              </div>
            );
          })}
        </section>
      </fieldset>

      <div className="qz-savebar">
        <span className="qz-muted" style={{ fontSize: 14 }}>
          {error ? <span className="qz-error-text">{error}</span> : 'Players join with a PIN shown on the presenter screen.'}
        </span>
        <div className="qz-row">
          <button className="qz-btn qz-btn--small qz-btn--ghost" onClick={onDone}>
            Cancel
          </button>
          <button className="qz-btn qz-btn--small" onClick={save} disabled={saving}>
            {saving && <Loader2 size={16} className="qz-spin" />} {locked ? 'Save prizes and discount' : 'Save game'}
          </button>
        </div>
      </div>
    </main>
  );
}

const ROUND_SECONDS_CHOICES = [20, 30, 45, 60, 90, 120, 180];

function RoundSecsSelect({ value, onChange, label = 'Round clock' }: { value: number; onChange: (v: number) => void; label?: string }) {
  const choices = ROUND_SECONDS_CHOICES.includes(value) ? ROUND_SECONDS_CHOICES : [...ROUND_SECONDS_CHOICES, value].sort((a, b) => a - b);
  return (
    <select className="qz-select" aria-label={label} title={label} value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {choices.map((sec) => (
        <option key={sec} value={sec}>
          {sec < 60 ? `${sec} s` : sec % 60 ? `${Math.floor(sec / 60)} min ${sec % 60} s` : `${sec / 60} min`}
        </option>
      ))}
    </select>
  );
}

/* ------------------------------- presenter ------------------------------- */

function Presenter({
  gameId,
  onExit,
  onAuthError,
}: {
  gameId: string;
  onExit: () => void;
  onAuthError: (e: unknown) => void;
}) {
  const [clock] = useState(() => new ServerClock());
  const [state, setState] = useState<QuizState | null>(null);
  const [live, setLive] = useState<HostLive | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'reset' | 'end' | 'end-round' | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [origin, setOrigin] = useState('');
  const versionRef = useRef(-1);
  const linkedFor = useRef<string | null>(null);
  const now = useServerNow(clock, 100);

  // The live poll carries the same version as the last broadcast with fresher counts, so equal versions are taken too.
  const applyState = useCallback((s: QuizState | null | undefined) => {
    if (!s || s.v < versionRef.current) return;
    versionRef.current = s.v;
    setState(s);
  }, []);

  // The poll also moves the game on: rounds end when everyone is done or the clock runs out,
  // breaks run into the next round.
  const poll = useCallback(async () => {
    try {
      const data = await hostCall<HostLive>('live', { p_game_id: gameId }, clock);
      setLive(data);
      applyState(data.state);
      setError(null);
    } catch (e) {
      onAuthError(e);
      setError(e instanceof Error ? e.message : 'Connection problem.');
    }
  }, [gameId, clock, applyState, onAuthError]);

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const loop = async () => {
      await poll();
      if (!stopped) timer = window.setTimeout(loop, 1000);
    };
    void loop();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [poll]);

  useEffect(() => setOrigin(window.location.origin), []);

  const joinUrl = state ? `${GAME_SITE_URL}/play?pin=${state.pin}` : '';
  const tvUrl = state ? `${GAME_SITE_URL}/play/tv?pin=${state.pin}` : '';
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!joinUrl || !origin) return;
    QRCode.toDataURL(joinUrl, { margin: 1, width: 640, errorCorrectionLevel: 'M', color: { dark: '#032489', light: '#ffffff' } })
      .then(setQr)
      .catch(() => setQr(null));
  }, [joinUrl, origin]);

  const act = useCallback(
    async (action: string, params: Record<string, unknown> = {}) => {
      setBusy(true);
      setError(null);
      try {
        const s = await hostCall<QuizState>(action, { p_game_id: gameId, ...params }, clock);
        applyState(s);
        void poll();
      } catch (e) {
        onAuthError(e);
        setError(e instanceof Error ? e.message : 'Action failed.');
      } finally {
        setBusy(false);
      }
    },
    [gameId, clock, applyState, poll, onAuthError],
  );

  // The last round ends by itself: start linking the players to the CRM straight away
  // (the Game room finishes any left over).
  useEffect(() => {
    if (state?.phase !== 'finished' || linkedFor.current === gameId) return;
    linkedFor.current = gameId;
    hostCall('link', { p_game_id: gameId, p_limit: 250 }).catch(() => undefined);
  }, [state?.phase, gameId]);

  // Hide a rude or silly name from the big screen; the player keeps playing as "Player 1234".
  const hidePlayer = useCallback(
    async (playerId: string) => {
      try {
        await hostCall('hide', { p_game_id: gameId, p_player_id: playerId });
        void poll();
      } catch (e) {
        onAuthError(e);
        setError(e instanceof Error ? e.message : 'Could not hide that name.');
      }
    },
    [gameId, poll, onAuthError],
  );

  const exportLeads = useCallback(async () => {
    if (!state) return;
    try {
      const rows = await hostCall<ExportRow[]>('export', { p_game_id: gameId });
      downloadLeadsCsv(rows, state.pin, state.title);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed.');
    }
  }, [gameId, state]);

  // The main button. During a round there is none: the round runs by itself, and a
  // presentation clicker must never end it by accident.
  const primary = useMemo(() => {
    if (!state) return null;
    switch (state.phase) {
      case 'lobby':
        return { label: 'Start game', icon: <Play size={18} />, run: () => act('start') };
      case 'break':
        return state.paused
          ? { label: 'Carry on (10 s countdown)', icon: <Play size={18} />, run: () => act('pause', { p_pause: false }) }
          : { label: `Start round ${state.round?.no ?? ''} now`, icon: <ChevronRight size={18} />, run: () => act('skip') };
      case 'finished':
        return { label: 'Download leads (CSV)', icon: <Download size={18} />, run: exportLeads };
      default:
        return null;
    }
  }, [state, act, exportLeads]);

  // Space, Enter, → or PageDown (presentation clickers) run the main action.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!primary || busy) return;
      if ((e.target as HTMLElement)?.closest('input, textarea, select')) return;
      if (['Space', 'Enter', 'ArrowRight', 'PageDown'].includes(e.code)) {
        e.preventDefault();
        void primary.run();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [primary, busy]);

  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  };

  if (!state) {
    return (
      <main className="qz-login">
        {error ? (
          <div className="qz-panel" style={{ maxWidth: 420 }}>
            <p className="qz-error">{error}</p>
            <button className="qz-btn qz-btn--block" onClick={onExit}>
              Back to games
            </button>
          </div>
        ) : (
          <Loader2 size={40} className="qz-spin" />
        )}
      </main>
    );
  }

  const playerCount = live?.player_count ?? state.player_count ?? 0;
  const joinHost = GAME_SITE_URL.replace(/^https?:\/\//, '');
  let body: React.ReactNode = null;
  if (state.phase === 'lobby')
    body = <LobbyStage state={state} joinHost={joinHost} qr={qr} players={live?.recent_players ?? []} count={playerCount} onHide={hidePlayer} />;
  else if (state.phase === 'break' && state.round) body = <BreakStage state={state} now={now} />;
  else if (state.phase === 'round' && state.round) body = <RoundStage state={state} now={now} />;
  else if (state.phase === 'finished') body = <PodiumStage state={state} />;

  const copyTv = async () => {
    try {
      await navigator.clipboard.writeText(tvUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      window.open(tvUrl, '_blank');
    }
  };

  const confirmButton = (kind: 'reset' | 'end' | 'end-round', label: string, armed: string, run: () => void, icon?: React.ReactNode, title?: string) => (
    <button
      className={`qz-btn qz-btn--small ${confirm === kind ? 'qz-btn--danger' : 'qz-btn--ghost'}`}
      onClick={() => (confirm === kind ? (setConfirm(null), run()) : setConfirm(kind))}
      onBlur={() => setConfirm(null)}
      disabled={busy}
      title={title}
    >
      {icon} {confirm === kind ? armed : label}
    </button>
  );

  return (
    <StageFrame
      state={state}
      footer={
        <footer className="qz-controls">
          <div className="qz-controls-group">
            <button className="qz-btn qz-btn--small qz-btn--ghost" onClick={onExit}>
              <ArrowLeft size={16} /> Game room
            </button>
            <button className="qz-btn qz-btn--small qz-btn--ghost" onClick={fullscreen} aria-label="Full screen">
              <Expand size={16} /> Full screen
            </button>
            <button className="qz-btn qz-btn--small qz-btn--ghost" onClick={copyTv} title={tvUrl}>
              <Tv size={16} /> {copied ? 'TV link copied' : 'Copy TV link'}
            </button>
            <span className="qz-pill">
              <Users size={15} /> {playerCount.toLocaleString()}
            </span>
            {error && <span className="qz-error-text">{error}</span>}
          </div>
          <div className="qz-controls-group">
            {state.phase === 'break' && !state.paused && (
              <button className="qz-btn qz-btn--small qz-btn--ghost" onClick={() => void act('pause', { p_pause: true })} disabled={busy} title="Hold the break, for a speech">
                <Pause size={15} /> Pause
              </button>
            )}
            {state.phase === 'round' &&
              confirmButton('end-round', 'End round now', 'Click again to end the round', () => void act('skip'), <Square size={14} />, 'Stops the clock: unanswered questions score 0')}
            {(state.phase === 'round' || state.phase === 'break') && confirmButton('end', 'End game', 'Click again to end', () => void act('finish'))}
            {state.phase !== 'lobby' &&
              confirmButton('reset', 'Reset', 'Click again: clear scores', () => void act('reset', { p_remove_players: false }), <RotateCcw size={15} />, 'Clears all answers and scores. Players stay joined.')}
            {primary && (
              <button className="qz-btn qz-btn--gold" onClick={() => void primary.run()} disabled={busy}>
                {busy ? <Loader2 size={18} className="qz-spin" /> : primary.icon} {primary.label}
              </button>
            )}
          </div>
        </footer>
      }
    >
      {body}
    </StageFrame>
  );
}

/* ------------------------------- claims desk ------------------------------- */

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

function ClaimsDesk({ onExit, onAuthError }: { onExit: () => void; onAuthError: (e: unknown) => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ClaimInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => inputRef.current?.focus(), []);

  const search = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!query.trim()) return;
    setBusy(true);
    setError(null);
    try {
      setResults(await hostCall<ClaimInfo[]>('find-claims', { p_query: query }));
    } catch (err) {
      onAuthError(err);
      setError(err instanceof Error ? err.message : 'Search failed.');
      setResults(null);
    } finally {
      setBusy(false);
    }
  };

  const replace = (next: ClaimInfo) => setResults((rs) => rs?.map((r) => (r.player_id === next.player_id ? next : r)) ?? null);

  return (
    <main className="qz-console">
      <div className="qz-console-head">
        <button className="qz-btn qz-btn--small qz-btn--ghost" onClick={onExit}>
          <ArrowLeft size={16} /> All games
        </button>
        <img className="qz-logo" src="/images/emmy-logo-on-light.png" alt="Emmy Technology" />
      </div>

      <section className="qz-panel">
        <h2>Claims desk</h2>
        <p className="qz-hint" style={{ marginTop: -6, marginBottom: 14 }}>
          Type the code from their WhatsApp message (EMT-4821) or the phone number they played with. It tells you what they get, shows
          whether we knew them before, and records a stand sale as a real sale, so a code is only used once.
        </p>
        <form className="qz-row" onSubmit={search}>
          <input
            ref={inputRef}
            className="qz-input"
            style={{ flex: 1, minWidth: 220, fontSize: 20, fontWeight: 700, letterSpacing: '0.04em' }}
            placeholder="EMT-4821 or 0803 123 4567"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Code or phone number"
          />
          <button className="qz-btn" disabled={busy || !query.trim()}>
            {busy ? <Loader2 size={18} className="qz-spin" /> : <Search size={18} />} Find
          </button>
        </form>
        {error && <p className="qz-error">{error}</p>}
        {results && results.length === 0 && <p className="qz-hint" style={{ marginTop: 14 }}>No player found with that code or number.</p>}
      </section>

      {results?.map((c) => <ClaimCard key={c.player_id} claim={c} onChange={replace} onAuthError={onAuthError} />)}
    </main>
  );
}

function ClaimCard({
  claim: c,
  onChange,
  onAuthError,
}: {
  claim: ClaimInfo;
  onChange: (c: ClaimInfo) => void;
  onAuthError: (e: unknown) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState(c.prize ?? c.game.mystery_prize ?? '');
  const [confirmUndo, setConfirmUndo] = useState<string | null>(null);

  const act = async (action: string, extra: Record<string, unknown> = {}) => {
    setBusy(true);
    setError(null);
    try {
      onChange(await hostCall<ClaimInfo>('claim-action', { p_player_id: c.player_id, p_action: action, ...extra }));
      setConfirmUndo(null);
    } catch (e) {
      onAuthError(e);
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  const undo = (action: string) => (confirmUndo === action ? act(action) : setConfirmUndo(action));
  const g = c.game;
  const finished = g.phase === 'finished';

  let verdict: { tone: string; title: string; text: string };
  switch (c.award) {
    case 'not_finished':
      verdict = { tone: 'wait', title: 'Game still running', text: 'Codes work once the game has finished.' };
      break;
    case 'top3':
      verdict = {
        tone: 'gold',
        title: `${placeName(c.rank)} place: ${c.prize ?? 'prize not set yet'}`,
        text: c.prize ? 'Hand over the prize and record it below.' : 'Add the prizes on the game’s edit page.',
      };
      break;
    case 'not_messaged':
      verdict = {
        tone: 'wait',
        title: c.rank <= 3 ? `${placeName(c.rank)} place, but no prize yet: has not messaged us` : 'Has not messaged us yet: no prize yet',
        text: 'Messaging us on WhatsApp is compulsory. Mark it when their claim message arrives; only then can the prize be given. Mystery prizes go in the order messages arrive.',
      };
      break;
    case 'mystery_unset':
      verdict = { tone: 'wait', title: `Message #${c.message_order}`, text: 'Set “How many mystery prizes” on the game to know whether they get one.' };
      break;
    case 'mystery':
      verdict = {
        tone: 'good',
        title: `Mystery prize #${c.message_order} of ${g.mystery_count}`,
        text: `Give: ${g.mystery_prize ?? 'the mystery prize'}. They also get the discount.`,
      };
      break;
    default:
      verdict = {
        tone: 'info',
        title: 'Discount only',
        text: `Message #${c.message_order}; the ${g.mystery_count} mystery prizes went to earlier messages.`,
      };
  }

  return (
    <section className="qz-panel qz-claim">
      <div className="qz-claim-head">
        <div>
          <h3>
            {c.name} <span className="qz-claim-codebadge">{c.claim_code}</span>
          </h3>
          <div className="qz-game-meta">
            <span>
              Phone <b>{c.phone}</b> (check it matches)
            </span>
            <span>
              #{c.rank} of {g.player_count} · {c.score.toLocaleString()} pts
            </span>
            <span>
              {g.title} · PIN {g.pin}
            </span>
          </div>
        </div>
      </div>

      <div className={`qz-verdict qz-verdict--${verdict.tone}`}>
        <strong>{verdict.title}</strong>
        <span>{verdict.text}</span>
      </div>

      {error && <p className="qz-error">{error}</p>}

      <div className="qz-claim-grid">
        <div className="qz-claim-box">
          <h4>WhatsApp and prize</h4>
          {c.messaged_at ? (
            <p>
              <Check size={15} /> Messaged {fmtDate(c.messaged_at)}
              {c.message_order ? ` · #${c.message_order}` : ''}{' '}
              <button className="qz-link" disabled={busy} onClick={() => undo('unmessaged')} onBlur={() => setConfirmUndo(null)}>
                {confirmUndo === 'unmessaged' ? 'Click again to undo' : 'Undo'}
              </button>
            </p>
          ) : (
            <button className="qz-btn qz-btn--small" disabled={busy || !finished} onClick={() => act('messaged')}>
              <Check size={15} /> They messaged us
            </button>
          )}
          {(c.award === 'top3' || c.award === 'mystery') &&
            (c.prize_given ? (
              <p>
                <Gift size={15} /> Prize given: <b>{c.prize_given}</b>
              </p>
            ) : (
              <div className="qz-row">
                <input className="qz-input" style={{ flex: 1, minWidth: 140 }} maxLength={160} placeholder="What was given" value={note} onChange={(e) => setNote(e.target.value)} />
                <button className="qz-btn qz-btn--small" disabled={busy} onClick={() => act('prize_given', { p_note: note })}>
                  <Gift size={15} /> Prize given
                </button>
              </div>
            ))}
        </div>

        <ClaimSaleBox claim={c} onChange={onChange} onAuthError={onAuthError} />
      </div>
    </section>
  );
}

/* ------------------------------- game room ------------------------------- */

const pctOf = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);

function StatTile({
  label,
  value,
  icon,
  tone,
  desc,
  spark,
  sans,
}: {
  sans?: boolean;
  label: string;
  value: React.ReactNode;
  icon: React.ReactNode;
  tone: string;
  desc?: React.ReactNode;
  spark?: number[];
}) {
  return (
    <div className="qz-tile-stat">
      <div className="qz-tile-stat-head">
        {label}
        <span className={`qz-iconchip qz-tone-${tone}`}>{icon}</span>
      </div>
      <div className={`qz-tile-stat-value${sans ? ' qz-tile-stat-value--sans' : ''}`}>{value}</div>
      {spark && spark.length > 1 && <Sparkline data={spark} />}
      {desc && <div className="qz-tile-stat-desc">{desc}</div>}
    </div>
  );
}

function Sparkline({ data }: { data: number[] }) {
  const max = Math.max(1, ...data);
  const points = data.map((v, i) => `${(i / (data.length - 1)) * 100},${34 - (v / max) * 30}`).join(' ');
  return (
    <svg className="qz-spark" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden>
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

function LinkRow({ icon, title, url, note, onCopy, copied }: { icon: React.ReactNode; title: string; url: string; note?: string; onCopy: () => void; copied: boolean }) {
  return (
    <div className="qz-linkrow">
      <span className="qz-iconchip qz-tone-0">{icon}</span>
      <div style={{ minWidth: 0 }}>
        <strong>{title}</strong>
        <code title={url}>{url}</code>
        {note && <span className="qz-hint">{note}</span>}
      </div>
      <div className="qz-row">
        <button className="qz-btn qz-btn--small qz-btn--ghost" onClick={onCopy}>
          {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : 'Copy'}
        </button>
        <a className="qz-btn qz-btn--small qz-btn--ghost" href={url} target="_blank" rel="noreferrer" aria-label={`Open ${title}`}>
          <ExternalLink size={15} />
        </a>
      </div>
    </div>
  );
}

/** One game's overview: the numbers, the links for phones and TVs, every question, the standings. */
function GameRoom({ gameId, go, onAuthError }: { gameId: string; go: (v: View) => void; onAuthError: (e: unknown) => void }) {
  const [data, setData] = useState<HostOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [origin, setOrigin] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => setOrigin(window.location.origin), []);

  const load = useCallback(async () => {
    try {
      setData(await hostCall<HostOverview>('overview', { p_game_id: gameId }));
      setError(null);
    } catch (e) {
      onAuthError(e);
      setError(e instanceof Error ? e.message : 'Could not load this game.');
    }
  }, [gameId, onAuthError]);

  // Live while the game runs; the numbers keep moving as claims come in afterwards too.
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [load]);

  const copy = async (key: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(key);
      window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 1800);
    } catch {
      window.prompt('Copy this link', url);
    }
  };

  const exportLeads = async () => {
    if (!data) return;
    setExporting(true);
    try {
      const rows = await hostCall<ExportRow[]>('export', { p_game_id: gameId });
      downloadLeadsCsv(rows, data.game.pin, data.game.title);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  if (!data) {
    return (
      <main className="qz-console">
        <button className="qz-btn qz-btn--small qz-btn--ghost" style={{ justifySelf: 'start' }} onClick={() => go({ name: 'games' })}>
          <ArrowLeft size={16} /> All games
        </button>
        {error ? <p className="qz-error">{error}</p> : <Loader2 className="qz-spin" />}
      </main>
    );
  }

  const g = data.game;
  const played = data.questions.filter((q) => q.played);
  const answeredSum = played.reduce((n, q) => n + q.answered, 0);
  const correctSum = played.reduce((n, q) => n + q.correct, 0);
  const answerRate = played.length && data.players ? Math.round((answeredSum / (played.length * data.players)) * 100) : 0;
  const correctRate = pctOf(correctSum, answeredSum);
  const scored = played.filter((q) => q.answered > 0).map((q) => ({ q, pct: pctOf(q.correct, q.answered) }));
  const hardestAny = scored.length ? scored.reduce((a, b) => (b.pct < a.pct ? b : a)) : null;
  const easiestAny = scored.length ? scored.reduce((a, b) => (b.pct > a.pct ? b : a)) : null;
  const spread = !!hardestAny && !!easiestAny && easiestAny.pct > hardestAny.pct;
  const hardest = spread ? hardestAny : null;
  const easiest = spread ? easiestAny : null;
  let running = 0;
  const joinCurve = data.joins.map((j) => (running += j.n));
  const discountUses = data.claims.stand + data.claims.shop;
  const joinUrl = `${GAME_SITE_URL}/play?pin=${g.pin}`;
  const tvUrl = `${GAME_SITE_URL}/play/tv?pin=${g.pin}`;
  const presenterUrl = `${origin}/modules/marketing/game?live=${g.id}`;
  const roundName = (r: number) => (g.rounds?.length ? g.rounds[r] ?? `Round ${r + 1}` : '–');
  const phaseLabel = g.phase === 'round' || g.phase === 'break' ? 'live' : g.phase;

  return (
    <main className="qz-console">
      <div className="qz-console-head">
        <div style={{ display: 'grid', gap: 6 }}>
          <div className="qz-breadcrumb">
            <button onClick={() => go({ name: 'games' })}>Games</button> <ChevronRight size={14} /> <span>Game room</span>
          </div>
          <div className="qz-console-title">
            <h1>{g.title}</h1>
            <span className={`qz-chip qz-chip--${g.phase}`}>{phaseLabel}</span>
            <span className="qz-pill qz-mono">PIN {g.pin}</span>
          </div>
          <p className="qz-hint">
            {g.partner ? `With ${g.partner} · ` : ''}
            {data.questions.length} questions · created {new Date(g.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}
            {g.phase === 'round' || g.phase === 'break' ? ' · game in play' : ''}
          </p>
        </div>
        <div className="qz-row">
          <button className="qz-btn" onClick={() => go({ name: 'live', gameId: g.id })}>
            <MonitorPlay size={17} /> Open presenter screen
          </button>
          <button className="qz-btn qz-btn--ghost" onClick={() => go({ name: 'edit', gameId: g.id })}>
            <Pencil size={15} /> Edit
          </button>
          <button className="qz-btn qz-btn--ghost" onClick={exportLeads} disabled={exporting || data.players === 0}>
            <Download size={15} /> Leads CSV
          </button>
        </div>
      </div>
      {error && <p className="qz-error">{error}</p>}

      <section className="qz-room-grid">
        <StatTile
          label="Players"
          value={data.players.toLocaleString()}
          icon={<Users size={16} />}
          tone="0"
          spark={joinCurve}
          desc={`${pctOf(data.opt_in, data.players)}% said yes to WhatsApp updates`}
        />
        <StatTile label="Answer rate" value={`${answerRate}%`} icon={<Zap size={16} />} tone="1" desc={`${played.length} of ${data.questions.length} questions played`} />
        <StatTile label="Correct answers" value={`${correctRate}%`} icon={<Target size={16} />} tone="2" desc={`${correctSum.toLocaleString()} right out of ${answeredSum.toLocaleString()}`} />
        <StatTile
          label="Fastest answer"
          value={data.fastest ? `${(data.fastest.ms / 1000).toFixed(2)}s` : '–'}
          icon={<Timer size={16} />}
          tone="3"
          desc={data.fastest ? `${data.fastest.name}, question ${data.fastest.index + 1}` : 'After the first question'}
        />
        <StatTile
          label="Messaged us"
          value={data.claims.messaged.toLocaleString()}
          icon={<MessageCircle size={16} />}
          tone="2"
          desc={`${pctOf(data.claims.messaged, data.players)}% of players · claims desk`}
        />
        <StatTile
          label="Prizes given"
          value={data.claims.prize_given.toLocaleString()}
          icon={<Gift size={16} />}
          tone="1"
          desc={g.mystery_count ? `${g.mystery_count} mystery prizes${g.mystery_prize ? `: ${g.mystery_prize}` : ''}` : 'Set the mystery prizes on Edit'}
        />
        <StatTile
          label="Discount used"
          value={discountUses.toLocaleString()}
          icon={<Percent size={16} />}
          tone="0"
          desc={`${data.claims.stand} at the stand · ${data.claims.shop} in the shop`}
        />
        <StatTile sans label="Sales from codes" value={`₦${Number(data.claims.sales_total).toLocaleString()}`} icon={<Banknote size={16} />} tone="3" desc="Real sales in Sales (stand + shops)" />
      </section>

      <CrmPanel gameId={g.id} finished={g.phase === 'finished'} onAuthError={onAuthError} />
      <EventPanel gameId={g.id} onAuthError={onAuthError} />

      <section className="qz-panel">
        <div className="qz-panel-head">
          <div>
            <h2>Links</h2>
            <p className="qz-hint">Put the TV link on any screen in the room. It follows the game by itself and has no buttons.</p>
          </div>
          <button className="qz-btn qz-btn--small qz-btn--ghost" onClick={() => go({ name: 'claims' })}>
            <Ticket size={15} /> Claims desk
          </button>
        </div>
        <div className="qz-links">
          <LinkRow icon={<Smartphone size={17} />} title="Players join here" url={joinUrl} onCopy={() => copy('join', joinUrl)} copied={copied === 'join'} />
          <LinkRow icon={<Tv size={17} />} title="TV view (leaderboard)" url={tvUrl} onCopy={() => copy('tv', tvUrl)} copied={copied === 'tv'} />
          <LinkRow
            icon={<MonitorPlay size={17} />}
            title="Presenter screen (runs the game)"
            url={presenterUrl}
            note="Marketing staff only: opens after signing in to Emmytech OS."
            onCopy={() => copy('presenter', presenterUrl)}
            copied={copied === 'presenter'}
          />
        </div>
      </section>

      <div className="qz-room-cols">
        <section className="qz-panel">
          <div className="qz-panel-head">
            <div>
              <h2>Questions</h2>
              <p className="qz-hint">How each question went. The bar is the share of players who got it right.</p>
            </div>
          </div>
          {data.questions.length === 0 ? (
            <p className="qz-empty">No questions yet.</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="qz-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Question</th>
                    <th>Answered</th>
                    <th>Right</th>
                    <th>Avg time</th>
                  </tr>
                </thead>
                <tbody>
                  {data.questions.map((q) => {
                    const pct = pctOf(q.correct, q.answered);
                    const tone = pct >= 60 ? '2' : pct >= 35 ? '1' : 'red';
                    return (
                      <tr key={q.index} style={{ opacity: q.played ? 1 : 0.5 }}>
                        <td className="qz-num">{q.index + 1}</td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{q.prompt}</div>
                          <div className="qz-hint">
                            {roundName(q.round)} · answer {OPTION_LETTERS[q.correct_index]}: {q.options[q.correct_index]}
                          </div>
                        </td>
                        <td className="qz-num">{q.played ? `${q.answered}/${data.players}` : 'not played'}</td>
                        <td>
                          {q.played && (
                            <div className={`qz-pctbar qz-tone-${tone}`}>
                              <span className="qz-bar">
                                <i style={{ width: `${pct}%` }} />
                              </span>
                              <span className="qz-num">{pct}%</span>
                            </div>
                          )}
                        </td>
                        <td className="qz-num">{q.avg_ms !== null && q.answered ? `${(q.avg_ms / 1000).toFixed(1)}s` : '–'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div style={{ display: 'grid', gap: 14 }}>
          <section className="qz-panel">
            <div className="qz-panel-head">
              <h2>
                <Trophy size={17} style={{ verticalAlign: '-3px', marginRight: 6, color: '#cc8d00' }} />
                Leaderboard
              </h2>
            </div>
            {data.leaderboard.length === 0 ? (
              <p className="qz-empty">No scores yet.</p>
            ) : (
              <table className="qz-table">
                <tbody>
                  {data.leaderboard.map((r) => (
                    <tr key={r.rank}>
                      <td className="qz-num" style={{ width: 34 }}>
                        <span className={`qz-iconchip ${r.rank === 1 ? 'qz-tone-1' : r.rank === 2 ? 'qz-tone-0' : r.rank === 3 ? 'qz-tone-3' : ''}`} style={{ width: 28, height: 28, borderRadius: 9, fontSize: 13 }}>
                          {r.rank}
                        </span>
                      </td>
                      <td style={{ fontWeight: 600 }}>{r.name}</td>
                      <td className="qz-num" style={{ textAlign: 'right' }}>
                        {r.score.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <section className="qz-panel">
            <div className="qz-panel-head">
              <h2>Highlights</h2>
            </div>
            <div className="qz-highlights">
              {hardest ? (
                <div className="qz-highlight qz-tone-red">
                  <span className="qz-iconchip">
                    <Target size={16} />
                  </span>
                  <div>
                    <strong>Hardest: question {hardest.q.index + 1} ({hardest.pct}% right)</strong>
                    <span>{hardest.q.prompt}</span>
                  </div>
                </div>
              ) : scored.length ? (
                <div className="qz-highlight qz-tone-0">
                  <span className="qz-iconchip">
                    <Target size={16} />
                  </span>
                  <div>
                    <strong>
                      Every question so far: {hardestAny!.pct}% right
                    </strong>
                    <span>No question was harder than the others.</span>
                  </div>
                </div>
              ) : (
                <p className="qz-empty">Highlights appear once questions are played.</p>
              )}
              {easiest && (
                <div className="qz-highlight qz-tone-2">
                  <span className="qz-iconchip">
                    <Check size={16} />
                  </span>
                  <div>
                    <strong>Easiest: question {easiest.q.index + 1} ({easiest.pct}% right)</strong>
                    <span>{easiest.q.prompt}</span>
                  </div>
                </div>
              )}
              {data.fastest && (
                <div className="qz-highlight qz-tone-3">
                  <span className="qz-iconchip">
                    <Timer size={16} />
                  </span>
                  <div>
                    <strong>
                      Fastest finger: {data.fastest.name} ({(data.fastest.ms / 1000).toFixed(2)}s)
                    </strong>
                    <span>On question {data.fastest.index + 1}</span>
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
