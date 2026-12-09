'use client';

// The parts of the EmmyTechooooo! host console that join the game to Emmytech OS:
// CRM (new leads / returning contacts), the stand sale form, and event stock out and back.

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Banknote,
  Check,
  Loader2,
  MapPin,
  Minus,
  Package,
  Plus,
  RefreshCw,
  Repeat,
  ShoppingBag,
  Store,
  Truck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { hostCall } from '@/lib/game/host-api';
import {
  RETURNING_LABELS,
  type ClaimCrm,
  type ClaimInfo,
  type CrmSummary,
  type EventCodeCheck,
  type EventSaleResult,
  type EventSettings,
  type EventStockSummary,
  type StandSaleResult,
  type StandStock,
  type StoreStockRow,
} from '@/lib/game/types';

const naira = (n: number | null | undefined) => `₦${Math.round(Number(n || 0)).toLocaleString('en-NG')}`;
const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/* ------------------------------- badges ------------------------------- */

export function CrmBadges({ crm }: { crm: Pick<ClaimCrm, 'new_lead' | 'returning_kinds' | 'linked_at'> }) {
  if (!crm.linked_at) return <span className="qz-chip qz-chip--muted">Not linked to CRM yet</span>;
  return (
    <span className="qz-row" style={{ gap: 6 }}>
      {crm.returning_kinds.length > 0 ? (
        <>
          <span className="qz-chip qz-chip--returning">
            <Repeat size={13} /> Returning
          </span>
          {crm.returning_kinds.map((k) => (
            <span key={k} className="qz-chip qz-chip--muted">
              {RETURNING_LABELS[k]}
            </span>
          ))}
        </>
      ) : (
        <span className="qz-chip qz-chip--new">
          <UserPlus size={13} /> New contact
        </span>
      )}
      {crm.new_lead && <span className="qz-chip">New lead</span>}
    </span>
  );
}

/* ------------------------------- Game room: CRM ------------------------------- */

export function CrmPanel({ gameId, finished, onAuthError }: { gameId: string; finished: boolean; onAuthError: (e: unknown) => void }) {
  const [crm, setCrm] = useState<CrmSummary | null>(null);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    hostCall<CrmSummary>('crm', { p_game_id: gameId })
      .then((next) => alive && setCrm(next))
      .catch((e) => {
        if (!alive) return;
        onAuthError(e);
        setError(message(e, 'Could not load CRM numbers.'));
      });
    return () => {
      alive = false;
    };
  }, [gameId, onAuthError]);

  // Links in batches until every player is linked.
  const linkAll = async () => {
    setLinking(true);
    setError(null);
    try {
      for (let i = 0; i < 40; i += 1) {
        const next = await hostCall<CrmSummary>('link', { p_game_id: gameId, p_limit: 250 });
        setCrm(next);
        if (!next.not_linked || !next.linked_now) break;
      }
    } catch (e) {
      onAuthError(e);
      setError(message(e, 'Linking stopped. Click again to carry on.'));
    } finally {
      setLinking(false);
    }
  };

  // A finished game links any players left over by itself.
  const leftOver = finished && crm ? crm.not_linked : 0;
  useEffect(() => {
    if (leftOver <= 0 || linking) return;
    const t = window.setTimeout(() => void linkAll(), 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leftOver]);

  return (
    <section className="qz-panel">
      <div className="qz-panel-head">
        <div>
          <h2>Leads and returning contacts</h2>
          <p className="qz-hint">
            Every phone number is matched to the CRM the same way the Spin Wheel matches people. A new number becomes a new lead;
            a known number gets this game on its existing timeline.
          </p>
        </div>
        <button className="qz-btn qz-btn--small qz-btn--ghost" disabled={linking} onClick={linkAll}>
          {linking ? <Loader2 size={15} className="qz-spin" /> : <RefreshCw size={15} />}
          {crm && crm.not_linked > 0 ? `Link ${crm.not_linked} to CRM` : 'Link to CRM'}
        </button>
      </div>
      {error && <p className="qz-error">{error}</p>}
      {crm && (
        <div className="qz-os-stats">
          <OsStat icon={<UserPlus size={16} />} label="New leads" value={crm.new_leads} desc="First time we have this number" />
          <OsStat icon={<Repeat size={16} />} label="Returning" value={crm.returning} desc="We knew them before this game" />
          <OsStat icon={<Users size={16} />} label="Spun the wheel" value={crm.spinners} desc={`${crm.existing_leads} were leads · ${crm.customers} bought before`} />
          <OsStat
            icon={<Banknote size={16} />}
            label="Sales from codes"
            value={naira(crm.sales_total)}
            desc={`${crm.sales_stand} at the stand · ${crm.sales_shop} in shops`}
          />
        </div>
      )}
      {crm && crm.not_linked > 0 && !linking && (
        <p className="qz-hint" style={{ marginTop: 10 }}>
          {crm.not_linked} of {crm.players} players are not linked yet{finished ? '.' : '. Linking runs by itself when the game finishes.'}
        </p>
      )}
      <p className="qz-hint" style={{ marginTop: 10 }}>
        <Link href="/modules/marketing/leads" className="qz-link">
          Open Leads <ArrowRight size={13} />
        </Link>{' '}
        Game leads show with source “event_game”.
      </p>
    </section>
  );
}

