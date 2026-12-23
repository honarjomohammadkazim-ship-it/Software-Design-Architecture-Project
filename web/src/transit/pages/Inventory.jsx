import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ShieldCheck, Printer } from 'lucide-react';
import Shell from '../../components/Shell.jsx';
import { ErrorBox, Kpi, Loading, useToast } from '../../components/ui.jsx';
import { api, num, when } from '../../lib/api.js';
import { useAction, useLive, useTransit } from '../context.jsx';
import { CLASSES, Export, Find, FormModal, Head, matches, REASONS, State, Table, Tabs } from '../kit.jsx';

export default function Inventory() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || (params.get('find') ? 'stock' : 'map');
  const toast = useToast();
  const { can } = useTransit();
  const reconcile = async () => {
    try {
      const r = await api('/transit/reconcile');
      const wrong = r.stockDifferences.length + r.reservationDifferences.length;
      toast(wrong ? `${wrong} balances differ from the ledger. Call a manager.` : `All ${num(r.checked)} balances match ${num(r.ledgerRows)} ledger entries.`, wrong ? 'err' : 'ok');
    } catch (e) { toast(e.message, 'err'); }
  };
  return (
    <Shell title="Inventory">
      <Head title="Inventory" actions={<>{can('stocktake.count') && <button className="btn" onClick={reconcile}><ShieldCheck />Check the books</button>}<Export type="stock" /></>}>Where every lot is, what is free, and how it got there.</Head>
      <div style={{ marginBottom: 16 }}><Tabs value={tab} onChange={(t) => setParams({ tab: t })} items={[['map', 'Shelf map'], ['stock', 'Stock'], ['quarantine', 'Quarantine'], ['ledger', 'History'], ['counts', 'Stocktakes']]} /></div>
      {tab === 'map' ? <ShelfMap /> : tab === 'ledger' ? <Ledger /> : tab === 'counts' ? <Counts /> : <Stock quarantine={tab === 'quarantine'} find={params.get('find') || ''} />}
    </Shell>
  );
}

function ShelfMap() {
  const { data, error, reload } = useLive('/transit/map');
  const [sel, setSel] = useState(null);
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Loading />;
  const chosen = data.shelves.find((s) => s.code === sel);
  return (
    <div className="split">
      <div className="stack">
        {data.zones.map((z) => {
          const shelves = data.shelves.filter((s) => s.kind === 'storage' && s.zone === z.zone);
          const bays = Math.max(...shelves.map((s) => s.bay)); const levels = Math.max(...shelves.map((s) => s.level));
          const pct = Math.round((100 * z.used) / z.capacity);
          return (
            <section className="panel panel-pad" key={z.zone}>
              <div className="row between" style={{ marginBottom: 10 }}><h2>Zone {z.zone} <span className="faint">{CLASSES[z.storage_class]}</span></h2><span className="small muted">{num(z.used)} of {num(z.capacity)} units, {pct}% full <Link className="btn btn-sm btn-ghost" to={`/transit/labels?type=shelves&zone=${z.zone}`} aria-label={`Print shelf labels of zone ${z.zone}`}><Printer /></Link></span></div>
              <div className="rack" style={{ gridTemplateColumns: `repeat(${bays}, minmax(0, 1fr))` }}>
                {Array.from({ length: levels }, (_, i) => levels - i).flatMap((level) => shelves.filter((s) => s.level === level).map((s) => (
                  <button key={s.id} className={`cell ${s.code === sel ? 'on' : ''}`} onClick={() => setSel(s.code)} aria-label={`${s.code}: ${s.used} of ${s.capacity} units${s.goods ? `, ${s.goods}` : ''}`} title={`${s.code} · ${s.used}/${s.capacity}`}>
                    <b style={{ height: `${Math.min(100, (100 * s.used) / s.capacity)}%` }} /><em>{s.bay}-{s.level}</em>
                  </button>
                )))}
              </div>
            </section>
          );
        })}
      </div>
      <div style={{ position: 'sticky', top: 84 }}>
        <section className="panel"><div className="panel-head"><h2>{chosen ? `Shelf ${chosen.code}` : 'Choose a shelf'}</h2>{chosen && <span className="faint">{chosen.used} of {chosen.capacity}</span>}</div>
          {chosen ? <ShelfStock id={chosen.id} /> : <p className="muted panel-pad" style={{ margin: 0 }}>The filled part of a shelf shows how full it is. The top row is the highest level.</p>}
        </section>
        <section className="panel" style={{ marginTop: 16 }}><div className="panel-head"><h2>Floor areas</h2></div><Table rows={data.shelves.filter((s) => s.kind !== 'storage')} columns={[['Area', (s) => <button className="link code" onClick={() => setSel(s.code)}>{s.code}</button>], ['Use', (s) => ({ receiving: 'Receiving dock', quarantine: 'Quarantine', packing: 'Packing' })[s.kind]], ['Units', (s) => num(s.used), 'num']]} /></section>
      </div>
    </div>
  );
}
function ShelfStock({ id }) {
  const { data } = useLive(`/transit/stock?locationId=${id}`);
  if (!data) return <div className="panel-pad"><Loading rows={1} /></div>;
  return <Table rows={data.rows} rowKey={(r) => r.lot_id} empty="This shelf is empty." columns={[['Product', (r) => <><b>{r.name}</b><div className="faint">Lot {r.lot_no}{r.expires_on && ` · expires ${r.expires_on}`}</div></>], ['Units', (r) => num(r.qty), 'num'], ['Reserved', (r) => num(r.reserved), 'num']]} />;
}

