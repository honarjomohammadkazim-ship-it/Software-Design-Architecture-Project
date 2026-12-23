import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Plus, Printer } from 'lucide-react';
import Shell from '../../components/Shell.jsx';
import { ErrorBox, Loading } from '../../components/ui.jsx';
import { num, when } from '../../lib/api.js';
import { useAction, useLive, useTransit } from '../context.jsx';
import { Export, Facts, Find, FormModal, Head, matches, State, Steps, Table, Tabs } from '../kit.jsx';

const GROUPS = { plan: ['new', 'allocated'], floor: ['picking', 'picked'], load: ['packed'], gone: ['shipped', 'delivered', 'cancelled'] };
const PRIORITY = { 1: 'Urgent', 2: 'Normal', 3: 'Low' };

export default function Outbound() {
  const { data, error, reload } = useLive('/transit/outbound');
  const { can, options } = useTransit();
  const nav = useNavigate();
  const [tab, setTab] = useState('plan');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState([]);
  const [rule, setRule] = useState('fefo');
  const [dialog, setDialog] = useState(null);
  const [act, busy] = useAction(() => { setPicked([]); reload(true); });
  const count = (g) => data?.filter((o) => GROUPS[g].includes(o.status)).length;
  const rows = (data || []).filter((o) => GROUPS[tab].includes(o.status) && matches(o, q, ['code', 'customer', 'dest_city', 'goods', 'shipment']));
  const chosen = rows.filter((o) => picked.includes(o.id));
  const all = (s) => chosen.length > 0 && chosen.every((o) => o.status === s);
  const may = can('outbound.write') && tab !== 'gone' && tab !== 'floor';
  const allocated = (r) => [r.allocated.length && `Stock reserved for ${r.allocated.join(', ')}.`, ...r.short.map((s) => `${s.code} is short: ${s.missing.join(', ')}.`)].filter(Boolean).join(' ');
  return (
    <Shell title="Outbound">
      <Head title="Outbound goods" actions={<><Export type="deliveries" />{can('outbound.write') && <button className="btn btn-primary" onClick={() => setDialog('new')}><Plus />New delivery</button>}</>}>Reserve stock, release picks to the floor, pack, and load the truck.</Head>
      <section className="panel">
        <div className="panel-head"><Tabs value={tab} onChange={(t) => { setTab(t); setPicked([]); }} items={[['plan', 'To plan', count('plan')], ['floor', 'On the floor', count('floor')], ['load', 'To load', count('load')], ['gone', 'Shipped']]} /><Find value={q} onChange={setQ} placeholder="Search delivery, customer or city" /></div>
        {may && rows.length > 0 && <div className="toolbar">
          <span className="small muted">{chosen.length ? `${chosen.length} chosen` : tab === 'plan' ? 'Choose deliveries to reserve stock or start picking' : 'Choose deliveries for the same city to load them together'}</span>
          {tab === 'plan' && <><select className="input" style={{ width: 210, minHeight: 34, padding: '4px 10px' }} value={rule} onChange={(e) => setRule(e.target.value)} aria-label="Which lots to take first"><option value="fefo">Earliest expiry first</option><option value="fifo">Oldest receipt first</option></select>
            <button className="btn btn-sm btn-ink" disabled={busy || !all('new')} onClick={() => act('/outbound/allocate', { orderIds: picked, rule }, allocated)}>Reserve stock</button>
            <button className="btn btn-sm btn-ink" disabled={busy || !all('allocated')} onClick={() => act('/waves', { orderIds: picked }, (w) => `${w.code} released to the floor`)}>Start picking</button></>}
          {tab === 'load' && <button className="btn btn-sm btn-ink" disabled={busy || !chosen.length || chosen.some((o) => o.shipment)} onClick={() => setDialog('ship')}>Create shipment</button>}
        </div>}
        {error ? <ErrorBox error={error} retry={reload} /> : !data ? <Loading /> : <Table rows={rows} empty="No deliveries at this step." columns={[
          ...(may ? [['', (o) => <input type="checkbox" aria-label={`Choose ${o.code}`} checked={picked.includes(o.id)} onChange={() => setPicked((p) => (p.includes(o.id) ? p.filter((x) => x !== o.id) : [...p, o.id]))} />]] : []),
          ['Delivery', (o) => <Link className="code" to={`/transit/outbound/${o.id}`}>{o.code}</Link>], ['To', (o) => <>{o.customer}<div className="faint">{o.dest_city}</div></>], ['Goods', (o) => <span className="clip">{o.goods}</span>], ['Units', (o) => num(o.units), 'num'],
          ['Priority', (o) => (o.priority === 1 ? <b style={{ color: 'var(--stamp)' }}>Urgent</b> : PRIORITY[o.priority])], ['Leave by', (o) => o.due_on], ['Status', (o) => <><State s={o.status} />{o.shipment && <div className="faint">{o.shipment}</div>}</>],
        ]} />}
      </section>
      {dialog === 'new' && <FormModal title="New delivery" lines path="/outbound" saveLabel="Create delivery" initial={{ priority: 2, dueOn: options.today }} done={(o) => `${o.code} created`} onClose={(r) => { setDialog(null); if (r) nav(`/transit/outbound/${r.id}`); }} fields={[
        { name: 'customerId', label: 'Customer', required: true, number: true, options: options.partners.filter((p) => p.kind === 'customer').map((p) => [p.id, `${p.name}, ${p.city}`]) }, { name: 'destCity', label: 'Other destination', options: options.cities.map((c) => [c, c]), hint: 'Leave empty to use the customer’s city' },
        { name: 'dueOn', label: 'Must leave by', type: 'date', required: true, min: options.today }, { name: 'priority', label: 'Priority', required: true, number: true, options: Object.entries(PRIORITY) },
      ]} />}
      {dialog === 'ship' && <ShipDialog ids={picked} onClose={(r) => { setDialog(null); if (r) nav(`/transit/shipments/${r.id}`); }} />}
    </Shell>
  );
}

