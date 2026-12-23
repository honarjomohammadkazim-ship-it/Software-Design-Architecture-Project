import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Truck, ClipboardCheck, PackageCheck, Hand, PackageOpen, Send, TriangleAlert, Snowflake, Wrench, CalendarClock, ShieldAlert, PackageMinus } from 'lucide-react';
import Shell from '../../components/Shell.jsx';
import { ErrorBox, Kpi, Loading } from '../../components/ui.jsx';
import { ago, api, num } from '../../lib/api.js';
import { useLive, useTransit } from '../context.jsx';
import { Head } from '../kit.jsx';
import { Delta, FlowChart } from '../charts.jsx';

export function Lookup() {
  const nav = useNavigate();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const go = async (e) => {
    e.preventDefault();
    try { const r = await api(`/transit/lookup/${encodeURIComponent(code.trim())}`); setError(''); nav(['shelf', 'lot', 'product'].includes(r.type) ? `/transit/inventory?find=${encodeURIComponent(r.code)}` : r.link); } catch (x) { setError(x.message); }
  };
  return (
    <form onSubmit={go} className="lookup">
      <input className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Scan or type any code" aria-label="Find a shelf, product, lot, receipt, delivery or shipment by its code" required />
      <button className="btn btn-ink">Find</button>
      {error && <p className="small" role="alert" style={{ color: 'var(--stamp)', margin: 0, gridColumn: '1 / -1' }}>{error}</p>}
    </form>
  );
}

export default function Overview() {
  const { data: d, error, reload } = useLive('/transit/dashboard');
  const { online, options } = useTransit();
  if (error) return <Shell title="Transit hub"><ErrorBox error={error} retry={reload} /></Shell>;
  if (!d) return <Shell title="Transit hub"><Loading rows={5} /></Shell>;
  const w = d.waiting;
  const belt = [
    [Truck, 'Trucks expected', w.expected, '/transit/inbound'], [ClipboardCheck, 'Trucks to check', w.checking, '/transit/inbound'], [PackageCheck, 'Pallets to shelve', w.putaway, '/transit/floor'],
    [Hand, 'Picks to do', w.toPick, '/transit/floor?tab=pick'], [PackageOpen, 'Orders to pack', w.toPack, '/transit/outbound'], [Send, 'Orders to load', w.toLoad, '/transit/outbound'], [Truck, 'On the road', w.onRoad, '/transit/shipments'],
  ];
  const a = d.alerts;
  const alerts = [
    ...a.exceptions.map((x) => [ShieldAlert, `${x.code} to ${x.dest_city} reports a problem on the road`, `/transit/shipments/${x.id}`, 'bad']),
    ...a.overdue.map((x) => [CalendarClock, `${x.code} to ${x.dest_city} was due ${x.due_on}`, `/transit/outbound/${x.id}`, 'bad']),
    ...a.equipment.map((x) => [Wrench, `${x.name}: ${x.status === 'down' ? 'out of use' : x.status === 'needs_service' ? 'needs service' : `service was due ${x.next_service_on}`}`, '/transit/equipment', x.status === 'down' ? 'bad' : '']),
    ...a.low.map((x) => [PackageMinus, `${x.name}: ${num(x.available)} left, reorder at ${num(x.reorder_point)}`, '/transit/purchasing', '']),
    ...(a.quarantine.length ? [[TriangleAlert, `${num(a.quarantine.reduce((n, q) => n + q.qty, 0))} units in quarantine wait for a decision`, '/transit/inventory?tab=quarantine', '']] : []),
    ...a.expiring.map((x) => [Snowflake, `${x.name} at ${x.location} ${x.expires_on < options.today ? 'expired' : 'expires'} ${x.expires_on} (${num(x.qty)} units)`, '/transit/inventory?tab=stock', '']),
  ];
  const used = Math.round((100 * d.space.used) / d.space.capacity);
  return (
    <Shell title="Transit hub" actions={<span className={online ? 'live' : 'faint'}>{online ? 'Live' : 'Reconnecting'}</span>}>
      <Head title={options.warehouse?.name || 'Transit hub'} actions={<Lookup />}>What is moving through the building on {options.today}.</Head>
      <nav className="belt" aria-label="Work waiting at each station">
        {belt.map(([Icon, label, n, to]) => <Link key={label} to={to} className={n ? 'busy' : ''}><Icon /><b>{n}</b><span>{label}</span></Link>)}
      </nav>
      <div className="grid g4" style={{ margin: '18px 0' }}>
        <Kpi label="Units in today" value={num(d.today.inboundUnits)}><Delta now={d.today.inboundUnits} before={d.yesterday.inboundUnits} /></Kpi>
        <Kpi label="Units out today" value={num(d.today.outboundUnits)}><Delta now={d.today.outboundUnits} before={d.yesterday.outboundUnits} /></Kpi>
        <Kpi label="Shipments delivered today" value={num(d.today.shipmentsDelivered)}><Delta now={d.today.shipmentsDelivered} before={d.yesterday.shipmentsDelivered} /></Kpi>
        <Kpi label="Shelf space used" value={`${used}%`} sub={`${num(d.space.used)} of ${num(d.space.capacity)} units`}><div className="meter" style={{ marginTop: 8 }}><span style={{ width: `${used}%` }} /></div></Kpi>
      </div>
      <div className="split">
        <div className="stack">
          <section className="panel"><div className="panel-head"><h2>Goods in and out, last 30 days</h2><Link className="btn btn-sm" to="/transit/reports">Reports</Link></div><div className="panel-pad"><FlowChart data={d.series} /></div></section>
          <section className="panel"><div className="panel-head"><h2>Latest work</h2></div>
            <ul className="feed">{d.latest.map((x, i) => <li key={i}><span className="code">{x.ref}</span><span>{x.text}</span><span className="faint">{x.actor || 'Carrier'} · {ago(x.created_at)}</span></li>)}</ul>
          </section>
        </div>
        <section className="panel"><div className="panel-head"><h2>Needs attention</h2><span className="faint">{alerts.length}</span></div>
          {alerts.length ? <ul className="alerts">{alerts.slice(0, 14).map(([Icon, text, to, tone], i) => <li key={i} className={tone}><Icon /><Link to={to}>{text}</Link></li>)}</ul> : <p className="muted panel-pad">Nothing is late, low or broken.</p>}
        </section>
      </div>
    </Shell>
  );
}
