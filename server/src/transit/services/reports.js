// Operational reports. Everything is computed from the ledger and the documents; nothing is stored twice.
import { one, all } from '../../db.js';
import { httpError } from '../../flow.js';
import { LOCAL_OFFSET, localDay } from '../domain/clock.js';
import { belowReorderPoint } from './purchasing.js';
import { expiring, stockRows } from './inventory.js';
import { listEquipment } from './maintenance.js';

const local = (column) => `date(${column}, '${LOCAL_OFFSET}')`;
const round = (n, d = 1) => (n == null ? null : +n.toFixed(d));

/** Figures for the days from..to (inclusive, warehouse time). */
function figures(from, to) {
  const range = [from, to];
  const moved = Object.fromEntries(all(`SELECT reason, SUM(ABS(delta)) units, COUNT(*) n FROM tw_stock_ledger WHERE ${local('created_at')} BETWEEN ? AND ? AND reason IN ('receive','quarantine','dispatch','adjust','stocktake','scrap') GROUP BY reason`, ...range).map((r) => [r.reason, r]));
  const u = (k) => moved[k]?.units || 0;
  const receipts = one(`SELECT COUNT(*) n, AVG((julianday(completed_at) - julianday(arrived_at)) * 24) hours FROM tw_receipts WHERE status = 'completed' AND ${local('completed_at')} BETWEEN ? AND ?`, ...range);
  const qc = one(`SELECT SUM(l.received_qty) received, SUM(l.rejected_qty) rejected FROM tw_receipt_lines l JOIN tw_receipts r ON r.id = l.receipt_id WHERE l.qc_status != 'pending' AND ${local('r.arrived_at')} BETWEEN ? AND ?`, ...range);
  const shipped = one(`SELECT COUNT(DISTINCT o.id) n, AVG((julianday(s.dispatched_at) - julianday(o.created_at)) * 24) hours, 100.0 * SUM(${local('s.dispatched_at')} <= o.due_on) / COUNT(*) on_time
    FROM tw_outbound_orders o JOIN tw_shipments s ON s.id = o.shipment_id WHERE ${local('s.dispatched_at')} BETWEEN ? AND ?`, ...range);
  const delivered = one(`SELECT COUNT(*) n FROM tw_shipments WHERE ${local('delivered_at')} BETWEEN ? AND ?`, ...range).n;
  const count = one(`SELECT COUNT(*) n, SUM(l.counted_qty = l.system_qty) ok FROM tw_stocktake_lines l JOIN tw_stocktakes t ON t.id = l.stocktake_id WHERE t.status = 'posted' AND ${local('t.posted_at')} BETWEEN ? AND ?`, ...range);
  return {
    inboundUnits: u('receive') + u('quarantine'), outboundUnits: u('dispatch'), receiptsCompleted: receipts.n, dockToStockHours: round(receipts.hours),
    rejectRate: qc.received ? round((100 * qc.rejected) / qc.received, 2) : null, ordersShipped: shipped.n, orderCycleHours: round(shipped.hours), onTimePercent: round(shipped.on_time),
    shipmentsDelivered: delivered, correctedUnits: u('adjust') + u('stocktake'), scrappedUnits: u('scrap'), countAccuracy: count.n ? round((100 * count.ok) / count.n) : null,
  };
}

const series = (from, to) => all(`WITH RECURSIVE d(day) AS (SELECT ? UNION ALL SELECT date(day, '+1 day') FROM d WHERE day < ?),
    m AS (SELECT ${local('created_at')} day, SUM(CASE WHEN reason IN ('receive','quarantine') THEN delta ELSE 0 END) inbound, SUM(CASE WHEN reason = 'dispatch' THEN -delta ELSE 0 END) outbound
          FROM tw_stock_ledger GROUP BY 1)
  SELECT d.day, COALESCE(m.inbound, 0) inbound, COALESCE(m.outbound, 0) outbound FROM d LEFT JOIN m ON m.day = d.day`, from, to);

/** Pareto classes by dispatched units: A = first 80 %, B = next 15 %, C = the rest. */
function abc(from, to) {
  const rows = all(`SELECT g.sku, g.name, -SUM(l.delta) units FROM tw_stock_ledger l JOIN tw_lots t ON t.id = l.lot_id JOIN tw_goods g ON g.id = t.goods_id
    WHERE l.reason = 'dispatch' AND ${local('l.created_at')} BETWEEN ? AND ? GROUP BY g.id ORDER BY units DESC`, from, to);
  const total = rows.reduce((s, r) => s + r.units, 0);
  let before = 0;
  return rows.map((r) => {
    const cls = before < 0.8 * total ? 'A' : before < 0.95 * total ? 'B' : 'C';
    before += r.units;
    return { ...r, share: round((100 * r.units) / total), class: cls };
  });
}

