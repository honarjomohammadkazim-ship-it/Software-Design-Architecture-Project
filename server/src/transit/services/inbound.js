// Inbound goods: expected receipt → truck arrives → quality check per line → put-away → completed.
import { one, all, run, insert, update } from '../../db.js';
import { httpError } from '../../flow.js';
import { RECEIPT, PURCHASE, move } from '../domain/machines.js';
import { putaway as putawayRules } from '../domain/strategies.js';
import { now, localDay } from '../domain/clock.js';
import { publish } from '../domain/events.js';
import { find, nextCode, unitOfWork } from './common.js';
import { post, shift, openShelves, assertFits, systemLocation } from './inventory.js';

export const createReceipt = (actor, b) => unitOfWork(() => {
  const partner = find('tw_partners', b.partnerId, 'Partner');
  let lines = b.lines || [];
  if (b.poId) {
    const po = find('tw_purchase_orders', b.poId, 'Purchase order');
    if (!['approved', 'partially_received'].includes(po.status)) throw httpError(409, `${po.code} must be approved before goods are received.`);
    if (po.supplier_id !== partner.id) throw httpError(400, `${po.code} belongs to another supplier.`);
    if (one("SELECT id FROM tw_receipts WHERE po_id = ? AND status NOT IN ('completed','cancelled')", po.id)) throw httpError(409, `${po.code} already has an open receipt.`);
    lines = all('SELECT goods_id goodsId, ordered_qty - received_qty qty FROM tw_purchase_order_lines WHERE po_id = ? AND ordered_qty > received_qty', po.id);
  }
  if (!lines.length) throw httpError(400, 'Add at least one product line.');
  const code = nextCode('GRN', 'tw_receipts');
  const id = insert('tw_receipts', {
    code, partner_id: partner.id, po_id: b.poId || null, origin_city: b.originCity || partner.city, final_city: b.finalCity || null,
    vehicle_ref: b.vehicleRef || null, driver_name: b.driverName || null, expected_at: b.expectedAt || now(), notes: b.notes || null, created_by: actor.id, created_at: now(),
  });
  for (const l of lines) {
    find('tw_goods', l.goodsId, 'Product');
    insert('tw_receipt_lines', { receipt_id: id, goods_id: l.goodsId, expected_qty: l.qty });
  }
  publish({ type: 'receipt.create', ref: code, text: `Goods expected from ${partner.name}`, actor });
  return id;
});

export const arrive = (actor, id, { vehicleRef, driverName } = {}) => unitOfWork(() => {
  const r = find('tw_receipts', id, 'Receipt');
  update('tw_receipts', id, {
    status: move(RECEIPT, r.status, 'arrived', r.code), arrived_at: now(),
    vehicle_ref: vehicleRef || r.vehicle_ref, driver_name: driverName || r.driver_name,
  });
  publish({ type: 'receipt.arrive', ref: r.code, text: 'Truck at the gate: check the goods in', actor, jobs: ['inbound'], link: `/transit/inbound/${id}` });
});

export const cancelReceipt = (actor, id) => unitOfWork(() => {
  const r = find('tw_receipts', id, 'Receipt');
  update('tw_receipts', id, { status: move(RECEIPT, r.status, 'cancelled', r.code) });
  publish({ type: 'receipt.cancel', ref: r.code, text: 'Receipt cancelled', actor });
});