function Stock({ quarantine, find }) {
  const { data, error, reload } = useLive('/transit/stock');
  const { can, options } = useTransit();
  const [q, setQ] = useState(find);
  const [dialog, setDialog] = useState(null);
  const close = (r) => { setDialog(null); if (r) reload(true); };
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Loading />;
  const byBarcode = options.goods.find((g) => g.barcode === q)?.sku;
  const rows = data.rows.filter((r) => (r.kind === 'quarantine') === !!quarantine && matches(r, byBarcode || q, ['name', 'sku', 'lot_no', 'location']));
  const cls = (id) => options.goods.find((g) => g.id === id)?.storage_class;
  const shelves = (r) => options.shelves.filter((s) => s.storage_class === cls(r.goods_id) && s.id !== r.location_id).map((s) => [s.id, s.code]);
  const base = (r) => ({ lotId: r.lot_id });
  return (
    <section className="panel">
      <div className="panel-head"><Find value={q} onChange={setQ} placeholder="Search product, lot or shelf" /><span className="faint">{num(rows.reduce((n, r) => n + r.qty, 0))} units in {rows.length} places</span></div>
      <Table rows={rows} rowKey={(r) => `${r.lot_id}-${r.location_id}`} empty={quarantine ? 'Quarantine is empty.' : 'No stock matches.'} columns={[
        ['Shelf', (r) => <span className="shelf">{r.location}</span>], ['Product', (r) => <><b>{r.name}</b><div className="faint">{r.sku}</div></>], ['Lot', (r) => r.lot_no], ['Expires', (r) => r.expires_on || '—'],
        ['Units', (r) => <b>{num(r.qty)}</b>, 'num'], ['Reserved', (r) => num(r.reserved), 'num'],
        ['', (r) => <div className="row" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
          {r.kind === 'storage' && can('stock.move') && <button className="btn btn-sm" onClick={() => setDialog(['move', r])}>Move</button>}
          {r.kind === 'storage' && can('stock.adjust') && <button className="btn btn-sm" onClick={() => setDialog(['adjust', r])}>Adjust</button>}
          {r.kind === 'quarantine' && can('stock.adjust') && <button className="btn btn-sm" onClick={() => setDialog(['decide', r])}>Decide</button>}
        </div>, 'num'],
      ]} />
      {dialog?.[0] === 'move' && <FormModal title={`Move ${dialog[1].name}`} path="/stock/transfer" extra={{ ...base(dialog[1]), fromId: dialog[1].location_id }} saveLabel="Move" done="Stock moved" onClose={close} fields={[{ name: 'qty', label: `Units (${dialog[1].qty - dialog[1].reserved} free)`, type: 'number', min: 1, max: dialog[1].qty - dialog[1].reserved, required: true }, { name: 'toId', label: 'To shelf', required: true, number: true, options: shelves(dialog[1]) }, { name: 'note', label: 'Reason', wide: true }]} />}
      {dialog?.[0] === 'adjust' && <FormModal title={`Adjust ${dialog[1].name}`} path="/stock/adjust" extra={{ ...base(dialog[1]), locationId: dialog[1].location_id }} saveLabel="Adjust" done="Adjustment recorded" onClose={close} fields={[{ name: 'delta', label: 'Change', type: 'number', step: 1, required: true, hint: 'Minus for missing units, plus for found units' }, { name: 'note', label: 'Reason', required: true }]} />}
      {dialog?.[0] === 'decide' && <FormModal title={`Quarantine: ${dialog[1].name}`} path="/stock/quarantine" extra={{ ...base(dialog[1]), locationId: dialog[1].location_id }} initial={{ qty: dialog[1].qty, decision: 'scrap' }} saveLabel="Confirm" done="Decision recorded" onClose={close} fields={[{ name: 'decision', label: 'Decision', required: true, options: [['release', 'Release to a shelf'], ['scrap', 'Scrap']] }, { name: 'qty', label: 'Units', type: 'number', min: 1, max: dialog[1].qty, required: true }, { name: 'toId', label: 'Shelf, when released', number: true, options: shelves(dialog[1]) }, { name: 'note', label: 'Reason', required: true }]} />}
    </section>
  );
}