export function report(kind, date) {
  let from; let to; let prev;
  if (kind === 'daily') {
    from = to = date;
    const p = one("SELECT date(?, '-1 day') d", date).d;
    prev = [p, p];
  } else {
    const m = one("SELECT date(?, 'start of month') a, date(?, 'start of month', '+1 month', '-1 day') b, date(?, 'start of month', '-1 month') c, date(?, 'start of month', '-1 day') d", date, date, date, date);
    [from, to, prev] = [m.a, m.b, [m.c, m.d]];
  }
  if (!from) throw httpError(400, 'Choose a valid date.');
  const seriesFrom = kind === 'daily' ? one("SELECT date(?, '-13 day') d", date).d : from;
  return {
    kind, from, to, figures: figures(from, to), previous: figures(...prev), series: series(seriesFrom, to), abc: abc(from, to),
    staff: all(`SELECT u.name, e.job, COUNT(*) movements, SUM(CASE WHEN l.delta > 0 THEN l.delta ELSE 0 END) units FROM tw_stock_ledger l JOIN users u ON u.id = l.actor_id LEFT JOIN tw_employees e ON e.user_id = u.id
      WHERE ${local('l.created_at')} BETWEEN ? AND ? GROUP BY u.id ORDER BY movements DESC`, from, to),
    destinations: all(`SELECT s.dest_city city, COUNT(*) shipments, SUM((SELECT SUM(l.qty) FROM tw_outbound_lines l JOIN tw_outbound_orders o ON o.id = l.order_id WHERE o.shipment_id = s.id)) units
      FROM tw_shipments s WHERE ${local('s.dispatched_at')} BETWEEN ? AND ? GROUP BY city ORDER BY units DESC`, from, to),
  };
}

export function dashboard() {
  const day = localDay();
  const n = (sql) => one(sql).n;
  const space = one("SELECT SUM(l.capacity) capacity, (SELECT COALESCE(SUM(s.qty), 0) FROM tw_stock s JOIN tw_locations x ON x.id = s.location_id WHERE x.kind = 'storage') used FROM tw_locations l WHERE l.kind = 'storage' AND l.active = 1");
  return {
    today: figures(day, day), yesterday: figures(localDay(-1), localDay(-1)), space, series: series(localDay(-29), day),
    waiting: {
      expected: n("SELECT COUNT(*) n FROM tw_receipts WHERE status = 'expected'"), checking: n("SELECT COUNT(*) n FROM tw_receipts WHERE status IN ('arrived','inspecting')"),
      putaway: n("SELECT COUNT(*) n FROM tw_putaway_tasks WHERE status = 'open'"), toAllocate: n("SELECT COUNT(*) n FROM tw_outbound_orders WHERE status = 'new'"),
      toPick: n("SELECT COUNT(*) n FROM tw_pick_tasks t JOIN tw_outbound_lines l ON l.id = t.order_line_id JOIN tw_outbound_orders o ON o.id = l.order_id WHERE t.status = 'reserved' AND o.status = 'picking'"),
      toPack: n("SELECT COUNT(*) n FROM tw_outbound_orders WHERE status = 'picked'"), toLoad: n("SELECT COUNT(*) n FROM tw_outbound_orders WHERE status = 'packed'"),
      onRoad: n("SELECT COUNT(*) n FROM tw_shipments WHERE status IN ('in_transit','out_for_delivery','exception')"),
    },
    alerts: {
      low: belowReorderPoint(), expiring: expiring(30), overdue: all("SELECT id, code, dest_city, due_on, status FROM tw_outbound_orders WHERE status NOT IN ('shipped','delivered','cancelled') AND due_on < ? ORDER BY due_on", day),
      exceptions: all("SELECT id, code, dest_city FROM tw_shipments WHERE status = 'exception'"), equipment: listEquipment().filter((e) => e.status !== 'working' || e.days_left < 0),
      quarantine: stockRows().filter((s) => s.kind === 'quarantine'),
    },
    latest: all("SELECT a.action, a.entity_id ref, json_extract(a.detail, '$.text') text, a.created_at, u.name actor FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id WHERE a.entity = 'transit' ORDER BY a.id DESC LIMIT 12"),
  };
}

const EXPORTS = {
  stock: `SELECT g.sku, g.name, t.lot_no, t.expires_on, l.code location, s.qty, s.reserved FROM tw_stock s JOIN tw_lots t ON t.id = s.lot_id JOIN tw_goods g ON g.id = t.goods_id JOIN tw_locations l ON l.id = s.location_id ORDER BY g.sku, l.code`,
  ledger: `SELECT m.created_at, m.reason, m.ref, g.sku, t.lot_no, l.code location, m.delta, u.name actor, m.note FROM tw_stock_ledger m JOIN tw_lots t ON t.id = m.lot_id JOIN tw_goods g ON g.id = t.goods_id JOIN tw_locations l ON l.id = m.location_id LEFT JOIN users u ON u.id = m.actor_id ORDER BY m.id DESC`,
  receipts: `SELECT r.code, p.name partner, r.origin_city, r.final_city, r.status, r.expected_at, r.arrived_at, r.completed_at, g.sku, l.expected_qty, l.received_qty, l.rejected_qty, l.qc_status FROM tw_receipts r JOIN tw_partners p ON p.id = r.partner_id JOIN tw_receipt_lines l ON l.receipt_id = r.id JOIN tw_goods g ON g.id = l.goods_id ORDER BY r.id DESC`,
  deliveries: `SELECT o.code, p.name customer, o.dest_city, o.priority, o.due_on, o.status, g.sku, l.qty, s.code shipment, s.tracking_no FROM tw_outbound_orders o JOIN tw_partners p ON p.id = o.customer_id JOIN tw_outbound_lines l ON l.order_id = o.id JOIN tw_goods g ON g.id = l.goods_id LEFT JOIN tw_shipments s ON s.id = o.shipment_id ORDER BY o.id DESC`,
  shipments: `SELECT s.code, s.tracking_no, p.name carrier, s.dest_city, s.route_km, s.status, s.dispatched_at, s.eta, s.delivered_at, s.received_by FROM tw_shipments s JOIN tw_partners p ON p.id = s.carrier_id ORDER BY s.id DESC`,
};
export function exportRows(type) {
  if (!EXPORTS[type]) throw httpError(400, 'Unknown export.');
  return all(EXPORTS[type]);
}
