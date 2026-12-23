// Outbound goods: order → stock reserved (FEFO) → pick wave → picked → packed → loaded on a shipment.
import { one, all, run, insert, update } from '../../db.js';
import { httpError } from '../../flow.js';
import { OUTBOUND, move } from '../domain/machines.js';
import { allocation, pickPath } from '../domain/strategies.js';
import { now, localDay } from '../domain/clock.js';
import { publish } from '../domain/events.js';
import { find, marks, nextCode, unitOfWork } from './common.js';
import { shift, systemLocation } from './inventory.js';
import { request } from './purchasing.js';

export const createOutbound = (actor, b) => unitOfWork(() => {
  const customer = find('tw_partners', b.customerId, 'Customer');
  if (customer.kind !== 'customer') throw httpError(400, `${customer.name} is not a customer.`);
  const code = nextCode('DO', 'tw_outbound_orders');
  const id = insert('tw_outbound_orders', {
    code, customer_id: customer.id, dest_city: b.destCity || customer.city, dest_address: b.destAddress || customer.address,
    receipt_id: b.receiptId || null, priority: b.priority ?? 2, due_on: b.dueOn, created_by: actor.id, created_at: now(),
  });
  for (const l of b.lines) { find('tw_goods', l.goodsId, 'Product'); insert('tw_outbound_lines', { order_id: id, goods_id: l.goodsId, qty: l.qty }); }
  publish({ type: 'outbound.create', ref: code, text: `New delivery for ${customer.name}`, actor, jobs: ['outbound'], link: `/transit/outbound/${id}` });
  return id;
});

/** Transit goods continue to their final city: one delivery with everything that was accepted from the receipt. */
export const createOnward = (actor, receiptId, { customerId, dueOn, priority }) => {
  const r = find('tw_receipts', receiptId, 'Receipt');
  if (!r.final_city) throw httpError(400, `${r.code} holds stock goods, not transit goods.`);
  if (r.status !== 'completed') throw httpError(409, 'Finish the put-away before planning the onward delivery.');
  if (one("SELECT id FROM tw_outbound_orders WHERE receipt_id = ? AND status != 'cancelled'", r.id)) throw httpError(409, 'The onward delivery is already planned.');
  const lines = all('SELECT goods_id goodsId, SUM(received_qty - rejected_qty) qty FROM tw_receipt_lines WHERE receipt_id = ? GROUP BY goods_id HAVING qty > 0', r.id);
  if (!lines.length) throw httpError(409, 'No accepted goods to send on.');
  return createOutbound(actor, { customerId, destCity: r.final_city, dueOn, priority, lines, receiptId: r.id });
};

/** Free stock on shelves that has not expired. Transit lots are only offered to their own onward delivery. */
const pickable = (goodsId, receiptId) => all(`SELECT s.lot_id, s.location_id, s.qty - s.reserved free, t.expires_on, t.received_at FROM tw_stock s
  JOIN tw_lots t ON t.id = s.lot_id JOIN tw_locations l ON l.id = s.location_id
  WHERE t.goods_id = ? AND l.kind = 'storage' AND s.qty > s.reserved AND (t.expires_on IS NULL OR t.expires_on > ?)
    AND t.transit_receipt_id IS ?`, goodsId, localDay(), receiptId ?? null);

/**
 * Reserve stock for orders, most urgent first. An order is reserved completely or not at all;
 * what is missing becomes a replenishment request so purchasing sees it.
 */
export const allocateOrders = (actor, orderIds, rule = 'fefo') => unitOfWork(() => {
  const orders = orderIds.map((id) => find('tw_outbound_orders', id, 'Order'))
    .sort((a, b) => a.priority - b.priority || (a.due_on < b.due_on ? -1 : 1));
  const result = { allocated: [], short: [] };
  for (const o of orders) {
    move(OUTBOUND, o.status, 'allocated', o.code);
    const plan = all('SELECT l.*, g.name, g.unit, g.reorder_qty FROM tw_outbound_lines l JOIN tw_goods g ON g.id = l.goods_id WHERE order_id = ?', o.id)
      .map((l) => ({ line: l, ...allocation[rule](pickable(l.goods_id, o.receipt_id), l.qty) }));
    const missing = plan.filter((p) => p.short > 0);
    if (missing.length) {
      if (!o.receipt_id) for (const m of missing) request(actor, m.line.goods_id, Math.max(m.short, m.line.reorder_qty), `${m.short} missing for ${o.code}`);
      result.short.push({ code: o.code, missing: missing.map((m) => `${m.short} ${m.line.unit}(s) of ${m.line.name}`) });
      continue;
    }
    for (const { line, parts } of plan) for (const p of parts) {
      run('UPDATE tw_stock SET reserved = reserved + ? WHERE lot_id = ? AND location_id = ?', p.qty, p.lot_id, p.location_id);
      insert('tw_pick_tasks', { order_line_id: line.id, lot_id: p.lot_id, location_id: p.location_id, qty: p.qty });
    }
    update('tw_outbound_orders', o.id, { status: 'allocated' });
    result.allocated.push(o.code);
    publish({ type: 'outbound.allocate', ref: o.code, text: 'Stock reserved', actor });
  }
  return result;
});

