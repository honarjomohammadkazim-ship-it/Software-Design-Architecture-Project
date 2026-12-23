// HTTP interface of the transit warehouse, mounted at /api/transit. It checks input and permission,
// calls one use case and returns the fresh document. Business rules live in services/ and domain/.
import express from 'express';
import { z } from 'zod';
import { one, all } from '../db.js';
import { httpError } from '../flow.js';
import { requireAuth, requireRole } from '../auth.js';
import { limit, parse, toCsv, upload, qrDataUrl } from '../http.js';
import { can, jobOf, permissionsOf } from './domain/access.js';
import { subscribe } from './domain/events.js';
import { localDay } from './domain/clock.js';
import * as catalog from './services/catalog.js';
import * as inbound from './services/inbound.js';
import * as inventory from './services/inventory.js';
import * as purchasing from './services/purchasing.js';
import * as outbound from './services/outbound.js';
import * as shipping from './services/shipping.js';
import * as people from './services/people.js';
import * as maintenance from './services/maintenance.js';
import * as reports from './services/reports.js';

export const transit = express.Router();
const id = (req) => Number(req.params.id);

const qty = z.number().int().positive().max(1_000_000);
const text = z.string().trim().min(1).max(300);
const optional = z.string().trim().max(300).optional();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'use the form YYYY-MM-DD');
const lines = z.array(z.object({ goodsId: z.number(), qty })).max(100)
  .refine((l) => new Set(l.map((x) => x.goodsId)).size === l.length, 'list each product once');

// ───────────────────────── Without sign-in ─────────────────────────

transit.get('/track/:trackingNo', limit(60), (req, res) => res.json(shipping.publicTracking(req.params.trackingNo)));

transit.post('/webhooks/carrier/:code', limit(120), (req, res) => {
  const event = parse(z.object({
    eventId: text, trackingNo: text, status: z.enum(['in_transit', 'out_for_delivery', 'exception']), place: optional, note: optional,
    lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(),
  }), req.body);
  res.json(shipping.carrierWebhook(req.params.code, { timestamp: req.get('x-timestamp'), signature: req.get('x-signature'), rawBody: req.rawBody, event }));
});

transit.use(requireAuth);

// ───────────────────────── Drivers and staff ─────────────────────────

transit.get('/shipments', requireRole('warehouse', 'admin', 'boss', 'driver'), (req, res) => res.json(shipping.listShipments(req.user)));
transit.get('/shipments/:id', requireRole('warehouse', 'admin', 'boss', 'driver'), (req, res) => res.json(shipping.getShipment(req.user, id(req))));

const driverOrOutbound = (req, res, next) => (req.user.role === 'driver' ? next() : can('shipments.write')(req, res, next));
transit.post('/shipments/:id/position', driverOrOutbound, (req, res) => {
  shipping.driverPosition(req.user, id(req), parse(z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), place: optional }), req.body));
  res.json(shipping.getShipment(req.user, id(req)));
});
transit.post('/shipments/:id/deliver', driverOrOutbound, upload.single('photo'), (req, res) => {
  const b = parse(z.object({ receivedBy: text }), req.body);
  if (req.file && !req.file.mimetype.startsWith('image/')) throw httpError(400, 'The proof of delivery must be a photo.');
  shipping.deliver(req.user, id(req), { ...b, podUrl: req.file && `/uploads/${req.file.filename}` });
  res.json(shipping.getShipment(req.user, id(req)));
});

transit.use(requireRole('warehouse', 'admin', 'boss'));

/** Live events (Server-Sent Events). Work for one job is sent to that job and to managers only. */
transit.get('/stream', (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const job = jobOf(req.user);
  const stop = subscribe((e) => {
    const forMe = !e.jobs?.length || req.user.role === 'boss' || job === 'manager' || e.jobs.includes(job);
    if (forMe) res.write(`data: ${JSON.stringify({ type: e.type, ref: e.ref, text: e.text, link: e.link, at: e.at, by: e.actor?.name })}\n\n`);
  });
  const beat = setInterval(() => res.write(': keep-alive\n\n'), 25_000);
  req.on('close', () => { clearInterval(beat); stop(); });
});