/** Count and check one line. Good units go to the receiving area, rejected ones to quarantine, and shelves are proposed. */
export const inspectLine = (actor, receiptId, lineId, { receivedQty, rejectedQty = 0, lotNo, expiresOn, note }) => unitOfWork(() => {
  const r = find('tw_receipts', receiptId, 'Receipt');
  const line = one('SELECT * FROM tw_receipt_lines WHERE id = ? AND receipt_id = ?', lineId, receiptId);
  if (!line) throw httpError(404, 'Receipt line not found.');
  if (line.qc_status !== 'pending') throw httpError(409, 'This line has already been checked.');
  if (r.status === 'arrived') update('tw_receipts', r.id, { status: move(RECEIPT, r.status, 'inspecting', r.code) });
  else if (r.status !== 'inspecting') throw httpError(409, `${r.code} is "${r.status}". Mark the truck as arrived first.`);
  if (receivedQty > line.expected_qty) throw httpError(409, `${receivedQty} is more than the ${line.expected_qty} expected. Register the extra units on a new receipt.`);
  if (rejectedQty > receivedQty) throw httpError(400, 'You can’t reject more than arrived.');
  if (rejectedQty > 0 && !note) throw httpError(400, 'Say what is wrong with the rejected goods.');
  const goods = find('tw_goods', line.goods_id, 'Product');
  if (receivedQty > 0 && goods.tracks_expiry && !expiresOn) throw httpError(400, `${goods.name} needs an expiry date.`);
  if (expiresOn && expiresOn <= localDay()) throw httpError(409, 'These goods have already expired. Refuse them at the gate.');

  const accepted = receivedQty - rejectedQty;
  let lotId = null;
  if (receivedQty > 0) {
    const no = lotNo || `${r.code.slice(4)}-${line.id}`;
    const known = one('SELECT * FROM tw_lots WHERE goods_id = ? AND lot_no = ?', goods.id, no);
    if (known && (known.expires_on || null) !== (expiresOn || null)) throw httpError(409, `Lot ${no} is already registered with another expiry date.`);
    const transitId = r.final_city ? r.id : null; // goods passing through stay apart from our own stock
    if (known && known.transit_receipt_id !== transitId) throw httpError(409, `Lot ${no} is already used by another consignment. Give this one its own lot number.`);
    lotId = known?.id ?? insert('tw_lots', { goods_id: goods.id, lot_no: no, expires_on: expiresOn || null, received_at: now(), transit_receipt_id: transitId });
  }
  if (rejectedQty > 0) {
    post({ lotId, locationId: systemLocation('quarantine').id, delta: rejectedQty, reason: 'quarantine', ref: r.code, note, actor });
    publish({ type: 'receipt.quarantine', ref: r.code, text: `${rejectedQty} × ${goods.name} put in quarantine: ${note}`, actor, jobs: ['manager'], link: '/transit/inventory' });
  }
  if (accepted > 0) {
    const dock = systemLocation('receiving');
    post({ lotId, locationId: dock.id, delta: accepted, reason: 'receive', ref: r.code, actor });
    const { parts, short } = putawayRules.consolidate(openShelves(goods.storage_class), accepted, { goodsId: goods.id, kg: goods.kg });
    if (short) throw httpError(507, `No room for ${short} ${goods.unit}(s) of ${goods.name} in ${goods.storage_class} storage. Ship or move goods first.`);
    for (const p of parts) insert('tw_putaway_tasks', { receipt_line_id: line.id, lot_id: lotId, from_location_id: dock.id, to_location_id: p.id, qty: p.qty });
  }
  update('tw_receipt_lines', line.id, {
    received_qty: receivedQty, rejected_qty: rejectedQty, lot_id: lotId, qc_note: note || null, qc_by: actor.id,
    qc_status: accepted === 0 ? 'failed' : rejectedQty || receivedQty < line.expected_qty ? 'partial' : 'passed',
  });
  if (r.po_id) receiveAgainstOrder(r.po_id, goods.id, accepted);
  if (!one("SELECT id FROM tw_receipt_lines WHERE receipt_id = ? AND qc_status = 'pending'", r.id)) finishChecking(actor, r);
});

function finishChecking(actor, r) {
  const open = one(`SELECT COUNT(*) n FROM tw_putaway_tasks p JOIN tw_receipt_lines l ON l.id = p.receipt_line_id WHERE l.receipt_id = ? AND p.status = 'open'`, r.id).n;
  if (open) {
    update('tw_receipts', r.id, { status: move(RECEIPT, 'inspecting', 'putaway', r.code) });
    publish({ type: 'receipt.checked', ref: r.code, text: `${open} put-away task(s) waiting`, actor, jobs: ['inbound', 'inventory'], link: '/transit/floor' });
  } else {
    update('tw_receipts', r.id, { status: move(RECEIPT, 'inspecting', 'completed', r.code), completed_at: now() });
    publish({ type: 'receipt.complete', ref: r.code, text: 'Receipt completed without goods to store', actor });
  }
}

function receiveAgainstOrder(poId, goodsId, qty) {
  run('UPDATE tw_purchase_order_lines SET received_qty = received_qty + ? WHERE po_id = ? AND goods_id = ?', qty, poId, goodsId);
  const po = find('tw_purchase_orders', poId, 'Purchase order');
  const left = one('SELECT SUM(MAX(ordered_qty - received_qty, 0)) n, SUM(received_qty) got FROM tw_purchase_order_lines WHERE po_id = ?', poId);
  if (left.got > 0) update('tw_purchase_orders', poId, { status: move(PURCHASE, po.status, left.n === 0 ? 'received' : 'partially_received', po.code) });
}

