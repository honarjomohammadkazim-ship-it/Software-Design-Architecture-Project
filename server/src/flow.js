// The order state machine. Every transition is validated here, recorded in order_events,
// pushed to everyone watching the order (socket.io) and notified to the people involved.
import { one, all, run, insert, update } from './db.js';

export const STATUSES = [
  ['placed', 'Order placed', 'buyer'],
  ['inspection_scheduled', 'Inspection scheduled', 'support'],
  ['inspection_passed', 'Inspection passed', 'support'],
  ['inspection_failed', 'Inspection failed', 'support'],
  ['paid', 'Paid · held in escrow', 'buyer'],
  ['collected', 'Collected from supplier', 'support'],
  ['to_warehouse', 'On the way to Guangzhou hall', 'driver'],
  ['in_storage', 'Stored in Guangzhou hall', 'warehouse'],
  ['dispatched', 'Dispatched abroad', 'warehouse'],
  ['in_transit', 'In international transit', 'driver'],
  ['customs', 'At destination customs', 'admin'],
  ['out_for_delivery', 'Out for delivery', 'driver'],
  ['delivered', 'Delivered', 'buyer'],
  ['cancelled', 'Cancelled', 'admin'],
];
export const STATUS_LABEL = Object.fromEntries(STATUSES.map(([k, l]) => [k, l]));
export const PIPELINE = STATUSES.map(([k]) => k).filter((k) => !['inspection_failed', 'cancelled'].includes(k));

const ALLOWED = {
  placed: ['inspection_scheduled', 'inspection_passed', 'inspection_failed', 'cancelled'],
  inspection_scheduled: ['inspection_passed', 'inspection_failed', 'cancelled'],
  inspection_failed: ['inspection_scheduled', 'cancelled'],
  inspection_passed: ['paid', 'cancelled'],
  paid: ['collected', 'cancelled'],
  collected: ['to_warehouse'],
  to_warehouse: ['in_storage'],
  in_storage: ['dispatched'],
  dispatched: ['in_transit'],
  in_transit: ['customs'],
  customs: ['out_for_delivery'],
  out_for_delivery: ['delivered'],
  delivered: [],
  cancelled: [],
};

let io = null;
export const setIo = (s) => { io = s; };
export const emit = (room, event, payload) => io?.to(room).emit(event, payload);

export function notify(userId, title, body, link, at) {
  if (!userId) return;
  const id = insert('notifications', { user_id: userId, title, body: body || null, link: link || null, created_at: at || nowSql() });
  emit(`user:${userId}`, 'notification', { id, title, body, link, created_at: new Date().toISOString() });
}

export function audit(actorId, action, entity, entityId, detail, ip, at) {
  insert('audit_logs', { created_at: at || nowSql(), actor_id: actorId || null, action, entity, entity_id: entityId != null ? String(entityId) : null, detail: detail ? JSON.stringify(detail) : null, ip: ip || null });
}

/** People who care about an order: buyer, the supplier's sellers, the province support team, bosses. */
function stakeholders(order) {
  const company = one('SELECT province_id FROM companies WHERE id = ?', order.company_id);
  const ids = new Set([order.buyer_id]);
  for (const r of all("SELECT id FROM users WHERE company_id = ? AND role = 'seller'", order.company_id)) ids.add(r.id);
  for (const r of all("SELECT id FROM users WHERE role = 'support' AND province_id = ?", company.province_id)) ids.add(r.id);
  for (const r of all("SELECT id FROM users WHERE role IN ('boss')")) ids.add(r.id);
  return [...ids];
}

export function canTransition(from, to) {
  return (ALLOWED[from] || []).includes(to);
}

/**
 * Move an order to a new status, recording a timeline event.
 * @returns the updated order row
 */
export function transition(orderId, to, { actorId, title, detail, lat, lng, place, at, force } = {}) {
  const order = one('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) throw httpError(404, 'Order not found');
  if (!force && !canTransition(order.status, to)) {
    throw httpError(409, `An order that is "${STATUS_LABEL[order.status]}" can't move to "${STATUS_LABEL[to]}".`);
  }
  const ts = at || nowSql();
  run('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?', to, ts, orderId);
  addEvent(orderId, to, { actorId, title: title || STATUS_LABEL[to], detail, lat, lng, place, at: ts });
  const updated = one('SELECT * FROM orders WHERE id = ?', orderId);
  for (const uid of stakeholders(updated)) {
    notify(uid, `${updated.code}: ${title || STATUS_LABEL[to]}`, detail, `/orders/${updated.id}`);
  }
  emit(`order:${orderId}`, 'order:status', { orderId, status: to });
  emit('control', 'order:status', { orderId, status: to, code: updated.code });
  return updated;
}

export function addEvent(orderId, status, { actorId, title, detail, lat, lng, place, at } = {}) {
  const ev = {
    order_id: orderId, status, title, detail: detail || null, actor_id: actorId || null,
    lat: lat ?? null, lng: lng ?? null, place: place || null, created_at: at || nowSql(),
  };
  const id = insert('order_events', ev);
  emit(`order:${orderId}`, 'order:event', { id, ...ev });
  return id;
}

export const nowSql = (d = new Date()) => d.toISOString().replace('T', ' ').slice(0, 19);

export function httpError(status, message, extra) {
  const e = new Error(message);
  e.status = status;
  if (extra) e.extra = extra;
  return e;
}

export { update };