transit.get('/dashboard', (req, res) => res.json(reports.dashboard()));

/** Lists the forms need, and what this person may do. */
transit.get('/options', (req, res) => res.json({
  job: jobOf(req.user), permissions: permissionsOf(req.user), today: localDay(), warehouse: shipping.transitWarehouse(), cities: shipping.CITIES.map((c) => c.name),
  goods: all('SELECT id, sku, barcode, name, unit, storage_class, tracks_expiry FROM tw_goods WHERE active = 1 ORDER BY name'),
  partners: all('SELECT id, code, name, kind, city FROM tw_partners WHERE active = 1 ORDER BY name'),
  drivers: all("SELECT id, name FROM users WHERE role = 'driver' AND status = 'active' ORDER BY name"),
  shelves: all("SELECT id, code, storage_class FROM tw_locations WHERE kind = 'storage' AND active = 1 ORDER BY code"),
}));

// ───────────────────────── Goods registration and partners ─────────────────────────

const goodsBody = z.object({
  sku: z.string().trim().regex(/^[A-Za-z0-9-]{3,24}$/, 'use 3 to 24 letters, digits or dashes'), barcode: z.string().regex(/^\d{8,14}$/, 'use 8 to 14 digits').optional(),
  name: text, category: text, unit: text.default('package'), storageClass: z.enum(['ambient', 'cold', 'hazard']).default('ambient'),
  kg: z.number().positive(), cbm: z.number().positive(), tracksExpiry: z.boolean().default(false),
  reorderPoint: z.number().int().nonnegative().default(0), reorderQty: z.number().int().nonnegative().default(0), active: z.boolean().optional(),
});
transit.get('/goods', (req, res) => res.json(catalog.listGoods()));
transit.post('/goods', can('goods.write'), (req, res) => {
  const newId = catalog.registerGoods(req.user, parse(goodsBody, req.body));
  res.status(201).json(one('SELECT * FROM tw_goods WHERE id = ?', newId));
});
transit.patch('/goods/:id', can('goods.write'), (req, res) => {
  catalog.editGoods(req.user, id(req), parse(goodsBody.omit({ sku: true, barcode: true }), req.body));
  res.json(one('SELECT * FROM tw_goods WHERE id = ?', id(req)));
});

const partnerBody = z.object({ name: text, contact: optional, phone: optional, email: z.string().email().optional(), city: text, address: optional, active: z.boolean().optional() });
transit.get('/partners', (req, res) => res.json(catalog.listPartners()));
transit.post('/partners', can('partners.write'), (req, res) => {
  const newId = catalog.createPartner(req.user, parse(partnerBody.extend({ kind: z.enum(['supplier', 'customer', 'carrier']) }), req.body));
  res.status(201).json(catalog.listPartners().find((p) => p.id === newId));
});
transit.patch('/partners/:id', can('partners.write'), (req, res) => {
  catalog.editPartner(req.user, id(req), parse(partnerBody, req.body));
  res.json(catalog.listPartners().find((p) => p.id === id(req)));
});
transit.get('/partners/:id/webhook', can('people.write'), (req, res) => {
  const p = one("SELECT code, webhook_secret secret FROM tw_partners WHERE id = ? AND kind = 'carrier'", id(req));
  if (!p) throw httpError(404, 'Carrier not found.');
  res.json({ url: `/api/transit/webhooks/carrier/${p.code}`, secret: p.secret });
});

// ───────────────────────── Inbound ─────────────────────────

