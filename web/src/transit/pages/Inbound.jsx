import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Plus, Truck, ArrowRight } from 'lucide-react';
import Shell from '../../components/Shell.jsx';
import { ErrorBox, Loading } from '../../components/ui.jsx';
import { num, when } from '../../lib/api.js';
import { useAction, useLive, useTransit } from '../context.jsx';
import { Export, Facts, Find, FormModal, Head, matches, State, Steps, Table, Tabs } from '../kit.jsx';

export default function Inbound() {
  const { data, error, reload } = useLive('/transit/receipts');
  const { can, options } = useTransit();
  const nav = useNavigate();
  const [tab, setTab] = useState('open');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const isOpen = (r) => !['completed', 'cancelled'].includes(r.status);
  const rows = (data || []).filter((r) => (tab === 'all' || isOpen(r) === (tab === 'open')) && matches(r, q, ['code', 'partner', 'origin_city', 'final_city', 'vehicle_ref', 'po_code']));
  return (
    <Shell title="Inbound">
      <Head title="Inbound goods" actions={<><Export type="receipts" />{can('receipts.write') && <button className="btn btn-primary" onClick={() => setAdding(true)}><Plus />Register incoming goods</button>}</>}>Announce a truck, check what arrives, and give it a shelf.</Head>
      <section className="panel">
        <div className="panel-head"><Tabs value={tab} onChange={setTab} items={[['open', 'Open', data?.filter(isOpen).length], ['done', 'Finished']]} /><Find value={q} onChange={setQ} placeholder="Search receipt, sender or plate" /></div>
        {error ? <ErrorBox error={error} retry={reload} /> : !data ? <Loading /> : <Table rows={rows} to={(r) => `/transit/inbound/${r.id}`} empty={tab === 'open' ? 'No trucks are expected or waiting.' : 'No receipt matches.'} columns={[
          ['Receipt', (r) => r.code], ['From', (r) => <>{r.partner}<div className="faint">{r.origin_city}{r.final_city && <> <ArrowRight size={11} style={{ display: 'inline' }} /> {r.final_city}</>}</div></>],
          ['Type', (r) => (r.final_city ? 'Passing through' : r.po_code ? `Purchase ${r.po_code}` : 'For stock')], ['Truck', (r) => r.vehicle_ref || '—'],
          ['Units', (r) => (r.received_units ? `${num(r.received_units)} of ${num(r.expected_units)}` : num(r.expected_units)), 'num'], [tab === 'open' ? 'Expected' : 'Finished', (r) => when(r.completed_at || r.arrived_at || r.expected_at)], ['Status', (r) => <State s={r.status} />],
        ]} />}
      </section>
      {adding && <FormModal title="Register incoming goods" lines path="/receipts" saveLabel="Register" done={(r) => `${r.code} registered`} onClose={(r) => { setAdding(false); if (r) nav(`/transit/inbound/${r.id}`); }} fields={[
        { name: 'partnerId', label: 'Sender', required: true, number: true, options: options.partners.filter((p) => p.kind === 'supplier').map((p) => [p.id, `${p.name}, ${p.city}`]) },
        { name: 'finalCity', label: 'Final city', options: options.cities.map((c) => [c, c]), hint: 'Only for goods that pass through to someone else' },
        { name: 'vehicleRef', label: 'Truck plate' }, { name: 'driverName', label: 'Driver' }, { name: 'expectedAt', label: 'Expected arrival', type: 'datetime-local' }, { name: 'notes', label: 'Notes' },
      ]} />}
    </Shell>
  );
}

