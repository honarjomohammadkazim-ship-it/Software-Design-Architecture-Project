import { useState } from 'react';
import { Plus, CalendarCheck } from 'lucide-react';
import Shell from '../../components/Shell.jsx';
import { ErrorBox, Loading } from '../../components/ui.jsx';
import { ago, num, when } from '../../lib/api.js';
import { useAction, useLive, useTransit } from '../context.jsx';
import { FormModal, Head, JOBS, State, Table } from '../kit.jsx';

const SHIFTS = { day: 'Day', evening: 'Evening', night: 'Night' };

export function People() {
  const { data, error, reload } = useLive('/transit/employees');
  const { can } = useTransit();
  const [edit, setEdit] = useState(null);
  const base = [{ name: 'name', label: 'Name', required: true }, { name: 'phone', label: 'Phone', type: 'tel' }, { name: 'job', label: 'Job', required: true, options: Object.entries(JOBS), hint: 'Decides what the login may do' }, { name: 'shift', label: 'Shift', required: true, options: Object.entries(SHIFTS) }];
  return (
    <Shell title="Employees">
      <Head title="Employees" actions={can('people.write') && <button className="btn btn-primary" onClick={() => setEdit({})}><Plus />Add employee</button>}>Who works in the hub, what they may do, and how much they handled in the last 30 days.</Head>
      {error ? <ErrorBox error={error} retry={reload} /> : !data ? <Loading /> : <section className="panel"><Table rows={data} columns={[
        ['Name', (e) => <><b>{e.name}</b><div className="faint">{e.employee_no}</div></>], ['Job', (e) => JOBS[e.job]], ['Shift', (e) => SHIFTS[e.shift]], ['Forklift', (e) => (e.forklift_licence ? 'Licensed' : '—')],
        ['Login', (e) => (e.email ? <>{e.email}<div className="faint">{e.last_login_at ? `last ${ago(e.last_login_at)}` : 'not used yet'}</div></> : 'No login')], ['Movements', (e) => num(e.movements), 'num'], ['Units', (e) => num(e.units), 'num'], ['Status', (e) => <State s={e.status} />],
        ['', (e) => can('people.write') && <button className="btn btn-sm" onClick={() => setEdit(e)}>Edit</button>, 'num'],
      ]} /></section>}
      {edit && <FormModal title={edit.id ? edit.name : 'Add an employee'} path={edit.id ? `/employees/${edit.id}` : '/employees'} method={edit.id ? 'PATCH' : 'POST'} done="Saved" onClose={(r) => { setEdit(null); if (r) reload(true); }} initial={edit.id ? { name: edit.name, phone: edit.phone, job: edit.job, shift: edit.shift, status: edit.status, forkliftLicence: !!edit.forklift_licence } : { shift: 'day' }}
        fields={[...base, ...(edit.id ? [{ name: 'status', label: 'Status', required: true, options: [['active', 'Active'], ['on_leave', 'On leave'], ['left', 'Left the company']], hint: 'Someone who left can no longer sign in' }] : [{ name: 'email', label: 'Email for the login', type: 'email', hint: 'Leave empty if no login is needed' }, { name: 'password', label: 'First password', type: 'password', minLength: 8, autoComplete: 'new-password' }]), { name: 'forkliftLicence', label: 'Has a forklift licence', type: 'check' }]} />}
    </Shell>
  );
}

export function Equipment() {
  const { data, error, reload, setData } = useLive('/transit/equipment');
  const { can } = useTransit();
  const [act, busy] = useAction((r) => r?.equipment && setData(r));
  const [dialog, setDialog] = useState(null);
  const close = (r) => { setDialog(null); if (r) setData(r); };
  if (error) return <Shell title="Equipment"><ErrorBox error={error} retry={reload} /></Shell>;
  if (!data) return <Shell title="Equipment"><Loading /></Shell>;
  const service = can('equipment.service');
  return (
    <Shell title="Equipment">
      <Head title="Equipment" actions={service && <button className="btn btn-primary" disabled={busy} onClick={() => act('/equipment/plan', {}, 'Service planned for everything due this week')}><CalendarCheck />Plan due services</button>}>Forklifts, doors, the cold room and scanners, with their service plan and repairs.</Head>
      <div className="split">
        <section className="panel"><div className="panel-head"><h2>Register</h2></div><Table rows={data.equipment} columns={[
          ['Equipment', (e) => <><b>{e.name}</b><div className="faint">{e.code} · {e.location}</div></>], ['Next service', (e) => <>{e.next_service_on}<div className="faint" style={{ color: e.days_left < 0 ? 'var(--stamp)' : undefined }}>{e.days_left < 0 ? `${-e.days_left} days late` : `in ${e.days_left} days`}</div></>], ['Status', (e) => <State s={e.status} />],
          ['', (e) => can('equipment.report') && <button className="btn btn-sm" onClick={() => setDialog(['report', e])}>Report problem</button>, 'num'],
        ]} /></section>
        <section className="panel"><div className="panel-head"><h2>Work orders</h2></div><ul className="feed orders">{data.workOrders.map((w) => (
          <li key={w.id}><div className="row between"><span className="code">{w.code} · {w.equipment}</span><State s={w.status} /></div><div>{w.problem}</div>{w.resolution && <div className="small muted">{w.resolution}</div>}<div className="faint">{w.kind === 'repair' ? 'Repair' : 'Planned service'} · {when(w.opened_at)}{w.assignee && ` · ${w.assignee}`}</div>
            {service && w.status !== 'done' && <div className="row" style={{ marginTop: 6 }}>{w.status === 'open' && <button className="btn btn-sm" disabled={busy} onClick={() => act(`/work-orders/${w.id}/start`, {}, 'Work started')}>Start</button>}<button className="btn btn-sm btn-ink" onClick={() => setDialog(['finish', w])}>Finish</button></div>}</li>
        ))}</ul></section>
      </div>
      {dialog?.[0] === 'report' && <FormModal title={`Problem with ${dialog[1].name}`} path={`/equipment/${dialog[1].id}/report`} saveLabel="Report" done="Technician informed" onClose={close} fields={[{ name: 'problem', label: 'What happens?', type: 'textarea', required: true, wide: true }, { name: 'outOfUse', label: 'It must not be used', type: 'check', wide: true }]} />}
      {dialog?.[0] === 'finish' && <FormModal title={`Finish ${dialog[1].code}`} path={`/work-orders/${dialog[1].id}/finish`} saveLabel="Finish" done="Work order closed" onClose={close} fields={[{ name: 'resolution', label: 'What was done?', type: 'textarea', required: true, wide: true }]} />}
    </Shell>
  );
}
