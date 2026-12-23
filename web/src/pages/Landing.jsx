import { lazy, Suspense, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Truck, TrainFront, Plane, Ship } from 'lucide-react';
import { Logo } from '../components/ui.jsx';
import { useSession, homeOf } from '../lib/session.jsx';
import { api } from '../lib/api.js';

const Globe = lazy(() => import('../components/Globe.jsx'));
const MODE = { truck: Truck, rail: TrainFront, air: Plane, sea: Ship };

const STEPS = [
  ['Order from a verified supplier', 'Factories and wholesalers across China, with licence checks and tiered wholesale prices. Chat with them directly in the app.'],
  ['Our province team checks the goods', 'Staff in the capital of the supplier’s province visit the factory, or you join a live video check. Photos go on your order.'],
  ['Pay only after the check passes', 'Your payment is held in escrow. The supplier is paid when you confirm the goods arrived.'],
  ['Every carton gets a QR label', 'We scan each carton at the factory gate. You see the count go up as they are collected.'],
  ['Stored in our Guangzhou hall', 'Cartons are scanned in, given a shelf location and kept together until your shipment leaves.'],
  ['Shipped by truck, train, plane or ship', 'Follow the vehicle on the map, with each border crossing and customs stop added to your timeline.'],
  ['Delivered to your city', 'Confirm receipt in the app. That releases the payment to the supplier.'],
];

export default function Landing() {
  const { user, meta } = useSession();
  const [modes, setModes] = useState({});
  useEffect(() => {
    if (!meta) return;
    meta.destinations.forEach((d) => api(`/quote/modes?destinationId=${d.id}&kg=500`).then((m) => setModes((x) => ({ ...x, [d.id]: m }))).catch(() => {}));
  }, [meta]);
  const go = user ? homeOf(user) : '/login';

  return (
    <div style={{ minHeight: '100%' }}>
      <header className="row between" style={{ padding: '16px clamp(16px, 4vw, 44px)', maxWidth: 1320, margin: '0 auto' }}>
        <Link to="/" className="brand" style={{ padding: 0 }}><Logo /><div><div className="brand-name">Buy Easy</div><div className="brand-sub">by Global Trade · Guangzhou</div></div></Link>
        <div className="row">
          <Link className="btn btn-ghost hide-sm" to="/track">Track a shipment</Link>{user ? <Link className="btn btn-ink" to={go}>Open my workspace</Link> : <><Link className="btn btn-ghost hide-sm" to="/login?tab=new">Create account</Link><Link className="btn btn-ink" to="/login">Sign in</Link></>}
        </div>
      </header>

      <section style={{ maxWidth: 1320, margin: '0 auto', padding: '10px clamp(16px, 4vw, 44px) 30px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 460px), 1fr))', alignItems: 'center', gap: 10 }}>
        <div>
          <h1 className="display">Buy from China&rsquo;s factories. Watch every carton reach&nbsp;home.</h1>
          <p className="lede" style={{ margin: '22px 0 28px' }}>
            Buy Easy connects buyers in Afghanistan, Pakistan, Iran, the Gulf and Europe with verified Chinese suppliers.
            We check your goods before you pay, scan every carton into our Guangzhou hall, and show you the truck, train,
            plane or ship on a live map until it arrives.
          </p>
          <div className="row">
            <Link className="btn btn-primary btn-lg" to={user ? '/market' : '/login'}>Browse the market</Link>
            <a className="btn btn-lg" href="#how">See how an order moves</a>
          </div>
          <div className="row" style={{ gap: 28, marginTop: 34 }}>
            <div><div className="h1">31</div><div className="faint">province support hubs</div></div>
            <div><div className="h1">{meta?.destinations.length || 15}</div><div className="faint">destination cities</div></div>
            <div><div className="h1">1</div><div className="faint">storage hall, Baiyun, Guangzhou</div></div>
          </div>
        </div>
        <Suspense fallback={<div style={{ height: 520 }} />}>
          <Globe height={540} />
        </Suspense>
      </section>

      <section id="how" style={{ background: 'var(--sheet)', borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)' }}>
        <div style={{ maxWidth: 1320, margin: '0 auto', padding: '56px clamp(16px, 4vw, 44px)' }}>
          <h2 className="h1" style={{ maxWidth: 640 }}>From factory floor to your warehouse, in seven checked steps</h2>
          <ol style={{ listStyle: 'none', padding: 0, margin: '32px 0 0', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '26px 30px' }}>
            {STEPS.map(([t, d], i) => (
              <li key={t} style={{ display: 'grid', gridTemplateColumns: '44px 1fr', gap: 12 }}>
                <span style={{ width: 40, height: 40, borderRadius: '50%', border: '2px solid var(--ink)', display: 'grid', placeItems: 'center', fontWeight: 800, fontStretch: '125%' }}>{i + 1}</span>
                <div><h3>{t}</h3><p className="muted small" style={{ margin: '6px 0 0' }}>{d}</p></div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section style={{ maxWidth: 1320, margin: '0 auto', padding: '56px clamp(16px, 4vw, 44px)' }}>
        <div className="page-head">
          <div><h2 className="h1">Where we ship</h2><p className="muted">Typical door-to-door times from the Guangzhou hall, for a 500 kg order.</p></div>
        </div>
        <div className="panel table-wrap">
          <table className="t">
            <thead><tr><th>City</th><th>Country</th><th>Ways to ship · typical days</th></tr></thead>
            <tbody>
              {(meta?.destinations || []).map((d) => (
                <tr key={d.id}>
                  <td style={{ fontWeight: 650 }}>{d.city}</td>
                  <td className="muted">{d.country}</td>
                  <td>
                    <div className="row" style={{ gap: 14 }}>
                      {(modes[d.id] || d.modes.split(',').map((m) => ({ mode: m }))).map((m) => {
                        const I = MODE[m.mode];
                        return <span key={m.mode} className="row" style={{ gap: 5 }}><I size={16} /> {m.mode} {m.transitDays ? <b>{m.transitDays}d</b> : ''}</span>;
                      })}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <footer style={{ borderTop: '1px solid var(--line)', padding: '24px clamp(16px, 4vw, 44px)', maxWidth: 1320, margin: '0 auto' }} className="row between faint">
        <span>Global Trade · Baiyun District, Guangzhou · 2027</span>
        <span>Live positions in this demo come from a simulated GPS feed unless a driver shares their phone location.</span>
      </footer>
    </div>
  );
}