function Ledger() {
  const [reason, setReason] = useState('');
  const { data, error, reload } = useLive(`/transit/ledger${reason ? `?reason=${reason}` : ''}`);
  const [q, setQ] = useState('');
  return (
    <section className="panel">
      <div className="panel-head"><div className="row"><Find value={q} onChange={setQ} placeholder="Search product, lot, shelf or document" /><select className="input" style={{ width: 190 }} value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Type of movement"><option value="">All movements</option>{Object.entries(REASONS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div><Export type="ledger" /></div>
      {error ? <ErrorBox error={error} retry={reload} /> : !data ? <Loading /> : <Table rows={data.filter((r) => matches(r, q, ['name', 'sku', 'lot_no', 'location', 'ref', 'actor']))} empty="No movement matches." columns={[
        ['When', (r) => when(r.created_at)], ['Movement', (r) => REASONS[r.reason]], ['Change', (r) => <b style={{ color: r.delta > 0 ? 'var(--ok)' : 'var(--stamp)' }}>{r.delta > 0 ? '+' : '−'}{num(Math.abs(r.delta))}</b>, 'num'], ['Product', (r) => <>{r.name}<div className="faint">Lot {r.lot_no}</div></>], ['Shelf', (r) => <span className="shelf">{r.location}</span>], ['Document', (r) => r.ref || '—'], ['By', (r) => <>{r.actor}{r.note && <div className="faint">{r.note}</div>}</>],
      ]} />}
    </section>
  );
}