transit.get('/receipts', (req, res) => res.json(inbound.listReceipts()));
transit.get('/receipts/:id', (req, res) => res.json(inbound.getReceipt(id(req))));
transit.post('/receipts', can('receipts.write'), (req, res) => {
  const b = parse(z.object({
    partnerId: z.number(), poId: z.number().optional(), originCity: optional, finalCity: optional, vehicleRef: optional, driverName: optional,
    expectedAt: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/).optional(), notes: optional, lines: lines.optional(),
  }), req.body);
  res.status(201).json(inbound.getReceipt(inbound.createReceipt(req.user, b)));
});
transit.post('/receipts/:id/arrive', can('receipts.write'), (req, res) => {
  inbound.arrive(req.user, id(req), parse(z.object({ vehicleRef: optional, driverName: optional }), req.body || {}));
  res.json(inbound.getReceipt(id(req)));
});
transit.post('/receipts/:id/cancel', can('receipts.write'), (req, res) => { inbound.cancelReceipt(req.user, id(req)); res.json(inbound.getReceipt(id(req))); });
transit.post('/receipts/:id/lines/:lineId/check', can('receipts.write'), (req, res) => {
  const count = z.number().int().nonnegative().max(1_000_000);
  inbound.inspectLine(req.user, id(req), Number(req.params.lineId), parse(z.object({ receivedQty: count, rejectedQty: count.default(0), lotNo: optional, expiresOn: date.optional(), note: optional }), req.body));
  res.json(inbound.getReceipt(id(req)));
});
transit.post('/receipts/:id/onward', can('outbound.write'), (req, res) => {
  const b = parse(z.object({ customerId: z.number(), dueOn: date, priority: z.number().int().min(1).max(3).optional() }), req.body);
  res.status(201).json(outbound.getOutbound(outbound.createOnward(req.user, id(req), b)));
});
const scanned = z.object({ locationCode: z.string().trim().toUpperCase().max(20).optional() });
transit.get('/putaway', (req, res) => res.json(inbound.putawayTasks({ openOnly: true })));
transit.post('/putaway/:id/confirm', can('stock.move'), (req, res) => res.json(inbound.confirmPutaway(req.user, id(req), parse(scanned, req.body || {}))));

// ───────────────────────── Inventory ─────────────────────────

transit.get('/stock', (req, res) => res.json({
  summary: all('SELECT * FROM tw_v_stock ORDER BY name'),
  rows: inventory.stockRows({ goodsId: Number(req.query.goodsId) || null, locationId: Number(req.query.locationId) || null }),
}));
transit.get('/map', (req, res) => res.json(inventory.warehouseMap()));
transit.get('/ledger', (req, res) => res.json(all(`SELECT m.*, g.sku, g.name, t.lot_no, l.code location, u.name actor FROM tw_stock_ledger m JOIN tw_lots t ON t.id = m.lot_id JOIN tw_goods g ON g.id = t.goods_id
  JOIN tw_locations l ON l.id = m.location_id LEFT JOIN users u ON u.id = m.actor_id WHERE (? IS NULL OR g.id = ?) AND (? IS NULL OR m.reason = ?) ORDER BY m.id DESC LIMIT 300`,
Number(req.query.goodsId) || null, Number(req.query.goodsId) || null, req.query.reason || null, req.query.reason || null)));
transit.get('/reconcile', can('stocktake.count'), (req, res) => res.json(inventory.reconcile()));

const done = (res) => res.json({ ok: true });
transit.post('/stock/transfer', can('stock.move'), (req, res) => {
  inventory.transfer(req.user, parse(z.object({ lotId: z.number(), fromId: z.number(), toId: z.number(), qty, note: optional }), req.body)); done(res);
});
transit.post('/stock/adjust', can('stock.adjust'), (req, res) => {
  inventory.adjust(req.user, parse(z.object({ lotId: z.number(), locationId: z.number(), delta: z.number().int(), note: text }), req.body)); done(res);
});
transit.post('/stock/quarantine', can('stock.adjust'), (req, res) => {
  inventory.resolveQuarantine(req.user, parse(z.object({ lotId: z.number(), locationId: z.number(), qty, decision: z.enum(['release', 'scrap']), toId: z.number().optional(), note: text }), req.body)); done(res);
});