export function Receipt() {
  const { id } = useParams();
  const { data: r, error, reload, setData } = useLive(`/transit/receipts/${id}`);
  const { can, options } = useTransit();
  const [act, busy] = useAction((x) => x?.code && setData(x));
  const [check, setCheck] = useState(null);
  const [dialog, setDialog] = useState(null);
  if (error) return <Shell title="Receipt"><ErrorBox error={error} retry={reload} /></Shell>;
  if (!r) return <Shell title="Receipt"><Loading /></Shell>;
  const may = can('receipts.write');
  const openTasks = r.tasks.filter((t) => t.status === 'open');
  return (
    <Shell title="Receipt">
      <Head title={r.code} actions={<>
        {may && r.status === 'expected' && <><button className="btn btn-danger" disabled={busy} onClick={() => act(`/receipts/${id}/cancel`, {}, 'Receipt cancelled')}>Cancel</button><button className="btn btn-primary" onClick={() => setDialog('arrive')}><Truck />Truck has arrived</button></>}
        {openTasks.length > 0 && can('stock.move') && <Link className="btn btn-primary" to="/transit/floor">Put away on the floor</Link>}
        {r.final_city && r.status === 'completed' && !r.onward && can('outbound.write') && <button className="btn btn-primary" onClick={() => setDialog('onward')}>Plan delivery to {r.final_city}</button>}
        {r.onward && <Link className="btn" to={`/transit/outbound/${r.onward.id}`}>Onward delivery {r.onward.code}</Link>}
      </>}>{r.partner}, {r.origin_city}{r.final_city ? ` to ${r.final_city}` : ''}</Head>
      <Steps steps={['expected', 'arrived', 'inspecting', 'putaway', 'completed']} now={r.status} />
      <div className="split">
        <section className="panel"><div className="panel-head"><h2>Goods</h2><State s={r.status} /></div>
          <Table rows={r.lines} columns={[
            ['Product', (l) => <><b>{l.name}</b><div className="faint">{l.sku}{l.lot_no && ` · lot ${l.lot_no}`}{l.expires_on && ` · expires ${l.expires_on}`}</div></>], ['Expected', (l) => num(l.expected_qty), 'num'], ['Arrived', (l) => (l.qc_status === 'pending' ? '—' : num(l.received_qty)), 'num'],
            ['Rejected', (l) => (l.rejected_qty ? <b style={{ color: 'var(--stamp)' }}>{l.rejected_qty}</b> : '—'), 'num'], ['Check', (l) => <><State s={l.qc_status} />{l.qc_note && <div className="faint">{l.qc_note}</div>}</>],
            ['', (l) => l.qc_status === 'pending' && ['arrived', 'inspecting'].includes(r.status) && may && <button className="btn btn-sm btn-primary" onClick={() => setCheck(l)}>Check in</button>, 'num'],
          ]} />
        </section>
        <section className="panel panel-pad"><h2 style={{ marginBottom: 12 }}>Details</h2><Facts items={[['Truck', r.vehicle_ref], ['Driver', r.driver_name], ['Purchase order', r.po_code], ['Expected', when(r.expected_at)], ['Arrived', when(r.arrived_at)], ['Finished', when(r.completed_at)], ['Registered by', r.created_by_name], ['Notes', r.notes]]} /></section>
      </div>
      {r.tasks.length > 0 && <section className="panel" style={{ marginTop: 20 }}><div className="panel-head"><h2>Shelves</h2><span className="faint">{r.tasks.length - openTasks.length} of {r.tasks.length} done</span></div>
        <Table rows={r.tasks} columns={[['Shelf', (t) => <span className="shelf">{t.to_code}</span>], ['Product', (t) => t.name], ['Lot', (t) => t.lot_no], ['Units', (t) => num(t.qty), 'num'], ['Status', (t) => <State s={t.status} />], ['By', (t) => (t.done_by_name ? `${t.done_by_name}, ${when(t.done_at)}` : '—')]]} />
      </section>}
      {check && <FormModal title={`Check in: ${check.name}`} path={`/receipts/${id}/lines/${check.id}/check`} saveLabel="Save check" done="Checked. Shelves are assigned." initial={{ receivedQty: check.expected_qty, rejectedQty: 0 }} onClose={(x) => { setCheck(null); if (x) setData(x); }} fields={[
        { name: 'receivedQty', label: `Units that arrived (${num(check.expected_qty)} expected)`, type: 'number', min: 0, max: check.expected_qty, required: true }, { name: 'rejectedQty', label: 'Damaged or wrong', type: 'number', min: 0, required: true },
        { name: 'lotNo', label: 'Lot number', hint: 'Leave empty to create one' }, ...(check.tracks_expiry ? [{ name: 'expiresOn', label: 'Expires on', type: 'date', required: true }] : []), { name: 'note', label: 'What is wrong with rejected goods', wide: true },
      ]} />}
      {dialog === 'arrive' && <FormModal title="Truck has arrived" path={`/receipts/${id}/arrive`} saveLabel="Confirm arrival" done="Arrival recorded" initial={{ vehicleRef: r.vehicle_ref, driverName: r.driver_name }} onClose={(x) => { setDialog(null); if (x) setData(x); }} fields={[{ name: 'vehicleRef', label: 'Truck plate' }, { name: 'driverName', label: 'Driver' }]} />}
      {dialog === 'onward' && <FormModal title={`Plan delivery to ${r.final_city}`} path={`/receipts/${id}/onward`} saveLabel="Plan delivery" done={(o) => `${o.code} planned`} onClose={() => { setDialog(null); reload(true); }} fields={[{ name: 'customerId', label: 'Receiver', required: true, number: true, options: options.partners.filter((p) => p.kind === 'customer').map((p) => [p.id, `${p.name}, ${p.city}`]) }, { name: 'dueOn', label: 'Must leave by', type: 'date', required: true, min: options.today }]} />}
    </Shell>
  );
}
