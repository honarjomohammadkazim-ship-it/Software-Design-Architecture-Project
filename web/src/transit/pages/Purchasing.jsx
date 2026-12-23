import { useState } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import Shell from '../../components/Shell.jsx';
import { ErrorBox, Loading } from '../../components/ui.jsx';
import { day, num } from '../../lib/api.js';
import { useAction, useLive, useTransit } from '../context.jsx';
import { FormModal, Head, State, Table } from '../kit.jsx';

export default function Purchasing() {
  const { data, error, reload } = useLive('/transit/purchasing');
  const { can, options } = useTransit();
  const [act, busy] = useAction(() => reload(true));
  const [picked, setPicked] = useState([]);
  const [dialog, setDialog] = useState(null);
  if (error) return <Shell title="Purchasing"><ErrorBox error={error} retry={reload} /></Shell>;
  if (!data) return <Shell title="Purchasing"><Loading /></Shell>;
  const close = (r) => { setDialog(null); if (r) { setPicked([]); reload(true); } };
  const suppliers = options.partners.filter((p) => p.kind === 'supplier').map((p) => [p.id, `${p.name}, ${p.city}`]);
  const orderFields = [{ name: 'supplierId', label: 'Supplier', required: true, number: true, options: suppliers }, { name: 'expectedOn', label: 'Expected on', type: 'date', min: options.today }];
  const write = can('purchase.write');
  return (
    <Shell title="Purchasing">
      <Head title="Purchasing" actions={write && <><button className="btn" disabled={busy} onClick={() => act('/replenishment/low-stock', {}, (r) => (r.created ? `${r.created} requests opened` : 'Everything low already has a request'))}><RefreshCw />Check low stock</button><button className="btn btn-primary" onClick={() => setDialog('order')}><Plus />New order</button></>}>Stock that falls to its reorder point becomes a request, then an order that a manager approves.</Head>
      <div className="grid g2" style={{ marginBottom: 20 }}>
        <section className="panel"><div className="panel-head"><h2>Low stock</h2></div><Table rows={data.low} rowKey={(r) => r.goods_id} empty="Every product is above its reorder point, counting open orders." columns={[['Product', (g) => <b>{g.name}</b>], ['Free', (g) => num(g.available), 'num'], ['Reorder at', (g) => num(g.reorder_point), 'num'], ['On order', (g) => num(g.incoming), 'num']]} /></section>
        <section className="panel"><div className="panel-head"><h2>Requests</h2>{write && picked.length > 0 && <button className="btn btn-sm btn-primary" onClick={() => setDialog('from-requests')}>Order {picked.length} together</button>}</div>
          <Table rows={data.requests} empty="No open requests." columns={[
            ['Product', (r) => <label className="row" style={{ flexWrap: 'nowrap' }}>{write && <input type="checkbox" checked={picked.includes(r.id)} onChange={() => setPicked((p) => (p.includes(r.id) ? p.filter((x) => x !== r.id) : [...p, r.id]))} />}<span><b>{r.name}</b><span className="faint" style={{ display: 'block' }}>{r.reason}</span></span></label>],
            ['Units', (r) => num(r.qty), 'num'], ['', (r) => can('purchase.approve') && <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => act(`/replenishment/${r.id}/reject`, {}, 'Request rejected')}>Reject</button>, 'num'],
          ]} /></section>
      </div>
      <section className="panel"><div className="panel-head"><h2>Purchase orders</h2></div>
        <Table rows={data.orders} columns={[
          ['Order', (o) => <><span className="code">{o.code}</span><div className="faint">{day(o.created_at)}</div></>], ['Supplier', (o) => o.supplier], ['Goods', (o) => o.goods], ['Received', (o) => `${num(o.received)} of ${num(o.ordered)}`, 'num'], ['Expected', (o) => o.expected_on || '—'], ['Status', (o) => <><State s={o.status} />{o.approved_by_name && <div className="faint">by {o.approved_by_name}</div>}</>],
          ['', (o) => can('purchase.approve') && ['draft', 'approved'].includes(o.status) && <div className="row" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>{o.status === 'draft' && <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => act(`/purchase-orders/${o.id}/status`, { status: 'approved' }, `${o.code} approved`)}>Approve</button>}<button className="btn btn-sm btn-danger" disabled={busy} onClick={() => act(`/purchase-orders/${o.id}/status`, { status: 'cancelled' }, `${o.code} cancelled`)}>Cancel</button></div>, 'num'],
          ['', (o) => can('receipts.write') && ['approved', 'partially_received'].includes(o.status) && <button className="btn btn-sm" disabled={busy} onClick={() => act('/receipts', { partnerId: o.supplier_id, poId: o.id }, (r) => `${r.code} registered for the open quantity`)}>Announce truck</button>, 'num'],
        ]} /></section>
      {dialog === 'order' && <FormModal title="New purchase order" lines path="/purchase-orders" saveLabel="Create order" done={(o) => `${o.code} waits for approval`} fields={orderFields} onClose={close} />}
      {dialog === 'from-requests' && <FormModal title={`Order ${picked.length} requests`} path="/purchase-orders" extra={{ requestIds: picked }} saveLabel="Create order" done={(o) => `${o.code} waits for approval`} fields={orderFields} onClose={close} />}
    </Shell>
  );
}
