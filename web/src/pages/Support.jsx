import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardCheck, Video, MapPin, Camera, Check, X, Navigation, ScanLine, Keyboard } from 'lucide-react';
import Shell from '../components/Shell.jsx';
import TrackMap from '../components/TrackMap.jsx';
import VideoCall from '../components/VideoCall.jsx';
import { Status, Loading, ErrorBox, Empty, Modal, useToast, useGeo, ProductImage } from '../components/ui.jsx';
import { useApi } from '../lib/useApi.js';
import { api, money, when, ago } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';

export default function Support() {
  const { user, meta } = useSession();
  const { data, error, loading, reload } = useApi('/inspections');
  const [open, setOpen] = useState(null);
  const [tab, setTab] = useState('todo');
  const list = (data || []).filter((i) => (tab === 'todo' ? ['assigned', 'scheduled', 'in_progress'].includes(i.status) : ['passed', 'failed'].includes(i.status)));
  const todo = (data || []).filter((i) => ['assigned', 'scheduled', 'in_progress'].includes(i.status));
  const toCollect = (data || []).filter((i) => i.order_status === 'paid');

  return (
    <Shell title="Inspections">
      <div className="page-head">
        <div>
          <h1>{user.role === 'support' ? `${user.province.capital} support team` : 'Inspections in every province'}</h1>
          <p className="muted">{user.role === 'support' ? `You check goods from suppliers in ${user.province.name} before buyers pay.` : 'Each provincial capital has a team that visits suppliers or runs live video checks.'}</p>
        </div>
        <Link className="btn btn-ink" to="/scan"><ScanLine /> Scan cartons</Link>
      </div>

      <div className="grid g3" style={{ marginBottom: 20 }}>
        <div className="panel kpi"><div className="l">To schedule or finish</div><div className="v">{todo.length}</div></div>
        <div className="panel kpi"><div className="l">Paid, ready to collect</div><div className="v">{toCollect.length}</div><div className="s">Scan each carton at the factory</div></div>
        <div className="panel kpi"><div className="l">Pass rate</div><div className="v">{data ? Math.round((100 * data.filter((i) => i.status === 'passed').length) / Math.max(1, data.filter((i) => ['passed', 'failed'].includes(i.status)).length)) : 0}%</div></div>
      </div>

      <div className="split">
        <div className="stack">
          <div className="seg">{[['todo', 'To do'], ['done', 'Completed']].map(([k, l]) => <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>)}</div>
          <ErrorBox error={error} retry={reload} />
          {loading && !data ? <Loading /> : list.length === 0 ? <Empty icon={ClipboardCheck} title={tab === 'todo' ? 'Nothing waiting' : 'No completed inspections yet'}>New orders from suppliers in your province appear here.</Empty> : list.map((i) => (
            <button key={i.id} className="panel panel-pad" style={{ textAlign: 'left', cursor: 'pointer', display: 'grid', gap: 6 }} onClick={() => setOpen(i)}>
              <div className="row between"><span className="code">{i.code}</span><Status s={i.status} /></div>
              <div style={{ fontWeight: 650 }}>{i.company}</div>
              <div className="small muted">{i.goods}</div>
              <div className="row faint" style={{ gap: 14 }}>
                <span className="row" style={{ gap: 4 }}><MapPin size={14} /> {i.city}, {i.province}</span>
                <span>for {i.buyer} → {i.dest_city}</span>
                {i.scheduled_at && <span>{i.method === 'video' ? 'Video' : 'Visit'} {when(i.scheduled_at)}</span>}
                <span>{i.photos} photo(s)</span>
              </div>
            </button>
          ))}
        </div>
        <div className="panel" style={{ padding: 12, position: 'sticky', top: 80 }}>
          <TrackMap className="short" legend={false} hubs={(meta?.provinces || []).filter((p) => user.role !== 'support' || p.id === user.province.id).map((p) => ({ lat: p.lat, lng: p.lng, name: `${p.capital} support hub` }))}
            pins={todo.map((i) => ({ lat: i.lat, lng: i.lng, name: `${i.company} · ${i.code}` }))} fitKey={'s' + todo.length} />
          <p className="faint" style={{ margin: '8px 4px 0' }}>Squares are support hubs. Dots are suppliers waiting for a check.</p>
        </div>
      </div>
      {open && <InspectionModal ins={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); reload(); }} checklist={meta?.checklist || []} />}
    </Shell>
  );
}