function OsStat({ icon, label, value, desc }: { icon: React.ReactNode; label: string; value: React.ReactNode; desc: string }) {
  return (
    <div className="qz-tile-stat">
      <div className="qz-tile-stat-head">
        <span>{label}</span>
        <span className="qz-iconchip">{icon}</span>
      </div>
      <div className="qz-tile-stat-value">{value}</div>
      <div className="qz-tile-stat-desc">{desc}</div>
    </div>
  );
}

/* ------------------------------- Game room: event & stock ------------------------------- */

type MoveLine = { key: string; row: StoreStockRow; quantity: number; unitIds: string[] };

export function EventPanel({ gameId, onAuthError }: { gameId: string; onAuthError: (e: unknown) => void }) {
  const [settings, setSettings] = useState<EventSettings | null>(null);
  const [stock, setStock] = useState<EventStockSummary | null>(null);
  const [locationId, setLocationId] = useState('');
  const [newName, setNewName] = useState('');
  const [stand, setStand] = useState('');
  const [shop, setShop] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [ending, setEnding] = useState(false);
  const [selling, setSelling] = useState(false);
  const [sold, setSold] = useState<EventSaleResult | null>(null);

  const fetchEvent = useCallback(
    () =>
      Promise.all([
        hostCall<EventSettings>('event-settings', { p_game_id: gameId }),
        hostCall<EventStockSummary>('event-stock', { p_game_id: gameId }),
      ]),
    [gameId],
  );
  const apply = useCallback(([s, k]: [EventSettings, EventStockSummary]) => {
    setSettings(s);
    setStock(k);
    setLocationId(s.event_location_id ?? '');
    setStand(s.discount_stand_percent != null ? String(Number(s.discount_stand_percent)) : '');
    setShop(s.discount_shop_percent != null ? String(Number(s.discount_shop_percent)) : '');
  }, []);
  const load = useCallback(async () => apply(await fetchEvent()), [apply, fetchEvent]);

  useEffect(() => {
    let alive = true;
    fetchEvent()
      .then((r) => alive && apply(r))
      .catch((e) => {
        if (!alive) return;
        onAuthError(e);
        setError(message(e, 'Could not load the event settings.'));
      });
    return () => {
      alive = false;
    };
  }, [fetchEvent, apply, onAuthError]);

  const save = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const s = await hostCall<EventSettings>('event-save', {
        p_game_id: gameId,
        p_settings: {
          event_location_id: locationId === 'new' ? null : locationId || null,
          new_location_name: locationId === 'new' ? newName.trim() : null,
          discount_stand_percent: stand ? Number(stand) : null,
          discount_shop_percent: shop ? Number(shop) : null,
        },
      });
      setSettings(s);
      setLocationId(s.event_location_id ?? '');
      setNewName('');
      setSaved(true);
      setStock(await hostCall<EventStockSummary>('event-stock', { p_game_id: gameId }));
    } catch (e) {
      onAuthError(e);
      setError(message(e, 'Could not save.'));
    } finally {
      setSaving(false);
    }
  };

  const endEvent = async () => {
    if (!confirmEnd) return setConfirmEnd(true);
    setEnding(true);
    setError(null);
    try {
      setStock(await hostCall<EventStockSummary>('end-event', { p_game_id: gameId }));
      setConfirmEnd(false);
      await load();
    } catch (e) {
      onAuthError(e);
      setError(message(e, 'Could not end the event.'));
    } finally {
      setEnding(false);
    }
  };

  if (!settings) return error ? <p className="qz-error">{error}</p> : null;
  const closed = settings.event_status === 'closed';
  const hasStock = (stock?.lines.length ?? 0) > 0;
  const pct = (v: string) => v.replace(/[^\d.]/g, '').slice(0, 5);

  return (
    <section className="qz-panel">
      <div className="qz-panel-head">
        <div>
          <h2>Event, discounts and stand stock</h2>
          <p className="qz-hint">
            Sell to anyone at the stand from here with Record a sale: with a game code the discount is applied for you; without one it is
            the normal price. Every sale is a real sale at the event location, with prices from the product list.
          </p>
        </div>
        <div className="qz-row">
          {closed ? (
            <span className="qz-chip qz-chip--finished">
              <Check size={13} /> Event ended
            </span>
          ) : (
            <span className="qz-chip">Event open</span>
          )}
          {!closed && (
            <button
              className="qz-btn qz-btn--small"
              disabled={!settings.event_location_id}
              title={settings.event_location_id ? undefined : 'Set and save the event location first'}
              onClick={() => {
                setSold(null);
                setSelling(true);
              }}
            >
              <ShoppingBag size={15} /> Record a sale
            </button>
          )}
        </div>
      </div>
      {error && <p className="qz-error">{error}</p>}
      {sold && (
        <p className="qz-os-success">
          <Check size={15} /> Sale {sold.order_code} recorded: {naira(sold.total_amount)}
          {sold.walk_in ? ' (normal price)' : ` (game code, saved ${naira(sold.discount_amount)})`}. It is in Sales now.
        </p>
      )}

      <div className="qz-os-form">
        <div className="qz-field">
          <label htmlFor="qz-evt-loc">
            <MapPin size={14} /> Event location
          </label>
          <select
            id="qz-evt-loc"
            className="qz-input"
            value={locationId}
            disabled={closed || (hasStock && !!settings.event_location_id)}
            onChange={(e) => setLocationId(e.target.value)}
          >
            <option value="">Not set</option>
            {settings.locations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
            {settings.event_location_id && !settings.locations.some((l) => l.id === settings.event_location_id) && (
              <option value={settings.event_location_id}>{settings.event_location_name}</option>
            )}
            <option value="new">+ Create the stand location…</option>
          </select>
          {locationId === 'new' && (
            <input className="qz-input" maxLength={80} placeholder="e.g. Skill Up Summit stand" value={newName} onChange={(e) => setNewName(e.target.value)} />
          )}
          <small>Every stand sale is tagged to this location in Sales and Finance.</small>
        </div>
        <div className="qz-field">
          <label htmlFor="qz-evt-stand">
            <ShoppingBag size={14} /> Stand discount (%)
          </label>
          <input id="qz-evt-stand" className="qz-input" inputMode="decimal" placeholder="e.g. 10" value={stand} disabled={closed} onChange={(e) => setStand(pct(e.target.value))} />
          <small>At the event only, until you end the event.</small>
        </div>
        <div className="qz-field">
          <label htmlFor="qz-evt-shop">
            <Store size={14} /> Shop discount (%)
          </label>
          <input id="qz-evt-shop" className="qz-input" inputMode="decimal" placeholder="e.g. 5" value={shop} onChange={(e) => setShop(pct(e.target.value))} />
          <small>In our shops through Sales → Direct Sale, until the code expires.</small>
        </div>
      </div>
      <div className="qz-row">
        <button className="qz-btn qz-btn--small" disabled={saving || (locationId === 'new' && !newName.trim())} onClick={save}>
          {saving ? <Loader2 size={15} className="qz-spin" /> : <Check size={15} />} Save
        </button>
        {saved && <span className="qz-hint">Saved. Players see the new discount text on their phones.</span>}
      </div>

      <div className="qz-os-stock">
        <div className="qz-panel-head" style={{ marginBottom: 8 }}>
          <h3>
            <Package size={16} /> Stand stock
          </h3>
          {!closed && settings.event_location_id && (
            <button className="qz-btn qz-btn--small qz-btn--ghost" onClick={() => setPicking(true)}>
              <Truck size={15} /> Move stock to the stand
            </button>
          )}
        </div>
        {!settings.event_location_id ? (
          <p className="qz-hint">Set and save the event location first.</p>
        ) : !hasStock ? (
          <p className="qz-hint">No stock moved to {settings.event_location_name} yet.</p>
        ) : (
          <table className="qz-os-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>From store</th>
                <th>Sent</th>
                <th>Back</th>
              </tr>
            </thead>
            <tbody>
              {stock!.lines.map((l) => (
                <tr key={`${l.inventory_item_id}-${l.store_id}`}>
                  <td>{l.name}</td>
                  <td>{l.store}</td>
                  <td>{l.sent}</td>
                  <td>{l.returned}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {stock && stock.sold_at_event.orders > 0 && (
          <p className="qz-hint">
            Sold at the stand: {stock.sold_at_event.orders} sale{stock.sold_at_event.orders === 1 ? '' : 's'}, {naira(stock.sold_at_event.total)}
            {stock.sold_at_event.walk_in != null && ` (${stock.sold_at_event.with_code ?? 0} with a game code, ${stock.sold_at_event.walk_in} without)`}.
          </p>
        )}
        {!closed && settings.event_location_id && (
          <div className="qz-row" style={{ marginTop: 8 }}>
            <button className={`qz-btn qz-btn--small ${confirmEnd ? 'qz-btn--danger' : 'qz-btn--ghost'}`} disabled={ending} onClick={endEvent} onBlur={() => setConfirmEnd(false)}>
              {ending ? <Loader2 size={15} className="qz-spin" /> : <Truck size={15} />}
              {confirmEnd ? 'Click again: close the stand and send unsold stock back' : 'End event'}
            </button>
            <span className="qz-hint">
              Sends everything unsold back to the store it came from (each store receives it in Operations → Transfers) and closes stand sales.
              Shop codes keep working.
            </span>
          </div>
        )}
        {stock?.returned_now !== undefined && <p className="qz-hint">{stock.returned_now} item(s) sent back to the stores.</p>}
      </div>

      {selling && settings.event_location_id && (
        <EventSaleModal
          gameId={gameId}
          standName={settings.event_location_name ?? 'the stand'}
          onClose={() => setSelling(false)}
          onDone={async (r) => {
            setSelling(false);
            setSold(r);
            try {
              setStock(await hostCall<EventStockSummary>('event-stock', { p_game_id: gameId }));
            } catch (e) {
              onAuthError(e);
            }
          }}
          onAuthError={onAuthError}
        />
      )}
      {picking && (
        <MoveStockModal
          gameId={gameId}
          standName={settings.event_location_name ?? 'the stand'}
          onClose={() => setPicking(false)}
          onMoved={(s) => {
            setStock(s);
            setPicking(false);
          }}
          onAuthError={onAuthError}
        />
      )}
    </section>
  );
}

function MoveStockModal({
  gameId,
  standName,
  onClose,
  onMoved,
  onAuthError,
}: {
  gameId: string;
  standName: string;
  onClose: () => void;
  onMoved: (s: EventStockSummary) => void;
  onAuthError: (e: unknown) => void;
}) {
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<StoreStockRow[] | null>(null);
  const [lines, setLines] = useState<MoveLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = useCallback(
    async (q: string) => {
      try {
        setRows(await hostCall<StoreStockRow[]>('store-stock', { p_query: q || null }));
      } catch (e) {
        onAuthError(e);
        setError(message(e, 'Could not load stock.'));
      }
    },
    [onAuthError],
  );

  useEffect(() => {
    const t = window.setTimeout(() => void search(query.trim()), 250);
    return () => window.clearTimeout(t);
  }, [query, search]);

  const add = (row: StoreStockRow) =>
    setLines((ls) =>
      ls.some((l) => l.key === `${row.inventory_item_id}-${row.location_id}`)
        ? ls
        : [...ls, { key: `${row.inventory_item_id}-${row.location_id}`, row, quantity: row.serial_tracking ? 0 : 1, unitIds: [] }],
    );
  const update = (key: string, patch: Partial<MoveLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const move = async () => {
    setBusy(true);
    setError(null);
    try {
      const payload = lines.flatMap((l): Record<string, unknown>[] =>
        l.row.serial_tracking
          ? l.unitIds.map((id) => ({ inventory_unit_id: id }))
          : l.quantity > 0
            ? [{ inventory_item_id: l.row.inventory_item_id, from_location_id: l.row.location_id, quantity: l.quantity }]
            : [],
      );
      onMoved(await hostCall<EventStockSummary>('move-stock', { p_game_id: gameId, p_lines: payload }));
    } catch (e) {
      onAuthError(e);
      setError(message(e, 'Could not move the stock.'));
    } finally {
      setBusy(false);
    }
  };

  const count = lines.reduce((n, l) => n + (l.row.serial_tracking ? l.unitIds.length : l.quantity), 0);

  return (
    <Modal title={`Move stock to ${standName}`} onClose={onClose}>
      <p className="qz-hint">Pick from the stores. It moves now and shows at the stand straight away.</p>
      <input className="qz-input" placeholder="Search product or SKU" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
      <div className="qz-os-picklist">
        {rows === null ? (
          <p className="qz-hint">
            <Loader2 size={14} className="qz-spin" /> Loading…
          </p>
        ) : rows.length === 0 ? (
          <p className="qz-hint">No stock found in the stores.</p>
        ) : (
          rows.map((r) => (
            <button key={`${r.inventory_item_id}-${r.location_id}`} className="qz-os-pick" onClick={() => add(r)}>
              <span>
                <b>{r.name}</b>
                <small>
                  {r.location_name} · {r.available} available{r.price ? ` · ${naira(r.price)}` : ''}
                </small>
              </span>
              <Plus size={16} />
            </button>
          ))
        )}
      </div>
      {lines.length > 0 && (
        <div className="qz-os-lines">
          {lines.map((l) => (
            <div key={l.key} className="qz-os-line">
              <div>
                <b>{l.row.name}</b>
                <small>from {l.row.location_name}</small>
              </div>
              {l.row.serial_tracking ? (
                <div className="qz-os-units">
                  {(l.row.units ?? []).map((u) => (
                    <label key={u.id}>
                      <input
                        type="checkbox"
                        checked={l.unitIds.includes(u.id)}
                        onChange={(e) => update(l.key, { unitIds: e.target.checked ? [...l.unitIds, u.id] : l.unitIds.filter((x) => x !== u.id) })}
                      />{' '}
                      {u.serial ?? 'unit'}
                    </label>
                  ))}
                </div>
              ) : (
                <Stepper value={l.quantity} max={l.row.available} onChange={(q) => update(l.key, { quantity: q })} />
              )}
              <button className="qz-link" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
      {error && <p className="qz-error">{error}</p>}
      <button className="qz-btn qz-btn--block" disabled={busy || count === 0} onClick={move}>
        {busy ? <Loader2 size={17} className="qz-spin" /> : <Truck size={17} />} Move {count} item{count === 1 ? '' : 's'} to the stand
      </button>
    </Modal>
  );
}

/* ------------------------------- Claims desk: CRM + sale ------------------------------- */

export function ClaimSaleBox({
  claim: c,
  onChange,
  onAuthError,
}: {
  claim: ClaimInfo;
  onChange: (c: ClaimInfo) => void;
  onAuthError: (e: unknown) => void;
}) {
  const [crm, setCrm] = useState<ClaimCrm | null>(null);
  const [selling, setSelling] = useState(false);
  const [done, setDone] = useState<StandSaleResult | null>(null);

  useEffect(() => {
    let alive = true;
    hostCall<ClaimCrm>('claim-crm', { p_player_id: c.player_id })
      .then((next) => alive && setCrm(next))
      .catch((e) => alive && onAuthError(e));
    return () => {
      alive = false;
    };
  }, [c.player_id, c.redeemed_at, c.messaged_at, onAuthError]);

  const finished = c.game.phase === 'finished';
  const standPct = crm?.discount_stand_percent != null ? Number(crm.discount_stand_percent) : null;
  const shopPct = crm?.discount_shop_percent != null ? Number(crm.discount_shop_percent) : null;
  const standOpen = crm?.event_status !== 'closed' && !!crm?.event_location_id && standPct != null;

  return (
    <div className="qz-claim-box">
      <h4>Customer and discount</h4>
      {crm && (
        <p>
          <CrmBadges crm={crm} />
          {crm.lead_id && (
            <Link className="qz-link" href={`/modules/marketing/leads/${crm.lead_id}`}>
              Lead timeline <ArrowRight size={13} />
            </Link>
          )}
        </p>
      )}
      <p className="qz-hint">
        {standPct != null ? `${standPct}% off at ${crm?.event_location_name ?? 'the stand'}` : 'Stand discount not set'} ·{' '}
        {shopPct != null ? `${shopPct}% off in our shops` : 'shop discount not set'}
        {c.expires_at ? ` · use by ${new Date(c.expires_at).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' })}` : ''}
      </p>
      {crm?.sale_order_id ? (
        <p>
          <Check size={15} /> Used {c.redeemed_where === 'stand' ? `at ${crm.sale_location ?? 'the stand'}` : `in ${crm.sale_location ?? 'a shop'}`}: sale{' '}
          <b>{crm.sale_order_code}</b> · {naira(crm.sale_total)}
          <span className="qz-hint">To free the code, cancel or delete that sale in Sales.</span>
        </p>
      ) : c.expired ? (
        <p className="qz-error" style={{ margin: 0 }}>
          Code expired.
        </p>
      ) : !c.messaged_at ? (
        <p className="qz-hint">No message, no prize: mark their WhatsApp message first.</p>
      ) : (
        <>
          <div className="qz-row">
            <button className="qz-btn qz-btn--small" disabled={!finished || !standOpen} onClick={() => setSelling(true)}>
              <ShoppingBag size={15} /> Record stand sale
            </button>
          </div>
          {!standOpen && (
            <span className="qz-hint">
              {crm?.event_status === 'closed'
                ? 'The event has ended, so stand sales are closed.'
                : 'Set the event location and stand discount in the Game room first.'}
            </span>
          )}
          <span className="qz-hint">
            In a shop? Use the code in Sales → Direct Sale (the “EmmyTechooooo! discount code” box). It is applied there and used once.
          </span>
        </>
      )}
      {done && (
        <p className="qz-os-success">
          <Check size={15} /> Sale {done.order_code} recorded: {naira(done.total_amount)} (saved {naira(done.discount_amount)}).
        </p>
      )}
      {selling && crm && (
        <StandSaleModal
          claim={c}
          crm={crm}
          onClose={() => setSelling(false)}
          onDone={(result) => {
            setSelling(false);
            setDone(result);
            setCrm(result.crm);
            onChange(result.claim);
          }}
          onAuthError={onAuthError}
        />
      )}
    </div>
  );
}

type SaleLine = { key: string; itemId: string; unitId: string | null; name: string; price: number; quantity: number; max: number; serial: string | null };
type SaleItems = Record<string, unknown>[];
type SalePayment = { method: string; reference: string | null };

/** Pick items from the stand stock, take the payment, and record: shared by every stand sale form. */
function SaleBuilder({
  gameId,
  pct,
  discountLabel,
  ready,
  notReadyText,
  onCancel,
  onSubmit,
  onAuthError,
}: {
  gameId: string;
  pct: number;
  discountLabel: string;
  ready: boolean;
  notReadyText?: string;
  onCancel: () => void;
  onSubmit: (items: SaleItems, payment: SalePayment) => Promise<void>;
  onAuthError: (e: unknown) => void;
}) {
  const [stock, setStock] = useState<StandStock | null>(null);
  const [lines, setLines] = useState<SaleLine[]>([]);
  const [method, setMethod] = useState('cash');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // "Confirm" only holds for the customer and discount it was shown with.
  const stamp = `${pct}|${ready}`;
  const [confirmedFor, setConfirmedFor] = useState<string | null>(null);
  const confirm = confirmedFor === stamp;
  const setConfirm = (on: boolean) => setConfirmedFor(on ? stamp : null);

  useEffect(() => {
    hostCall<StandStock>('stand-stock', { p_game_id: gameId })
      .then(setStock)
      .catch((e) => {
        onAuthError(e);
        setError(message(e, 'Could not load the stand stock.'));
      });
  }, [gameId, onAuthError]);

  const priceAfter = useCallback((p: number) => Math.round(p * (1 - pct / 100)), [pct]);
  const totals = useMemo(() => {
    const list = lines.reduce((s, l) => s + l.price * l.quantity, 0);
    const pay = lines.reduce((s, l) => s + priceAfter(l.price) * l.quantity, 0);
    return { list, pay, saved: list - pay };
  }, [lines, priceAfter]);

  const addItem = (item: StandStock['items'][number], unitId?: string, serial?: string | null) => {
    setConfirm(false);
    setLines((ls) => {
      if (item.serial_tracking) {
        if (!unitId || ls.some((l) => l.unitId === unitId)) return ls;
        return [...ls, { key: unitId, itemId: item.inventory_item_id, unitId, name: item.name, price: Number(item.price), quantity: 1, max: 1, serial: serial ?? null }];
      }
      if (ls.some((l) => l.itemId === item.inventory_item_id)) return ls;
      return [...ls, { key: item.inventory_item_id, itemId: item.inventory_item_id, unitId: null, name: item.name, price: Number(item.price), quantity: 1, max: Number(item.available), serial: null }];
    });
  };

  const submit = async () => {
    if (!confirm) return setConfirm(true);
    setBusy(true);
    setError(null);
    try {
      await onSubmit(
        lines.map((l) => (l.unitId ? { inventory_item_id: l.itemId, inventory_unit_id: l.unitId } : { inventory_item_id: l.itemId, quantity: l.quantity })),
        { method, reference: reference.trim() || null },
      );
    } catch (e) {
      onAuthError(e);
      setError(message(e, 'The sale was not recorded.'));
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  };

  const price = (p: number) => (pct > 0 ? <><s>{naira(p)}</s> {naira(priceAfter(p))}</> : naira(p));

  return (
    <>
      <h4 className="qz-os-subhead">What are they buying?</h4>
      <div className="qz-os-picklist">
        {stock === null ? (
          <p className="qz-hint">
            <Loader2 size={14} className="qz-spin" /> Loading stand stock…
          </p>
        ) : stock.items.length === 0 ? (
          <p className="qz-hint">Nothing at the stand. Move stock there from the Game room first.</p>
        ) : (
          stock.items.map((item) =>
            item.serial_tracking ? (
              (item.units ?? []).map((u) => (
                <button key={u.id} className="qz-os-pick" disabled={lines.some((l) => l.unitId === u.id)} onClick={() => addItem(item, u.id, u.serial)}>
                  <span>
                    <b>{item.name}</b>
                    <small>
                      {u.serial ?? 'unit'} · {price(Number(item.price))}
                    </small>
                  </span>
                  <Plus size={16} />
                </button>
              ))
            ) : (
              <button key={item.inventory_item_id} className="qz-os-pick" disabled={lines.some((l) => l.itemId === item.inventory_item_id)} onClick={() => addItem(item)}>
                <span>
                  <b>{item.name}</b>
                  <small>
                    {item.available} at the stand · {price(Number(item.price))}
                  </small>
                </span>
                <Plus size={16} />
              </button>
            ),
          )
        )}
      </div>

      {lines.length > 0 && (
        <div className="qz-os-lines">
          {lines.map((l) => (
            <div key={l.key} className="qz-os-line">
              <div>
                <b>{l.name}</b>
                <small>{l.serial ? `Serial ${l.serial}` : `${naira(priceAfter(l.price))} each`}</small>
              </div>
              {l.unitId ? <span className="qz-hint">1</span> : <Stepper value={l.quantity} max={l.max} min={1} onChange={(q) => { setConfirm(false); setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, quantity: q } : x))); }} />}
              <b>{naira(priceAfter(l.price) * l.quantity)}</b>
              <button className="qz-link" onClick={() => { setConfirm(false); setLines((ls) => ls.filter((x) => x.key !== l.key)); }}>
                Remove
              </button>
            </div>
          ))}
        </div>
      )}

      <h4 className="qz-os-subhead">Payment (full amount)</h4>
      <div className="qz-os-form" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <select className="qz-input" value={method} onChange={(e) => { setConfirm(false); setMethod(e.target.value); }}>
          <option value="cash">Cash</option>
          <option value="pos">POS</option>
          <option value="bank_transfer">Bank transfer</option>
          <option value="split">Split</option>
          <option value="other">Other</option>
        </select>
        <input className="qz-input" maxLength={120} placeholder="Reference (POS slip, transfer ref…)" value={reference} onChange={(e) => setReference(e.target.value)} />
      </div>

      <div className="qz-os-total">
        <div>
          <small>Normal price</small>
          <span>{naira(totals.list)}</span>
        </div>
        <div>
          <small>{discountLabel}</small>
          <span>−{naira(totals.saved)}</span>
        </div>
        <div className="qz-os-total-pay">
          <small>They pay</small>
          <span>{naira(totals.pay)}</span>
        </div>
      </div>

      {error && <p className="qz-error">{error}</p>}
      {!ready && notReadyText && <p className="qz-hint">{notReadyText}</p>}
      <div className="qz-row">
        <button className="qz-btn qz-btn--ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button className="qz-btn" style={{ flex: 1 }} disabled={busy || !ready || lines.length === 0} onClick={submit}>
          {busy ? <Loader2 size={17} className="qz-spin" /> : <Banknote size={17} />}
          {confirm ? `Confirm: ${naira(totals.pay)} received, record the sale` : `Record sale · ${naira(totals.pay)}`}
        </button>
      </div>
    </>
  );
}

function StandSaleModal({
  claim: c,
  crm,
  onClose,
  onDone,
  onAuthError,
}: {
  claim: ClaimInfo;
  crm: ClaimCrm;
  onClose: () => void;
  onDone: (r: StandSaleResult) => void;
  onAuthError: (e: unknown) => void;
}) {
  const pct = Number(crm.discount_stand_percent || 0);
  return (
    <Modal title={`Stand sale · ${c.name} · ${c.claim_code}`} onClose={onClose}>
      <div className="qz-os-salehead">
        <CrmBadges crm={crm} />
        <span className="qz-chip qz-chip--gold">{pct}% off · {crm.event_location_name}</span>
      </div>
      <p className="qz-hint">
        Customer: <b>{c.name}</b> · {c.phone}. This records the whole sale in Sales (confirmed, paid in full, handed over) at{' '}
        {crm.event_location_name}. The code can then not be used again.
      </p>
      <SaleBuilder
        gameId={c.game.id}
        pct={pct}
        discountLabel="Game discount"
        ready
        onCancel={onClose}
        onAuthError={onAuthError}
        onSubmit={async (items, payment) => {
          onDone(await hostCall<StandSaleResult>('stand-sale', { p_player_id: c.player_id, p_items: items, p_payment: payment }));
        }}
      />
    </Modal>
  );
}

/** "Record a sale" in the Game room: anyone at the stand, with a game code (discount) or without. */
function EventSaleModal({
  gameId,
  standName,
  onClose,
  onDone,
  onAuthError,
}: {
  gameId: string;
  standName: string;
  onClose: () => void;
  onDone: (r: EventSaleResult) => void;
  onAuthError: (e: unknown) => void;
}) {
  const [code, setCode] = useState('');
  const [check, setCheck] = useState<EventCodeCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');

  const typedCode = code.trim() !== '';
  const codeOk = !!check?.usable;
  const phoneDigits = phone.replace(/\D/g, '');
  const walkInOk = name.trim().length >= 2 && phoneDigits.length >= 10;
  const ready = typedCode ? codeOk : walkInOk;
  const pct = codeOk ? Number(check?.percent || 0) : 0;

  const lookUp = async () => {
    setChecking(true);
    setCodeError(null);
    setCheck(null);
    try {
      setCheck(await hostCall<EventCodeCheck>('event-code', { p_game_id: gameId, p_code: code.trim() }));
    } catch (e) {
      onAuthError(e);
      setCodeError(message(e, 'Could not check the code.'));
    } finally {
      setChecking(false);
    }
  };

  return (
    <Modal title={`Record a sale · ${standName}`} onClose={onClose}>
      <p className="qz-hint">
        Records the whole sale in Sales (confirmed, paid in full, handed over) at {standName}. Prices come from the product list.
      </p>

      <h4 className="qz-os-subhead">Who is buying?</h4>
      <div className="qz-field">
        <label htmlFor="qz-sale-code">Game code (if they played)</label>
        <div className="qz-row" style={{ flexWrap: 'nowrap' }}>
          <input
            id="qz-sale-code"
            className="qz-input"
            placeholder="e.g. EMT-4821"
            maxLength={10}
            value={code}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              setCheck(null);
              setCodeError(null);
            }}
            onKeyDown={(e) => e.key === 'Enter' && typedCode && void lookUp()}
          />
          <button className="qz-btn qz-btn--small qz-btn--ghost" disabled={!typedCode || checking} onClick={lookUp}>
            {checking ? <Loader2 size={15} className="qz-spin" /> : <Check size={15} />} Check code
          </button>
        </div>
        {codeError && <small className="qz-error">{codeError}</small>}
        {check && (check.usable ? (
          <small className="qz-os-success">
            <Check size={13} /> {check.name} · {check.phone} · {Number(check.percent || 0)}% off. The code is used once, with this sale.
          </small>
        ) : (
          <small className="qz-error">{check.problem}</small>
        ))}
      </div>

      {!typedCode && (
        <div className="qz-os-form" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <div className="qz-field">
            <label htmlFor="qz-sale-name">Customer name</label>
            <input id="qz-sale-name" className="qz-input" maxLength={80} placeholder="e.g. Ada Okafor" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="qz-field">
            <label htmlFor="qz-sale-phone">Phone number</label>
            <input id="qz-sale-phone" className="qz-input" inputMode="tel" maxLength={20} placeholder="e.g. 0803 123 4567" value={phone} onChange={(e) => setPhone(e.target.value)} />
            <small>No code? Normal price. We find them in the CRM by this number, or add them.</small>
          </div>
        </div>
      )}

      <SaleBuilder
        gameId={gameId}
        pct={pct}
        discountLabel={codeOk ? 'Game discount' : 'Discount'}
        ready={ready}
        notReadyText={typedCode ? 'Check the code first, or clear it to sell at the normal price.' : 'Type the customer’s name and phone number.'}
        onCancel={onClose}
        onAuthError={onAuthError}
        onSubmit={async (items, payment) => {
          const customer = typedCode ? { code: code.trim() } : { name: name.trim(), phone: phone.trim() };
          onDone(await hostCall<EventSaleResult>('event-sale', { p_game_id: gameId, p_customer: customer, p_items: items, p_payment: payment }));
        }}
      />
    </Modal>
  );
}

/* ------------------------------- small parts ------------------------------- */

function Stepper({ value, max, min = 0, onChange }: { value: number; max: number; min?: number; onChange: (n: number) => void }) {
  return (
    <span className="qz-os-stepper">
      <button aria-label="Fewer" disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
        <Minus size={14} />
      </button>
      <span>{value}</span>
      <button aria-label="More" disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
        <Plus size={14} />
      </button>
    </span>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="qz-os-modal-back" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="qz-os-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="qz-os-modal-head">
          <h3>{title}</h3>
          <button className="qz-btn qz-btn--small qz-btn--ghost" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="qz-os-modal-body">{children}</div>
      </div>
    </div>
  );
}