const stocktake = (n) => {
  const s = one('SELECT t.*, u.name created_by_name, a.name approved_by_name FROM tw_stocktakes t LEFT JOIN users u ON u.id = t.created_by LEFT JOIN users a ON a.id = t.approved_by WHERE t.id = ?', n);
  if (!s) throw httpError(404, 'Stocktake not found.');
  s.lines = all(`SELECT l.*, g.sku, g.name, g.unit, t.lot_no, x.code location, u.name counted_by_name FROM tw_stocktake_lines l JOIN tw_lots t ON t.id = l.lot_id JOIN tw_goods g ON g.id = t.goods_id
    JOIN tw_locations x ON x.id = l.location_id LEFT JOIN users u ON u.id = l.counted_by WHERE l.stocktake_id = ? ORDER BY x.code, g.name`, n);
  // a blind count: the expected number is hidden until the line has been counted
  if (s.status === 'counting') for (const l of s.lines) if (l.counted_qty == null) l.system_qty = null;
  return s;
};
transit.get('/stocktakes', (req, res) => res.json(all(`SELECT t.*, u.name created_by_name, (SELECT COUNT(*) FROM tw_stocktake_lines l WHERE l.stocktake_id = t.id) lines,
  (SELECT COUNT(*) FROM tw_stocktake_lines l WHERE l.stocktake_id = t.id AND counted_qty IS NOT NULL) counted,
  (SELECT COUNT(*) FROM tw_stocktake_lines l WHERE l.stocktake_id = t.id AND counted_qty != system_qty) differences FROM tw_stocktakes t LEFT JOIN users u ON u.id = t.created_by ORDER BY t.id DESC`)));
transit.get('/stocktakes/:id', (req, res) => res.json(stocktake(id(req))));
transit.post('/stocktakes', can('stocktake.count'), (req, res) => res.status(201).json(stocktake(inventory.openStocktake(req.user, parse(z.object({ zone: z.string().min(1).max(4) }), req.body)))));
transit.post('/stocktakes/:id/lines/:lineId', can('stocktake.count'), (req, res) => {
  inventory.countLine(req.user, id(req), Number(req.params.lineId), parse(z.object({ countedQty: z.number().int().nonnegative().max(1_000_000) }), req.body).countedQty);
  res.json(stocktake(id(req)));
});
transit.post('/stocktakes/:id/approve', can('stocktake.approve'), (req, res) => { inventory.approveStocktake(req.user, id(req)); res.json(stocktake(id(req))); });

// ───────────────────────── Purchasing ─────────────────────────

transit.get('/purchasing', (req, res) => res.json(purchasing.purchasing()));
transit.post('/replenishment', can('purchase.write'), (req, res) => {
  purchasing.createRequest(req.user, parse(z.object({ goodsId: z.number(), qty, reason: text }), req.body)); res.status(201).json(purchasing.purchasing());
});
transit.post('/replenishment/low-stock', can('purchase.write'), (req, res) => res.json({ created: purchasing.requestAllLow(req.user) }));
transit.post('/replenishment/:id/reject', can('purchase.approve'), (req, res) => { purchasing.rejectRequest(req.user, id(req)); res.json(purchasing.purchasing()); });
transit.post('/purchase-orders', can('purchase.write'), (req, res) => {
  const newId = purchasing.createPurchaseOrder(req.user, parse(z.object({ supplierId: z.number(), expectedOn: date.optional(), lines: lines.optional(), requestIds: z.array(z.number()).optional() }), req.body));
  res.status(201).json(one('SELECT * FROM tw_purchase_orders WHERE id = ?', newId));
});
transit.post('/purchase-orders/:id/status', can('purchase.approve'), (req, res) => {
  purchasing.setPurchaseStatus(req.user, id(req), parse(z.object({ status: z.enum(['approved', 'cancelled']) }), req.body).status); res.json(purchasing.purchasing());
});

// ───────────────────────── Outbound ─────────────────────────

