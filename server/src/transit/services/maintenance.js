// Equipment register, service plan and work orders.
import { one, all, insert, update } from '../../db.js';
import { httpError } from '../../flow.js';
import { now, localDay } from '../domain/clock.js';
import { publish } from '../domain/events.js';
import { find, nextCode, unitOfWork } from './common.js';

const LINK = '/transit/equipment';

export const listEquipment = () => all(`SELECT e.*, date(e.last_service_on, '+' || e.service_every_days || ' days') next_service_on,
    CAST(julianday(date(e.last_service_on, '+' || e.service_every_days || ' days')) - julianday(?) AS INTEGER) days_left,
    (SELECT COUNT(*) FROM tw_work_orders w WHERE w.equipment_id = e.id AND w.status != 'done') open_orders
  FROM tw_equipment e ORDER BY e.status = 'working', days_left, e.code`, localDay());

export const listWorkOrders = () => all(`SELECT w.*, e.code equipment, e.name equipment_name, p.name assignee, u.name opened_by_name FROM tw_work_orders w JOIN tw_equipment e ON e.id = w.equipment_id
  LEFT JOIN tw_employees p ON p.id = w.assigned_to LEFT JOIN users u ON u.id = w.opened_by ORDER BY w.status = 'done', w.id DESC LIMIT 100`);

function open(actor, equipment, kind, problem) {
  const code = nextCode('WO', 'tw_work_orders');
  const id = insert('tw_work_orders', { code, equipment_id: equipment.id, kind, problem, opened_by: actor?.id || null, opened_at: now() });
  publish({ type: 'maintenance.open', ref: code, text: `${equipment.code}: ${problem}`, actor, jobs: ['technician', 'manager'], link: LINK });
  return id;
}

export const reportProblem = (actor, equipmentId, { problem, outOfUse }) => unitOfWork(() => {
  const e = find('tw_equipment', equipmentId, 'Equipment');
  update('tw_equipment', e.id, { status: outOfUse ? 'down' : 'needs_service' });
  return open(actor, e, 'repair', problem);
});

/** Open a preventive work order for everything that is due and has none yet. */
export const planService = (actor) => unitOfWork(() => {
  const due = listEquipment().filter((e) => e.days_left <= 7 && !e.open_orders);
  for (const e of due) open(actor, e, 'preventive', `Planned service, due ${e.next_service_on}`);
  return due.length;
});

export const startWork = (actor, id) => unitOfWork(() => {
  const w = find('tw_work_orders', id, 'Work order');
  if (w.status !== 'open') throw httpError(409, `${w.code} has already been started.`);
  const me = one('SELECT id FROM tw_employees WHERE user_id = ?', actor.id);
  update('tw_work_orders', id, { status: 'in_progress', assigned_to: me?.id || null });
  publish({ type: 'maintenance.start', ref: w.code, text: 'Work started', actor });
});

export const finishWork = (actor, id, { resolution }) => unitOfWork(() => {
  const w = find('tw_work_orders', id, 'Work order');
  if (w.status === 'done') throw httpError(409, `${w.code} is already closed.`);
  update('tw_work_orders', id, { status: 'done', closed_at: now(), resolution });
  const others = one("SELECT COUNT(*) n FROM tw_work_orders WHERE equipment_id = ? AND status != 'done'", w.equipment_id).n;
  update('tw_equipment', w.equipment_id, { ...(others ? {} : { status: 'working' }), ...(w.kind === 'preventive' ? { last_service_on: localDay() } : {}) });
  publish({ type: 'maintenance.finish', ref: w.code, text: resolution, actor, jobs: ['manager'], link: LINK });
});