function InspectionModal({ ins, onClose, onDone, checklist }) {
  const toast = useToast();
  const geo = useGeo();
  const { data: order, reload } = useApi(`/orders/${ins.order_id}`);
  const [method, setMethod] = useState(ins.method || 'onsite');
  const [when_, setWhen] = useState(new Date(Date.now() + 864e5).toISOString().slice(0, 16));
  const [checks, setChecks] = useState(checklist.map((c) => ({ ...c, ok: true })));
  const [qty, setQty] = useState('');
  const [defects, setDefects] = useState(0);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [call, setCall] = useState(false);
  const file = useRef(null);

  const upload = async (files) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      const fd = new FormData();
      [...files].forEach((f) => fd.append('files', f));
      const pos = await geo();
      if (pos.lat) { fd.append('lat', pos.lat); fd.append('lng', pos.lng); }
      fd.append('caption', `Checked by ${ins.inspector || 'support team'} at ${ins.company}`);
      await api(`/inspections/${ins.id}/media`, { method: 'POST', form: fd });
      toast(`${files.length} photo(s) added to the report`);
      reload(true);
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  };
  const act = async (fn, msg) => { setBusy(true); try { await fn(); toast(msg); onDone(); } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); } };
  const media = order?.inspection?.media || [];
  const canComplete = ['scheduled', 'in_progress'].includes(ins.status);

  return (
    <Modal title={`Inspection · ${ins.code}`} wide onClose={onClose}>
      <div className="stack">
        <div className="grid g2">
          <div className="stack" style={{ gap: 4 }}>
            <h3>{ins.company}</h3>
            <div className="muted small">{ins.address}</div>
            <div className="small">{ins.goods}</div>
            <div className="faint">Buyer {ins.buyer} · ships to {ins.dest_city}, {ins.dest_country} · {money(ins.total_cents)}</div>
          </div>
          <div className="row" style={{ alignContent: 'flex-start', justifyContent: 'flex-end' }}>
            <a className="btn btn-sm" target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${ins.lat}&mlon=${ins.lng}#map=13/${ins.lat}/${ins.lng}`}><Navigation /> Directions</a>
            <Link className="btn btn-sm" to={`/orders/${ins.order_id}`}>Open order</Link>
          </div>
        </div>
        {order?.notes && <div className="note">Buyer’s note: {order.notes}</div>}

        {ins.status === 'assigned' && (
          <div className="panel panel-pad stack">
            <h3>Book the check</h3>
            <div className="seg">{[['onsite', 'Visit the factory'], ['video', 'Live video check']].map(([k, l]) => <button key={k} aria-pressed={method === k} onClick={() => setMethod(k)}>{l}</button>)}</div>
            <label className="field">Date and time<input className="input" type="datetime-local" value={when_} onChange={(e) => setWhen(e.target.value)} /></label>
            <button className="btn btn-primary" disabled={busy} onClick={() => act(() => api(`/inspections/${ins.id}/schedule`, { method: 'POST', body: { method, scheduledAt: when_.replace('T', ' ') } }), 'Inspection booked. Buyer and supplier notified.')}>Book inspection</button>
          </div>
        )}

        {canComplete && (
          <>
            <div className="panel panel-pad stack">
              <div className="row between">
                <h3>Photos and video from the factory</h3>
                <div className="row">
                  {ins.method === 'video' && <button className="btn btn-sm btn-ink" onClick={() => setCall(true)}><Video /> Start live check</button>}
                  <button className="btn btn-sm" onClick={() => file.current?.click()} disabled={busy}><Camera /> Take or add photos</button>
                  <input ref={file} type="file" accept="image/*,video/*" capture="environment" multiple hidden onChange={(e) => upload(e.target.files)} />
                </div>
              </div>
              {media.length ? (
                <div className="row" style={{ gap: 8 }}>{media.map((m) => <div key={m.id} style={{ width: 84, height: 84, borderRadius: 8, overflow: 'hidden', border: '1px solid var(--line)' }}><ProductImage src={m.url} alt={m.caption} /></div>)}</div>
              ) : <p className="faint" style={{ margin: 0 }}>Add at least one photo before passing. Photos are stamped with your location.</p>}
            </div>
            <div className="panel panel-pad stack">
              <h3>Checklist</h3>
              {checks.map((c, i) => (
                <div key={c.key} className="row between" style={{ gap: 8 }}>
                  <span>{c.label}</span>
                  <div className="seg">
                    <button aria-pressed={c.ok} onClick={() => setChecks((x) => x.map((y, j) => (j === i ? { ...y, ok: true } : y)))}><Check size={15} /> OK</button>
                    <button aria-pressed={!c.ok} onClick={() => setChecks((x) => x.map((y, j) => (j === i ? { ...y, ok: false } : y)))}><X size={15} /> Problem</button>
                  </div>
                </div>
              ))}
              <div className="grid g2">
                <label className="field">Samples checked<input className="input" type="number" value={qty} onChange={(e) => setQty(e.target.value)} /></label>
                <label className="field">Defects found<input className="input" type="number" value={defects} onChange={(e) => setDefects(e.target.value)} /></label>
              </div>
              <label className="field">Notes for the buyer<textarea className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What you saw, what was fixed…" /></label>
              <div className="row">
                <button className="btn btn-primary" disabled={busy} onClick={() => act(() => api(`/inspections/${ins.id}/complete`, { method: 'POST', body: { result: 'passed', checklist: checks, quantityChecked: Number(qty) || undefined, defectsFound: Number(defects) || 0, notes } }), 'Inspection passed. The buyer can now pay.')}><Check /> Pass inspection</button>
                <button className="btn btn-danger" disabled={busy || !notes} title={!notes ? 'Write what was wrong first' : ''} onClick={() => act(() => api(`/inspections/${ins.id}/complete`, { method: 'POST', body: { result: 'failed', checklist: checks, quantityChecked: Number(qty) || undefined, defectsFound: Number(defects) || 0, notes } }), 'Inspection failed. Buyer notified, nothing charged.')}><X /> Fail inspection</button>
              </div>
            </div>
          </>
        )}
        {['passed', 'failed'].includes(ins.status) && <p className="muted">Completed {ago(ins.completed_at)} by {ins.inspector}. {ins.order_status === 'paid' && 'The buyer has paid: go to Scan cartons at the factory.'}</p>}
      </div>
      {call && <VideoCall room={`inspection-${ins.id}`} title={`Live check · ${ins.company}`} onClose={() => setCall(false)} onSnapshot={(blob) => upload([new File([blob], 'live-check.jpg', { type: 'image/jpeg' })])} />}
    </Modal>
  );
}

