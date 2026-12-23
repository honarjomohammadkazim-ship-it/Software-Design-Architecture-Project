import { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { MapPin, Copy } from 'lucide-react';
import Shell from '../../components/Shell.jsx';
import TrackMap from '../../components/TrackMap.jsx';
import { ErrorBox, Loading, useGeo, useToast } from '../../components/ui.jsx';
import { useApi } from '../../lib/useApi.js';
import { useSession } from '../../lib/session.jsx';
import { api, fileUrl, num, when } from '../../lib/api.js';
import { useAction, useLive, useTransit } from '../context.jsx';
import { Export, Facts, Find, FormModal, Head, matches, State, stateLabel, Table, Tabs } from '../kit.jsx';

const forMap = (s) => ({ ...s, mode: 'truck', leg: 'domestic' });
const ACTIVE = ['loading', 'in_transit', 'out_for_delivery', 'exception'];
const SOURCE = { warehouse: 'Warehouse', gps: 'Driver’s phone', carrier: 'Carrier' };

export default function Shipments() {
  const { data, error, reload } = useLive('/transit/shipments');
  const [tab, setTab] = useState('active');
  const [q, setQ] = useState('');
  const rows = (data || []).filter((s) => ACTIVE.includes(s.status) === (tab === 'active') && matches(s, q, ['code', 'tracking_no', 'dest_city', 'carrier', 'orders', 'vehicle_ref']));
  const live = (data || []).filter((s) => ACTIVE.includes(s.status) && s.status !== 'loading');
  return (
    <Shell title="Shipments">
      <Head title="Shipments" actions={<Export type="shipments" />}>Positions come from the driver’s phone, the carrier’s system and our own dispatchers.</Head>
      {data && <TrackMap shipments={live.map(forMap)} className="short" legend={false} fitKey="hub" />}
      <section className="panel" style={{ marginTop: 18 }}>
        <div className="panel-head"><Tabs value={tab} onChange={setTab} items={[['active', 'Under way', data?.filter((s) => ACTIVE.includes(s.status)).length], ['done', 'Delivered']]} /><Find value={q} onChange={setQ} placeholder="Search shipment, city or plate" /></div>
        {error ? <ErrorBox error={error} retry={reload} /> : !data ? <Loading /> : <Table rows={rows} to={(s) => `/transit/shipments/${s.id}`} empty="No shipments here." columns={[
          ['Shipment', (s) => s.code], ['To', (s) => <>{s.dest_city}<div className="faint">{num(s.route_km)} km</div></>], ['Carrier', (s) => <>{s.carrier}<div className="faint">{s.vehicle_ref}</div></>], ['Packages', (s) => num(s.packages), 'num'],
          ...(tab === 'active' ? [['Progress', (s) => <div style={{ minWidth: 110 }}><div className="meter"><span style={{ width: `${Math.round(s.progress * 100)}%` }} /></div><div className="faint">{Math.round(s.progress * 100)}%</div></div>], ['Due', (s) => when(s.eta) || '—']] : [['Delivered', (s) => when(s.delivered_at)], ['Received by', (s) => s.received_by]]), ['Status', (s) => <State s={s.status} />],
        ]} />}
      </section>
    </Shell>
  );
}

export function ShipmentDetail() {
  const { id } = useParams();
  const { data: s, error, reload, setData } = useLive(`/transit/shipments/${id}`);
  const { can } = useTransit();
  const toast = useToast();
  const [act, busy] = useAction((r) => r?.code && setData(r));
  const [dialog, setDialog] = useState(null);
  if (error) return <Shell title="Shipment"><ErrorBox error={error} retry={reload} /></Shell>;
  if (!s) return <Shell title="Shipment"><Loading /></Shell>;
  const link = `${location.origin}/track/${s.tracking_no}`;
  return (
    <Shell title="Shipment">
      <Head title={s.code} actions={can('shipments.write') && <>
        {s.status === 'loading' && <button className="btn btn-primary" disabled={busy} onClick={() => act(`/shipments/${id}/dispatch`, {}, 'The truck has left. Stock is updated.')}>Dispatch truck</button>}
        {ACTIVE.slice(1).includes(s.status) && <><button className="btn" onClick={() => setDialog('status')}>Update status</button><button className="btn btn-primary" onClick={() => setDialog('deliver')}>Confirm delivery</button></>}
      </>}>{s.origin_city} to {s.dest_city} with {s.carrier}</Head>
      <div className="split">
        <div className="stack">
          <TrackMap shipments={[forMap(s)]} legend={false} fitKey={s.id} />
          <section className="panel panel-pad"><h2 style={{ marginBottom: 12 }}>Details</h2><Facts items={[['Tracking number', <span key="t" className="row" style={{ gap: 6 }}><Link to={`/track/${s.tracking_no}`}>{s.tracking_no}</Link><button className="btn btn-sm btn-ghost" aria-label="Copy tracking link" onClick={() => navigator.clipboard?.writeText(link).then(() => toast('Tracking link copied'))}><Copy /></button></span>], ['Truck', s.vehicle_ref], ['Driver', s.driver], ['Deliveries', s.orders], ['Packages', num(s.packages)], ['Distance', `${num(s.route_km)} km by road, estimated`], ['Left', when(s.dispatched_at)], ['Due', when(s.eta)], ['Received by', s.received_by]]} />
            {s.pod_url && <a href={fileUrl(s.pod_url)} target="_blank" rel="noreferrer"><img src={fileUrl(s.pod_url)} alt="Proof of delivery" style={{ maxHeight: 220, borderRadius: 8, marginTop: 14 }} /></a>}</section>
        </div>
        <section className="panel"><div className="panel-head"><h2>Journey</h2><State s={s.status} /></div><div className="panel-pad"><Journey events={s.events} /></div></section>
      </div>
      {dialog === 'status' && <FormModal title="Update status" path={`/shipments/${id}/status`} done="Status updated" onClose={(r) => { setDialog(null); if (r) setData(r); }} fields={[{ name: 'status', label: 'Status', required: true, options: ['in_transit', 'out_for_delivery', 'exception'].map((x) => [x, stateLabel(x)]) }, { name: 'place', label: 'Place' }, { name: 'note', label: 'Note', wide: true }]} />}
      {dialog === 'deliver' && <DeliverDialog s={s} onClose={(r) => { setDialog(null); if (r) setData(r); }} />}
    </Shell>
  );
}

export function Journey({ events }) {
  if (!events.length) return <p className="muted" style={{ margin: 0 }}>The truck has not left yet.</p>;
  return <ol className="timeline">{events.map((e, i) => <li key={i} className={`${e.status === 'exception' ? 'bad' : e.status === 'delivered' ? 'major' : ''} ${i === 0 ? 'latest' : ''}`}><span className="dot" /><div><div className="tt">{e.place || stateLabel(e.status)}</div>{(e.note || e.place) && <div className="td">{[e.place && stateLabel(e.status), e.note].filter(Boolean).join(' · ')}</div>}<div className="tm">{when(e.created_at)} · {SOURCE[e.source]}</div></div></li>)}</ol>;
}

function DeliverDialog({ s, onClose }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const send = async (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    if (!form.get('photo')?.size) form.delete('photo');
    setBusy(true);
    try { const r = await api(`/transit/shipments/${s.id}/deliver`, { method: 'POST', form }); toast('Delivery confirmed'); onClose(r); } catch (x) { toast(x.message, 'err'); setBusy(false); }
  };
  return (
    <div className="scrim"><form className="modal modal-body stack" onSubmit={send} role="dialog" aria-label="Confirm delivery"><h2>Confirm delivery of {s.code}</h2>
      <label className="field">Received by<input className="input" name="receivedBy" required autoFocus /></label><label className="field">Photo of the goods or signature<input className="input" type="file" name="photo" accept="image/*" capture="environment" /></label>
      <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={() => onClose()}>Cancel</button><button className="btn btn-primary" disabled={busy}>Confirm delivery</button></div></form></div>
  );
}

/** The driver's own shipments from the transit hub, shown on the driver's page. */
export function DriverHubTrips() {
  const { user } = useSession();
  const { data, reload } = useApi(user.role === 'driver' ? '/transit/shipments' : null);
  const toast = useToast(); const geo = useGeo();
  const [deliver, setDeliver] = useState(null);
  const mine = (data || []).filter((s) => ACTIVE.includes(s.status));
  if (!mine.length) return null;
  const ping = async (s) => {
    const p = await geo();
    if (!p.lat) return toast('Your phone did not give a position. Allow location and try again.', 'err');
    return api(`/transit/shipments/${s.id}/position`, { method: 'POST', body: p }).then(() => { toast('Position sent'); reload(true); }).catch((e) => toast(e.message, 'err'));
  };
  return (
    <section style={{ marginBottom: 22 }}><h2 style={{ marginBottom: 10 }}>From the Jinan hub</h2><div className="stack">{mine.map((s) => (
      <div key={s.id} className="panel panel-pad"><div className="row between"><div><b className="code">{s.code}</b><div>{s.origin_city} to {s.dest_city}, {num(s.packages)} packages</div><div className="faint">{s.vehicle_ref} · due {when(s.eta) || 'not set'}</div></div><State s={s.status} /></div>
        {s.status !== 'loading' && <div className="row" style={{ marginTop: 12 }}><button className="btn" onClick={() => ping(s)}><MapPin />Send my position</button><button className="btn btn-primary" onClick={() => setDeliver(s)}>Confirm delivery</button></div>}</div>
    ))}</div>{deliver && <DeliverDialog s={deliver} onClose={() => { setDeliver(null); reload(true); }} />}</section>
  );
}