function releaseReservations(orderId) {
  const tasks = all("SELECT t.* FROM tw_pick_tasks t JOIN tw_outbound_lines l ON l.id = t.order_line_id WHERE l.order_id = ? AND t.status = 'reserved'", orderId);
  for (const t of tasks) {
    run('UPDATE tw_stock SET reserved = reserved - ? WHERE lot_id = ? AND location_id = ?', t.qty, t.lot_id, t.location_id);
    run('DELETE FROM tw_pick_tasks WHERE id = ?', t.id);
  }
}

/** Give reserved stock back, either to re-plan the order ('new') or because it is cancelled. */
export const withdrawOrder = (actor, id, to) => unitOfWork(() => {
  const o = find('tw_outbound_orders', id, 'Order');
  move(OUTBOUND, o.status, to, o.code);
  releaseReservations(id);
  update('tw_outbound_orders', id, { status: to });
  publish({ type: `outbound.${to === 'new' ? 'release' : 'cancel'}`, ref: o.code, text: to === 'new' ? 'Reservation released' : 'Order cancelled', actor });
});

export const createWave = (actor, orderIds) => unitOfWork(() => {
  const code = nextCode('WV', 'tw_waves');
  const id = insert('tw_waves', { code, created_by: actor.id, created_at: now() });
  for (const oid of orderIds) {
    const o = find('tw_outbound_orders', oid, 'Order');
    update('tw_outbound_orders', oid, { status: move(OUTBOUND, o.status, 'picking', o.code), wave_id: id });
  }
  publish({ type: 'wave.create', ref: code, text: `Pick wave with ${orderIds.length} order(s) released`, actor, jobs: ['outbound'], link: '/transit/floor' });
  return id;
});

/** Confirm a pick at the shelf. Scanning another shelf is refused, which prevents wrong picks. */
export const confirmPick = (actor, taskId, { locationCode } = {}) => unitOfWork(() => {
  const t = one(`SELECT t.*, l.order_id, x.code location, o.status order_status, o.code order_code, o.wave_id FROM tw_pick_tasks t JOIN tw_outbound_lines l ON l.id = t.order_line_id
    JOIN tw_outbound_orders o ON o.id = l.order_id JOIN tw_locations x ON x.id = t.location_id WHERE t.id = ?`, taskId);
  if (!t) throw httpError(404, 'Pick task not found.');
  if (t.status === 'picked') throw httpError(409, 'This line is already picked.');
  if (t.order_status !== 'picking') throw httpError(409, `Add ${t.order_code} to a pick wave first.`);
  if (locationCode && locationCode !== t.location) throw httpError(409, `Wrong shelf: you scanned ${locationCode}, the goods are at ${t.location}.`);
  shift({ lotId: t.lot_id, from: t.location_id, to: systemLocation('packing').id, qty: t.qty, reason: 'pick', ref: t.order_code, actor, releaseReserved: t.qty });
  update('tw_pick_tasks', t.id, { status: 'picked', picked_by: actor.id, picked_at: now() });
  const left = one("SELECT COUNT(*) n FROM tw_pick_tasks t JOIN tw_outbound_lines l ON l.id = t.order_line_id WHERE l.order_id = ? AND t.status = 'reserved'", t.order_id).n;
  if (!left) {
    update('tw_outbound_orders', t.order_id, { status: move(OUTBOUND, 'picking', 'picked', t.order_code) });
    publish({ type: 'outbound.picked', ref: t.order_code, text: 'Ready to pack', actor, jobs: ['outbound'], link: `/transit/outbound/${t.order_id}` });
    if (!one("SELECT id FROM tw_outbound_orders WHERE wave_id = ? AND status = 'picking'", t.wave_id)) update('tw_waves', t.wave_id, { status: 'done', finished_at: now() });
  }
  return { left };
});

