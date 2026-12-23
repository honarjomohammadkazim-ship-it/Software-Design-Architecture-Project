import { DriverHubTrips } from '../transit/pages/Shipments.jsx';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Truck, ScanLine, Send, Navigation, Radio, Route, Download } from 'lucide-react';
import Shell from '../components/Shell.jsx';
import TrackMap, { MODE_ICON } from '../components/TrackMap.jsx';
import { Status, Loading, ErrorBox, Empty, Kpi, useToast } from '../components/ui.jsx';
import { useApi } from '../lib/useApi.js';
import { api, apiBase, getSession, num } from '../lib/api.js';
import { getSocket } from '../lib/socket.js';
import { useSession } from '../lib/session.jsx';

export default function Warehouse() {
  const { user } = useSession();
  const toast = useToast();
  const { data, error, loading, reload } = useApi('/warehouse');
  const [zone, setZone] = useState('A');
  const [sel, setSel] = useState([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const s = getSocket();
    let t;
    const on = () => { clearTimeout(t); t = setTimeout(() => reload(true), 800); };
    s?.on('unit:scan', on); s?.on('shipment:update', on); s?.on('order:status', on);
    return () => { s?.off('unit:scan', on); s?.off('shipment:update', on); s?.off('order:status', on); };
  }, []); // eslint-disable-line

  const groups = useMemo(() => {
    const g = {};
    for (const o of data?.stored || []) (g[`${o.dest_city}|${o.shipping_mode}`] ??= []).push(o);
    return Object.entries(g);
  }, [data]);
  const act = async (fn, msg) => { setBusy(true); try { await fn(); toast(msg); setSel([]); await reload(true); } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); } };
  const canEdit = ['warehouse', 'admin'].includes(user.role);

  if (error) return <Shell title="Storage hall"><ErrorBox error={error} retry={reload} /></Shell>;
  if (loading || !data) return <Shell title="Storage hall"><Loading rows={5} /></Shell>;
  const t = data.today;
  const zoneBins = data.bins.filter((b) => b.zone === zone);

  return (
    <Shell title="Storage hall" actions={canEdit && <Link className="btn btn-sm btn-ink" to="/scan"><ScanLine /> Scan</Link>}>
      <div className="page-head">
        <div><h1>{data.warehouse.name}</h1><p className="muted">{data.warehouse.address}</p></div>
        <a className="btn btn-sm" href={`${apiBase()}/api/reports/export.csv?type=inventory&token=${getSession()?.accessToken}`}><Download /> Inventory CSV</a>
      </div>
      <div className="grid g4" style={{ marginBottom: 20 }}>
        <Kpi label="Cartons on shelves" value={num(t.in_storage)} sub={`of ${num(t.capacity)} places`}><div className="meter" style={{ marginTop: 8 }}><span style={{ width: `${(100 * t.in_storage) / t.capacity}%` }} /></div></Kpi>
        <Kpi label="Scanned in today" value={num(t.inbound_today)} />
        <Kpi label="Loaded out today" value={num(t.outbound_today)} />
        <Kpi label="Trucks arriving" value={data.arriving.length} sub={`${data.arriving.filter((a) => a.status === 'arrived').length} at the gate now`} />
      </div>

      <div className="split">
        <div className="stack" style={{ gap: 20 }}>
          <section className="panel">
            <div className="panel-head"><h2>Inbound: factory → hall</h2><span className="faint">Scan each carton when the truck is unloaded</span></div>
            {data.arriving.length === 0 ? <p className="muted panel-pad">No trucks on the way.</p> : (
              <table className="t"><tbody>
                {data.arriving.map((s) => (
                  <tr key={s.id}>
                    <td><Truck size={18} /></td>
                    <td><b className="code">{s.code}</b> · {s.vehicle}<div className="faint">{s.origin_name}</div></td>
                    <td style={{ width: 160 }}>{s.status === 'arrived' ? <Status s="arrived">At the gate</Status> : <><div className="meter"><span style={{ width: `${(100 * s.progress_km) / s.route_km}%`, background: 'var(--route)' }} /></div><div className="faint">{Math.round(s.route_km - s.progress_km)} km to go</div></>}</td>
                    <td className="num">{s.waiting} carton(s)</td>
                  </tr>
                ))}
              </tbody></table>
            )}
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2>Shelves</h2>
              <div className="seg">{data.zones.map((z) => <button key={z.zone} aria-pressed={zone === z.zone} onClick={() => setZone(z.zone)}>Zone {z.zone}</button>)}</div>
            </div>
            <div className="panel-pad stack">
              {(() => { const z = data.zones.find((x) => x.zone === zone); return <div className="row between small"><span className="muted">{z.categories || 'General goods'}</span><span>{z.used}/{z.capacity} cartons</span></div>; })()}
              <div className="bins" role="grid" aria-label={`Zone ${zone} shelves`}>
                {zoneBins.map((b) => {
                  const pct = b.used / b.capacity;
                  return (
                    <div key={b.id} className={`bin ${pct >= 1 ? 'full' : pct > 0.6 ? 'mid' : ''}`} title={`${b.code}: ${b.used}/${b.capacity}${b.orders ? ' · ' + b.orders : ''}`}>
                      <b style={{ height: `${pct * 100}%` }} /><em>{b.code.slice(2)}</em>
                    </div>
                  );
                })}
              </div>
              <div className="row faint" style={{ gap: 14 }}><span>Each tile is one shelf: aisle–level. Fill shows how full it is.</span></div>
            </div>
          </section>
        </div>

        <div className="stack" style={{ gap: 20 }}>
          <section className="panel">
            <div className="panel-head"><h2>Ready to ship</h2><span className="faint">grouped by city and mode</span></div>
            {groups.length === 0 ? <p className="muted panel-pad">Orders appear here once all their cartons are on shelves.</p> : groups.map(([k, orders]) => {
              const [city, mode] = k.split('|');
              const M = MODE_ICON[mode];
              return (
                <div key={k} className="panel-pad" style={{ borderBottom: '1px solid var(--line-2)' }}>
                  <div className="row between"><b className="row" style={{ gap: 6 }}><M size={16} /> {city}</b>
                    {canEdit && <button className="btn btn-sm btn-primary" disabled={busy || !orders.some((o) => sel.includes(o.id))}
                      onClick={() => act(() => api('/shipments', { method: 'POST', body: { orderIds: orders.filter((o) => sel.includes(o.id)).map((o) => o.id), mode } }), 'Shipment planned. Scan the cartons at the loading dock.')}>Plan shipment</button>}
                  </div>
                  {orders.map((o) => (
                    <label key={o.id} className="row" style={{ gap: 10, marginTop: 8, fontSize: 14 }}>
                      {canEdit && <input type="checkbox" checked={sel.includes(o.id)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, o.id] : s.filter((x) => x !== o.id)))} />}
                      <Link to={`/orders/${o.id}`} className="code">{o.code}</Link><span className="faint">{o.cartons} cartons · {o.total_kg} kg · {o.buyer}</span>
                    </label>
                  ))}
                </div>
              );
            })}
          </section>

          <section className="panel">
            <div className="panel-head"><h2>Loading dock</h2></div>
            {data.outbound.length === 0 ? <p className="muted panel-pad">No shipments being loaded.</p> : data.outbound.map((s) => {
              const loaded = s.cartons - s.to_load;
              return (
                <div key={s.id} className="panel-pad stack" style={{ gap: 8, borderBottom: '1px solid var(--line-2)' }}>
                  <div className="row between"><b className="code">{s.code}</b><span className="faint">{s.vehicle}</span></div>
                  <div className="small">{s.dest_name} · {s.orders}</div>
                  <div className="meter"><span style={{ width: `${(100 * loaded) / s.cartons}%` }} /></div>
                  <div className="row between"><span className="faint">{loaded}/{s.cartons} cartons loaded</span>
                    {canEdit && <button className="btn btn-sm btn-ink" disabled={busy || s.to_load > 0} onClick={() => act(() => api(`/shipments/${s.id}/dispatch`, { method: 'POST' }), `${s.code} dispatched. Buyers can follow it live.`)}><Send /> Dispatch</button>}
                  </div>
                </div>
              );
            })}
          </section>
        </div>
      </div>
    </Shell>
  );
}