const ids = z.array(z.number()).min(1).max(100);
transit.get('/outbound', (req, res) => res.json(outbound.listOutbound()));
transit.get('/outbound/:id', (req, res) => res.json(outbound.getOutbound(id(req))));
transit.post('/outbound', can('outbound.write'), (req, res) => {
  const b = parse(z.object({ customerId: z.number(), destCity: z.enum(shipping.CITIES.map((c) => c.name)).optional(), destAddress: optional, priority: z.number().int().min(1).max(3).optional(), dueOn: date, lines: lines.min(1) }), req.body);
  res.status(201).json(outbound.getOutbound(outbound.createOutbound(req.user, b)));
});
transit.post('/outbound/allocate', can('outbound.write'), (req, res) => {
  const b = parse(z.object({ orderIds: ids, rule: z.enum(['fefo', 'fifo']).default('fefo') }), req.body);
  res.json(outbound.allocateOrders(req.user, b.orderIds, b.rule));
});
transit.post('/outbound/:id/release', can('outbound.write'), (req, res) => { outbound.withdrawOrder(req.user, id(req), 'new'); res.json(outbound.getOutbound(id(req))); });
transit.post('/outbound/:id/cancel', can('outbound.write'), (req, res) => { outbound.withdrawOrder(req.user, id(req), 'cancelled'); res.json(outbound.getOutbound(id(req))); });
transit.post('/waves', can('outbound.write'), (req, res) => {
  const newId = outbound.createWave(req.user, parse(z.object({ orderIds: ids }), req.body).orderIds);
  res.status(201).json(one('SELECT * FROM tw_waves WHERE id = ?', newId));
});
transit.get('/picks', (req, res) => res.json(outbound.pickTasks({ openOnly: true })));
transit.post('/picks/:id/confirm', can('outbound.write'), (req, res) => res.json(outbound.confirmPick(req.user, id(req), parse(scanned, req.body || {}))));
transit.post('/outbound/:id/pack', can('outbound.write'), (req, res) => {
  outbound.packOrder(req.user, id(req), parse(z.object({ packages: z.array(z.object({ units: qty, kg: z.number().positive().optional() })).min(1).max(200) }), req.body).packages);
  res.json(outbound.getOutbound(id(req)));
});

// ───────────────────────── Shipments ─────────────────────────

transit.post('/shipments', can('shipments.write'), (req, res) => {
  const newId = shipping.createShipment(req.user, parse(z.object({ orderIds: ids, carrierId: z.number(), vehicleRef: optional, driverId: z.number().optional() }), req.body));
  res.status(201).json(shipping.getShipment(req.user, newId));
});
transit.post('/shipments/:id/dispatch', can('shipments.write'), (req, res) => { shipping.dispatch(req.user, id(req)); res.json(shipping.getShipment(req.user, id(req))); });
transit.post('/shipments/:id/status', can('shipments.write'), (req, res) => {
  shipping.updateStatus(req.user, id(req), parse(z.object({ status: z.enum(['in_transit', 'out_for_delivery', 'exception']), place: optional, note: optional }), req.body));
  res.json(shipping.getShipment(req.user, id(req)));
});

// ───────────────────────── Labels and scanning ─────────────────────────

/** Printable labels: shelves of a zone, products, or the packages of an order. */
transit.get('/labels', async (req, res, next) => {
  try {
    const rows = {
      shelves: () => all("SELECT code, 'Zone ' || zone || ' · ' || storage_class title, 'Room for ' || capacity || ' units' sub FROM tw_locations WHERE zone = ? AND kind = 'storage' ORDER BY code", String(req.query.zone || 'A')),
      goods: () => all('SELECT barcode code, name title, sku sub FROM tw_goods WHERE active = 1 ORDER BY name'),
      packages: () => all(`SELECT k.code, o.dest_city title, p.name || ' · ' || k.units || ' units · ' || k.kg || ' kg' sub FROM tw_packages k JOIN tw_outbound_orders o ON o.id = k.order_id
        JOIN tw_partners p ON p.id = o.customer_id WHERE o.id = ? ORDER BY k.id`, Number(req.query.orderId) || 0),
    }[req.query.type];
    if (!rows) throw httpError(400, 'Choose shelves, goods or packages.');
    res.json(await Promise.all(rows().map(async (r) => ({ ...r, qr: await qrDataUrl(r.code) }))));
  } catch (e) { next(e); }
});

