// Building blocks shared by the transit hub screens.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Trash2, Search, Download } from 'lucide-react';
import { api, apiBase, getSession, num } from '../lib/api.js';
import { Modal, Status, useToast } from '../components/ui.jsx';
import { useTransit } from './context.jsx';

const STATUS = {
  expected: ['b-wait', 'Expected'], arrived: ['b-wait', 'At the gate'], inspecting: ['b-move', 'Being checked'], putaway: ['b-store', 'Being shelved'], completed: ['b-ok', 'Completed'],
  new: ['b-wait', 'New'], allocated: ['b-store', 'Stock reserved'], picking: ['b-move', 'Being picked'], picked: ['b-move', 'Ready to pack'], packed: ['b-store', 'Packed'], shipped: ['b-move', 'On the road'],
  delivered: ['b-ok', 'Delivered'], cancelled: ['b-bad', 'Cancelled'], loading: ['b-wait', 'Loading'], in_transit: ['b-move', 'On the road'], out_for_delivery: ['b-move', 'Out for delivery'], exception: ['b-bad', 'Problem'],
  draft: ['b-wait', 'Waiting for approval'], approved: ['b-store', 'Approved'], partially_received: ['b-move', 'Partly received'], received: ['b-ok', 'Received'],
  counting: ['b-move', 'Counting'], review: ['b-wait', 'Waiting for approval'], posted: ['b-ok', 'Approved'],
  pending: ['b-wait', 'To check'], passed: ['b-ok', 'Accepted'], partial: ['b-wait', 'Partly accepted'], failed: ['b-bad', 'Rejected'],
  working: ['b-ok', 'Working'], needs_service: ['b-wait', 'Needs service'], down: ['b-bad', 'Out of use'],
  open: ['b-wait', 'Open'], in_progress: ['b-move', 'In progress'], done: ['b-ok', 'Done'], active: ['b-ok', 'Active'], on_leave: ['b-wait', 'On leave'], left: ['b-bad', 'Left'],
};
export function State({ s }) {
  const [tone, label] = STATUS[s] || ['', s];
  return <span className={`badge ${tone}`}>{label}</span>;
}
export const stateLabel = (s) => STATUS[s]?.[1] || s;
export { Status };

export { JOBS } from './jobs.js';
export const CLASSES = { ambient: 'Ambient', cold: 'Cold', hazard: 'Hazard' };
export const REASONS = { receive: 'Received', quarantine: 'To quarantine', release: 'Released', putaway: 'Put away', transfer: 'Moved', pick: 'Picked', dispatch: 'Dispatched', adjust: 'Adjusted', stocktake: 'Count correction', scrap: 'Scrapped' };

export function Head({ title, children, actions }) {
  return <div className="page-head"><div><h1>{title}</h1>{children && <p className="muted">{children}</p>}</div>{actions && <div className="row no-print">{actions}</div>}</div>;
}

export function Tabs({ value, onChange, items }) {
  return <div className="seg" role="group">{items.map(([k, label, count]) => <button key={k} aria-pressed={value === k} onClick={() => onChange(k)}>{label}{count ? <span className="tab-count">{count}</span> : null}</button>)}</div>;
}

export function Find({ value, onChange, placeholder }) {
  return <div className="search" style={{ minWidth: 240 }}><Search /><input className="input" type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} /></div>;
}
export const matches = (row, text, keys) => !text || keys.some((k) => String(row[k] ?? '').toLowerCase().includes(text.trim().toLowerCase()));