/** Split the order over packages. The packed units must equal the picked units. */
export const packOrder = (actor, id, packages) => unitOfWork(() => {
  const o = find('tw_outbound_orders', id, 'Order');
  move(OUTBOUND, o.status, 'packed', o.code);
  const t = one('SELECT SUM(l.qty) units, SUM(l.qty * g.kg) kg FROM tw_outbound_lines l JOIN tw_goods g ON g.id = l.goods_id WHERE l.order_id = ?', id);
  const packed = packages.reduce((s, p) => s + p.units, 0);
  if (packed !== t.units) throw httpError(400, `The packages hold ${packed} units but ${t.units} were picked.`);
  packages.forEach((p, i) => insert('tw_packages', {
    code: `PKG-${o.code.slice(3)}-${i + 1}`, order_id: id, units: p.units, kg: +(p.kg ?? (t.kg * p.units) / t.units).toFixed(2), packed_by: actor.id, packed_at: now(),
  }));
  update('tw_outbound_orders', id, { status: 'packed' });
  publish({ type: 'outbound.pack', ref: o.code, text: `Packed in ${packages.length} package(s)`, actor });
});

// ───────────────────────── Queries ─────────────────────────

export const listOutbound = () => all(`SELECT o.*, p.name customer, w.code wave, s.code shipment, (SELECT SUM(qty) FROM tw_outbound_lines l WHERE l.order_id = o.id) units,
    (SELECT GROUP_CONCAT(g.name || ' × ' || l.qty, ', ') FROM tw_outbound_lines l JOIN tw_goods g ON g.id = l.goods_id WHERE l.order_id = o.id) goods
  FROM tw_outbound_orders o JOIN tw_partners p ON p.id = o.customer_id LEFT JOIN tw_waves w ON w.id = o.wave_id LEFT JOIN tw_shipments s ON s.id = o.shipment_id
  ORDER BY o.status IN ('delivered','cancelled'), o.status = 'shipped', o.priority, o.due_on, o.id DESC LIMIT 250`);

export function getOutbound(id) {
  const o = one(`SELECT o.*, p.name customer, p.contact, p.phone, w.code wave, s.code shipment, s.tracking_no FROM tw_outbound_orders o JOIN tw_partners p ON p.id = o.customer_id
    LEFT JOIN tw_waves w ON w.id = o.wave_id LEFT JOIN tw_shipments s ON s.id = o.shipment_id WHERE o.id = ?`, id);
  if (!o) throw httpError(404, 'Order not found.');
  o.lines = all('SELECT l.*, g.sku, g.name, g.unit, g.kg, v.available FROM tw_outbound_lines l JOIN tw_goods g ON g.id = l.goods_id JOIN tw_v_stock v ON v.goods_id = g.id WHERE l.order_id = ?', id);
  o.tasks = pickTasks({ orderId: id });
  o.packages = all('SELECT * FROM tw_packages WHERE order_id = ? ORDER BY id', id);
  return o;
}

export function pickTasks({ orderId, openOnly } = {}) {
  const where = orderId ? 'l.order_id = ?' : "o.status = 'picking'";
  return pickPath(all(`SELECT t.*, o.id order_id, o.code order_code, w.code wave, g.name, g.sku, g.unit, g.barcode, b.lot_no, b.expires_on, x.code location, x.zone, x.bay, x.level, u.name picked_by_name
    FROM tw_pick_tasks t JOIN tw_outbound_lines l ON l.id = t.order_line_id JOIN tw_outbound_orders o ON o.id = l.order_id JOIN tw_goods g ON g.id = l.goods_id
    JOIN tw_lots b ON b.id = t.lot_id JOIN tw_locations x ON x.id = t.location_id LEFT JOIN tw_waves w ON w.id = o.wave_id LEFT JOIN users u ON u.id = t.picked_by
    WHERE ${where} ${openOnly ? "AND t.status = 'reserved'" : ''}`, ...(orderId ? [orderId] : [])));
}

export const ordersByIds = (ids) => all(`SELECT * FROM tw_outbound_orders WHERE id IN (${marks(ids)})`, ...ids);
