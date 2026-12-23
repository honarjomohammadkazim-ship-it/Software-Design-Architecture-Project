// Who may do what in the transit warehouse. A login role opens the module; the employee's job narrows it.
import { one } from '../../db.js';
import { httpError } from '../../flow.js';

const GRANTS = {
  'goods.write': ['manager', 'inbound', 'inventory'],
  'partners.write': ['manager', 'inbound'],
  'receipts.write': ['manager', 'inbound'],
  'purchase.write': ['manager', 'inbound', 'inventory'],
  'purchase.approve': ['manager'],
  'stock.move': ['manager', 'inventory', 'inbound'],
  'stock.adjust': ['manager'],
  'stocktake.count': ['manager', 'inventory'],
  'stocktake.approve': ['manager'],
  'outbound.write': ['manager', 'outbound'],
  'shipments.write': ['manager', 'outbound'],
  'people.write': ['manager'],
  'equipment.report': ['manager', 'inbound', 'inventory', 'outbound', 'technician'],
  'equipment.service': ['manager', 'technician'],
};

export function jobOf(user) {
  if (user.role === 'admin') return 'manager';
  return one("SELECT job FROM tw_employees WHERE user_id = ? AND status = 'active'", user.id)?.job || null;
}

export function permissionsOf(user) {
  const job = jobOf(user);
  return Object.keys(GRANTS).filter((p) => GRANTS[p].includes(job));
}

/** Express guard for one permission. */
export const can = (permission) => (req, res, next) => (GRANTS[permission].includes(jobOf(req.user))
  ? next()
  : next(httpError(403, `This needs one of these warehouse jobs: ${GRANTS[permission].join(', ')}.`)));
