import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Plus, Send, Upload, Pencil, Database, RefreshCw, MessageCircle } from 'lucide-react';
import Shell from '../components/Shell.jsx';
import { Status, Loading, ErrorBox, Empty, Modal, useToast, ProductImage } from '../components/ui.jsx';
import { useApi } from '../lib/useApi.js';
import { api, money, num, ago, when, apiBase, setApiBase, needsServerSetting } from '../lib/api.js';
import { getSocket } from '../lib/socket.js';
import { useSession, ROLE_LABEL } from '../lib/session.jsx';

export default function Admin() {
  const { user, meta } = useSession();
  const [tab, setTab] = useState('people');
  const tabs = [['people', 'People'], ['suppliers', 'Suppliers'], ['audit', 'Activity log'], ...(user.role === 'admin' ? [['system', 'System']] : [])];
  return (
    <Shell title={user.role === 'admin' ? 'Administration' : 'People & suppliers'}>
      <div className="page-head"><h1>{user.role === 'admin' ? 'Administration' : 'People & suppliers'}</h1>
        <div className="seg">{tabs.map(([k, l]) => <button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>)}</div>
      </div>
      {tab === 'people' && <People admin={user.role === 'admin'} meta={meta} />}
      {tab === 'suppliers' && <Suppliers admin={user.role === 'admin'} />}
      {tab === 'audit' && <Audit />}
      {tab === 'system' && <System />}
    </Shell>
  );
}