/** Confirm that a task's goods are on the shelf. The worker may scan another suitable shelf than the one proposed. */
export const confirmPutaway = (actor, taskId, { locationCode } = {}) => unitOfWork(() => {
  const t = find('tw_putaway_tasks', taskId, 'Put-away task');
  if (t.status === 'done') throw httpError(409, 'These goods are already on the shelf.');
  const lot = find('tw_lots', t.lot_id, 'Lot');
  let target = find('tw_locations', t.to_location_id, 'Location');
  if (locationCode && locationCode !== target.code) {
    const other = one('SELECT * FROM tw_locations WHERE code = ?', locationCode);
    if (!other) throw httpError(404, `No shelf is labelled ${locationCode}.`);
    target = assertFits(other.id, lot.goods_id, t.qty);
  }
  const r = one('SELECT r.* FROM tw_receipts r JOIN tw_receipt_lines l ON l.receipt_id = r.id WHERE l.id = ?', t.receipt_line_id);
  shift({ lotId: t.lot_id, from: t.from_location_id, to: target.id, qty: t.qty, reason: 'putaway', ref: r.code, actor });
  update('tw_putaway_tasks', t.id, { status: 'done', to_location_id: target.id, done_by: actor.id, done_at: now() });
  const open = one(`SELECT COUNT(*) n FROM tw_putaway_tasks p JOIN tw_receipt_lines l ON l.id = p.receipt_line_id WHERE l.receipt_id = ? AND p.status = 'open'`, r.id).n;
  if (r.status === 'putaway' && !open) {
    update('tw_receipts', r.id, { status: move(RECEIPT, r.status, 'completed', r.code), completed_at: now() });
    publish({ type: 'receipt.complete', ref: r.code, text: 'All goods are on their shelves', actor, jobs: ['outbound'], link: `/transit/inbound/${r.id}` });
  }
  return { location: target.code, open };
});

// ───────────────────────── Queries ─────────────────────────

export const listReceipts = () => all(`SELECT r.*, p.name partner, po.code po_code,
    (SELECT COUNT(*) FROM tw_receipt_lines l WHERE l.receipt_id = r.id) lines,
    (SELECT SUM(expected_qty) FROM tw_receipt_lines l WHERE l.receipt_id = r.id) expected_units,
    (SELECT SUM(received_qty) FROM tw_receipt_lines l WHERE l.receipt_id = r.id) received_units
  FROM tw_receipts r JOIN tw_partners p ON p.id = r.partner_id LEFT JOIN tw_purchase_orders po ON po.id = r.po_id
  ORDER BY r.status IN ('completed','cancelled'), COALESCE(r.completed_at, r.expected_at) DESC, r.id DESC LIMIT 200`);

export function getReceipt(id) {
  const r = one(`SELECT r.*, p.name partner, p.contact, p.phone, po.code po_code, u.name created_by_name FROM tw_receipts r JOIN tw_partners p ON p.id = r.partner_id
    LEFT JOIN tw_purchase_orders po ON po.id = r.po_id LEFT JOIN users u ON u.id = r.created_by WHERE r.id = ?`, id);
  if (!r) throw httpError(404, 'Receipt not found.');
  r.lines = all(`SELECT l.*, g.sku, g.name, g.unit, g.barcode, g.storage_class, g.tracks_expiry, t.lot_no, t.expires_on, u.name qc_by_name FROM tw_receipt_lines l JOIN tw_goods g ON g.id = l.goods_id
    LEFT JOIN tw_lots t ON t.id = l.lot_id LEFT JOIN users u ON u.id = l.qc_by WHERE l.receipt_id = ? ORDER BY l.id`, id);
  r.tasks = putawayTasks({ receiptId: id });
  r.onward = one("SELECT id, code, status FROM tw_outbound_orders WHERE receipt_id = ? AND status != 'cancelled'", id) || null;
  return r;
}

export function putawayTasks({ receiptId, openOnly } = {}) {
  return all(`SELECT p.*, r.code receipt, g.name, g.sku, g.unit, g.barcode, t.lot_no, f.code from_code, x.code to_code, x.storage_class, u.name done_by_name
    FROM tw_putaway_tasks p JOIN tw_receipt_lines l ON l.id = p.receipt_line_id JOIN tw_receipts r ON r.id = l.receipt_id JOIN tw_goods g ON g.id = l.goods_id
    JOIN tw_lots t ON t.id = p.lot_id JOIN tw_locations f ON f.id = p.from_location_id JOIN tw_locations x ON x.id = p.to_location_id LEFT JOIN users u ON u.id = p.done_by
    WHERE (? IS NULL OR r.id = ?) AND (? = 0 OR p.status = 'open') ORDER BY p.status DESC, x.code`, receiptId ?? null, receiptId ?? null, openOnly ? 1 : 0);
}