/** One search for anything with a code on it. */
transit.get('/lookup/:code', (req, res) => {
  const code = req.params.code.trim().toUpperCase();
  const go = (type, title, link, extra) => res.json({ type, code, title, link, ...extra });
  const loc = one('SELECT * FROM tw_locations WHERE code = ?', code);
  if (loc) return go('shelf', `${loc.kind === 'storage' ? 'Shelf' : 'Area'} ${loc.code}`, '/transit/inventory', { stock: inventory.stockRows({ locationId: loc.id }) });
  const goods = one('SELECT * FROM tw_goods WHERE barcode = ? OR sku = ?', code, code);
  if (goods) return go('product', goods.name, '/transit/goods', { stock: inventory.stockRows({ goodsId: goods.id }) });
  const lot = one('SELECT t.*, g.name FROM tw_lots t JOIN tw_goods g ON g.id = t.goods_id WHERE upper(t.lot_no) = ?', code);
  if (lot) return go('lot', `${lot.name}, lot ${lot.lot_no}`, '/transit/inventory', { stock: inventory.stockRows({ goodsId: lot.goods_id }).filter((s) => s.lot_id === lot.id) });
  const r = one('SELECT * FROM tw_receipts WHERE code = ?', code);
  if (r) return go('receipt', `Receipt ${r.code}`, `/transit/inbound/${r.id}`);
  const o = one('SELECT o.* FROM tw_outbound_orders o LEFT JOIN tw_packages k ON k.order_id = o.id WHERE o.code = ? OR k.code = ?', code, code);
  if (o) return go('delivery', `Delivery ${o.code} to ${o.dest_city}`, `/transit/outbound/${o.id}`);
  const s = one('SELECT * FROM tw_shipments WHERE code = ? OR tracking_no = ?', code, code);
  if (s) return go('shipment', `Shipment ${s.code} to ${s.dest_city}`, `/transit/shipments/${s.id}`);
  throw httpError(404, `Nothing in the warehouse has the code ${code}.`);
});

// ───────────────────────── People, equipment, reports ─────────────────────────

const employee = z.object({
  name: text, job: z.enum(['manager', 'inbound', 'inventory', 'outbound', 'technician']), shift: z.enum(['day', 'evening', 'night']), phone: optional, forkliftLicence: z.boolean().default(false),
});
transit.get('/employees', (req, res) => res.json(people.listEmployees()));
transit.post('/employees', can('people.write'), (req, res) => {
  people.addEmployee(req.user, parse(employee.extend({ email: z.string().email().optional(), password: z.string().min(8).optional(), hiredOn: date.optional() }), req.body));
  res.status(201).json(people.listEmployees());
});
transit.patch('/employees/:id', can('people.write'), (req, res) => {
  people.editEmployee(req.user, id(req), parse(employee.extend({ status: z.enum(['active', 'on_leave', 'left']) }), req.body)); res.json(people.listEmployees());
});

const equipment = (res) => res.json({ equipment: maintenance.listEquipment(), workOrders: maintenance.listWorkOrders() });
transit.get('/equipment', (req, res) => equipment(res));
transit.post('/equipment/plan', can('equipment.service'), (req, res) => { maintenance.planService(req.user); equipment(res); });
transit.post('/equipment/:id/report', can('equipment.report'), (req, res) => {
  maintenance.reportProblem(req.user, id(req), parse(z.object({ problem: text, outOfUse: z.boolean().default(false) }), req.body)); equipment(res);
});
transit.post('/work-orders/:id/start', can('equipment.service'), (req, res) => { maintenance.startWork(req.user, id(req)); equipment(res); });
transit.post('/work-orders/:id/finish', can('equipment.service'), (req, res) => { maintenance.finishWork(req.user, id(req), parse(z.object({ resolution: text }), req.body)); equipment(res); });

transit.get('/reports/:kind', (req, res) => {
  const kind = parse(z.enum(['daily', 'monthly']), req.params.kind);
  res.json(reports.report(kind, parse(date.default(localDay()), req.query.date)));
});
transit.get('/export/:type', (req, res) => {
  const rows = reports.exportRows(req.params.type);
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="transit-${req.params.type}-${localDay()}.csv"` });
  res.send(toCsv(rows));
});
