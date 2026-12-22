'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ServerClock } from '@/lib/game/clock';
import type { RtrView } from '@/lib/rtr/types';

export { ServerClock };

/** The triangle from the Emmy Technology logo. */
export function LogoMark({ className, color = '#ffb100' }: { className?: string; color?: string }) {
  return (
    <svg className={className} viewBox="0 0 313 298" aria-hidden>
      <polygon points="157,8 190,70 173,101 157,72 58,258 255,258 237,224 270,224 305,290 8,290" fill={color} />
    </svg>
  );
}

export function Backdrop() {
  return (
    <>
      <span className="rtr-grid" aria-hidden />
      <LogoMark className="rtr-mark" color="rgba(255,255,255,0.05)" />
    </>
  );
}

export function Brand({ sub = 'Read the Room' }: { sub?: string }) {
  return (
    <div className="rtr-brand">
      <LogoMark />
      <span>
        EMMY TECHNOLOGY
        <small>{sub}</small>
      </span>
    </div>
  );
}

export function Face({ name, src, size = 44 }: { name: string; src?: string | null; size?: number }) {
  const [broken, setBroken] = useState(false);
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  return (
    <span className="rtr-face" style={{ ['--s' as string]: `${size}px` }} aria-hidden>
      {src && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element -- staff photos come from any host
        <img src={src} alt="" onError={() => setBroken(true)} />
      ) : (
        initials || '?'
      )}
    </span>
  );
}

/** Answer shapes: triangle, diamond, circle, square (approved plan page 2). */
export function Shape({ i }: { i: number }) {
  const shapes = [
    <polygon key="t" points="12,3 22,21 2,21" />,
    <polygon key="d" points="12,2 22,12 12,22 2,12" />,
    <circle key="c" cx="12" cy="12" r="10" />,
    <rect key="s" x="3" y="3" width="18" height="18" rx="1" />,
  ];
  return (
    <svg className="rtr-shape" viewBox="0 0 24 24" fill="#fff" aria-hidden>
      {shapes[i % 4]}
    </svg>
  );
}

export const SHAPE_NAMES = ['Triangle', 'Diamond', 'Circle', 'Square'];

export function TimerRing({ left, total, size = 72 }: { left: number; total: number; size?: number }) {
  const r = 44;
  const c = 2 * Math.PI * r;
  const frac = total > 0 ? Math.max(0, Math.min(1, left / total)) : 0;
  const secs = Math.ceil(left);
  return (
    <div className={`rtr-timer${secs <= 5 ? ' is-low' : ''}`} style={{ ['--s' as string]: `${size}px` }} role="timer" aria-label={`${secs} seconds left`}>
      <svg viewBox="0 0 100 100">
        <circle cx="50" cy="50" r={r} fill="none" stroke="rgba(255,255,255,0.15)" strokeWidth="8" />
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          stroke={secs <= 5 ? '#ffb100' : '#fff'}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - frac)}
          style={{ transition: 'stroke-dashoffset 0.2s linear' }}
        />
      </svg>
      <span>{Math.max(0, secs)}</span>
    </div>
  );
}

export function Confetti({ count = 90 }: { count?: number }) {
  const pieces = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        left: (i * 37) % 100,
        delay: ((i * 13) % 30) / 10,
        dur: 2.6 + ((i * 7) % 20) / 10,
        color: ['#ffb100', '#ffffff', '#2f54eb', '#ffd36a', '#10b981'][i % 5],
        rot: (i * 47) % 360,
      })),
    [count],
  );
  return (
    <div className="rtr-confetti" aria-hidden>
      {pieces.map((p, i) => (
        <i key={i} style={{ left: `${p.left}%`, background: p.color, animationDelay: `${p.delay}s`, animationDuration: `${p.dur}s`, transform: `rotate(${p.rot}deg)` }} />
      ))}
    </div>
  );
}

export function ordinal(n: number) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export async function api<T>(path: string, action: string, params: Record<string, unknown>, clock?: ServerClock): Promise<T> {
  const sentAt = Date.now();
  let response: Response;
  try {
    response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, params }), cache: 'no-store' });
  } catch {
    throw new Error('Connection problem. Check the internet on this phone.');
  }
  const receivedAt = Date.now();
  const json = (await response.json().catch(() => null)) as { ok: boolean; data?: T; error?: string } | null;
  if (!json?.ok) {
    const err = new Error(json?.error ?? `Request failed (${response.status}).`) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }
  const data = json.data as T & { server_now?: string };
  if (clock && data && typeof data === 'object' && 'server_now' in data) clock.sample(data.server_now, sentAt, receivedAt);
  return json.data as T;
}

/**
 * Polls the game about once a second (faster while a clock is running), and lets an action
 * drop a fresh view in at once. Polling keeps the game working on any Wi-Fi without sockets.
 */
export function usePolledView(fetchView: (() => Promise<RtrView>) | null) {
  const [view, setView] = useState<RtrView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const phaseRef = useRef<string | null>(null);

  useEffect(() => {
    if (!fetchView) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      try {
        const next = await fetchView();
        if (stop) return;
        setView(next);
        setError(null);
        phaseRef.current = next.phase;
      } catch (e) {
        if (!stop) setError(e instanceof Error ? e.message : 'Connection problem.');
      }
      if (!stop) timer = setTimeout(run, document.hidden ? 4000 : phaseRef.current === 'question' || phaseRef.current === 'picking' ? 800 : 1200);
    };
    run();
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [fetchView]);

  return { view, setView, error, setError };
}

/** Re-renders often while a countdown is on screen. */
export function useNow(clock: ServerClock, active: boolean) {
  const [now, setNow] = useState(() => clock.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(clock.now()), 100);
    return () => clearInterval(id);
  }, [clock, active]);
  return active ? now : clock.now();
}
