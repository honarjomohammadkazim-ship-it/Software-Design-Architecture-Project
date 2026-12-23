import { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { X, CircleAlert, Package } from 'lucide-react';
import { fileUrl } from '../lib/api.js';

export function Logo({ size = 36 }) {
  // A container seen end-on, doors open, with a route arrow leaving it.
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <rect x="2" y="6" width="36" height="28" rx="5" fill="var(--ink)" />
      <path d="M9 12v16M14 12v16M19 12v16" stroke="var(--signal)" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M24 26c4 0 8-3 8-8" stroke="#fff" strokeWidth="2.6" fill="none" strokeLinecap="round" />
      <path d="M28.5 16.5l3.6 1.6 1.5-3.7" stroke="#fff" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((msg, kind = 'ok') => {
    const id = Math.random();
    setItems((x) => [...x, { id, msg, kind }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), kind === 'err' ? 6000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast-wrap" role="status" aria-live="polite">
        {items.map((t) => <div key={t.id} className={`toast ${t.kind === 'err' ? 'err' : ''}`}>{t.kind === 'err' && <CircleAlert size={18} />}{t.msg}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

export function Modal({ title, onClose, children, wide, foot }) {
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head"><h2>{title}</h2><button className="icon-btn" onClick={onClose} aria-label="Close"><X /></button></div>
        <div className="modal-body">{children}</div>
        {foot && <div className="modal-body" style={{ borderTop: '1px solid var(--line-2)', display: 'flex', gap: 10, justifyContent: 'flex-end' }}>{foot}</div>}
      </div>
    </div>
  );
}

const TONE = {
  placed: 'b-wait', inspection_scheduled: 'b-wait', inspection_passed: 'b-ok', inspection_failed: 'b-bad', paid: 'b-store',
  collected: 'b-store', to_warehouse: 'b-move', in_storage: 'b-store', dispatched: 'b-move', in_transit: 'b-move', customs: 'b-wait',
  out_for_delivery: 'b-move', delivered: 'b-ok', cancelled: 'b-bad',
  assigned: 'b-wait', scheduled: 'b-wait', in_progress: 'b-move', passed: 'b-ok', failed: 'b-bad', planned: 'b-wait', arrived: 'b-ok',
  labelled: 'b-wait', in_transit_domestic: 'b-move', in_storage_unit: 'b-store', picked: 'b-wait', in_transit_international: 'b-move', damaged: 'b-bad',
  active: 'b-ok', suspended: 'b-bad',
};
export const LABEL = {
  placed: 'Waiting for inspection', inspection_scheduled: 'Inspection booked', inspection_passed: 'Inspected · ready to pay', inspection_failed: 'Failed inspection',
  paid: 'Paid · in escrow', collected: 'Collected', to_warehouse: 'To Guangzhou hall', in_storage: 'In storage hall', dispatched: 'Dispatched',
  in_transit: 'In transit', customs: 'At customs', out_for_delivery: 'Out for delivery', delivered: 'Delivered', cancelled: 'Cancelled',
  assigned: 'To schedule', scheduled: 'Scheduled', in_progress: 'In progress', passed: 'Passed', failed: 'Failed', planned: 'Planned', arrived: 'Arrived',
  labelled: 'Labelled', in_transit_domestic: 'On truck to hall', picked: 'At loading dock', in_transit_international: 'In transit', damaged: 'Damaged',
};
export function Status({ s, children }) {
  return <span className={`badge ${TONE[s] || ''}`}>{children || LABEL[s] || s?.replaceAll('_', ' ')}</span>;
}

/** Product photo with a drawn fallback, so a missing image never leaves a broken icon. */
export function ProductImage({ src, alt, category }) {
  const [bad, setBad] = useState(!src);
  if (bad) return <Placeholder category={category} label={alt} />;
  return <img src={fileUrl(src)} alt={alt || ''} loading="lazy" onError={() => setBad(true)} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />;
}
function Placeholder({ category }) {
  return (
    <div style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', background: 'repeating-linear-gradient(135deg, var(--line-2) 0 10px, var(--sheet) 10px 20px)', color: 'var(--ink-3)' }}>
      <div style={{ textAlign: 'center', fontSize: 12, fontWeight: 600 }}><Package size={34} style={{ margin: '0 auto 6px' }} />{category || 'Photo coming'}</div>
    </div>
  );
}

export function Empty({ icon: Icon = Package, title, children, action }) {
  return (
    <div className="empty">
      <Icon />
      <h3 style={{ marginBottom: 6 }}>{title}</h3>
      {children && <p className="muted" style={{ margin: '0 auto 14px', maxWidth: 420 }}>{children}</p>}
      {action}
    </div>
  );
}

export function Loading({ rows = 3 }) {
  return <div className="stack">{Array.from({ length: rows }).map((_, i) => <div key={i} className="skeleton" style={{ height: 64 }} />)}</div>;
}

export function ErrorBox({ error, retry }) {
  if (!error) return null;
  return <div className="err-box row between"><span>{error}</span>{retry && <button className="btn btn-sm" onClick={() => retry()}>Try again</button>}</div>;
}

export function Kpi({ label, value, sub, children }) {
  return (
    <div className="panel kpi">
      <div className="l">{label}</div>
      <div className="v">{value}</div>
      {sub && <div className="s">{sub}</div>}
      {children}
    </div>
  );
}

export function useGeo() {
  const get = () => new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({});
    navigator.geolocation.getCurrentPosition((p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }), () => resolve({}), { timeout: 4000, maximumAge: 60000 });
  });
  return get;
}
