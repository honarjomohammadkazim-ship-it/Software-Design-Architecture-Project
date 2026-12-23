import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Download, Printer } from 'lucide-react';
import Shell from '../components/Shell.jsx';
import TrackMap from '../components/TrackMap.jsx';
import { ColumnChart, BarList } from '../components/Charts.jsx';
import { Kpi, Loading, ErrorBox, LABEL, Status } from '../components/ui.jsx';
import { useApi } from '../lib/useApi.js';
import { apiBase, getSession, money, num, ago, day } from '../lib/api.js';
import { getSocket } from '../lib/socket.js';
import { useSession } from '../lib/session.jsx';

const PIPE = ['placed', 'inspection_scheduled', 'inspection_passed', 'paid', 'to_warehouse', 'in_storage', 'in_transit', 'customs', 'out_for_delivery', 'delivered'];

export default function Control() {
  const { user, meta } = useSession();
  const { data: d, error, reload } = useApi('/dashboard');
  const { data: ships, setData: setShips, reload: reloadShips } = useApi('/shipments');
  const nav = useNavigate();

  useEffect(() => {
    const s = getSocket();
    const onPos = (p) => setShips((cur) => cur?.map((sh) => (sh.id === p.id ? { ...sh, position: { ...sh.position, lat: p.lat, lng: p.lng, source: p.source } } : sh)));
    let t;
    const onChange = () => { clearTimeout(t); t = setTimeout(() => { reload(true); reloadShips(true); }, 1200); };
    s?.on('shipment:position', onPos); s?.on('order:status', onChange); s?.on('shipment:update', onChange);
    return () => { s?.off('shipment:position', onPos); s?.off('order:status', onChange); s?.off('shipment:update', onChange); };
  }, []); // eslint-disable-line

  if (error) return <Shell title="Control tower"><ErrorBox error={error} retry={reload} /></Shell>;
  if (!d) return <Shell title="Control tower"><Loading rows={6} /></Shell>;
  const k = d.kpi;
  const count = Object.fromEntries(d.pipeline.map((p) => [p.status, p.n]));
  const moving = (ships || []).filter((s) => s.status === 'in_transit');

  return (
    <Shell title="Control tower">
      <div className="page-head">
        <div><h1>Good {new Date().getHours() < 12 ? 'morning' : 'afternoon'}, {user.name.split(' ')[0]}</h1><p className="muted">Everything Global Trade is buying, checking, storing and moving right now.</p></div>
        <span className="live">{moving.length} vehicles moving</span>
      </div>

      <div className="grid g4" style={{ marginBottom: 20 }}>
        <Kpi label="Order value (all time)" value={money(k.gmv)} sub={`${num(k.open_orders)} open · ${num(k.delivered)} delivered`} />
        <Kpi label="Held in escrow" value={money(k.escrow)} sub="released when buyers confirm delivery" />
        <Kpi label="Fees earned" value={money(k.revenue)} sub="inspection + 3% service" />
        <Kpi label="Inspection pass rate" value={`${k.pass_rate ?? 0}%`} sub={`${k.inspections_open} inspection(s) open`} />
      </div>

      <section className="panel" style={{ marginBottom: 20 }}>
        <div className="panel-head"><h2>Order pipeline</h2><Link className="btn btn-sm" to="/orders">All orders</Link></div>
        <div className="panel-pad" style={{ display: 'grid', gridTemplateColumns: `repeat(${PIPE.length}, minmax(86px, 1fr))`, gap: 6, overflowX: 'auto', alignItems: 'start' }}>
          {PIPE.map((s, i) => (
            <button key={s} onClick={() => nav(`/orders`)} style={{ border: 0, background: 'none', textAlign: 'left', cursor: 'pointer', padding: 0 }}>
              <div style={{ height: 6, borderRadius: 99, background: count[s] ? 'var(--teal)' : 'var(--line-2)', marginBottom: 8 }} />
              <div style={{ fontSize: 26, fontWeight: 780, fontStretch: '115%' }}>{count[s] || 0}</div>
              <div className="faint" style={{ lineHeight: 1.25 }}>{i + 1}. {LABEL[s]}</div>
            </button>
          ))}
        </div>
        {count.inspection_failed > 0 && <div className="panel-pad" style={{ paddingTop: 0 }}><Status s="inspection_failed">{count.inspection_failed} failed inspection(s) need a decision</Status></div>}
      </section>

      <div className="split" style={{ marginBottom: 20 }}>
        <section className="panel">
          <div className="panel-head"><h2>Live map</h2><Link className="btn btn-sm" to="/fleet">Open full map</Link></div>
          <div style={{ padding: 12 }}>
            <TrackMap shipments={moving} showLabels={false} fitKey="ctl" hubs={[{ lat: 23.2405, lng: 113.2985, name: 'Guangzhou Baiyun storage hall', main: true }, ...(meta?.provinces || []).map((p) => ({ lat: p.lat, lng: p.lng, name: `${p.capital} support hub` }))]} />
          </div>
        </section>
        <section className="panel">
          <div className="panel-head"><h2>Latest updates</h2></div>
          <ol className="timeline panel-pad" style={{ maxHeight: 470, overflowY: 'auto' }}>
            {d.latest.map((e, i) => (
              <li key={e.id} className={i === 0 ? 'latest' : ''}>
                <span className="dot" />
                <div><Link to={`/orders/${e.order_id}`} className="tt" style={{ textDecoration: 'none' }}>{e.code} · {e.title}</Link><div className="tm">{ago(e.created_at)}{e.place ? ` · ${e.place}` : ''}</div></div>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <div className="grid g2" style={{ marginBottom: 20 }}>
        <section className="panel">
          <div className="panel-head"><h2>New orders per day</h2><span className="faint">last 30 days</span></div>
          <div className="panel-pad"><ColumnChart data={d.daily} x="day" y="orders" format={(v) => `${v} order(s)`} label="New orders per day, last 30 days" /></div>
        </section>
        <section className="panel">
          <div className="panel-head"><h2>Value by destination</h2></div>
          <div className="panel-pad"><BarList rows={d.byDestination} label="country" value="value" format={money} sub={(r) => `${r.orders} orders`} /></div>
        </section>
      </div>

      <div className="grid g2">
        <section className="panel">
          <div className="panel-head"><h2>Storage hall</h2><Link className="btn btn-sm" to="/warehouse">Open</Link></div>
          <div className="panel-pad stack">
            <div className="row between"><span>{num(k.cartons_stored)} cartons on shelves</span><b>{Math.round((100 * k.cartons_stored) / k.capacity)}% full</b></div>
            <div className="meter"><span style={{ width: `${(100 * k.cartons_stored) / k.capacity}%` }} /></div>
            <div className="row between small muted"><span>{num(k.buyers)} buyers</span><span>{num(k.suppliers)} verified suppliers</span><span>{num(k.moving)} shipments moving</span></div>
          </div>
        </section>
        <section className="panel">
          <div className="panel-head"><h2>Province support teams</h2><Link className="btn btn-sm" to="/support">Inspections</Link></div>
          <div className="table-wrap" style={{ maxHeight: 240 }}>
            <table className="t"><thead><tr><th>Hub</th><th className="num">Staff</th><th className="num">Orders</th><th className="num">Open checks</th></tr></thead>
              <tbody>{d.byProvince.filter((p) => p.orders > 0 || p.team > 0).slice(0, 31).map((p) => <tr key={p.province}><td>{p.capital}<span className="faint"> · {p.province}</span></td><td className="num">{p.team}</td><td className="num">{p.orders}</td><td className="num">{p.open_inspections || 0}</td></tr>)}</tbody>
            </table>
          </div>
        </section>
      </div>
    </Shell>
  );
}

export function Reports() {
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10));
  const [to, setTo] = useState(today);
  const { data: r, error, loading, reload } = useApi(`/reports?from=${from}&to=${to}`, [from, to]);
  const tok = getSession()?.accessToken;
  const exp = (type) => `${apiBase()}/api/reports/export.csv?type=${type}&token=${tok}`;
  const totals = r ? r.days.reduce((a, d) => ({ orders: a.orders + d.orders, value: a.value + d.value, inbound: a.inbound + d.inbound, outbound: a.outbound + d.outbound, delivered: a.delivered + d.delivered, passed: a.passed + d.passed, failed: a.failed + d.failed }), { orders: 0, value: 0, inbound: 0, outbound: 0, delivered: 0, passed: 0, failed: 0 }) : null;

  return (
    <Shell title="Reports">
      <div className="page-head">
        <div><h1>Operational reports</h1><p className="muted">Daily and monthly figures for orders, the storage hall and deliveries.</p></div>
        <div className="row no-print">
          <input className="input" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} style={{ width: 160 }} aria-label="From" />
          <input className="input" type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} style={{ width: 160 }} aria-label="To" />
          <button className="btn" onClick={() => window.print()}><Printer /> Print</button>
        </div>
      </div>
      <ErrorBox error={error} retry={reload} />
      {loading || !r ? <Loading rows={5} /> : (
        <div className="stack" style={{ gap: 20 }}>
          <div className="grid g4">
            <Kpi label="Orders" value={num(totals.orders)} sub={money(totals.value)} />
            <Kpi label="Cartons in / out" value={`${num(totals.inbound)} / ${num(totals.outbound)}`} sub="scanned at the hall" />
            <Kpi label="Deliveries" value={num(totals.delivered)} />
            <Kpi label="Inspections passed / failed" value={`${totals.passed} / ${totals.failed}`} />
          </div>
          <section className="panel">
            <div className="panel-head"><h2>Daily report</h2>
              <div className="row no-print">{['orders', 'inventory', 'shipments', 'scans'].map((t) => <a key={t} className="btn btn-sm" href={exp(t)}><Download /> {t}.csv</a>)}</div>
            </div>
            <div className="table-wrap" style={{ maxHeight: 420 }}>
              <table className="t">
                <thead><tr><th>Day</th><th className="num">Orders</th><th className="num">Value</th><th className="num">Cartons in</th><th className="num">Cartons out</th><th className="num">Delivered</th><th className="num">Passed</th><th className="num">Failed</th></tr></thead>
                <tbody>{[...r.days].reverse().map((d) => <tr key={d.day}><td>{day(d.day)}</td><td className="num">{d.orders}</td><td className="num">{money(d.value)}</td><td className="num">{d.inbound}</td><td className="num">{d.outbound}</td><td className="num">{d.delivered}</td><td className="num">{d.passed}</td><td className="num">{d.failed}</td></tr>)}</tbody>
              </table>
            </div>
          </section>
          <div className="grid g2">
            <section className="panel">
              <div className="panel-head"><h2>Monthly</h2></div>
              <table className="t"><thead><tr><th>Month</th><th className="num">Orders</th><th className="num">Value</th><th className="num">Weight</th></tr></thead>
                <tbody>{r.monthly.map((m) => <tr key={m.month}><td>{m.month}</td><td className="num">{m.orders}</td><td className="num">{money(m.value)}</td><td className="num">{num(Math.round(m.kg))} kg</td></tr>)}</tbody></table>
            </section>
            <section className="panel">
              <div className="panel-head"><h2>Order-to-delivery time</h2></div>
              <div className="panel-pad">{r.leadTimes.length ? <BarList rows={r.leadTimes} label="country" value="days_total" format={(v) => `${v} days`} sub={(x) => `${x.n} delivered`} /> : <p className="muted">No deliveries yet.</p>}</div>
            </section>
          </div>
          <section className="panel">
            <div className="panel-head"><h2>Top suppliers</h2></div>
            <table className="t"><thead><tr><th>Supplier</th><th>Province</th><th className="num">Orders</th><th className="num">Goods value</th><th className="num">Rating</th></tr></thead>
              <tbody>{r.topSuppliers.map((s) => <tr key={s.name}><td>{s.name}</td><td>{s.province}</td><td className="num">{s.orders}</td><td className="num">{money(s.value || 0)}</td><td className="num">{s.rating}</td></tr>)}</tbody></table>
          </section>
        </div>
      )}
    </Shell>
  );
}