function ShipDialog({ ids, onClose }) {
  const { options } = useTransit();
  return <FormModal title={`Load ${ids.length} ${ids.length === 1 ? 'delivery' : 'deliveries'}`} path="/shipments" extra={{ orderIds: ids }} saveLabel="Create shipment" done={(s) => `${s.code} is ready to load`} onClose={onClose} fields={[
    { name: 'carrierId', label: 'Carrier', required: true, number: true, options: options.partners.filter((p) => p.kind === 'carrier').map((p) => [p.id, p.name]) }, { name: 'vehicleRef', label: 'Truck plate' }, { name: 'driverId', label: 'Driver with the app', number: true, options: options.drivers.map((d) => [d.id, d.name]), hint: 'Sends positions from the phone' },
  ]} />;
}

export function Delivery() {
  const { id } = useParams();
  const { data: o, error, reload, setData } = useLive(`/transit/outbound/${id}`);
  const { can } = useTransit();
  const nav = useNavigate();
  const [act, busy] = useAction(() => reload(true));
  const [dialog, setDialog] = useState(null);
  if (error) return <Shell title="Delivery"><ErrorBox error={error} retry={reload} /></Shell>;
  if (!o) return <Shell title="Delivery"><Loading /></Shell>;
  const may = can('outbound.write'); const units = o.lines.reduce((n, l) => n + l.qty, 0);
  const pack = (b) => { const boxes = Math.ceil(units / b.perPackage); return act(`/outbound/${id}/pack`, { packages: Array.from({ length: boxes }, (_, i) => ({ units: i < boxes - 1 ? b.perPackage : units - b.perPackage * (boxes - 1) })) }, `Packed in ${boxes} packages`); };
  return (
    <Shell title="Delivery">
      <Head title={o.code} actions={may && <>
        {['new', 'allocated'].includes(o.status) && <button className="btn btn-danger" disabled={busy} onClick={() => act(`/outbound/${id}/cancel`, {}, 'Delivery cancelled')}>Cancel</button>}
        {o.status === 'new' && <button className="btn btn-primary" disabled={busy} onClick={() => act('/outbound/allocate', { orderIds: [o.id] }, (r) => (r.short.length ? `Not enough stock: ${r.short[0].missing.join(', ')}. A replenishment request is open.` : 'Stock reserved'))}>Reserve stock</button>}
        {o.status === 'allocated' && <><button className="btn" disabled={busy} onClick={() => act(`/outbound/${id}/release`, {}, 'Reservation released')}>Release stock</button><button className="btn btn-primary" disabled={busy} onClick={() => act('/waves', { orderIds: [o.id] }, (w) => `${w.code} released to the floor`)}>Start picking</button></>}
        {o.status === 'picking' && <Link className="btn btn-primary" to="/transit/floor?tab=pick">Pick on the floor</Link>}
        {o.status === 'picked' && <button className="btn btn-primary" onClick={() => setDialog('pack')}>Pack</button>}
        {o.packages.length > 0 && <Link className="btn" to={`/transit/labels?type=packages&orderId=${o.id}`}><Printer />Package labels</Link>}
        {o.status === 'packed' && !o.shipment && <button className="btn btn-primary" onClick={() => setDialog('ship')}>Create shipment</button>}
        {o.shipment && <Link className="btn" to={`/transit/shipments/${o.shipment_id}`}>Shipment {o.shipment}</Link>}
      </>}>{o.customer}, {o.dest_city}</Head>
      {o.status === 'cancelled' ? <p><State s="cancelled" /></p> : <Steps steps={['new', 'allocated', 'picking', 'picked', 'packed', 'shipped', 'delivered']} now={o.status} />}
      <div className="split">
        <div className="stack">
          <section className="panel"><div className="panel-head"><h2>Goods</h2><State s={o.status} /></div><Table rows={o.lines} columns={[['Product', (l) => <><b>{l.name}</b><div className="faint">{l.sku}</div></>], ['Ordered', (l) => num(l.qty), 'num'], ['Weight', (l) => `${num(Math.round(l.qty * l.kg))} kg`, 'num'], ...(o.status === 'new' ? [['Free stock', (l) => <b style={{ color: l.available < l.qty ? 'var(--stamp)' : 'var(--ok)' }}>{num(l.available)}</b>, 'num']] : [])]} /></section>
          {o.tasks.length > 0 && <section className="panel"><div className="panel-head"><h2>Taken from</h2><span className="faint">in walking order</span></div><Table rows={o.tasks} columns={[['Shelf', (t) => <span className="shelf">{t.location}</span>], ['Product', (t) => t.name], ['Lot', (t) => <>{t.lot_no}{t.expires_on && <div className="faint">expires {t.expires_on}</div>}</>], ['Units', (t) => num(t.qty), 'num'], ['Picked', (t) => (t.picked_by_name ? `${t.picked_by_name}, ${when(t.picked_at)}` : 'Not yet')]]} /></section>}
          {o.packages.length > 0 && <section className="panel"><div className="panel-head"><h2>Packages</h2><span className="faint">{o.packages.length}</span></div><Table limit={12} rows={o.packages} columns={[['Label', (p) => <span className="code">{p.code}</span>], ['Units', (p) => num(p.units), 'num'], ['Weight', (p) => `${num(p.kg)} kg`, 'num']]} /></section>}
        </div>
        <section className="panel panel-pad"><h2 style={{ marginBottom: 12 }}>Details</h2><Facts items={[['Priority', PRIORITY[o.priority]], ['Must leave by', o.due_on], ['Address', o.dest_address], ['Contact', [o.contact, o.phone].filter(Boolean).join(', ')], ['Pick wave', o.wave], ['Tracking number', o.tracking_no], ['Source', o.receipt_id ? <Link to={`/transit/inbound/${o.receipt_id}`}>Transit goods from a receipt</Link> : 'Own stock'], ['Created', when(o.created_at)]]} /></section>
      </div>
      {dialog === 'pack' && <FormModal title={`Pack ${num(units)} units`} submit={pack} saveLabel="Pack" initial={{ perPackage: Math.min(40, units) }} fields={[{ name: 'perPackage', label: 'Units in one package', type: 'number', min: 1, max: units, required: true, hint: 'The last package takes the rest' }]} onClose={() => setDialog(null)} />}
      {dialog === 'ship' && <ShipDialog ids={[o.id]} onClose={(r) => { setDialog(null); if (r) nav(`/transit/shipments/${r.id}`); else setData(o); }} />}
    </Shell>
  );
}
