'use client';

/* eslint-disable react-hooks/set-state-in-effect, react-hooks/refs, react-hooks/immutability --
   Ported unchanged from the website's tested game host (emmytech-Website-V2 app/play). These
   effects load data and follow the server clock; rewriting them is not part of this change. */

import { useEffect, useState } from 'react';

/**
 * Keeps an estimate of (server time - device time) so every phone counts down to the
 * same server instant even when its own clock is wrong. Each request/response pair
 * gives a sample; the one with the shortest round trip is the most accurate.
 */
export class ServerClock {
  private offset = 0;
  private bestRtt = Number.POSITIVE_INFINITY;
  private bestAt = 0;

  sample(serverNowIso: string | undefined, sentAt: number, receivedAt: number) {
    if (!serverNowIso) return;
    const server = Date.parse(serverNowIso);
    if (Number.isNaN(server)) return;
    const rtt = receivedAt - sentAt;
    // Accept a better sample, or refresh after a minute in case the device clock drifted.
    if (rtt <= this.bestRtt || receivedAt - this.bestAt > 60_000) {
      this.bestRtt = rtt;
      this.bestAt = receivedAt;
      this.offset = server - (sentAt + receivedAt) / 2;
    }
  }

  now() {
    return Date.now() + this.offset;
  }
}

/** Re-renders on an interval and returns the current server time. */
export function useServerNow(clock: ServerClock, intervalMs = 100, active = true) {
  const [now, setNow] = useState(() => clock.now());
  useEffect(() => {
    if (!active) return;
    setNow(clock.now());
    const id = window.setInterval(() => setNow(clock.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [clock, intervalMs, active]);
  return now;
}

export function msUntil(iso: string | null | undefined, now: number) {
  if (!iso) return 0;
  return Date.parse(iso) - now;
}