function People({ admin, meta }) {
  const [role, setRole] = useState('');
  const { data, error, loading, reload } = useApi(`/admin/users${role ? `?role=${role}` : ''}`, [role]);
  const [adding, setAdding] = useState(false);
  const toast = useToast();
  const patch = async (u, body, msg) => { try { await api(`/admin/users/${u.id}`, { method: 'PATCH', body }); toast(msg); reload(true); } catch (e) { toast(e.message, 'err'); } };
  return (
    <div className="stack">
      <div className="row between">
        <div className="chips">{['', 'buyer', 'seller', 'support', 'warehouse', 'driver', 'boss', 'admin'].map((r) => <button key={r} className="chip" aria-pressed={role === r} onClick={() => setRole(r)}>{r ? ROLE_LABEL[r] : 'Everyone'}</button>)}</div>
        {admin && <button className="btn btn-ink" onClick={() => setAdding(true)}><Plus /> Add staff account</button>}
      </div>
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Loading /> : (
        <div className="panel table-wrap">
          <table className="t">
            <thead><tr><th>Name</th><th>Role</th><th>Hub / company</th><th>Contact</th><th>Last sign-in</th><th>Status</th>{admin && <th />}</tr></thead>
            <tbody>{data?.map((u) => (
              <tr key={u.id}>
                <td><b>{u.name}</b><div className="faint">{u.public_id}</div></td>
                <td>{admin ? <select className="input" style={{ minHeight: 34, padding: '4px 8px' }} value={u.role} onChange={(e) => patch(u, { role: e.target.value }, 'Role updated')}>{Object.keys(ROLE_LABEL).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select> : ROLE_LABEL[u.role]}</td>
                <td>{u.province || u.company || u.country || '—'}</td>
                <td className="small">{u.email}<div className="faint">{u.phone}</div></td>
                <td className="faint">{u.last_login_at ? ago(u.last_login_at) : 'never'}</td>
                <td><Status s={u.status} /></td>
                {admin && <td><button className="btn btn-sm" onClick={() => patch(u, { status: u.status === 'active' ? 'suspended' : 'active' }, u.status === 'active' ? 'Account suspended' : 'Account re-activated')}>{u.status === 'active' ? 'Suspend' : 'Re-activate'}</button></td>}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {adding && <AddStaff meta={meta} onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); }} />}
    </div>
  );
}

function AddStaff({ meta, onClose, onDone }) {
  const [f, setF] = useState({ name: '', email: '', phone: '', password: '', role: 'support', provinceId: meta?.provinces[0]?.id });
  const [err, setErr] = useState('');
  const toast = useToast();
  return (
    <Modal title="Add a staff account" onClose={onClose}>
      <form className="stack" onSubmit={async (e) => { e.preventDefault(); try { await api('/admin/users', { method: 'POST', body: { ...f, provinceId: f.role === 'support' ? Number(f.provinceId) : undefined, phone: f.phone || undefined } }); toast('Account created'); onDone(); } catch (x) { setErr(x.message); } }}>
        <label className="field">Role<select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{['support', 'warehouse', 'driver', 'boss', 'admin'].map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></label>
        {f.role === 'support' && <label className="field">Province hub<select className="input" value={f.provinceId} onChange={(e) => setF({ ...f, provinceId: e.target.value })}>{meta?.provinces.map((p) => <option key={p.id} value={p.id}>{p.capital} · {p.name}</option>)}</select></label>}
        <label className="field">Full name<input className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <div className="grid g2">
          <label className="field">Email<input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
          <label className="field">Phone<input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></label>
        </div>
        <label className="field">Temporary password<input className="input" minLength={8} required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
        {err && <div className="err-box">{err}</div>}
        <button className="btn btn-primary">Create account</button>
      </form>
    </Modal>
  );
}

function Suppliers({ admin }) {
  const { data, error, loading, reload } = useApi('/companies');
  const toast = useToast();
  return (
    <div className="stack">
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Loading /> : (
        <div className="panel table-wrap">
          <table className="t">
            <thead><tr><th>Company</th><th>Type</th><th>Location</th><th className="num">Products</th><th className="num">Rating</th><th>Licence</th><th>Status</th>{admin && <th />}</tr></thead>
            <tbody>{data?.map((c) => (
              <tr key={c.id}>
                <td><Link to={`/supplier/${c.id}`}><b>{c.name}</b></Link><div className="faint">{c.name_zh}</div></td>
                <td>{c.kind}</td><td>{c.city}, {c.province}<div className="faint">inspected by {c.capital} team</div></td>
                <td className="num">{c.products}</td><td className="num">{c.rating}</td><td className="small">{c.license_no || '—'}</td>
                <td>{c.verified ? <Status s="passed">Verified</Status> : <Status s="placed">Not verified</Status>}</td>
                {admin && <td><button className="btn btn-sm" onClick={async () => { await api(`/admin/companies/${c.id}`, { method: 'PATCH', body: { verified: !c.verified } }); toast(c.verified ? 'Verification removed' : 'Supplier verified'); reload(true); }}>{c.verified ? 'Unverify' : 'Verify'}</button></td>}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Audit() {
  const { data, error, loading } = useApi('/admin/audit');
  return (
    <div className="stack">
      <ErrorBox error={error} />
      {loading ? <Loading /> : (
        <div className="panel table-wrap">
          <table className="t"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th></tr></thead>
            <tbody>{data?.map((a) => <tr key={a.id}><td className="faint">{when(a.created_at)}</td><td>{a.actor || 'system'}<div className="faint">{a.actor_role && ROLE_LABEL[a.actor_role]}</div></td><td><b>{a.action}</b></td><td className="small">{a.entity} #{a.entity_id} {a.detail && <span className="faint">{a.detail}</span>}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function System() {
  const { data, reload } = useApi('/admin/system');
  const toast = useToast();
  const { signOut } = useSession();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  if (!data) return <Loading />;
  return (
    <div className="grid g2">
      <section className="panel">
        <div className="panel-head"><h2><Database size={18} /> Database tables</h2><span className="faint">{data.migrations.length} migration(s) applied</span></div>
        <table className="t"><tbody>{data.tables.map((t) => <tr key={t.table}><td className="code">{t.table}</td><td className="num">{num(t.rows)}</td></tr>)}</tbody></table>
      </section>
      <section className="panel panel-pad stack">
        <h2>Settings in server/.env</h2>
        <table className="t small"><tbody>
          <tr><td>SMS codes</td><td><b>{data.config.sms}</b></td></tr>
          <tr><td>Email codes</td><td><b>{data.config.email}</b></td></tr>
          <tr><td>Payments</td><td><b>{data.config.payments}</b></td></tr>
          <tr><td>Dev sign-in</td><td><b>{data.config.devAuth ? 'on (turn off for production)' : 'off'}</b></td></tr>
          <tr><td>GPS simulator</td><td><b>{data.config.simulator.enabled ? `on · ${data.config.simulator.hoursPerSecond} h per second` : 'off'}</b></td></tr>
        </tbody></table>
        <h2 style={{ marginTop: 10 }}>Maintenance</h2>
        <button className="btn" disabled={busy} onClick={async () => { setBusy(true); try { const r = await api('/admin/maintenance/prune-tracking', { method: 'POST' }); toast(`Removed ${r.removed} old GPS points`); reload(true); } finally { setBusy(false); } }}>Thin out GPS history of finished trips</button>
        <button className="btn btn-danger" disabled={busy} onClick={async () => { if (!window.confirm('Delete everything and load fresh demo data?')) return; setBusy(true); try { await api('/admin/maintenance/reseed', { method: 'POST' }); toast('Demo data rebuilt'); await signOut(); nav('/login'); } catch (e) { toast(e.message, 'err'); setBusy(false); } }}><RefreshCw /> Reset demo data</button>
      </section>
    </div>
  );
}

/* ───────────────────────── Supplier (seller) workspace ───────────────────────── */

export function Seller() {
  const { user, meta } = useSession();
  const { data, error, loading, reload } = useApi('/seller/products');
  const [edit, setEdit] = useState(null);
  return (
    <Shell title="My products">
      <div className="page-head">
        <div><h1>{user.company?.name}</h1><p className="muted">{user.company?.verified ? 'Verified supplier' : 'Waiting for licence verification'} · buyers see these products in the market</p></div>
        <button className="btn btn-primary" onClick={() => setEdit({})}><Plus /> Add product</button>
      </div>
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Loading /> : data?.length === 0 ? <Empty title="No products yet" action={<button className="btn btn-primary" onClick={() => setEdit({})}>Add your first product</button>}>Add photos, wholesale price tiers and carton sizes.</Empty> : (
        <div className="panel table-wrap">
          <table className="t">
            <thead><tr><th /><th>Product</th><th className="num">From</th><th className="num">MOQ</th><th className="num">Stock</th><th className="num">Sold</th><th>Status</th><th /></tr></thead>
            <tbody>{data?.map((p) => (
              <tr key={p.id}>
                <td style={{ width: 60 }}><div style={{ width: 48, height: 48, borderRadius: 8, overflow: 'hidden' }}><ProductImage src={p.image_url} alt="" category={p.category} /></div></td>
                <td><b>{p.title}</b><div className="faint">{p.sku} · {p.category}</div></td>
                <td className="num">{money(p.price_from)}</td><td className="num">{num(p.moq)}</td><td className="num">{num(p.stock)}</td><td className="num">{num(p.sold)}</td>
                <td>{p.active ? <Status s="active">Listed</Status> : <Status s="cancelled">Hidden</Status>}</td>
                <td><button className="btn btn-sm" onClick={() => setEdit(p)}><Pencil /> Edit</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {edit && <ProductForm p={edit} meta={meta} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} />}
    </Shell>
  );
}

function ProductForm({ p, meta, onClose, onDone }) {
  const toast = useToast();
  const fileRef = useRef(null);
  const [tiers, setTiers] = useState([]);
  const [f, setF] = useState({
    title: p.title || '', description: p.description || '', categoryId: p.category_id || meta?.categories[0]?.id, imageUrl: p.image_url || '',
    unit: p.unit || 'pcs', moq: p.moq || 100, unitsPerCarton: p.units_per_carton || 10, cartonKg: p.carton_kg || 10, cartonCbm: p.carton_cbm || 0.05,
    leadDays: p.lead_days || 7, hsCode: p.hs_code || '', stock: p.stock || 0, active: p.active !== 0,
  });
  useEffect(() => {
    if (p.id) api(`/products/${p.id}`).then((d) => setTiers(d.tiers.map((t) => ({ minQty: t.min_qty, usd: t.unit_price_cents / 100 })))).catch(() => {});
    else setTiers([{ minQty: 100, usd: 10 }, { minQty: 500, usd: 9 }]);
  }, [p.id]);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const upload = async (file) => {
    const fd = new FormData(); fd.append('file', file);
    try { const r = await api('/uploads', { method: 'POST', form: fd }); set('imageUrl', r.url); } catch (e) { toast(e.message, 'err'); }
  };
  const save = async (e) => {
    e.preventDefault();
    const body = { ...f, categoryId: Number(f.categoryId), moq: Number(f.moq), unitsPerCarton: Number(f.unitsPerCarton), cartonKg: Number(f.cartonKg), cartonCbm: Number(f.cartonCbm), leadDays: Number(f.leadDays), stock: Number(f.stock), tiers: tiers.filter((t) => t.minQty && t.usd).map((t) => ({ minQty: Number(t.minQty), unitPriceCents: Math.round(Number(t.usd) * 100) })) };
    try {
      await api(p.id ? `/seller/products/${p.id}` : '/seller/products', { method: p.id ? 'PATCH' : 'POST', body });
      toast(p.id ? 'Product saved' : 'Product listed');
      onDone();
    } catch (x) { toast(x.message, 'err'); }
  };
  return (
    <Modal title={p.id ? 'Edit product' : 'Add a product'} wide onClose={onClose}>
      <form className="stack" onSubmit={save}>
        <div className="grid g2">
          <div className="stack">
            <div style={{ aspectRatio: '4/3', borderRadius: 10, overflow: 'hidden', border: '1px solid var(--line)' }}><ProductImage key={f.imageUrl} src={f.imageUrl} alt="" /></div>
            <button type="button" className="btn" onClick={() => fileRef.current?.click()}><Upload /> Upload a real photo</button>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => e.target.files[0] && upload(e.target.files[0])} />
          </div>
          <div className="stack">
            <label className="field">Title<input className="input" required value={f.title} onChange={(e) => set('title', e.target.value)} /></label>
            <label className="field">Category<select className="input" value={f.categoryId} onChange={(e) => set('categoryId', e.target.value)}>{meta?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            <label className="field">Description<textarea className="input" value={f.description} onChange={(e) => set('description', e.target.value)} /></label>
            <label className="row" style={{ gap: 8 }}><input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} /> Show in the market</label>
          </div>
        </div>
        <div className="grid g4">
          <label className="field">Unit<input className="input" value={f.unit} onChange={(e) => set('unit', e.target.value)} /></label>
          <label className="field">Minimum order<input className="input" type="number" value={f.moq} onChange={(e) => set('moq', e.target.value)} /></label>
          <label className="field">Units per carton<input className="input" type="number" value={f.unitsPerCarton} onChange={(e) => set('unitsPerCarton', e.target.value)} /></label>
          <label className="field">Stock<input className="input" type="number" value={f.stock} onChange={(e) => set('stock', e.target.value)} /></label>
          <label className="field">Carton kg<input className="input" type="number" step="0.1" value={f.cartonKg} onChange={(e) => set('cartonKg', e.target.value)} /></label>
          <label className="field">Carton m³<input className="input" type="number" step="0.001" value={f.cartonCbm} onChange={(e) => set('cartonCbm', e.target.value)} /></label>
          <label className="field">Production days<input className="input" type="number" value={f.leadDays} onChange={(e) => set('leadDays', e.target.value)} /></label>
          <label className="field">HS code<input className="input" value={f.hsCode} onChange={(e) => set('hsCode', e.target.value)} /></label>
        </div>
        <div className="panel panel-pad stack" style={{ gap: 8 }}>
          <div className="row between"><h3>Wholesale prices (USD)</h3><button type="button" className="btn btn-sm" onClick={() => setTiers((t) => [...t, { minQty: '', usd: '' }])}><Plus /> Add tier</button></div>
          {tiers.map((t, i) => (
            <div key={i} className="row" style={{ flexWrap: 'nowrap' }}>
              <input className="input" type="number" placeholder="From quantity" value={t.minQty} onChange={(e) => setTiers((x) => x.map((y, j) => (j === i ? { ...y, minQty: e.target.value } : y)))} aria-label="From quantity" />
              <input className="input" type="number" step="0.01" placeholder="Price each" value={t.usd} onChange={(e) => setTiers((x) => x.map((y, j) => (j === i ? { ...y, usd: e.target.value } : y)))} aria-label="Price each" />
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setTiers((x) => x.filter((_, j) => j !== i))}>Remove</button>
            </div>
          ))}
        </div>
        <button className="btn btn-primary btn-lg">{p.id ? 'Save product' : 'List product'}</button>
      </form>
    </Modal>
  );
}

/* ───────────────────────── Messages ───────────────────────── */

export function Messages() {
  const { id } = useParams();
  const { user } = useSession();
  const nav = useNavigate();
  const { data: threads, reload } = useApi('/threads');
  useEffect(() => {
    const s = getSocket();
    const on = () => reload(true);
    s?.on('thread:update', on);
    return () => s?.off('thread:update', on);
  }, []); // eslint-disable-line
  return (
    <Shell title="Messages">
      <div className="split" style={{ gridTemplateColumns: id ? undefined : '1fr' }}>
        <div className={`panel ${id ? 'hide-sm' : ''}`} style={{ order: id ? 0 : 0 }}>
          <div className="panel-head"><h2>Conversations</h2></div>
          {!threads ? <Loading /> : threads.length === 0 ? <Empty icon={MessageCircle} title="No conversations yet">Ask a supplier a question from any product page.</Empty> : threads.map((t) => (
            <button key={t.id} onClick={() => nav(`/messages/${t.id}`)} style={{ display: 'block', width: '100%', textAlign: 'left', border: 0, borderBottom: '1px solid var(--line-2)', background: String(t.id) === id ? 'var(--line-2)' : 'none', padding: '12px 18px', cursor: 'pointer' }}>
              <div className="row between"><b>{user.role === 'buyer' ? t.company : t.buyer}</b>{t.unread > 0 && <span className="badge b-wait plain">{t.unread}</span>}</div>
              <div className="faint">{t.order_code ? `Order ${t.order_code}` : t.subject}</div>
              <div className="small muted" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.last_message || 'No messages yet'}</div>
            </button>
          ))}
        </div>
        {id && <Thread id={id} />}
      </div>
    </Shell>
  );
}

function Thread({ id }) {
  const { user } = useSession();
  const { data: t, setData, error } = useApi(`/threads/${id}/messages`, [id]);
  const [body, setBody] = useState('');
  const end = useRef(null);
  useEffect(() => {
    const s = getSocket();
    s?.emit('watch:thread', id);
    const on = (m) => setData((cur) => (cur && !cur.messages.some((x) => x.id === m.id) ? { ...cur, messages: [...cur.messages, m] } : cur));
    s?.on('message', on);
    return () => s?.off('message', on);
  }, [id]); // eslint-disable-line
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [t?.messages.length]);
  const send = async (e) => {
    e.preventDefault();
    if (!body.trim()) return;
    const m = await api(`/threads/${id}/messages`, { method: 'POST', body: { body } });
    setBody('');
    setData((cur) => (cur.messages.some((x) => x.id === m.id) ? cur : { ...cur, messages: [...cur.messages, m] }));
  };
  if (error) return <ErrorBox error={error} />;
  if (!t) return <Loading />;
  return (
    <div className="panel" style={{ display: 'flex', flexDirection: 'column', height: 'min(70vh, 640px)' }}>
      <div className="panel-head"><div><h2>{user.role === 'buyer' ? t.company : t.buyer}</h2><div className="faint">{t.order_id ? <Link to={`/orders/${t.order_id}`}>Open the order</Link> : t.subject}</div></div><Link className="btn btn-sm show-sm" to="/messages">Back</Link></div>
      <div className="chat" style={{ flex: 1 }}>
        {t.messages.length === 0 && <p className="muted" style={{ textAlign: 'center' }}>Say hello. Suppliers usually reply within a working day, China time (UTC+8).</p>}
        {t.messages.map((m) => <div key={m.id} className={`bubble ${m.sender_id === user.id ? 'me' : ''}`}>{m.body}<small>{m.sender_id === user.id ? 'You' : m.sender} · {when(m.created_at)}</small></div>)}
        <div ref={end} />
      </div>
      <form onSubmit={send} className="row" style={{ padding: 12, borderTop: '1px solid var(--line-2)', flexWrap: 'nowrap' }}>
        <input className="input" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a message" aria-label="Message" />
        <button className="btn btn-ink" aria-label="Send"><Send /></button>
      </form>
    </div>
  );
}

/* ───────────────────────── Account ───────────────────────── */

export function Account() {
  const { user, signOut, meta } = useSession();
  const nav = useNavigate();
  const toast = useToast();
  const [name, setName] = useState(user.name);
  const [server, setServer] = useState(apiBase());
  return (
    <Shell title="Account">
      <div className="grid g2">
        <section className="panel panel-pad stack">
          <h2>Your account</h2>
          <div className="faint">Buy Easy ID <b className="code">{user.publicId}</b> · {ROLE_LABEL[user.role]}{user.province ? ` · ${user.province.capital} hub` : ''}{user.company ? ` · ${user.company.name}` : ''}</div>
          <label className="field">Name<input className="input" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <div className="small">{user.email && <div>Email: {user.email}</div>}{user.phone && <div>Phone: {user.phone}</div>}<div className="faint">Signed in with: {user.providers.join(', ') || 'password'}</div></div>
          <button className="btn" onClick={async () => { await api('/me', { method: 'PATCH', body: { name } }); toast('Saved'); }}>Save</button>
          <button className="btn btn-danger" onClick={async () => { await signOut(); nav('/'); }}>Sign out</button>
        </section>
        <section className="panel panel-pad stack">
          <h2>App connection</h2>
          <p className="muted" style={{ margin: 0 }}>The phone app talks to your Buy Easy server at this address.</p>
          <label className="field">Server address<input className="input" value={server} onChange={(e) => setServer(e.target.value)} placeholder="same as this website" /></label>
          <button className="btn" onClick={() => { setApiBase(server); toast('Server address saved. Sign in again if needed.'); }}>Save address</button>
          {!needsServerSetting() && <p className="faint" style={{ margin: 0 }}>On the website you can leave this empty.</p>}
          <div className="divider" />
          <div className="faint">Sign-in methods on this server: password, phone code ({meta?.auth.sms}), email code ({meta?.auth.email}), Google {meta?.auth.google ? '(live)' : '(dev stand-in)'}, Facebook {meta?.auth.facebook ? '(live)' : '(dev stand-in)'}.</div>
        </section>
      </div>
    </Shell>
  );
}
