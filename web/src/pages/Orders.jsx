import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Check, Video, MessageCircle, Printer, QrCode, CreditCard, PackageCheck, ClipboardCheck, Truck, Warehouse, Plane,
  MapPin, CircleAlert, ShieldCheck, Clock, 
} from 'lucide-react';
import Shell from '../components/Shell.jsx';
import TrackMap, { MODE_ICON } from '../components/TrackMap.jsx';
import { Status, ProductImage, Loading, ErrorBox, Empty, Modal, useToast, LABEL } from '../components/ui.jsx';
import VideoCall from '../components/VideoCall.jsx';
import { useApi } from '../lib/useApi.js';
import { api, money, num, when, day, ago, fileUrl } from '../lib/api.js';
import { getSocket } from '../lib/socket.js';
import { useSession } from '../lib/session.jsx';

const STAGES = [
  ['placed', 'Ordered'], ['inspection_passed', 'Inspected'], ['paid', 'Paid'], ['collected', 'Collected'], ['to_warehouse', 'To hall'],
  ['in_storage', 'Stored'], ['in_transit', 'In transit'], ['customs', 'Customs'], ['out_for_delivery', 'Delivering'], ['delivered', 'Delivered'],
];
const ORDER = ['placed', 'inspection_scheduled', 'inspection_failed', 'inspection_passed', 'paid', 'collected', 'to_warehouse', 'in_storage', 'dispatched', 'in_transit', 'customs', 'out_for_delivery', 'delivered'];
const stageIndex = (s) => {
  const i = ORDER.indexOf(s);
  let best = 0;
  STAGES.forEach(([k], j) => { if (ORDER.indexOf(k) <= i) best = j; });
  return best;
};

