import { useState } from 'react';
import { Plus, Printer, KeyRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import Shell from '../../components/Shell.jsx';
import { Loading, ErrorBox, Modal, useToast } from '../../components/ui.jsx';
import { api, num } from '../../lib/api.js';
import { useLive, useTransit } from '../context.jsx';
import { CLASSES, Find, FormModal, Head, matches, Table, Tabs } from '../kit.jsx';

const goodsFields = (isNew) => [
  ...(isNew ? [{ name: 'sku', label: 'SKU', required: true, pattern: '[A-Za-z0-9\\-]{3,24}', hint: 'Letters, digits and dashes, for example TEA-0201' }, { name: 'barcode', label: 'Barcode', inputMode: 'numeric', hint: 'Leave empty to print a new one' }] : []),
  { name: 'name', label: 'Name', required: true, wide: true },
  { name: 'category', label: 'Category', required: true }, { name: 'storageClass', label: 'Storage', required: true, options: Object.entries(CLASSES) },
  { name: 'kg', label: 'Weight of one unit (kg)', type: 'number', min: 0.01, required: true }, { name: 'cbm', label: 'Volume of one unit (m³)', type: 'number', min: 0.001, required: true },
  { name: 'reorderPoint', label: 'Reorder when stock falls to', type: 'number', min: 0 }, { name: 'reorderQty', label: 'Usual order quantity', type: 'number', min: 0 },
  { name: 'tracksExpiry', label: 'Has an expiry date', type: 'check' }, ...(isNew ? [] : [{ name: 'active', label: 'In use', type: 'check' }]),
];
const partnerFields = (isNew) => [
  ...(isNew ? [{ name: 'kind', label: 'Type', required: true, options: [['supplier', 'Supplier or sender'], ['customer', 'Customer or receiver'], ['carrier', 'Carrier']] }] : []),
  { name: 'name', label: 'Company name', required: true }, { name: 'contact', label: 'Contact person' }, { name: 'phone', label: 'Phone', type: 'tel' }, { name: 'email', label: 'Email', type: 'email' },
  { name: 'city', label: 'City', required: true }, { name: 'address', label: 'Address', wide: true }, ...(isNew ? [] : [{ name: 'active', label: 'Active', type: 'check' }]),
];

export default function Goods() {
  const [tab, setTab] = useState('goods');
  return (
    <Shell title="Goods & partners">
      <Head title="Goods register" actions={<Tabs value={tab} onChange={setTab} items={[['goods', 'Goods'], ['partners', 'Partners']]} />}>Every product and company must be registered here before it can appear on a receipt or delivery.</Head>
      {tab === 'goods' ? <GoodsList /> : <Partners />}
    </Shell>
  );
}

function GoodsList() {
  const { data, error, reload } = useLive('/transit/goods');
  const { can, reloadOptions } = useTransit();
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(null);
  const close = (r) => { setEdit(null); if (r) { reload(true); reloadOptions(true); } };
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Loading />;
  return (
    <section className="panel">
      <div className="panel-head"><Find value={q} onChange={setQ} placeholder="Search name, SKU or barcode" /><div className="row"><Link className="btn" to="/transit/labels?type=goods"><Printer />Labels</Link>{can('goods.write') && <button className="btn btn-primary" onClick={() => setEdit({})}><Plus />Register product</button>}</div></div>
      <Table rows={data.filter((g) => matches(g, q, ['name', 'sku', 'barcode', 'category']))} empty="No product matches." columns={[
        ['Product', (g) => <><b>{g.name}</b><div className="faint">{g.sku} · {g.barcode}</div></>], ['Category', (g) => g.category], ['Storage', (g) => CLASSES[g.storage_class]],
        ['Unit', (g) => `${g.kg} kg · ${g.cbm} m³`], ['Free', (g) => num(g.available), 'num'], ['Reserved', (g) => num(g.reserved), 'num'], ['In transit', (g) => num(g.in_transit), 'num'], ['On hand', (g) => <b>{num(g.on_hand)}</b>, 'num'],
        ['Reorder at', (g) => (g.reorder_point ? <span style={{ color: g.available <= g.reorder_point ? 'var(--stamp)' : undefined, fontWeight: g.available <= g.reorder_point ? 700 : 400 }}>{num(g.reorder_point)}</span> : '—'), 'num'],
        ['', (g) => can('goods.write') && <button className="btn btn-sm" onClick={() => setEdit(g)}>Edit</button>, 'num'],
      ]} />
      {edit && <FormModal title={edit.id ? edit.name : 'Register a product'} fields={goodsFields(!edit.id)} path={edit.id ? `/goods/${edit.id}` : '/goods'} method={edit.id ? 'PATCH' : 'POST'} done="Saved" onClose={close}
        initial={edit.id ? { name: edit.name, category: edit.category, storageClass: edit.storage_class, kg: edit.kg, cbm: edit.cbm, reorderPoint: edit.reorder_point, reorderQty: edit.reorder_qty, tracksExpiry: !!edit.tracks_expiry, active: !!edit.active } : { storageClass: 'ambient' }} />}
    </section>
  );
}

function Partners() {
  const { data, error, reload } = useLive('/transit/partners');
  const { can, reloadOptions } = useTransit();
  const toast = useToast();
  const [kind, setKind] = useState('supplier');
  const [edit, setEdit] = useState(null);
  const [hook, setHook] = useState(null);
  const close = (r) => { setEdit(null); if (r) { reload(true); reloadOptions(true); } };
  const showHook = (p) => api(`/transit/partners/${p.id}/webhook`).then((h) => setHook({ ...h, name: p.name })).catch((e) => toast(e.message, 'err'));
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Loading />;
  return (
    <section className="panel">
      <div className="panel-head"><Tabs value={kind} onChange={setKind} items={[['supplier', 'Suppliers'], ['customer', 'Customers'], ['carrier', 'Carriers']]} />{can('partners.write') && <button className="btn btn-primary" onClick={() => setEdit({})}><Plus />Add partner</button>}</div>
      <Table rows={data.filter((p) => p.kind === kind)} columns={[
        ['Company', (p) => <><b>{p.name}</b><div className="faint">{p.code}{p.active ? '' : ' · inactive'}</div></>], ['City', (p) => p.city], ['Contact', (p) => [p.contact, p.phone, p.email].filter(Boolean).join(' · ') || '—'],
        [{ supplier: 'Receipts', customer: 'Deliveries', carrier: 'Shipments' }[kind], (p) => num({ supplier: p.receipts, customer: p.deliveries, carrier: p.shipments }[kind]), 'num'],
        ['', (p) => <div className="row" style={{ justifyContent: 'flex-end' }}>{kind === 'carrier' && can('people.write') && <button className="btn btn-sm" onClick={() => showHook(p)}><KeyRound />Tracking link</button>}{can('partners.write') && <button className="btn btn-sm" onClick={() => setEdit(p)}>Edit</button>}</div>, 'num'],
      ]} />
      {edit && <FormModal title={edit.id ? edit.name : 'Add a partner'} fields={partnerFields(!edit.id)} path={edit.id ? `/partners/${edit.id}` : '/partners'} method={edit.id ? 'PATCH' : 'POST'} done="Saved" onClose={close} initial={edit.id ? { ...edit, active: !!edit.active } : { kind }} />}
      {hook && <Modal title={`Tracking link for ${hook.name}`} onClose={() => setHook(null)}><p>The carrier’s system posts tracking events to this address and signs each message with the secret (HMAC-SHA256 over time and body).</p><label className="field">Address<input className="input" readOnly value={location.origin + hook.url} /></label><br /><label className="field">Secret<input className="input" readOnly value={hook.secret} /></label></Modal>}
    </section>
  );
}