/* ───────────────────────── QR scanner (support, warehouse, driver) ───────────────────────── */

const ACTION_TEXT = {
  collect: ['Collect at factory', 'Carton sealed and loaded at the supplier'],
  inbound: ['Receive into hall', 'Unloaded in Guangzhou and put on a shelf'],
  load: ['Load for export', 'Picked from the shelf onto the outbound vehicle'],
  deliver: ['Deliver', 'Handed to the buyer'],
  damage: ['Report damage', 'Carton damaged — photos needed'],
};

export function Scan() {
  const { user } = useSession();
  const toast = useToast();
  const geo = useGeo();
  const [code, setCode] = useState('');
  const [found, setFound] = useState(null);
  const [err, setErr] = useState('');
  const [camOn, setCamOn] = useState(false);
  const [history, setHistory] = useState([]);
  const scanner = useRef(null);

  const lookup = async (c) => {
    setErr('');
    try { setFound(await api(`/scan/${encodeURIComponent(c.trim())}`)); } catch (e) { setFound(null); setErr(e.message); }
  };

  useEffect(() => {
    if (!camOn) return;
    let stopped = false;
    import('html5-qrcode').then(({ Html5Qrcode }) => {
      if (stopped) return;
      const s = new Html5Qrcode('qr-reader');
      scanner.current = s;
      let last = '';
      s.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 240, height: 240 } }, (text) => {
        if (text === last) return;
        last = text;
        setCode(text);
        lookup(text);
        if (navigator.vibrate) navigator.vibrate(60);
      }).catch(() => { setErr('Camera is blocked or not available. Type the label code instead.'); setCamOn(false); });
    });
    return () => { stopped = true; scanner.current?.stop().catch(() => {}).finally(() => scanner.current?.clear()); };
  }, [camOn]); // eslint-disable-line

  const doAction = async (action) => {
    try {
      const pos = await geo();
      const r = await api('/scan', { method: 'POST', body: { code: found.unit.qr_code, action, ...pos } });
      setHistory((h) => [{ code: r.unit.qr_code, action, at: new Date(), remaining: r.remaining, total: r.total, order: r.order.code, bin: r.unit.bin }, ...h].slice(0, 30));
      toast(`${ACTION_TEXT[action][0]}: ${r.unit.qr_code}${r.unit.bin ? ` → shelf ${r.unit.bin}` : ''}. ${r.remaining ? `${r.remaining} of ${r.total} left in ${r.order.code}.` : `All cartons of ${r.order.code} done.`}`);
      setFound(null);
      setCode('');
    } catch (e) { toast(e.message, 'err'); }
  };

  return (
    <Shell title="Scan cartons">
      <div className="split">
        <div className="stack">
          <div className="panel panel-pad stack">
            <h2>Scan a carton label</h2>
            <p className="muted" style={{ margin: 0 }}>
              {user.role === 'support' && 'At the factory: scan every carton of a paid order to confirm collection.'}
              {user.role === 'warehouse' && 'At the hall: scan cartons in from the truck, then again at the loading dock when they leave.'}
              {user.role === 'driver' && 'At the buyer: scan each carton as you hand it over.'}
              {['admin', 'boss'].includes(user.role) && 'Administrators can perform any scan step.'}
            </p>
            {camOn ? <div id="qr-reader" style={{ width: '100%', maxWidth: 480 }} /> : (
              <button className="btn btn-ink btn-lg" onClick={() => setCamOn(true)}><Camera /> Open camera</button>
            )}
            {camOn && <button className="btn" onClick={() => setCamOn(false)}>Close camera</button>}
            <form className="row" style={{ flexWrap: 'nowrap' }} onSubmit={(e) => { e.preventDefault(); lookup(code); }}>
              <div className="search" style={{ flex: 1 }}><Keyboard /><input className="input" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="BEU-12-3-A1B2" aria-label="Label code" /></div>
              <button className="btn">Find</button>
            </form>
            {err && <div className="err-box">{err}</div>}
          </div>

          {found && (
            <div className="panel panel-pad stack" style={{ borderLeft: '5px solid var(--signal)' }}>
              <div className="row between"><span className="code" style={{ fontSize: 18 }}>{found.unit.qr_code}</span><Status s={found.unit.status} /></div>
              <div>{found.unit.product}</div>
              <div className="faint">Order <Link to={`/orders/${found.unit.order_id}`}>{found.unit.order_code}</Link> · carton {found.unit.carton_no} · {found.unit.kg} kg{found.unit.bin ? ` · shelf ${found.unit.bin}` : ''}</div>
              {found.actions.length ? (
                <div className="row">{found.actions.map((a) => <button key={a} className={`btn ${a === 'damage' ? 'btn-danger' : 'btn-primary'} btn-lg`} onClick={() => doAction(a)}>{ACTION_TEXT[a][0]}</button>)}</div>
              ) : <p className="muted" style={{ margin: 0 }}>Nothing for your role to do with this carton right now.</p>}
              {found.scans.length > 0 && <div className="faint">History: {found.scans.map((s) => `${s.action} (${s.actor}, ${ago(s.created_at)})`).join(' → ')}</div>}
            </div>
          )}
        </div>
        <div className="panel">
          <div className="panel-head"><h3>This session</h3><span className="faint">{history.length} scan(s)</span></div>
          {history.length === 0 ? <p className="muted panel-pad">Scanned cartons appear here.</p> : (
            <table className="t"><tbody>{history.map((h, i) => <tr key={i}><td className="code">{h.code}</td><td>{ACTION_TEXT[h.action][0]}{h.bin ? ` · ${h.bin}` : ''}</td><td className="faint">{h.remaining ? `${h.total - h.remaining}/${h.total}` : 'order done'}</td></tr>)}</tbody></table>
          )}
          <WaitingList role={user.role} onPick={(c) => { setCode(c); lookup(c); }} />
        </div>
      </div>
    </Shell>
  );
}

