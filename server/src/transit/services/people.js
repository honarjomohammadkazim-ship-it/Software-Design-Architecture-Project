// Warehouse employees. An employee may have a login; the job decides what that login can do.
import { one, all, insert, update, run } from '../../db.js';
import { httpError } from '../../flow.js';
import { hashPassword, newPublicId } from '../../auth.js';
import { now, localDay } from '../domain/clock.js';
import { publish } from '../domain/events.js';
import { find, unitOfWork } from './common.js';

export const addEmployee = (actor, b) => unitOfWork(() => {
  let userId = null;
  if (b.email) {
    const email = b.email.toLowerCase();
    if (one('SELECT id FROM users WHERE email = ?', email)) throw httpError(409, 'That email is already in use.');
    if (!b.password) throw httpError(400, 'Set a first password for the login.');
    userId = insert('users', { public_id: newPublicId(), name: b.name, email, phone: b.phone || null, password_hash: hashPassword(b.password), role: 'warehouse' });
    insert('auth_identities', { user_id: userId, provider: 'password', provider_uid: email });
  }
  const no = `EMP-${String(one('SELECT COALESCE(MAX(id), 0) + 1 n FROM tw_employees').n).padStart(4, '0')}`;
  const id = insert('tw_employees', {
    user_id: userId, employee_no: no, name: b.name, job: b.job, shift: b.shift, phone: b.phone || null, hired_on: b.hiredOn || localDay(),
    forklift_licence: b.forkliftLicence ? 1 : 0, created_at: now(),
  });
  publish({ type: 'employee.add', ref: no, text: `${b.name} joined as ${b.job}`, actor });
  return id;
});

export const editEmployee = (actor, id, b) => unitOfWork(() => {
  const e = find('tw_employees', id, 'Employee');
  if (e.user_id === actor.id && (b.job !== 'manager' || b.status !== 'active')) throw httpError(409, 'You can’t remove your own manager rights. Ask another manager.');
  update('tw_employees', id, { name: b.name, job: b.job, shift: b.shift, phone: b.phone || null, forklift_licence: b.forkliftLicence ? 1 : 0, status: b.status });
  if (e.user_id) {
    // someone who left can no longer sign in, and open sessions end
    update('users', e.user_id, { status: b.status === 'left' ? 'suspended' : 'active' });
    if (b.status === 'left') run('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', now(), e.user_id);
  }
  publish({ type: 'employee.edit', ref: e.employee_no, text: `${b.name}: ${b.job}, ${b.status}`, actor });
});

export const listEmployees = () => all(`SELECT e.*, u.email, u.last_login_at,
    (SELECT COUNT(*) FROM tw_stock_ledger l WHERE l.actor_id = e.user_id AND l.created_at >= datetime(?, '-30 day')) movements,
    (SELECT COALESCE(SUM(ABS(l.delta)), 0) FROM tw_stock_ledger l WHERE l.actor_id = e.user_id AND l.delta > 0 AND l.created_at >= datetime(?, '-30 day')) units
  FROM tw_employees e LEFT JOIN users u ON u.id = e.user_id ORDER BY e.status = 'left', e.job, e.name`, now(), now());