export default function Orders() {
  const { user } = useSession();
  const [filter, setFilter] = useState('open');
  const { data, error, loading, reload } = useApi('/orders');
  const nav = useNavigate();
  const list = (data || []).filter((o) => filter === 'all' || (filter === 'open' ? !['delivered', 'cancelled'].includes(o.status) : ['delivered', 'cancelled'].includes(o.status)));
  const staff = !['buyer', 'seller'].includes(user.role);

  return (
    <Shell title={user.role === 'buyer' ? 'My orders' : 'Orders'}>
      <div className="page-head">
        <div><h1>{user.role === 'buyer' ? 'My orders' : user.role === 'support' ? `Orders from ${user.province?.name} suppliers` : 'Orders'}</h1><p className="muted">{data ? `${data.length} order(s)` : ''}</p></div>
        <div className="seg">{[['open', 'In progress'], ['done', 'Finished'], ['all', 'All']].map(([k, l]) => <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>)}</div>
      </div>
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Loading /> : list.length === 0 ? (
        <Empty title="No orders here yet" action={user.role === 'buyer' && <Link className="btn btn-primary" to="/market">Browse the market</Link>}>Orders you place show up here with their live status.</Empty>
      ) : staff ? (
        <div className="panel table-wrap">
          <table className="t">
            <thead><tr><th>Order</th><th>Buyer</th><th>Supplier</th><th>To</th><th>Status</th><th className="num">Value</th><th>Updated</th></tr></thead>
            <tbody>
              {list.map((o) => (
                <tr key={o.id} className="click" onClick={() => nav(`/orders/${o.id}`)}>
                  <td className="code">{o.code}</td><td>{o.buyer}</td><td>{o.company}<div className="faint">{o.province}</div></td>
                  <td>{o.dest_city}<div className="faint">{o.shipping_mode}</div></td><td><Status s={o.status} /></td><td className="num">{money(o.total_cents)}</td><td className="faint">{ago(o.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          {list.map((o) => {
            const si = stageIndex(o.status);
            const M = MODE_ICON[o.shipping_mode];
            return (
              <Link key={o.id} to={`/orders/${o.id}`} className="panel" style={{ display: 'grid', gridTemplateColumns: '72px 1fr', gap: 14, padding: 14, textDecoration: 'none' }}>
                <div style={{ width: 72, height: 72, borderRadius: 10, overflow: 'hidden' }}><ProductImage src={o.image_url} alt="" /></div>
                <div style={{ minWidth: 0 }} className="stack">
                  <div className="row between" style={{ gap: 8 }}>
                    <span className="code">{o.code}</span><Status s={o.status} />
                  </div>
                  <div style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginTop: -8 }}>{o.first_item}</div>
                  <div className="rail-steps" style={{ padding: 0, gap: 3 }}>
                    {STAGES.map(([k], i) => <div key={k} className={`rail-step ${i < si || o.status === 'delivered' ? 'done' : i === si ? 'now' : ''}`}><i /></div>)}
                  </div>
                  <div className="row between faint" style={{ marginTop: -6 }}>
                    <span className="row" style={{ gap: 6 }}>{o.company_city} <M size={14} /> {o.dest_city}</span>
                    <span>{money(o.total_cents)}</span>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </Shell>
  );
}

export function OrderDetail() {
  const { id } = useParams();
  const { user } = useSession();
  const toast = useToast();
  const { data: o, error, loading, reload, setData } = useApi(`/orders/${id}`, [id]);
  const [labels, setLabels] = useState(null);
  const [call, setCall] = useState(false);
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const [justStamped, setJustStamped] = useState(false);

  useEffect(() => {
    const s = getSocket();
    if (!s) return;
    s.emit('watch:order', id);
    const onPos = (p) => setData((cur) => cur && ({
      ...cur,
      shipments: cur.shipments.map((sh) => sh.id === p.id ? { ...sh, position: { ...sh.position, lat: p.lat, lng: p.lng, source: p.source, speed_kmh: p.speed }, progress_km: p.progress * sh.route_km, trail: [...(sh.trail || []), [p.lat, p.lng]] } : sh),
    }));
    let t;
    const onChange = () => { clearTimeout(t); t = setTimeout(() => reload(true), 400); };
    const onStatus = (e) => { onChange(); if (['inspection_passed', 'delivered'].includes(e.status)) setJustStamped(true); };
    s.on('shipment:position', onPos);
    s.on('order:event', onChange);
    s.on('order:status', onStatus);
    s.on('unit:scan', onChange);
    s.on('inspection:media', onChange);
    return () => { s.emit('unwatch:order', id); s.off('shipment:position', onPos); s.off('order:event', onChange); s.off('order:status', onStatus); s.off('unit:scan', onChange); s.off('inspection:media', onChange); };
  }, [id]); // eslint-disable-line

  const act = async (fn, msg) => {
    setBusy(true);
    try { await fn(); if (msg) toast(msg); await reload(true); } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };

  const moving = o?.shipments.find((s) => s.status === 'in_transit');
  const pins = useMemo(() => o ? [
    { lat: o.companyInfo.lat, lng: o.companyInfo.lng, name: `${o.companyInfo.name} (supplier)` },
    { lat: o.destination.lat, lng: o.destination.lng, name: `${o.destination.city} (destination)` },
  ] : [], [o?.id]); // eslint-disable-line

  if (error) return <Shell title="Order"><ErrorBox error={error} retry={reload} /></Shell>;
  if (loading || !o) return <Shell title="Order"><Loading rows={5} /></Shell>;

  const si = stageIndex(o.status);
  const isBuyer = user.role === 'buyer' && o.buyer_id === user.id;
  const ins = o.inspection;
  const collected = o.units.filter((u) => u.status !== 'labelled').length;
  const stored = o.units.filter((u) => u.bin).length;
  const payment = o.payments[0];
  const mapShipments = o.shipments.length ? o.shipments : [];

  return (
    <Shell title={o.code} actions={o.thread && <Link className="btn btn-sm hide-sm" to={`/messages/${o.thread.id}`}><MessageCircle /> Chat with supplier</Link>}>
      <div className="stack" style={{ gap: 20 }}>
        {/* The waybill */}
        <section className="waybill" aria-label="Shipment waybill">
          <div className="waybill-top">
            <div>
              <div className="faint">Buy Easy waybill · placed {day(o.created_at)}</div>
              <div className="waybill-code" style={{ margin: '6px 0 10px' }}>{o.code}</div>
              <div className="row" style={{ gap: 10 }}><Status s={o.status} />{moving && <span className="live">Live · {moving.tracking_source === 'device' ? 'device GPS' : 'simulated GPS'}</span>}</div>
            </div>
            <div className="row" style={{ alignItems: 'flex-start' }}>
              {o.status === 'delivered' ? <div className={`stamp ok ${justStamped ? 'stamp-in' : ''}`}>DELIVERED<small>{o.destination.city}</small></div>
                : o.status === 'inspection_failed' ? <div className="stamp">REJECTED<small>inspection</small></div>
                  : ins?.status === 'passed' ? <div className={`stamp teal ${justStamped ? 'stamp-in' : ''}`}>INSPECTED<small>{ins.hub} team · {day(ins.completed_at)}</small></div> : null}
            </div>
          </div>
          <div className="waybill-perf" />
          <div className="waybill-legs">
            <div><div className="faint">From</div><div className="city">{o.company_city}</div><div className="faint">{o.company} · {o.province}</div></div>
            <div className="leg-line">{(() => { const M = MODE_ICON[o.shipping_mode]; return <M size={22} />; })()}</div>
            <div className="to"><div className="faint">To</div><div className="city">{o.dest_city}</div><div className="faint">{o.dest_country} · ETA {day(o.eta)}</div></div>
          </div>
          <div className="rail-steps" aria-label={`Stage ${si + 1} of ${STAGES.length}`}>
            {STAGES.map(([k, l], i) => <div key={k} className={`rail-step ${i < si || o.status === 'delivered' ? 'done' : i === si ? 'now' : ''}`}><i /><span>{l}</span></div>)}
          </div>
        </section>

        {/* What happens next / what the person can do */}
        <NextStep o={o} isBuyer={isBuyer} user={user} busy={busy} act={act} openCall={() => setCall(true)} />

        <div className="split">
          <div className="stack" style={{ gap: 20 }}>
            <section className="panel">
              <div className="panel-head">
                <h2>Where are my goods?</h2>
                {moving && <span className="faint">{Math.round((moving.progress_km / moving.route_km) * 100)}% of {num(Math.round(moving.route_km))} km</span>}
              </div>
              <div style={{ padding: 12 }}>
                <TrackMap shipments={mapShipments} pins={pins} hubs={[{ lat: 23.2405, lng: 113.2985, name: 'Guangzhou Baiyun storage hall', main: true }]} fitKey={o.id + ':' + o.shipments.length} />
                {moving?.position && (
                  <div className="row between small" style={{ marginTop: 10 }}>
                    <span className="row" style={{ gap: 6 }}><MapPin size={15} /> {moving.position.lat.toFixed(3)}, {moving.position.lng.toFixed(3)} · {Math.round(moving.position.speed_kmh || 0)} km/h</span>
                    <span className="faint">{moving.vehicle} · {moving.carrier}</span>
                  </div>
                )}
                {!o.shipments.length && <p className="faint" style={{ margin: '10px 4px 0' }}>The map shows the supplier and your city now. A vehicle appears once the cartons leave the factory.</p>}
              </div>
            </section>

            {ins && (
              <section className="panel">
                <div className="panel-head"><h2>Inspection report</h2><Status s={ins.status} /></div>
                <div className="panel-pad stack">
                  <div className="grid g3 small">
                    <div><span className="faint">Team</span><br />{ins.hub} hub</div>
                    <div><span className="faint">Inspector</span><br />{ins.inspector || 'Being assigned'}</div>
                    <div><span className="faint">Method</span><br />{ins.method === 'video' ? 'Live video check' : ins.method === 'onsite' ? 'Factory visit' : '—'}{ins.scheduled_at ? `, ${when(ins.scheduled_at)}` : ''}</div>
                  </div>
                  {ins.checklist && (
                    <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 6 }}>
                      {ins.checklist.map((c) => <li key={c.key} className="row" style={{ gap: 8 }}>{c.ok ? <Check size={17} color="var(--ok)" /> : <CircleAlert size={17} color="var(--stamp)" />}{c.label}{c.note && <span className="faint">— {c.note}</span>}</li>)}
                    </ul>
                  )}
                  {ins.notes && <p className="muted" style={{ margin: 0 }}>“{ins.notes}”</p>}
                  {ins.media.length > 0 && (
                    <div className="row" style={{ gap: 8 }}>
                      {ins.media.map((m) => (
                        <button key={m.id} onClick={() => setPhoto(m)} style={{ width: 92, height: 92, padding: 0, border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden', cursor: 'zoom-in', background: 'none' }} aria-label={m.caption || 'Inspection photo'}>
                          {m.kind === 'video' ? <video src={fileUrl(m.url)} muted style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <ProductImage src={m.url} alt={m.caption} />}
                        </button>
                      ))}
                    </div>
                  )}
                  {['placed', 'inspection_scheduled'].includes(o.status) && ins.method === 'video' && (
                    <button className="btn btn-ink" style={{ alignSelf: 'flex-start' }} onClick={() => setCall(true)}><Video /> Join the live video check</button>
                  )}
                </div>
              </section>
            )}

            {o.units.length > 0 && (
              <section className="panel">
                <div className="panel-head">
                  <h2>Cartons</h2>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="faint">{collected}/{o.units.length} collected · {stored} on shelves</span>
                    <button className="btn btn-sm" onClick={async () => setLabels(await api(`/orders/${o.id}/labels`))}><QrCode /> QR labels</button>
                  </div>
                </div>
                <div className="table-wrap" style={{ maxHeight: 360 }}>
                  <table className="t">
                    <thead><tr><th>#</th><th>Label</th><th>Status</th><th>Shelf</th><th>Last scan</th></tr></thead>
                    <tbody>
                      {o.units.map((u) => {
                        const last = u.scans[u.scans.length - 1];
                        return (
                          <tr key={u.id}>
                            <td>{u.carton_no}</td><td className="code">{u.qr_code}</td><td><Status s={u.status === 'in_storage' ? 'in_storage_unit' : u.status}>{LABEL[u.status] || (u.status === 'in_storage' ? 'On shelf' : u.status)}</Status></td>
                            <td>{u.bin || '—'}</td><td className="faint">{last ? `${last.action} · ${last.actor} · ${ago(last.created_at)}` : '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            <section className="panel">
              <div className="panel-head"><h2>Goods</h2></div>
              <div className="table-wrap">
                <table className="t">
                  <tbody>
                    {o.items.map((it) => (
                      <tr key={it.id}>
                        <td style={{ width: 60 }}><div style={{ width: 48, height: 48, borderRadius: 8, overflow: 'hidden' }}><ProductImage src={it.image_url} alt="" /></div></td>
                        <td><Link to={`/product/${it.product_id}`} style={{ fontWeight: 620 }}>{it.title}</Link><div className="faint">{it.sku} · HS {it.hs_code} · {it.cartons} carton(s)</div></td>
                        <td className="num">{num(it.quantity)} {it.unit}<div className="faint">{money(it.unit_price_cents)} each</div></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="panel-pad stack" style={{ gap: 6, borderTop: '1px solid var(--line-2)' }}>
                <div className="row between small"><span className="muted">Goods</span>{money(o.goods_cents)}</div>
                <div className="row between small"><span className="muted">Inspection</span>{money(o.inspection_fee_cents)}</div>
                <div className="row between small"><span className="muted">Freight ({o.total_kg} kg, {o.shipping_mode})</span>{money(o.freight_cents)}</div>
                <div className="row between small"><span className="muted">Service</span>{money(o.service_fee_cents)}</div>
                <div className="row between"><b>Total</b><b>{money(o.total_cents)}</b></div>
                {payment && <div className="row between small"><span className="muted">Payment {payment.provider_ref}</span><Status s={payment.status === 'released' ? 'delivered' : 'paid'}>{payment.status === 'held_in_escrow' ? 'Held in escrow' : payment.status === 'released' ? 'Released to supplier' : payment.status}</Status></div>}
              </div>
            </section>
          </div>

          <section className="panel" style={{ position: 'sticky', top: 80 }}>
            <div className="panel-head"><h2>Timeline</h2><span className="faint">{o.events.length} updates</span></div>
            <div className="panel-pad" style={{ maxHeight: 'calc(100vh - 180px)', overflowY: 'auto' }}>
              <ol className="timeline">
                {[...o.events].reverse().map((e, i) => {
                  const major = !e.title.startsWith('Passed') && !e.title.startsWith('Cleared');
                  return (
                    <li key={e.id} className={`${i === 0 ? 'latest' : major ? 'major' : ''} ${['inspection_failed', 'cancelled'].includes(e.status) && major ? 'bad' : ''}`}>
                      <span className="dot">{major ? <Check strokeWidth={3} /> : null}</span>
                      <div>
                        <div className="tt">{e.title}</div>
                        {e.detail && <div className="td">{e.detail}</div>}
                        <div className="tm">{when(e.created_at)}{e.place ? ` · ${e.place}` : ''}{e.actor ? ` · ${e.actor}` : ''}</div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          </section>
        </div>
      </div>

      {labels && (
        <Modal title={`QR labels · ${o.code}`} wide onClose={() => setLabels(null)} foot={<button className="btn btn-ink" onClick={() => window.print()}><Printer /> Print labels</button>}>
          <p className="muted no-print">Stick one label on each export carton. Our team scans them at the factory, the hall and the loading dock.</p>
          <div className="label-sheet">
            {labels.map((l) => (
              <div key={l.id} className="carton">
                <img src={l.qr} alt={`QR code ${l.qr_code}`} />
                <b className="code">{l.qr_code}</b>
                <span>{o.code} · carton {l.carton_no}/{labels.length}</span>
                <span className="faint">{l.title.slice(0, 40)}</span>
                <span className="faint">→ {o.dest_city}, {o.dest_country}</span>
              </div>
            ))}
          </div>
        </Modal>
      )}
      {photo && <Modal title={photo.caption || 'Inspection photo'} onClose={() => setPhoto(null)} wide>{photo.kind === 'video' ? <video src={fileUrl(photo.url)} controls style={{ width: '100%' }} /> : <img src={fileUrl(photo.url)} alt={photo.caption || ''} style={{ width: '100%', borderRadius: 10 }} />}<p className="faint">{when(photo.created_at)}{photo.lat ? ` · ${photo.lat.toFixed(4)}, ${photo.lng.toFixed(4)}` : ''}</p></Modal>}
      {call && ins && <VideoCall room={`inspection-${ins.id}`} title={`Live check · ${o.company}`} onClose={() => setCall(false)} />}
    </Shell>
  );
}

function NextStep({ o, isBuyer, user, busy, act, openCall }) {
  const nav = useNavigate();
  const box = (Icon, title, text, action, tone = '') => (
    <section className={`panel panel-pad row ${tone}`} style={{ gap: 16, alignItems: 'center', borderLeft: '5px solid var(--signal)' }}>
      <Icon size={26} style={{ flex: 'none', alignSelf: 'flex-start', marginTop: 2 }} />
      <div style={{ flex: '1 1 260px' }}><h3>{title}</h3><p className="muted" style={{ margin: '4px 0 0' }}>{text}</p></div>
      {action && <div>{action}</div>}
    </section>
  );
  const s = o.status;
  if (s === 'placed') return box(Clock, `Our ${o.inspection?.hub} team is booking the inspection`, `They will visit ${o.company} in ${o.company_city} or set up a live video check. You'll get a notification when it's booked. Nothing to pay yet.`);
  if (s === 'inspection_scheduled') return box(ClipboardCheck, o.inspection.method === 'video' ? 'Live video check booked' : 'Factory visit booked', `${o.inspection.inspector} · ${when(o.inspection.scheduled_at)}. Photos and the checklist will appear on this page.`, o.inspection.method === 'video' && <button className="btn btn-ink" onClick={openCall}><Video /> Join call</button>);
  if (s === 'inspection_failed') return box(CircleAlert, 'The goods did not pass inspection', 'You have not been charged. Ask the supplier to fix the batch and we will inspect again, or cancel the order.',
    isBuyer && <button className="btn btn-danger" disabled={busy} onClick={() => act(() => api(`/orders/${o.id}/cancel`, { method: 'POST', body: {} }), 'Order cancelled')}>Cancel order</button>);
  if (s === 'inspection_passed') return box(ShieldCheck, isBuyer ? 'Inspection passed. Pay to start shipping' : 'Waiting for the buyer to pay', `Your ${money(o.total_cents)} is held in escrow. The supplier is paid only after you confirm delivery.`,
    isBuyer && <button className="btn btn-primary btn-lg" disabled={busy} onClick={() => act(() => api(`/orders/${o.id}/pay`, { method: 'POST', body: { method: 'sandbox' } }), 'Payment held in escrow. Carton labels printed.')}><CreditCard /> Pay {money(o.total_cents)}</button>);
  if (s === 'paid') return box(QrCode, 'Collecting cartons at the factory', `Our team scans each carton's QR label as it is sealed and loaded: ${o.units.filter((u) => u.status !== 'labelled').length} of ${o.units.length} so far.`, ['support', 'admin'].includes(user.role) && <button className="btn btn-ink" onClick={() => nav('/scan')}>Scan cartons</button>);
  if (s === 'to_warehouse') return box(Truck, 'On the way to our Guangzhou storage hall', 'Follow the truck on the map. When it arrives, each carton is scanned in and given a shelf.', ['warehouse', 'admin'].includes(user.role) && <button className="btn btn-ink" onClick={() => nav('/scan')}>Scan in</button>);
  if (s === 'in_storage') return box(Warehouse, 'Stored in the Guangzhou hall', `Your cartons are on shelves ${[...new Set(o.units.map((u) => u.bin).filter(Boolean))].join(', ')}. They leave with the next ${o.shipping_mode} departure to ${o.dest_city}.`);
  if (s === 'in_transit' || s === 'dispatched') return box(Plane, `On the way to ${o.dest_city}`, 'Border crossings and customs stops are added to the timeline as the vehicle passes them.');
  if (s === 'customs') return box(ClipboardCheck, `At customs in ${o.dest_city}`, 'Our broker has submitted the paperwork. Clearance usually takes 1–3 working days.');
  if (s === 'out_for_delivery') return box(PackageCheck, 'Out for delivery', 'When the goods arrive, check them and confirm. That releases the payment to the supplier.',
    isBuyer && <button className="btn btn-primary btn-lg" disabled={busy} onClick={() => act(() => api(`/orders/${o.id}/confirm-delivery`, { method: 'POST' }), 'Delivery confirmed. Thank you!')}><PackageCheck /> Confirm I received it</button>);
  if (s === 'delivered') return box(PackageCheck, 'Delivered', `Confirmed ${day(o.updated_at)}. Payment released to ${o.company}.`, isBuyer && <Link className="btn" to={`/product/${o.items[0].product_id}`}>Order again</Link>);
  return null;
}
