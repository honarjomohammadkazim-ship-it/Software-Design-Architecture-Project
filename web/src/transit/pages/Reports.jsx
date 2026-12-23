import { useState } from 'react';
import { Printer } from 'lucide-react';
import Shell from '../../components/Shell.jsx';
import { BarList } from '../../components/Charts.jsx';
import { ErrorBox, Kpi, Loading } from '../../components/ui.jsx';
import { num } from '../../lib/api.js';
import { useLive, useTransit } from '../context.jsx';
import { Export, Head, JOBS, Table, Tabs } from '../kit.jsx';
import { Delta, FlowChart } from '../charts.jsx';

const FIGURES = [
  ['inboundUnits', 'Units received'], ['outboundUnits', 'Units dispatched'], ['ordersShipped', 'Deliveries shipped'], ['shipmentsDelivered', 'Shipments delivered'],
  ['dockToStockHours', 'Truck to shelf', ' h', 'down'], ['orderCycleHours', 'Order to dispatch', ' h', 'down'], ['onTimePercent', 'Dispatched on time', '%', 'up'], ['countAccuracy', 'Count accuracy', '%', 'up'],
  ['rejectRate', 'Rejected on arrival', '%', 'down'], ['scrappedUnits', 'Units scrapped', '', 'down'],
];

export default function Reports() {
  const { options } = useTransit();
  const [kind, setKind] = useState('monthly');
  const [date, setDate] = useState('');
  const { data: r, error, reload } = useLive(`/transit/reports/${kind}${date ? `?date=${date}` : ''}`);
  const span = r && (kind === 'daily' ? r.from : `${r.from} to ${r.to}`);
  return (
    <Shell title="Reports">
      <Head title={kind === 'daily' ? 'Daily report' : 'Monthly report'} actions={<><Tabs value={kind} onChange={setKind} items={[['daily', 'Day'], ['monthly', 'Month']]} /><input className="input" style={{ width: 170 }} type="date" aria-label="Date of the report" value={date || options.today || ''} max={options.today} onChange={(e) => setDate(e.target.value)} /><button className="btn" onClick={() => window.print()}><Printer />Print</button><Export type="ledger" /></>}>Jinan Transit Hub, {span || '…'}. Each figure is compared with the {kind === 'daily' ? 'day' : 'month'} before.</Head>
      {error ? <ErrorBox error={error} retry={reload} /> : !r ? <Loading rows={5} /> : <>
        <div className="grid kpis" style={{ marginBottom: 18 }}>{FIGURES.map(([k, label, unit = '', good]) => <Kpi key={k} label={label} value={r.figures[k] == null ? '—' : `${num(r.figures[k])}${unit}`}><Delta now={r.figures[k]} before={r.previous[k]} unit={unit} good={good} /></Kpi>)}</div>
        <section className="panel" style={{ marginBottom: 20 }}><div className="panel-head"><h2>Goods in and out{kind === 'daily' ? ', two weeks up to this day' : ''}</h2></div><div className="panel-pad"><FlowChart data={r.series} /></div></section>
        <div className="grid g2">
          <section className="panel"><div className="panel-head"><h2>Units by destination</h2></div><div className="panel-pad">{r.destinations.length ? <BarList rows={r.destinations} value="units" label="city" format={num} sub={(x) => `${x.shipments} shipments`} /> : <p className="muted" style={{ margin: 0 }}>No trucks left in this period.</p>}</div></section>
          <section className="panel"><div className="panel-head"><h2>Work by employee</h2></div><Table rows={r.staff} rowKey={(x) => x.name} empty="No stock movements in this period." columns={[['Name', (x) => <b>{x.name}</b>], ['Job', (x) => JOBS[x.job] || '—'], ['Movements', (x) => num(x.movements), 'num'], ['Units handled', (x) => num(x.units), 'num']]} /></section>
          <section className="panel" style={{ gridColumn: '1 / -1' }}><div className="panel-head"><h2>Fast and slow products</h2><span className="faint">A: first 80% of dispatched units, B: next 15%, C: the rest</span></div><Table rows={r.abc} rowKey={(x) => x.sku} empty="Nothing was dispatched in this period." columns={[['Class', (x) => <span className={`badge plain ${{ A: 'b-ok', B: 'b-wait', C: '' }[x.class]}`}>{x.class}</span>], ['Product', (x) => <b>{x.name}</b>], ['SKU', (x) => x.sku], ['Units dispatched', (x) => num(x.units), 'num'], ['Share', (x) => `${x.share}%`, 'num']]} /></section>
        </div>
      </>}
    </Shell>
  );
}
