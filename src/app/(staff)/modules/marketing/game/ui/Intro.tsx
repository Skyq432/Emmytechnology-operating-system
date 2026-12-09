'use client';

import { useEffect, useRef, useState } from 'react';
import { Gift, Layers, Megaphone, Zap, type LucideIcon } from 'lucide-react';
import { placeName, playedRounds, type QuizState } from '@/lib/game/types';
import { Emblem, LogoMark, Wordmark } from './Brand';

/**
 * The EmmyTechooooo! shout that opens every game. There is no audio: the room is the sound.
 * `elapsedMs` comes from the server clock, so every phone and screen in the room runs the same
 * frame at the same moment, and a phone that arrives late joins the animation mid-way.
 */
export function ShoutIntro({ elapsedMs, big = false }: { elapsedMs: number; big?: boolean }) {
  // Fixed at mount: the CSS timeline then runs on its own, in sync with everyone else.
  const [t0] = useState(() => Math.max(0, elapsedMs));

  useEffect(() => {
    if (big || typeof navigator === 'undefined' || !navigator.vibrate) return;
    // One buzz per "o" as it pops, then a long one on the "!".
    const beats = [1200, 1450, 1700, 1950, 2200, 2450];
    const timers = beats
      .filter((at) => at > t0)
      .map((at, i, all) => window.setTimeout(() => navigator.vibrate(i === all.length - 1 ? 220 : 45), at - t0));
    return () => timers.forEach(window.clearTimeout);
  }, [t0, big]);

  return (
    <div className={`qz-shout${big ? ' qz-shout--big' : ''}`} style={{ ['--t0' as string]: `-${t0}ms` }} role="img" aria-label="EmmyTechooooo!">
      <div className="qz-backdrop-grid" />
      <span className="qz-shout-ring" />
      <span className="qz-shout-ring" />
      <span className="qz-shout-ring" />
      <div className="qz-shout-inner">
        <LogoMark className="qz-shout-mark" />
        <Wordmark size="xl" />
        <span className="qz-shout-cta">
          <Megaphone size={big ? 40 : 22} strokeWidth={2.6} /> Shout it!
        </span>
      </div>
    </div>
  );
}

type Card = { icon: LucideIcon; tone: 0 | 1 | 2 | 3; step: string; title: string; body: string; list?: { k: string; v: string }[] };

function cardsFor(state: Pick<QuizState, 'rounds' | 'round_sizes' | 'prizes'>): Card[] {
  const rounds = playedRounds(state);
  const prizes = (state.prizes ?? []).map((p, i) => ({ p: p?.trim(), place: i + 1 })).filter((x) => x.p);
  return [
    {
      icon: Zap,
      tone: 0,
      step: '01',
      title: 'Answer fast',
      body: 'Each round has one clock. Answer at your own speed: right or wrong shows at once, then the next question. Up to 1,000 points for each right answer; the faster you tap, the more you get.',
    },
    {
      icon: Layers,
      tone: 3,
      step: '02',
      title: rounds.length > 1 ? `${rounds.length} rounds, one leaderboard` : 'One leaderboard',
      body: rounds.length > 1 ? 'Your points carry over from round to round. Watch the leaderboard on the big screen move as people answer.' : 'Watch the leaderboard on the big screen move as people answer.',
      list: rounds.length > 1 ? rounds.map((r) => ({ k: String(r.no), v: `${r.name} · ${r.size} ${r.size === 1 ? 'question' : 'questions'}` })) : undefined,
    },
    {
      icon: Gift,
      tone: 1,
      step: '03',
      title: 'Everyone wins something',
      body: prizes.length
        ? 'Everyone else gets a mystery prize. When the game ends, message us on WhatsApp to secure it: no message, no prize.'
        : 'Top players win prizes, and everyone else gets a mystery prize. At the end, message us on WhatsApp to secure it: no message, no prize.',
      list: prizes.length ? prizes.map((x) => ({ k: placeName(x.place), v: x.p })) : undefined,
    },
  ];
}

/** How to play: swipe cards on the phone, a rotating card on the big screen. */
export function HowToPlay({ state, variant = 'phone' }: { state: Pick<QuizState, 'rounds' | 'round_sizes' | 'prizes'>; variant?: 'phone' | 'screen' }) {
  const cards = cardsFor(state);
  const [active, setActive] = useState(0);
  const touched = useRef(false);
  const track = useRef<HTMLDivElement>(null);

  // Advance on its own until the player swipes.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (touched.current) return;
      setActive((a) => {
        const next = (a + 1) % cards.length;
        if (variant === 'phone') track.current?.scrollTo({ left: next * (track.current.clientWidth + 12), behavior: 'smooth' });
        return next;
      });
    }, variant === 'phone' ? 6000 : 7000);
    return () => window.clearInterval(timer);
  }, [cards.length, variant]);

  const onScroll = () => {
    const el = track.current;
    if (!el) return;
    setActive(Math.round(el.scrollLeft / (el.clientWidth + 12)));
  };

  const go = (i: number) => {
    touched.current = true;
    setActive(i);
    track.current?.scrollTo({ left: i * (track.current.clientWidth + 12), behavior: 'smooth' });
  };

  const renderCard = (c: Card, i: number) => (
    <article key={variant === 'screen' ? `${i}-${active}` : i} className={`qz-howto-card qz-tone-${c.tone}`} aria-roledescription="slide" aria-label={`${i + 1} of ${cards.length}`}>
      <Emblem icon={c.icon} tone={c.tone} size={variant === 'screen' ? 88 : 52} />
      <div>
        <span className="qz-howto-step">
          {c.step} · HOW TO PLAY
        </span>
        <h3>{c.title}</h3>
        <p>{c.body}</p>
        {c.list && (
          <div className="qz-howto-list">
            {c.list.map((l) => (
              <span key={l.k}>
                <b>{l.k}</b> {l.v}
              </span>
            ))}
          </div>
        )}
      </div>
    </article>
  );

  return (
    <section className={variant === 'screen' ? 'qz-howto qz-screen-howto' : 'qz-howto'} aria-label="How to play">
      {variant === 'phone' ? (
        <div className="qz-howto-track" ref={track} onScroll={onScroll} onPointerDown={() => (touched.current = true)}>
          {cards.map(renderCard)}
        </div>
      ) : (
        renderCard(cards[active], active)
      )}
      <div className="qz-howto-dots">
        {cards.map((_, i) => (
          <button key={i} aria-label={`Card ${i + 1}`} aria-current={i === active} onClick={() => go(i)} />
        ))}
      </div>
    </section>
  );
}
