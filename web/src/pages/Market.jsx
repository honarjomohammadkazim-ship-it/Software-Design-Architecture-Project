import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Search, BadgeCheck, MessageCircle, Factory, ShieldCheck, Minus, Plus, Truck, TrainFront, Plane, Ship, MapPin, Star } from 'lucide-react';
import Shell from '../components/Shell.jsx';
import { ProductImage, Loading, ErrorBox, Empty, useToast } from '../components/ui.jsx';
import { useApi } from '../lib/useApi.js';
import { api, money, num, fileUrl } from '../lib/api.js';
import { useSession } from '../lib/session.jsx';

const MODE_ICON = { truck: Truck, rail: TrainFront, air: Plane, sea: Ship };
const MODE_NAME = { truck: 'Truck', rail: 'Freight train', air: 'Air cargo', sea: 'Sea freight' };

export function ProductCard({ p }) {
  return (
    <Link to={`/product/${p.id}`} className="pcard">
      <div className="ph"><ProductImage src={p.image_url} alt={p.title} category={p.category} /></div>
      <div className="pb">
        <div className="pt">{p.title}</div>
        <div className="pp">{money(p.price_from)}{p.price_to !== p.price_from && <span className="faint" style={{ fontWeight: 500 }}> – {money(p.price_to)}</span>}</div>
        <div className="pm">Min. order {num(p.moq)} {p.unit} · {p.sold ? `${num(p.sold)} sold` : 'new'}</div>
        <div className="pm" style={{ marginTop: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
          {p.verified ? <BadgeCheck size={14} color="var(--teal)" /> : null}
          <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.company} · {p.company_city}</span>
        </div>
      </div>
    </Link>
  );
}

export default function Market() {
  const { meta } = useSession();
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState(sp.get('q') || '');
  const cat = sp.get('category') || '';
  const sort = sp.get('sort') || '';
  const qs = new URLSearchParams({ ...(sp.get('q') && { q: sp.get('q') }), ...(cat && { category: cat }), ...(sort && { sort }) }).toString();
  const { data, error, loading, reload } = useApi(`/products?${qs}`);
  const set = (k, v) => { const n = new URLSearchParams(sp); v ? n.set(k, v) : n.delete(k); setSp(n, { replace: true }); };

  return (
    <Shell title="Market">
      <div className="stack" style={{ gap: 14 }}>
        <form className="row" style={{ flexWrap: 'nowrap' }} onSubmit={(e) => { e.preventDefault(); set('q', q.trim()); }}>
          <div className="search" style={{ flex: 1 }}><Search /><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search solar panels, tiles, phones, suppliers…" aria-label="Search products" /></div>
          <select className="input hide-sm" style={{ width: 180, borderRadius: 999 }} value={sort} onChange={(e) => set('sort', e.target.value)} aria-label="Sort">
            <option value="">Best match</option><option value="popular">Most ordered</option><option value="price">Lowest price</option><option value="new">Newest</option>
          </select>
        </form>
        <div className="chips" role="toolbar" aria-label="Categories">
          <button className="chip" aria-pressed={!cat} onClick={() => set('category', '')}>All goods</button>
          {meta?.categories.map((c) => <button key={c.slug} className="chip" aria-pressed={cat === c.slug} onClick={() => set('category', c.slug)}>{c.name}</button>)}
        </div>
        <div className="note teal row" style={{ gap: 10 }}>
          <ShieldCheck size={18} color="var(--teal)" />
          <span>Every order is checked by our support team in the supplier&rsquo;s province before you pay. Your money stays in escrow until you confirm delivery.</span>
        </div>
        <ErrorBox error={error} retry={reload} />
        {loading && !data ? <Loading rows={4} /> : data?.length === 0 ? (
          <Empty icon={Search} title="Nothing matches that search">Try a broader word, or browse a category.</Empty>
        ) : (
          <div className="products">{data?.map((p) => <ProductCard key={p.id} p={p} />)}</div>
        )}
      </div>
    </Shell>
  );
}

export function Product() {
  const { id } = useParams();
  const { user } = useSession();
  const { data: p, error, loading, reload } = useApi(`/products/${id}`, [id]);
  const [qty, setQty] = useState(0);
  const nav = useNavigate();
  const toast = useToast();
  useEffect(() => { if (p) setQty(p.moq); }, [p]);
  const unit = useMemo(() => {
    if (!p) return 0;
    let price = p.tiers[0]?.unit_price_cents;
    for (const t of p.tiers) if (qty >= t.min_qty) price = t.unit_price_cents;
    return price;
  }, [p, qty]);
  const chat = async () => {
    try { const t = await api('/threads', { method: 'POST', body: { companyId: p.company_id, subject: p.title } }); nav(`/messages/${t.id}`); } catch (e) { toast(e.message, 'err'); }
  };

  return (
    <Shell title="Product">
      <ErrorBox error={error} retry={reload} />
      {loading || !p ? <Loading /> : (
        <div className="stack" style={{ gap: 28 }}>
          <div className="split">
            <div>
              <div className="panel" style={{ overflow: 'hidden', aspectRatio: '1/1', maxWidth: 420 }}><ProductImage src={p.image_url} alt={p.title} category={p.category} /></div>
              <PhotoCredit src={p.image_url} />
            </div>
            <div className="stack">
              <div>
                <Link to={`/market?category=${p.category_slug}`} className="faint">{p.category}</Link>
                <h1 style={{ marginTop: 6 }}>{p.title}</h1>
              </div>
              <div className="panel">
                <table className="t">
                  <thead><tr><th>Quantity</th><th className="num">Price per {p.unit}</th></tr></thead>
                  <tbody>
                    {p.tiers.map((t, i) => {
                      const next = p.tiers[i + 1];
                      const active = qty >= t.min_qty && (!next || qty < next.min_qty);
                      return (
                        <tr key={t.min_qty} style={active ? { background: 'var(--signal-soft)' } : undefined}>
                          <td>{num(t.min_qty)}{next ? ` – ${num(next.min_qty - 1)}` : '+'} {p.unit}</td>
                          <td className="num" style={{ fontWeight: 750 }}>{money(t.unit_price_cents)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="panel panel-pad stack" style={{ gap: 12 }}>
                <label className="field">Quantity ({p.unit}) · minimum {num(p.moq)}
                  <div className="row" style={{ flexWrap: 'nowrap' }}>
                    <button className="icon-btn" onClick={() => setQty((q) => Math.max(p.moq, q - p.moq))} aria-label="Less"><Minus /></button>
                    <input className="input" style={{ textAlign: 'center', fontWeight: 700, fontSize: 18 }} type="number" min={p.moq} value={qty} onChange={(e) => setQty(Math.max(0, Number(e.target.value)))} />
                    <button className="icon-btn" onClick={() => setQty((q) => q + p.moq)} aria-label="More"><Plus /></button>
                  </div>
                </label>
                <div className="row between"><span className="muted">Goods total</span><b style={{ fontSize: 22, fontStretch: '115%' }}>{money(unit * qty)}</b></div>
                <div className="faint">{Math.ceil(qty / p.units_per_carton)} export carton(s) · about {Math.round(Math.ceil(qty / p.units_per_carton) * p.carton_kg)} kg · ready in {p.lead_days} days · HS {p.hs_code}</div>
                {user.role === 'buyer' ? (
                  <div className="row">
                    <button className="btn btn-primary btn-lg" style={{ flex: 1 }} disabled={qty < p.moq} onClick={() => nav(`/checkout?product=${p.id}&qty=${qty}`)}>Order with inspection</button>
                    <button className="btn btn-lg" onClick={chat}><MessageCircle /> Ask supplier</button>
                  </div>
                ) : <p className="faint" style={{ margin: 0 }}>Sign in as a buyer to order.</p>}
                {qty < p.moq && <p className="small" style={{ color: 'var(--stamp)', margin: 0 }}>This supplier sells at least {num(p.moq)} {p.unit} per order.</p>}
              </div>
            </div>
          </div>

          <div className="grid g2">
            <div className="panel panel-pad stack" style={{ gap: 10 }}>
              <h2>About this product</h2>
              <p className="muted" style={{ margin: 0 }}>{p.description}</p>
              <div className="grid g2 small" style={{ gap: 8 }}>
                <div><span className="faint">Packing</span><br />{p.units_per_carton} {p.unit} per carton</div>
                <div><span className="faint">Carton</span><br />{p.carton_kg} kg · {p.carton_cbm} m³</div>
                <div><span className="faint">Production time</span><br />{p.lead_days} days</div>
                <div><span className="faint">SKU</span><br />{p.sku}</div>
              </div>
            </div>
            <Link to={`/supplier/${p.company_id}`} className="panel panel-pad stack" style={{ gap: 10, textDecoration: 'none' }}>
              <div className="row between"><h2>{p.companyInfo.name}</h2>{p.verified ? <span className="verified"><BadgeCheck /> Verified</span> : <span className="badge">Unverified</span>}</div>
              <div className="muted">{p.companyInfo.name_zh}</div>
              <div className="row small" style={{ gap: 16 }}>
                <span className="row" style={{ gap: 5 }}><MapPin size={15} /> {p.companyInfo.city}, {p.companyInfo.province}</span>
                <span className="row" style={{ gap: 5 }}><Factory size={15} /> {p.companyInfo.kind}, {p.companyInfo.years_active} years</span>
                <span className="row" style={{ gap: 5 }}><Star size={15} /> {p.companyInfo.rating}</span>
              </div>
              <p className="small muted" style={{ margin: 0 }}>Inspected by our {p.companyInfo.capital} team · {p.inspectionsPassed} passed inspection(s) on Buy Easy</p>
            </Link>
          </div>

          {p.related.length > 0 && (
            <div className="stack">
              <h2>More {p.category.toLowerCase()}</h2>
              <div className="products">{p.related.map((r) => <ProductCard key={r.id} p={r} />)}</div>
            </div>
          )}
        </div>
      )}
    </Shell>
  );
}

export function Supplier() {
  const { id } = useParams();
  const { data: c, error, loading } = useApi(`/companies/${id}`, [id]);
  return (
    <Shell title="Supplier">
      <ErrorBox error={error} />
      {loading || !c ? <Loading /> : (
        <div className="stack" style={{ gap: 24 }}>
          <div className="panel panel-pad">
            <div className="row between">
              <div><h1>{c.name}</h1><div className="muted">{c.name_zh} · {c.city}, {c.province}</div></div>
              {c.verified ? <div className="stamp teal">VERIFIED<small>licence {c.license_no}</small></div> : <span className="badge b-wait">Waiting for verification</span>}
            </div>
            <p className="muted">{c.description}</p>
            <div className="row" style={{ gap: 28 }}>
              <div><div className="h2">{c.stats.orders || 0}</div><div className="faint">orders on Buy Easy</div></div>
              <div><div className="h2">{c.stats.passed || 0}</div><div className="faint">inspections passed</div></div>
              <div><div className="h2">{c.stats.failed || 0}</div><div className="faint">inspections failed</div></div>
              <div><div className="h2">{c.rating}</div><div className="faint">buyer rating</div></div>
            </div>
          </div>
          <h2>Products</h2>
          <div className="products">{c.products.map((p) => <ProductCard key={p.id} p={p} />)}</div>
        </div>
      )}
    </Shell>
  );
}

export function Checkout() {
  const [sp] = useSearchParams();
  const { meta, user } = useSession();
  const nav = useNavigate();
  const toast = useToast();
  const { data: first } = useApi(`/products/${sp.get('product')}`);
  const { data: siblings } = useApi(first ? `/products?company=${first.company_id}` : null, [first?.company_id]);
  const [lines, setLines] = useState({});
  const [destId, setDestId] = useState(null);
  const [mode, setMode] = useState(null);
  const [notes, setNotes] = useState('');
  const [quote, setQuote] = useState(null);
  const [modes, setModes] = useState([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (first) setLines({ [first.id]: Number(sp.get('qty')) || first.moq }); }, [first]); // eslint-disable-line
  useEffect(() => {
    if (!meta || destId) return;
    const mine = meta.destinations.find((d) => d.country_code === user.country) || meta.destinations[0];
    setDestId(mine.id);
  }, [meta]); // eslint-disable-line
  const items = Object.entries(lines).filter(([, q]) => q > 0).map(([productId, quantity]) => ({ productId: Number(productId), quantity }));
  const kg = quote?.kg || 100;
  useEffect(() => {
    if (!destId) return;
    api(`/quote/modes?destinationId=${destId}&kg=${kg}`).then((m) => { setModes(m); if (!m.find((x) => x.mode === mode)) setMode(m[0]?.mode); }).catch(() => {});
  }, [destId, Math.round(kg / 50)]); // eslint-disable-line
  useEffect(() => {
    if (!items.length || !destId || !mode) return;
    const t = setTimeout(() => api('/quote', { method: 'POST', body: { items, destinationId: destId, mode } }).then((q) => { setQuote(q); setErr(''); }).catch((e) => setErr(e.message)), 250);
    return () => clearTimeout(t);
  }, [JSON.stringify(items), destId, mode]); // eslint-disable-line

  const place = async () => {
    setBusy(true);
    try {
      const o = await api('/orders', { method: 'POST', body: { items, destinationId: destId, mode, notes: notes || undefined } });
      toast(`Order ${o.code} placed. Our team will book the inspection.`);
      nav(`/orders/${o.id}`);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  if (!first || !meta) return <Shell title="Checkout"><Loading /></Shell>;
  return (
    <Shell title="Checkout">
      <div className="split">
        <div className="stack">
          <div className="panel">
            <div className="panel-head"><h2>Goods from {first.company}</h2></div>
            <div className="table-wrap">
              <table className="t">
                <tbody>
                  {(siblings || [first]).map((p) => (
                    <tr key={p.id}>
                      <td style={{ width: 56 }}><div style={{ width: 48, height: 48, borderRadius: 8, overflow: 'hidden' }}><ProductImage src={p.image_url} alt="" category={p.category} /></div></td>
                      <td><div style={{ fontWeight: 620 }}>{p.title}</div><div className="faint">min. {num(p.moq)} {p.unit} · from {money(p.price_from)}</div></td>
                      <td style={{ width: 140 }}>
                        <input className="input" type="number" min={0} step={p.moq} value={lines[p.id] || ''} placeholder="0" aria-label={`Quantity of ${p.title}`}
                          onChange={(e) => setLines((l) => ({ ...l, [p.id]: Math.max(0, Number(e.target.value)) }))} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="panel panel-pad stack">
            <h2>Where should it go?</h2>
            <label className="field">Destination city
              <select className="input" value={destId || ''} onChange={(e) => setDestId(Number(e.target.value))}>
                {meta.destinations.map((d) => <option key={d.id} value={d.id}>{d.city}, {d.country}</option>)}
              </select>
            </label>
            <div className="grid g2" role="radiogroup" aria-label="How to ship">
              {modes.map((m) => {
                const I = MODE_ICON[m.mode];
                return (
                  <button key={m.mode} role="radio" aria-checked={mode === m.mode} onClick={() => setMode(m.mode)} className="panel" style={{ textAlign: 'left', padding: 14, cursor: 'pointer', borderColor: mode === m.mode ? 'var(--ink)' : undefined, boxShadow: mode === m.mode ? '0 0 0 2px var(--ink)' : undefined }}>
                    <div className="row between"><span className="row" style={{ gap: 8, fontWeight: 700 }}><I size={18} /> {MODE_NAME[m.mode]}</span><b>{m.transitDays} days</b></div>
                    <div className="faint">{num(m.km)} km · about {money(m.freightCents)} freight for {Math.round(kg)} kg</div>
                  </button>
                );
              })}
            </div>
            <label className="field">Notes for the supplier and inspector (optional)<textarea className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Colours, labels in Dari, carton markings…" /></label>
          </div>
        </div>

        <div className="panel panel-pad stack" style={{ position: 'sticky', top: 80 }}>
          <h2>Order summary</h2>
          {quote ? (
            <>
              {quote.lines.map((l) => <div key={l.productId} className="row between small"><span>{l.title} × {num(l.quantity)}</span><span>{money(l.unitPriceCents * l.quantity)}</span></div>)}
              <div className="divider" />
              <div className="row between small"><span className="muted">Goods</span><span>{money(quote.goodsCents)}</span></div>
              <div className="row between small"><span className="muted">Inspection in {first.province}</span><span>{money(quote.inspectionFeeCents)}</span></div>
              <div className="row between small"><span className="muted">Freight · {quote.kg} kg · {quote.cbm} m³</span><span>{money(quote.freightCents)}</span></div>
              <div className="row between small"><span className="muted">Buy Easy service (3%)</span><span>{money(quote.serviceFeeCents)}</span></div>
              <div className="divider" />
              <div className="row between"><b>Total</b><b style={{ fontSize: 24, fontStretch: '115%' }}>{money(quote.totalCents)}</b></div>
              <p className="faint" style={{ margin: 0 }}>You pay nothing now. You pay after our {first.province} team has inspected the goods, and the money stays in escrow until you confirm delivery. Estimated {quote.transitDays} days in transit.</p>
            </>
          ) : <div className="skeleton" style={{ height: 160 }} />}
          {err && <div className="err-box">{err}</div>}
          <button className="btn btn-primary btn-lg btn-block" disabled={busy || !quote || !!err} onClick={place}>Place order</button>
        </div>
      </div>
    </Shell>
  );
}

const LICENCE = { 'by 2.0': 'CC BY 2.0', 'by-sa 2.0': 'CC BY-SA 2.0', 'pdm 1.0': 'Public domain', 'cc0 1.0': 'CC0' };
let creditsCache;
// Sample catalogue photos come from Openverse; show the author and licence they require.
function PhotoCredit({ src }) {
  const [c, setC] = useState(null);
  useEffect(() => {
    const m = src && src.match(/seed-images\/([A-Z]+-\d+)\./);
    if (!m) { setC(null); return; }
    creditsCache ??= fetch(fileUrl('/seed-images/credits.json')).then((r) => (r.ok ? r.json() : [])).catch(() => []);
    creditsCache.then((list) => setC(list.find((x) => x[0] === m[1]) || null));
  }, [src]);
  if (!c) return null;
  return (
    <p className="faint" style={{ marginTop: 8 }}>
      Sample photo: <a href={c[4]} target="_blank" rel="noreferrer">{c[1]}</a> by {c[2]}, {LICENCE[c[3]] || c[3]}
    </p>
  );
}
