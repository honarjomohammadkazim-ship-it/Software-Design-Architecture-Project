import { useSearchParams } from 'react-router-dom';
import { Printer } from 'lucide-react';
import Shell from '../../components/Shell.jsx';
import { ErrorBox, Loading } from '../../components/ui.jsx';
import { useApi } from '../../lib/useApi.js';
import { Head } from '../kit.jsx';

export default function Labels() {
  const [params] = useSearchParams();
  const { data, error, reload } = useApi(`/transit/labels?${params}`);
  return (
    <Shell title="Labels">
      <Head title={{ shelves: `Shelf labels, zone ${params.get('zone')}`, goods: 'Product labels', packages: 'Package labels' }[params.get('type')] || 'Labels'} actions={<button className="btn btn-primary" onClick={() => window.print()}><Printer />Print</button>}>Print on sticker paper, three across.</Head>
      {error ? <ErrorBox error={error} retry={reload} /> : !data ? <Loading /> : <div className="labels">{data.map((l) => <div className="label" key={l.code}><img src={l.qr} alt={`QR code ${l.code}`} /><div><strong>{l.code}</strong><span>{l.title}</span><small>{l.sub}</small></div></div>)}</div>}
    </Shell>
  );
}