function Counts() {
  const { data, error, reload } = useLive('/transit/stocktakes');
  const { can, options } = useTransit();
  const [adding, setAdding] = useState(false);
  const zones = useMemo(() => [...new Set(options.shelves.map((s) => s.code[0]))], [options]);
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Loading />;
  return (
    <section className="panel">
      <div className="panel-head"><h2>Stocktakes</h2>{can('stocktake.count') && <button className="btn btn-primary" onClick={() => setAdding(true)}>Count a zone</button>}</div>
      <Table rows={data} to={(s) => `/transit/stocktakes/${s.id}`} columns={[['Count', (s) => s.code], ['Zone', (s) => s.zone], ['Started', (s) => when(s.created_at)], ['By', (s) => s.created_by_name], ['Lines counted', (s) => `${s.counted} of ${s.lines}`, 'num'], ['Differences', (s) => (s.status === 'counting' ? '—' : num(s.differences)), 'num'], ['Status', (s) => <State s={s.status} />]]} />
      {adding && <FormModal title="Count a zone" path="/stocktakes" saveLabel="Start count" done={(s) => `${s.code} started`} onClose={(r) => { setAdding(false); if (r) reload(true); }} fields={[{ name: 'zone', label: 'Zone', required: true, options: zones.map((z) => [z, `Zone ${z}`]) }]} />}
    </section>
  );
}

export function Stocktake() {
  const { id } = useParams();
  const { data: s, error, reload, setData } = useLive(`/transit/stocktakes/${id}`);
  const { can } = useTransit();
  const [act, busy] = useAction((r) => r?.code && setData(r));
  if (error) return <Shell title="Stocktake"><ErrorBox error={error} retry={reload} /></Shell>;
  if (!s) return <Shell title="Stocktake"><Loading /></Shell>;
  const counted = s.lines.filter((l) => l.counted_qty != null); const wrong = counted.filter((l) => l.counted_qty !== l.system_qty);
  const save = (l) => (e) => { e.preventDefault(); act(`/stocktakes/${id}/lines/${l.id}`, { countedQty: Number(new FormData(e.currentTarget).get('n')) }); };
  return (
    <Shell title="Stocktake">
      <Head title={`${s.code}, zone ${s.zone}`} actions={s.status === 'review' && can('stocktake.approve') && <button className="btn btn-primary" disabled={busy} onClick={() => act(`/stocktakes/${id}/approve`, {}, 'Count approved and booked')}>Approve and correct stock</button>}>Count what is on the shelf. The number in the system stays hidden until you save, so it can’t influence the count.</Head>
      <div className="grid g3" style={{ marginBottom: 18 }}><Kpi label="Lines counted" value={`${counted.length} of ${s.lines.length}`} /><Kpi label="Lines that differ" value={s.status === 'counting' ? '—' : wrong.length} /><Kpi label="Accuracy" value={counted.length ? `${((100 * (counted.length - wrong.length)) / counted.length).toFixed(1)}%` : '—'} sub={s.approved_by_name && `Approved by ${s.approved_by_name}, ${when(s.posted_at)}`} /></div>
      <section className="panel"><Table rows={s.lines} columns={[
        ['Shelf', (l) => <span className="shelf">{l.location}</span>], ['Product', (l) => <><b>{l.name}</b><div className="faint">Lot {l.lot_no}</div></>],
        ['Counted', (l) => (s.status === 'counting' && can('stocktake.count') ? <form onSubmit={save(l)} className="row" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}><input className="input" style={{ width: 90 }} name="n" type="number" min="0" required defaultValue={l.counted_qty ?? ''} aria-label={`Counted units of ${l.name} at ${l.location}`} /><button className="btn btn-sm">Save</button></form> : num(l.counted_qty)), 'num'],
        ['In the system', (l) => (l.system_qty == null ? 'hidden' : num(l.system_qty)), 'num'], ['Difference', (l) => (l.counted_qty == null ? '—' : l.counted_qty === l.system_qty ? '0' : <b style={{ color: 'var(--stamp)' }}>{l.counted_qty > l.system_qty ? '+' : '−'}{Math.abs(l.counted_qty - l.system_qty)}</b>), 'num'], ['By', (l) => l.counted_by_name || '—'],
      ]} limit={200} /></section>
    </Shell>
  );
}