/** Helpful for demos and for staff without a printed label in hand: cartons waiting for this role. */
function WaitingList({ role, onPick }) {
  const { data } = useApi('/orders');
  const want = { support: ['paid'], warehouse: ['to_warehouse', 'in_storage'], admin: ['paid', 'to_warehouse', 'in_storage'], driver: ['out_for_delivery'], boss: [] }[role] || [];
  const orders = (data || []).filter((o) => want.includes(o.status)).slice(0, 6);
  const [units, setUnits] = useState({});
  useEffect(() => { orders.forEach((o) => !units[o.id] && api(`/orders/${o.id}`).then((d) => setUnits((u) => ({ ...u, [o.id]: d.units })))); }, [orders.length]); // eslint-disable-line
  if (!orders.length) return null;
  return (
    <div className="panel-pad" style={{ borderTop: '1px solid var(--line-2)' }}>
      <h3 style={{ marginBottom: 8 }}>Cartons waiting for you</h3>
      {orders.map((o) => {
        const u = (units[o.id] || []).filter((x) => ({ paid: ['labelled'], to_warehouse: ['in_transit_domestic'], in_storage: ['in_storage'], out_for_delivery: ['in_transit_international'] }[o.status] || []).includes(x.status));
        return (
          <div key={o.id} style={{ marginBottom: 10 }}>
            <div className="small"><b>{o.code}</b> · <Status s={o.status} /> · {u.length} carton(s)</div>
            <div className="row" style={{ gap: 6, marginTop: 6 }}>{u.slice(0, 8).map((x) => <button key={x.id} className="chip" onClick={() => onPick(x.qr_code)}>{x.qr_code}</button>)}</div>
          </div>
        );
      })}
    </div>
  );
}
