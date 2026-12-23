// Floor mode: one task at a time, big targets, made for a phone or a handheld scanner in a gloved hand.
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Camera, CheckCheck, X } from 'lucide-react';
import Shell from '../../components/Shell.jsx';
import { ErrorBox, Loading, useToast } from '../../components/ui.jsx';
import { api, num } from '../../lib/api.js';
import { useLive, useTransit } from '../context.jsx';
import { Head, Tabs } from '../kit.jsx';

export default function Floor() {
  const { can } = useTransit();
  const [params, setParams] = useSearchParams();
  const put = useLive('/transit/putaway'); const pick = useLive('/transit/picks');
  const tab = params.get('tab') || (can('stock.move') || !can('outbound.write') ? 'putaway' : 'pick');
  const list = tab === 'pick' ? pick : put;
  const [skipped, setSkipped] = useState([]);
  const tasks = list.data || [];
  const queue = [...tasks.filter((t) => !skipped.includes(t.id)), ...tasks.filter((t) => skipped.includes(t.id))];
  return (
    <Shell title="Floor">
      <div className="floor">
        <Head title="Floor work" actions={<Tabs value={tab} onChange={(t) => setParams({ tab: t })} items={[['putaway', 'Put away', put.data?.length], ['pick', 'Pick', pick.data?.length]]} />} />
        {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : !list.data ? <Loading /> : !queue.length ? <div className="panel empty"><CheckCheck /><h2>{tab === 'pick' ? 'All picks are done' : 'Everything is on its shelf'}</h2><p className="muted">New work appears here by itself.</p></div>
          : <Task key={`${tab}${queue[0].id}`} task={queue[0]} pick={tab === 'pick'} may={can(tab === 'pick' ? 'outbound.write' : 'stock.move')} done={() => list.reload(true)} skip={() => setSkipped((s) => [...s.filter((x) => x !== queue[0].id), queue[0].id])} />}
        {queue.length > 1 && <><h3 style={{ margin: '22px 0 8px' }}>Next stops</h3><ol className="stops">{queue.slice(1, 9).map((t) => <li key={t.id}><span className="shelf">{t.location || t.to_code}</span><span>{t.name}</span><b>{num(t.qty)}</b></li>)}</ol></>}
      </div>
    </Shell>
  );
}

function Task({ task: t, pick, may, done, skip }) {
  const shelf = pick ? t.location : t.to_code;
  const toast = useToast();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [camera, setCamera] = useState(false);
  const input = useRef(null);
  useEffect(() => { input.current?.focus({ preventScroll: true }); }, []);
  const confirm = async (scanned) => {
    const locationCode = (scanned ?? code).trim().toUpperCase();
    if (!locationCode) return setError('Scan or type the shelf label first.');
    try {
      const r = await api(`/transit/${pick ? 'picks' : 'putaway'}/${t.id}/confirm`, { method: 'POST', body: { locationCode } });
      navigator.vibrate?.(60);
      toast(pick ? `Picked. ${r.left ? `${r.left} left for ${t.order_code}` : `${t.order_code} is ready to pack`}` : `On shelf ${r.location}`);
      return done();
    } catch (e) { navigator.vibrate?.([80, 60, 80]); setCode(''); return setError(e.message); }
  };
  return (
    <form className="panel task" onSubmit={(e) => { e.preventDefault(); confirm(); }}>
      <div className="task-shelf"><span>{pick ? 'Take from shelf' : 'Bring to shelf'}</span><strong>{shelf}</strong></div>
      <div className="task-what"><strong>{num(t.qty)}</strong><div><b>{t.name}</b><div className="muted small">{t.sku} · lot {t.lot_no}</div>{t.expires_on && <div className="muted small">expires {t.expires_on}</div>}<div className="faint">{pick ? `${t.order_code} · ${t.wave}` : `${t.receipt} · now at ${t.from_code}`}</div></div></div>
      {may ? <>
        {camera && <ShelfCamera onCode={(c) => { setCamera(false); setCode(c); confirm(c); }} onClose={() => setCamera(false)} />}
        <div className="task-scan"><input ref={input} className="input" value={code} onChange={(e) => { setCode(e.target.value); setError(''); }} placeholder="Scan shelf label" aria-label="Shelf label" autoCapitalize="characters" autoComplete="off" /><button type="button" className="btn btn-lg" onClick={() => setCamera(!camera)} aria-label={camera ? 'Close the camera' : 'Scan with the camera'}>{camera ? <X /> : <Camera />}</button></div>
        {error && <div className="err-box" role="alert">{error}</div>}
        <div className="task-buttons"><button type="button" className="btn btn-lg" onClick={skip}>Later</button><button className="btn btn-lg btn-primary">{pick ? 'Picked' : 'On the shelf'}</button></div>
      </> : <p className="note">Your job can see this work but not confirm it.</p>}
    </form>
  );
}

function ShelfCamera({ onCode, onClose }) {
  const [error, setError] = useState('');
  const handler = useRef(onCode); handler.current = onCode;
  useEffect(() => {
    let scanner; let stopped = false; let started = false;
    import('html5-qrcode').then(({ Html5Qrcode }) => {
      if (stopped) return undefined;
      scanner = new Html5Qrcode('qr-reader');
      return scanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 220, height: 220 } }, (text) => { if (!stopped) { stopped = true; handler.current(text); } }).then(() => { started = true; });
    }).catch(() => setError('The camera is blocked or missing. Type the shelf label instead.'));
    return () => { stopped = true; if (started) scanner.stop().catch(() => {}); };
  }, []);
  return error ? <div className="err-box row between">{error}<button type="button" className="btn btn-sm" onClick={onClose}>Close</button></div> : <div id="qr-reader" />;
}
