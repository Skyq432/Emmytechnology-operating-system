'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import { Backdrop, Brand } from './ui';
import { ROOM_PATH } from './config';

/** /room: type the 6-number code from the big screen. */
export default function EnterCode() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const ok = /^[0-9]{6}$/.test(code);
  return (
    <div className="rtr">
      <Backdrop />
      <div className="rtr-shell">
        <header className="rtr-top">
          <Brand />
        </header>
        <main className="rtr-main">
          <div style={{ display: 'grid', gap: 8 }}>
            <p className="rtr-kicker">Join the game</p>
            <h1 className="rtr-h1">Type the code on the big screen</h1>
          </div>
          <form
            style={{ display: 'grid', gap: 12, width: '100%', maxWidth: 360 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (ok) router.push(`${ROOM_PATH}/${code}`);
            }}
          >
            <input
              inputMode="numeric"
              autoComplete="off"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              aria-label="Game code"
              placeholder="000000"
              className="rtr-mono"
              style={{ height: 72, borderRadius: 16, border: '2px solid rgba(255,255,255,0.25)', background: 'rgba(255,255,255,0.08)', textAlign: 'center', fontSize: 40, letterSpacing: '0.2em', fontWeight: 800, color: '#fff' }}
            />
            <button className="rtr-btn rtr-btn--gold" disabled={!ok}>
              Join <ArrowRight size={18} />
            </button>
          </form>
        </main>
      </div>
    </div>
  );
}
