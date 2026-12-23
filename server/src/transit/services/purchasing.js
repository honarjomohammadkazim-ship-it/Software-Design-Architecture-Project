// Replenishment requests and purchase orders for goods the warehouse keeps in stock.
import { one, all, run, insert, update } from '../../db.js';
import { httpError } from '../../flow.js';
import { PURCHASE, move } from '../domain/machines.js';
import { now } from '../domain/clock.js';
import { publish } from '../domain/events.js';
import { find, nextCode, unitOfWork } from './common.js';

const INCOMING = `(SELECT COALESCE(SUM(l.ordered_qty - l.received_qty), 0) FROM tw_purchase_order_lines l JOIN tw_purchase_orders o ON o.id = l.po_id
  WHERE l.goods_id = v.goods_id AND o.status IN ('draft','approved','partially_received') AND l.ordered_qty > l.received_qty)`;

/** Goods whose free stock plus open orders has fallen to the reorder point. */
export const belowReorderPoint = () => all(`SELECT * FROM (SELECT v.*, ${INCOMING} incoming FROM tw_v_stock v WHERE v.reorder_point > 0)
  WHERE available + incoming <= reorder_point ORDER BY 1.0 * available / reorder_point`);

/** Open a request unless one is already waiting for the same product. Runs inside the caller's transaction. */
export function request(actor, goodsId, qty, reason) {
  if (one("SELECT id FROM tw_replenishment_requests WHERE goods_id = ? AND status = 'open'", goodsId)) return null;
  const goods = find('tw_goods', goodsId, 'Product');
  const id = insert('tw_replenishment_requests', { goods_id: goodsId, qty, reason, requested_by: actor?.id || null, created_at: now() });
  publish({ type: 'replenishment.request', ref: goods.sku, text: `${qty} × ${goods.name} requested: ${reason}`, actor, jobs: ['manager'], link: '/transit/purchasing' });
  return id;
}

export const requestAllLow = (actor) => unitOfWork(() => belowReorderPoint()
  .map((g) => request(actor, g.goods_id, Math.max(g.reorder_qty, 1), `Free stock ${g.available} is at or below the reorder point ${g.reorder_point}`)).filter(Boolean).length);

export const createRequest = (actor, b) => unitOfWork(() => {
  const id = request(actor, b.goodsId, b.qty, b.reason);
  if (!id) throw httpError(409, 'This product already has an open request.');
  return id;
});

export const rejectRequest = (actor, id) => unitOfWork(() => {
  const r = find('tw_replenishment_requests', id, 'Request');
  if (r.status !== 'open') throw httpError(409, 'This request is already closed.');
  update('tw_replenishment_requests', id, { status: 'rejected' });
  publish({ type: 'replenishment.reject', ref: String(id), text: 'Replenishment request rejected', actor });
});

/** Create a draft order from lines, from open replenishment requests, or both. */
export const createPurchaseOrder = (actor, { supplierId, expectedOn, lines = [], requestIds = [] }) => unitOfWork(() => {
  const supplier = find('tw_partners', supplierId, 'Supplier');
  if (supplier.kind !== 'supplier') throw httpError(400, `${supplier.name} is not a supplier.`);
  const qty = new Map();
  for (const l of lines) qty.set(l.goodsId, (qty.get(l.goodsId) || 0) + l.qty);
  const requests = requestIds.map((id) => find('tw_replenishment_requests', id, 'Request'));
  if (requests.some((r) => r.status !== 'open')) throw httpError(409, 'One of the requests is already closed.');
  for (const r of requests) qty.set(r.goods_id, (qty.get(r.goods_id) || 0) + r.qty);
  if (!qty.size) throw httpError(400, 'Add at least one product.');
  const code = nextCode('PO', 'tw_purchase_orders');
  const id = insert('tw_purchase_orders', { code, supplier_id: supplier.id, expected_on: expectedOn || null, created_by: actor.id, created_at: now() });
  for (const [goodsId, n] of qty) { find('tw_goods', goodsId, 'Product'); insert('tw_purchase_order_lines', { po_id: id, goods_id: goodsId, ordered_qty: n }); }
  for (const r of requests) update('tw_replenishment_requests', r.id, { status: 'ordered', po_id: id });
  publish({ type: 'purchase.create', ref: code, text: `Order to ${supplier.name} waits for approval`, actor, jobs: ['manager'], link: '/transit/purchasing' });
  return id;
});

export const setPurchaseStatus = (actor, id, status) => unitOfWork(() => {
  const po = find('tw_purchase_orders', id, 'Purchase order');
  const patch = { status: move(PURCHASE, po.status, status, po.code) };
  if (status === 'approved') patch.approved_by = actor.id;
  if (status === 'cancelled') run("UPDATE tw_replenishment_requests SET status = 'open', po_id = NULL WHERE po_id = ?", id);
  update('tw_purchase_orders', id, patch);
  publish({ type: `purchase.${status}`, ref: po.code, text: `Purchase order ${status}`, actor, jobs: status === 'approved' ? ['inbound'] : undefined, link: '/transit/purchasing' });
});

export function purchasing() {
  const orders = all(`SELECT o.*, p.name supplier, u.name approved_by_name, (SELECT SUM(ordered_qty) FROM tw_purchase_order_lines l WHERE l.po_id = o.id) ordered,
      (SELECT SUM(received_qty) FROM tw_purchase_order_lines l WHERE l.po_id = o.id) received,
      (SELECT GROUP_CONCAT(g.name || ' × ' || l.ordered_qty, ', ') FROM tw_purchase_order_lines l JOIN tw_goods g ON g.id = l.goods_id WHERE l.po_id = o.id) goods
    FROM tw_purchase_orders o JOIN tw_partners p ON p.id = o.supplier_id LEFT JOIN users u ON u.id = o.approved_by ORDER BY o.id DESC LIMIT 200`);
  const requests = all(`SELECT r.*, g.name, g.sku, u.name requested_by_name FROM tw_replenishment_requests r JOIN tw_goods g ON g.id = r.goods_id LEFT JOIN users u ON u.id = r.requested_by
    WHERE r.status = 'open' ORDER BY r.id DESC`);
  return { orders, requests, low: belowReorderPoint() };
}