/** columns: [label, cell(row), className?]. Rows link to `to(row)` through their first cell. */
export function Table({ columns, rows, to, empty = 'Nothing here yet.', limit = 60, rowKey = (r) => r.id }) {
  const [max, setMax] = useState(limit);
  if (!rows?.length) return <p className="muted panel-pad" style={{ margin: 0 }}>{empty}</p>;
  return (
    <>
      <div className="table-wrap">
        <table className="t">
          <thead><tr>{columns.map(([label, , cls], i) => <th key={i} className={cls}>{label}</th>)}</tr></thead>
          <tbody>
            {rows.slice(0, max).map((r) => (
              <tr key={rowKey(r)}>{columns.map(([, cell, cls], i) => <td key={i} className={cls}>{i === 0 && to ? <Link className="code" to={to(r)}>{cell(r)}</Link> : cell(r)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > max && <div className="panel-pad"><button className="btn btn-sm" onClick={() => setMax(max + 100)}>Show more ({num(rows.length - max)} left)</button></div>}
    </>
  );
}

export function Export({ type }) {
  return <a className="btn" href={`${apiBase()}/api/transit/export/${type}?token=${getSession()?.accessToken}`}><Download />CSV</a>;
}

/** One form control described by { name, label, type, options, hint, wide, ...inputProps }. */
function Control({ f, value, set }) {
  const { name, label, type = 'text', options, hint, wide, ...rest } = f;
  if (type === 'check') return <label className="row small" style={{ gridColumn: wide ? '1 / -1' : undefined, fontWeight: 600, gap: 8, alignSelf: 'end', minHeight: 44 }}><input type="checkbox" checked={!!value} onChange={(e) => set(name, e.target.checked)} />{label}</label>;
  const input = { className: 'input', name, value: value ?? '', onChange: (e) => set(name, e.target.value), ...rest };
  return (
    <label className="field" style={{ gridColumn: wide ? '1 / -1' : undefined }}>{label}
      {options ? <select {...input}>{!rest.required && <option value="">None</option>}{rest.required && value == null && <option value="" disabled>Choose…</option>}{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        : type === 'textarea' ? <textarea {...input} /> : <input type={type} step={type === 'number' ? 'any' : undefined} {...input} />}
      {hint && <span className="faint" style={{ fontWeight: 450 }}>{hint}</span>}
    </label>
  );
}

/** Dialog with a form. Empty fields are left out; number fields and selects with `number` are converted. */
export function FormModal({ title, fields, initial = {}, submit, method = 'POST', path, done, onClose, saveLabel = 'Save', lines, wide, children, extra }) {
  const toast = useToast();
  const [v, setV] = useState(initial);
  const [rows, setRows] = useState([{ goodsId: '', qty: '' }]);
  const [busy, setBusy] = useState(false);
  const set = (k, x) => setV((o) => ({ ...o, [k]: x }));
  const send = async (e) => {
    e.preventDefault();
    const body = { ...extra };
    for (const f of fields) {
      const x = v[f.name];
      if (f.type === 'check') body[f.name] = !!x;
      else if (x !== undefined && x !== null && x !== '') body[f.name] = f.type === 'number' || f.number ? Number(x) : f.type === 'datetime-local' ? new Date(x).toISOString().replace('T', ' ').slice(0, 19) : x;
    }
    if (lines) body.lines = rows.filter((r) => r.goodsId && r.qty).map((r) => ({ goodsId: Number(r.goodsId), qty: Number(r.qty) }));
    setBusy(true);
    try {
      const r = submit ? await submit(body) : await api(`/transit${path}`, { method, body });
      if (r !== null) { if (done) toast(typeof done === 'function' ? done(r) : done); onClose(r); }
    } catch (err) { toast(err.message, 'err'); } finally { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={() => onClose()} wide={wide || lines}>
      <form onSubmit={send} className="stack">
        {children}
        <div className="grid g2">{fields.map((f) => <Control key={f.name} f={f} value={v[f.name]} set={set} />)}</div>
        {lines && <LineEditor rows={rows} setRows={setRows} />}
        <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={() => onClose()}>Cancel</button><button className="btn btn-primary" disabled={busy}>{saveLabel}</button></div>
      </form>
    </Modal>
  );
}

function LineEditor({ rows, setRows }) {
  const { options } = useTransit();
  const edit = (i, patch) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <fieldset className="lines">
      <legend>Products</legend>
      {rows.map((r, i) => (
        <div className="line-row" key={i}>
          <select className="input" aria-label={`Product ${i + 1}`} required value={r.goodsId} onChange={(e) => edit(i, { goodsId: e.target.value })}>
            <option value="" disabled>Choose a product…</option>{options.goods.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.sku})</option>)}
          </select>
          <input className="input" aria-label={`Quantity ${i + 1}`} type="number" min="1" required placeholder="Quantity" value={r.qty} onChange={(e) => edit(i, { qty: e.target.value })} />
          <button type="button" className="icon-btn" aria-label={`Remove line ${i + 1}`} disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 /></button>
        </div>
      ))}
      <button type="button" className="btn btn-sm" onClick={() => setRows([...rows, { goodsId: '', qty: '' }])}><Plus />Add product</button>
    </fieldset>
  );
}

/** Where a document stands, as a row of steps. */
export function Steps({ steps, now }) {
  const at = steps.indexOf(now);
  return <div className="rail-steps" style={{ padding: '4px 0 12px' }}>{steps.map((s, i) => <div key={s} className={`rail-step ${i < at || i === steps.length - 1 && i === at ? 'done' : i === at ? 'now' : ''}`}><i /><span>{stateLabel(s)}</span></div>)}</div>;
}

export function Facts({ items }) {
  return <dl className="facts">{items.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}
