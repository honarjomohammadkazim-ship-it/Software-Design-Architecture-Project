// Public page: anyone with the tracking number can follow a shipment. It shows no names or customers.
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import TrackMap from '../../components/TrackMap.jsx';
import { Loading, Logo } from '../../components/ui.jsx';
import { useApi } from '../../lib/useApi.js';
import { num, when } from '../../lib/api.js';
import { State } from '../kit.jsx';
import { Journey } from './Shipments.jsx';

export default function Track() {
  const { no } = useParams();
  const nav = useNavigate();
  const [code, setCode] = useState(no || '');
  const { data: s, error, loading } = useApi(no ? `/transit/track/${encodeURIComponent(no)}` : null);
  return (
    <div className="track">
      <header className="row between"><Link to="/" className="brand" style={{ padding: 0 }}><Logo /><div><div className="brand-name">Buy Easy</div><div className="brand-sub">Shipment tracking</div></div></Link><Link className="btn btn-ghost" to="/login">Staff sign in</Link></header>
      <form className="track-form" onSubmit={(e) => { e.preventDefault(); nav(`/track/${code.trim()}`); }}><h1>Where is my shipment?</h1><div className="row" style={{ flexWrap: 'nowrap' }}><input className="input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="BE0123456789CN" aria-label="Tracking number" required /><button className="btn btn-lg btn-primary">Track</button></div></form>
      {error && <div className="err-box" role="alert">{error}</div>}
      {no && loading && <Loading />}
      {s && <article className="waybill">
        <div className="waybill-top"><div><div className="faint">{s.carrier}</div><div className="waybill-code">{s.tracking_no}</div></div><div><State s={s.status} /></div></div>
        <div className="waybill-legs"><div><div className="faint">From</div><div className="city">{s.origin_city}</div><div className="faint">{when(s.dispatched_at) || 'Not left yet'}</div></div><div className="leg-line">{Math.round(s.progress * 100)}%</div><div className="to"><div className="faint">To</div><div className="city">{s.dest_city}</div><div className="faint">{s.delivered_at ? `Delivered ${when(s.delivered_at)}` : s.eta ? `Due ${when(s.eta)}` : ''}</div></div></div>
        <div className="waybill-perf" />
        <div className="panel-pad"><TrackMap shipments={[{ ...s, mode: 'truck', leg: 'domestic' }]} className="short" legend={false} fitKey={s.id} /><h2 style={{ margin: '20px 0 12px' }}>Journey <span className="faint">{num(s.packages)} packages</span></h2><Journey events={s.events} /></div>
      </article>}
    </div>
  );
}