/* ───────────────────────── Live shipments map (boss, admin, warehouse) ───────────────────────── */

export function Fleet() {
  const { meta, user } = useSession();
  const { data, error, reload, setData } = useApi('/shipments');
  const [sel, setSel] = useState(null);
  const toast = useToast();
  useEffect(() => {
    const s = getSocket();
    const onPos = (p) => setData((cur) => cur?.map((sh) => (sh.id === p.id ? { ...sh, position: { ...sh.position, lat: p.lat, lng: p.lng, speed_kmh: p.speed, source: p.source }, progress_km: p.progress * sh.route_km } : sh)));
    let t;
    const onUpd = () => { clearTimeout(t); t = setTimeout(() => reload(true), 600); };
    s?.on('shipment:position', onPos); s?.on('shipment:update', onUpd);
    return () => { s?.off('shipment:position', onPos); s?.off('shipment:update', onUpd); };
  }, []); // eslint-disable-line
  const moving = (data || []).filter((s) => s.status === 'in_transit');
  const hubs = [{ lat: 23.2405, lng: 113.2985, name: 'Guangzhou Baiyun storage hall', main: true }, ...(meta?.provinces || []).map((p) => ({ lat: p.lat, lng: p.lng, name: `${p.capital} support hub` }))];
  const pins = (meta?.destinations || []).map((d) => ({ lat: d.lat, lng: d.lng, name: `${d.city}, ${d.country}` }));

  return (
    <Shell title="Live shipments">
      <ErrorBox error={error} retry={reload} />
      <div className="stack" style={{ gap: 16 }}>
        <div className="row between">
          <div><h1>Live shipments</h1><p className="muted" style={{ margin: '6px 0 0' }}><span className="live">{moving.length} moving</span> · positions refresh as each GPS point arrives</p></div>
        </div>
        <TrackMap className="tall" shipments={moving} hubs={hubs} pins={pins} showLabels={false} onSelect={setSel} fitKey={'fleet'} />
        <div className="panel table-wrap">
          <table className="t">
            <thead><tr><th>Shipment</th><th>Mode</th><th>Route</th><th>Progress</th><th>Orders</th><th>GPS</th>{user.role === 'admin' && <th />}</tr></thead>
            <tbody>
              {(data || []).map((s) => {
                const M = MODE_ICON[s.mode];
                return (
                  <tr key={s.id} style={sel?.id === s.id ? { background: 'var(--signal-soft)' } : undefined}>
                    <td className="code">{s.code}<div className="faint">{s.vehicle}</div></td>
                    <td><span className="row" style={{ gap: 6 }}><M size={16} />{s.leg === 'domestic' ? 'to hall' : s.mode}</span></td>
                    <td>{s.origin_name.split(',')[0]} → {s.dest_name}</td>
                    <td style={{ minWidth: 140 }}>{s.status === 'planned' ? <Status s="planned">Loading</Status> : <><div className="meter"><span style={{ width: `${(100 * s.progress_km) / s.route_km}%`, background: 'var(--route)' }} /></div><div className="faint">{Math.round((100 * s.progress_km) / s.route_km)}% of {num(Math.round(s.route_km))} km</div></>}</td>
                    <td className="small">{s.orders}</td>
                    <td>{s.position ? <span className={s.position.source === 'device' ? 'live' : 'sim-tag'}>{s.position.source === 'device' ? 'Device' : 'Simulated'}</span> : '—'}</td>
                    {user.role === 'admin' && <td>{s.status === 'in_transit' && <button className="btn btn-sm" onClick={() => api(`/shipments/${s.id}/advance`, { method: 'POST', body: { km: Math.ceil(s.route_km / 5) } }).then(() => reload(true)).catch((e) => toast(e.message, 'err'))}>Skip ahead</button>}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </Shell>
  );
}

/* ───────────────────────── Driver: share real phone GPS ───────────────────────── */

export function Driver() {
  const { data, error, loading, reload } = useApi('/driver/shipments');
  const [sharing, setSharing] = useState(null);
  const [last, setLast] = useState(null);
  const [gpsErr, setGpsErr] = useState('');
  const toast = useToast();

  useEffect(() => {
    if (!sharing) return;
    if (!navigator.geolocation) { setGpsErr('This device has no GPS access.'); setSharing(null); return; }
    let lastSent = 0;
    const id = navigator.geolocation.watchPosition(async (p) => {
      if (Date.now() - lastSent < 10000) return; // one point every 10 s
      lastSent = Date.now();
      try {
        const r = await api(`/driver/shipments/${sharing}/position`, { method: 'POST', body: { lat: p.coords.latitude, lng: p.coords.longitude } });
        setLast({ ...r, at: new Date(), acc: p.coords.accuracy });
      } catch (e) { setGpsErr(e.message); }
    }, (e) => { setGpsErr(e.code === 1 ? 'Location permission was refused. Allow it in the phone settings.' : 'Could not read GPS. Move to open sky and try again.'); setSharing(null); }, { enableHighAccuracy: true, maximumAge: 5000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [sharing]);

  return (
    <Shell title="My trips">
      <div className="page-head"><div><h1>My trips</h1><p className="muted">Share your phone’s location while driving. Buyers see the real position instead of the simulated one.</p></div></div>
      <DriverHubTrips />
      <ErrorBox error={error} retry={reload} />
      {gpsErr && <div className="err-box" style={{ marginBottom: 12 }}>{gpsErr}</div>}
      {loading && !data ? <Loading /> : data?.length === 0 ? <Empty icon={Route} title="No trips assigned">The warehouse assigns trips when a truck is loaded.</Empty> : (
        <div className="stack">
          {data?.map((s) => {
            const M = MODE_ICON[s.mode];
            const on = sharing === s.id;
            return (
              <div key={s.id} className="panel">
                <div className="panel-head"><span className="row" style={{ gap: 8 }}><M size={18} /><b className="code">{s.code}</b> {s.vehicle}</span><Status s={s.status} /></div>
                <div className="panel-pad stack">
                  <div>{s.origin_name} → <b>{s.dest_name}</b></div>
                  <div className="meter"><span style={{ width: `${(100 * s.progress_km) / s.route_km}%` }} /></div>
                  <div className="row">
                    {s.status === 'in_transit' && <button className={`btn btn-lg ${on ? 'btn-danger' : 'btn-primary'}`} onClick={() => { setGpsErr(''); setSharing(on ? null : s.id); toast(on ? 'Stopped sharing location' : 'Sharing live location'); }}><Radio /> {on ? 'Stop sharing location' : 'Share my live location'}</button>}
                    <a className="btn btn-lg" target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/directions?route=${s.position?.lat}%2C${s.position?.lng}%3B${s.route.at(-1)[0]}%2C${s.route.at(-1)[1]}`}><Navigation /> Navigate</a>
                  </div>
                  {on && last && <div className="note teal small"><span className="live">Sent</span> {last.lat.toFixed(5)}, {last.lng.toFixed(5)} · ±{Math.round(last.acc)} m · {last.offRouteKm} km from the planned route · {last.at.toLocaleTimeString()}</div>}
                  <TrackMap className="short" shipments={[s]} legend={false} fitKey={s.id} />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Shell>
  );
}
