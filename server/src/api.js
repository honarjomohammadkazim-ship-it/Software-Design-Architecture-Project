import express from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { one, all, run, insert, update } from './db.js';
import { config } from './config.js';
import {
  requireAuth, requireRole, issueTokens, rotateRefresh, publicUser, hashPassword, checkPassword, newPublicId,
  upsertIdentity, verifyGoogle, verifyFacebook, requestOtp, verifyOtp, sha, ROLES, STAFF,
} from './auth.js';
import { STATUSES, PIPELINE, transition, audit, httpError, emit, nowSql, notify } from './flow.js';
import {
  priceOrder, createOrder, scheduleInspection, completeInspection, payOrder, lookupUnit, allowedScanActions,
  scan, planOutbound, dispatchShipment, confirmDelivery, ingestDevicePosition, DEFAULT_CHECKLIST, priceFor, advanceShipment,
} from './ops.js';
import { WAREHOUSE, quote } from './geo.js';
import { limit, parse, upload, toCsv, qrDataUrl } from './http.js';
import { transit } from './transit/routes.js';

export const api = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ───────────────────────── Public ─────────────────────────

api.get('/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

api.get('/meta', (req, res) => {
  res.json({
    provinces: all('SELECT * FROM provinces ORDER BY name'),
    destinations: all('SELECT * FROM destinations ORDER BY country, city'),
    categories: all('SELECT * FROM categories ORDER BY name'),
    statuses: STATUSES.map(([key, label, owner]) => ({ key, label, owner })),
    pipeline: PIPELINE,
    warehouse: WAREHOUSE,
    auth: {
      google: !!config.google.clientId, googleClientId: config.google.clientId || null,
      facebook: !!(config.facebook.appId && config.facebook.appSecret), facebookAppId: config.facebook.appId || null,
      sms: config.otp.smsProvider, email: config.otp.emailProvider, devAuth: config.devAuth,
    },
    payments: config.payments.provider,
    checklist: DEFAULT_CHECKLIST,
  });
});

const productSelect = `SELECT p.*, c.name company, c.city company_city, c.verified, c.rating, c.kind company_kind, pr.name province, pr.code province_code,
  cat.name category, cat.slug category_slug,
  (SELECT MIN(unit_price_cents) FROM price_tiers t WHERE t.product_id = p.id) price_from,
  (SELECT MAX(unit_price_cents) FROM price_tiers t WHERE t.product_id = p.id) price_to,
  (SELECT COALESCE(SUM(oi.quantity),0) FROM order_items oi WHERE oi.product_id = p.id) sold
  FROM products p JOIN companies c ON c.id = p.company_id JOIN provinces pr ON pr.id = c.province_id JOIN categories cat ON cat.id = p.category_id`;

api.get('/products', (req, res) => {
  const where = ['p.active = 1'];
  const args = [];
  if (req.query.q) { where.push('(p.title LIKE ? OR c.name LIKE ? OR p.description LIKE ?)'); const q = `%${req.query.q}%`; args.push(q, q, q); }
  if (req.query.category) { where.push('cat.slug = ?'); args.push(req.query.category); }
  if (req.query.province) { where.push('pr.code = ?'); args.push(req.query.province); }
  if (req.query.company) { where.push('c.id = ?'); args.push(Number(req.query.company)); }
  if (req.query.verified) where.push('c.verified = 1');
  const sort = { price: 'price_from ASC', popular: 'sold DESC', new: 'p.id DESC' }[req.query.sort] || 'c.verified DESC, sold DESC';
  res.json(all(`${productSelect} WHERE ${where.join(' AND ')} ORDER BY ${sort} LIMIT 200`, ...args));
});

api.get('/products/:id', (req, res) => {
  const p = one(`${productSelect} WHERE p.id = ?`, req.params.id);
  if (!p) throw httpError(404, 'Product not found');
  p.tiers = all('SELECT min_qty, unit_price_cents FROM price_tiers WHERE product_id = ? ORDER BY min_qty', p.id);
  p.companyInfo = one('SELECT c.*, pr.name province, pr.capital FROM companies c JOIN provinces pr ON pr.id = c.province_id WHERE c.id = ?', p.company_id);
  p.inspectionsPassed = one(`SELECT COUNT(*) n FROM inspections i JOIN orders o ON o.id = i.order_id WHERE o.company_id = ? AND i.status = 'passed'`, p.company_id).n;
  p.related = all(`${productSelect} WHERE p.active = 1 AND p.category_id = ? AND p.id != ? LIMIT 6`, p.category_id, p.id);
  res.json(p);
});

api.get('/companies', (req, res) => {
  res.json(all(`SELECT c.*, pr.name province, pr.capital, (SELECT COUNT(*) FROM products p WHERE p.company_id = c.id) products
    FROM companies c JOIN provinces pr ON pr.id = c.province_id ORDER BY c.verified DESC, c.rating DESC`));
});

api.get('/companies/:id', (req, res) => {
  const c = one('SELECT c.*, pr.name province, pr.capital FROM companies c JOIN provinces pr ON pr.id = c.province_id WHERE c.id = ?', req.params.id);
  if (!c) throw httpError(404, 'Supplier not found');
  c.products = all(`${productSelect} WHERE p.company_id = ? AND p.active = 1`, c.id);
  c.stats = one(`SELECT COUNT(*) orders, SUM(CASE WHEN i.status='passed' THEN 1 ELSE 0 END) passed, SUM(CASE WHEN i.status='failed' THEN 1 ELSE 0 END) failed
    FROM orders o LEFT JOIN inspections i ON i.order_id = o.id WHERE o.company_id = ?`, c.id);
  res.json(c);
});

api.post('/quote', (req, res) => {
  const body = parse(z.object({ items: z.array(z.object({ productId: z.number(), quantity: z.number() })).min(1), destinationId: z.number(), mode: z.enum(['truck', 'rail', 'air', 'sea']) }), req.body);
  const p = priceOrder(body);
  res.json({ ...p, dest: p.dest, lines: p.lines.map((l) => ({ productId: l.product.id, title: l.product.title, quantity: l.quantity, unitPriceCents: l.unitPriceCents, cartons: l.cartons })) });
});

api.get('/quote/modes', (req, res) => {
  const d = one('SELECT * FROM destinations WHERE id = ?', req.query.destinationId);
  if (!d) throw httpError(404, 'Destination not found');
  const kg = Number(req.query.kg || 100);
  res.json(d.modes.split(',').map((m) => ({ mode: m, ...quote(d, m, kg) })));
});

// ───────────────────────── Auth ─────────────────────────

api.post('/auth/register', wrap(async (req, res) => {
  const b = parse(z.object({
    name: z.string().min(2), email: z.string().email().optional(), phone: z.string().optional(), password: z.string().min(8, 'Use at least 8 characters'),
    role: z.enum(['buyer', 'seller']).default('buyer'), country: z.string().optional(),
    company: z.object({ name: z.string().min(2), provinceId: z.number(), city: z.string().min(2), kind: z.enum(['manufacturer', 'wholesaler', 'trading']) }).optional(),
  }), req.body);
  if (!b.email && !b.phone) throw httpError(400, 'Add an email address or a phone number.');
  if (b.email && one('SELECT id FROM users WHERE email = ?', b.email.toLowerCase())) throw httpError(409, 'An account with this email already exists. Sign in instead.');
  if (b.phone && one('SELECT id FROM users WHERE phone = ?', b.phone)) throw httpError(409, 'An account with this phone number already exists. Sign in instead.');
  let companyId = null;
  if (b.role === 'seller') {
    if (!b.company) throw httpError(400, 'Sellers need to add their company details.');
    const prov = one('SELECT * FROM provinces WHERE id = ?', b.company.provinceId);
    companyId = insert('companies', { name: b.company.name, kind: b.company.kind, province_id: prov.id, city: b.company.city, lat: prov.lat + (Math.random() - 0.5) * 0.2, lng: prov.lng + (Math.random() - 0.5) * 0.2 });
  }
  const id = insert('users', {
    public_id: newPublicId(), name: b.name, email: b.email?.toLowerCase() || null, phone: b.phone || null,
    password_hash: hashPassword(b.password), role: b.role, company_id: companyId, country: b.country || null,
  });
  insert('auth_identities', { user_id: id, provider: 'password', provider_uid: b.email?.toLowerCase() || b.phone });
  audit(id, 'user.register', 'user', id);
  res.status(201).json(issueTokens(one('SELECT * FROM users WHERE id = ?', id)));
}));

api.post('/auth/login', limit(30), (req, res) => {
  const b = parse(z.object({ identifier: z.string().min(3), password: z.string().min(1) }), req.body);
  const idf = b.identifier.trim().toLowerCase();
  const u = one('SELECT * FROM users WHERE email = ? OR phone = ? OR public_id = ?', idf, b.identifier.trim(), b.identifier.trim().toUpperCase());
  if (!u || !checkPassword(b.password, u.password_hash)) throw httpError(401, 'That email or password is not right.');
  if (u.status !== 'active') throw httpError(403, 'This account is suspended. Contact Global Trade support.');
  audit(u.id, 'user.login', 'user', u.id, null, req.ip);
  res.json(issueTokens(u));
});

api.post('/auth/otp/request', wrap(async (req, res) => {
  const b = parse(z.object({ target: z.string().min(5) }), req.body);
  res.json(await requestOtp(b.target));
}));

api.post('/auth/otp/verify', wrap(async (req, res) => {
  const b = parse(z.object({ target: z.string(), code: z.string().length(6), name: z.string().optional() }), req.body);
  const { target, channel } = await verifyOtp(b.target, b.code);
  const user = upsertIdentity(channel === 'sms' ? 'phone' : 'email_otp', target, channel === 'sms' ? { phone: target, name: b.name } : { email: target, name: b.name });
  res.json(issueTokens(user));
}));

api.post('/auth/google', wrap(async (req, res) => {
  const p = await verifyGoogle(req.body || {});
  res.json(issueTokens(upsertIdentity('google', p.uid, p)));
}));

api.post('/auth/facebook', wrap(async (req, res) => {
  const p = await verifyFacebook(req.body || {});
  res.json(issueTokens(upsertIdentity('facebook', p.uid, p)));
}));

api.post('/auth/refresh', (req, res) => res.json(rotateRefresh(req.body?.refreshToken)));
api.post('/auth/logout', (req, res) => {
  if (req.body?.refreshToken) run('UPDATE refresh_tokens SET revoked_at = ? WHERE token_hash = ?', nowSql(), sha(req.body.refreshToken));
  res.json({ ok: true });
});

// The transit warehouse module has its own sign-in rules (public tracking, carrier webhook)
api.use('/transit', transit);

// Everything below needs a signed-in user
api.use(requireAuth);

api.get('/me', (req, res) => res.json(publicUser(req.user)));
api.patch('/me', (req, res) => {
  const b = parse(z.object({ name: z.string().min(2).optional(), country: z.string().optional(), language: z.enum(['en', 'zh', 'fa', 'ps', 'ur', 'ar']).optional() }), req.body);
  update('users', req.user.id, b);
  res.json(publicUser(one('SELECT * FROM users WHERE id = ?', req.user.id)));
});

api.post('/uploads', upload.single('file'), (req, res) => {
  if (!req.file) throw httpError(400, 'Choose a photo or video file.');
  res.status(201).json({ url: `/uploads/${req.file.filename}`, type: req.file.mimetype });
});

// ───────────────────────── Orders ─────────────────────────

function orderScope(user) {
  switch (user.role) {
    case 'buyer': return ['o.buyer_id = ?', [user.id]];
    case 'seller': return ['o.company_id = ?', [user.company_id]];
    case 'support': return ['c.province_id = ?', [user.province_id]];
    default: return ['1 = 1', []];
  }
}

function canSeeOrder(user, order) {
  if (STAFF.includes(user.role) && user.role !== 'support') return true;
  if (user.role === 'buyer') return order.buyer_id === user.id;
  if (user.role === 'seller') return order.company_id === user.company_id;
  if (user.role === 'support') return one('SELECT province_id FROM companies WHERE id = ?', order.company_id).province_id === user.province_id;
  return false;
}

const orderListSelect = `SELECT o.*, c.name company, c.city company_city, pr.name province, d.city dest_city, d.country dest_country, d.country_code,
  u.name buyer, (SELECT p.image_url FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = o.id LIMIT 1) image_url,
  (SELECT p.title FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = o.id LIMIT 1) first_item,
  (SELECT COUNT(*) FROM goods_units g WHERE g.order_id = o.id) cartons
  FROM orders o JOIN companies c ON c.id = o.company_id JOIN provinces pr ON pr.id = c.province_id
  JOIN destinations d ON d.id = o.destination_id JOIN users u ON u.id = o.buyer_id`;

api.get('/orders', (req, res) => {
  const [w, a] = orderScope(req.user);
  const extra = req.query.status ? ' AND o.status = ?' : '';
  const args = req.query.status ? [...a, req.query.status] : a;
  res.json(all(`${orderListSelect} WHERE ${w}${extra} ORDER BY o.updated_at DESC LIMIT 300`, ...args));
});

api.post('/orders', (req, res) => {
  if (req.user.role !== 'buyer' && req.user.role !== 'admin') throw httpError(403, 'Only buyer accounts place orders.');
  const b = parse(z.object({ items: z.array(z.object({ productId: z.number(), quantity: z.number().int().positive() })).min(1), destinationId: z.number(), mode: z.enum(['truck', 'rail', 'air', 'sea']), notes: z.string().max(1000).optional() }), req.body);
  res.status(201).json(createOrder(req.user, b));
});

api.get('/orders/:id', wrap(async (req, res) => {
  const o = one(`${orderListSelect} WHERE o.id = ?`, req.params.id);
  if (!o || !canSeeOrder(req.user, o)) throw httpError(404, 'Order not found');
  o.items = all(`SELECT oi.*, p.title, p.image_url, p.unit, p.sku, p.hs_code FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ?`, o.id);
  o.events = all(`SELECT e.*, u.name actor, u.role actor_role FROM order_events e LEFT JOIN users u ON u.id = e.actor_id WHERE e.order_id = ? ORDER BY e.created_at, e.id`, o.id);
  o.inspection = one(`SELECT i.*, u.name inspector, u.phone inspector_phone, pr.capital hub FROM inspections i LEFT JOIN users u ON u.id = i.inspector_id JOIN provinces pr ON pr.id = i.province_id WHERE i.order_id = ?`, o.id);
  if (o.inspection) {
    o.inspection.checklist = o.inspection.checklist ? JSON.parse(o.inspection.checklist) : null;
    o.inspection.media = all('SELECT * FROM inspection_media WHERE inspection_id = ? ORDER BY id', o.inspection.id);
  }
  o.payments = all('SELECT * FROM payments WHERE order_id = ?', o.id);
  o.units = all(`SELECT g.*, b.code bin FROM goods_units g LEFT JOIN bins b ON b.id = g.bin_id WHERE g.order_id = ? ORDER BY carton_no`, o.id);
  for (const u of o.units) u.scans = all('SELECT s.action, s.place, s.created_at, us.name actor FROM scan_events s LEFT JOIN users us ON us.id = s.actor_id WHERE unit_id = ? ORDER BY s.id', u.id);
  o.shipments = all(`SELECT s.*, v.ref vehicle, v.carrier, v.kind vehicle_kind, du.name driver FROM shipments s JOIN shipment_orders so ON so.shipment_id = s.id
    LEFT JOIN vehicles v ON v.id = s.vehicle_id LEFT JOIN users du ON du.id = s.driver_id WHERE so.order_id = ? ORDER BY s.id`, o.id);
  for (const s of o.shipments) {
    s.route = JSON.parse(s.route);
    s.position = one('SELECT lat, lng, speed_kmh, heading, source, recorded_at FROM tracking_points WHERE shipment_id = ? ORDER BY id DESC LIMIT 1', s.id);
    s.trail = all('SELECT lat, lng FROM tracking_points WHERE shipment_id = ? ORDER BY id', s.id).filter((_, i, arr) => arr.length < 400 || i % Math.ceil(arr.length / 400) === 0).map((p) => [p.lat, p.lng]);
  }
  o.destination = one('SELECT * FROM destinations WHERE id = ?', o.destination_id);
  o.companyInfo = one('SELECT c.*, pr.name province, pr.capital FROM companies c JOIN provinces pr ON pr.id = c.province_id WHERE c.id = ?', o.company_id);
  o.thread = one('SELECT id FROM threads WHERE order_id = ?', o.id);
  res.json(o);
}));

api.get('/orders/:id/labels', wrap(async (req, res) => {
  const o = one('SELECT * FROM orders WHERE id = ?', req.params.id);
  if (!o || !canSeeOrder(req.user, o)) throw httpError(404, 'Order not found');
  const units = all('SELECT g.*, p.title FROM goods_units g JOIN order_items oi ON oi.id = g.order_item_id JOIN products p ON p.id = oi.product_id WHERE g.order_id = ? ORDER BY carton_no', o.id);
  res.json(await Promise.all(units.map(async (u) => ({ ...u, qr: await qrDataUrl(u.qr_code) }))));
}));

api.post('/orders/:id/pay', wrap(async (req, res) => {
  res.json(await payOrder(req.user, Number(req.params.id), req.body || {}));
}));

api.post('/orders/:id/confirm-delivery', (req, res) => {
  const o = one('SELECT * FROM orders WHERE id = ?', req.params.id);
  if (!o || !canSeeOrder(req.user, o)) throw httpError(404, 'Order not found');
  if (o.status !== 'out_for_delivery') throw httpError(409, 'You can confirm delivery once the goods are out for delivery.');
  res.json(confirmDelivery(req.user, o.id));
});

api.post('/orders/:id/cancel', (req, res) => {
  const o = one('SELECT * FROM orders WHERE id = ?', req.params.id);
  if (!o || !canSeeOrder(req.user, o)) throw httpError(404, 'Order not found');
  if (req.user.role === 'buyer' && !['placed', 'inspection_scheduled', 'inspection_failed', 'inspection_passed'].includes(o.status)) throw httpError(409, 'This order has been paid. Ask support to cancel it.');
  if (o.status === 'paid') run("UPDATE payments SET status = 'refunded' WHERE order_id = ? AND status = 'held_in_escrow'", o.id);
  res.json(transition(o.id, 'cancelled', { actorId: req.user.id, detail: req.body?.reason || `Cancelled by ${req.user.name}.` }));
});

// ───────────────────────── Inspections (province support teams) ─────────────────────────

api.get('/inspections', requireRole('support', 'admin', 'boss'), (req, res) => {
  const where = req.user.role === 'support' ? 'i.province_id = ?' : '1 = 1';
  const args = req.user.role === 'support' ? [req.user.province_id] : [];
  res.json(all(`SELECT i.*, o.code, o.status order_status, o.total_cents, c.name company, c.city, c.address, c.lat, c.lng, pr.name province, pr.capital,
    u.name inspector, b.name buyer, d.city dest_city, d.country dest_country,
    (SELECT COUNT(*) FROM inspection_media m WHERE m.inspection_id = i.id) photos,
    (SELECT GROUP_CONCAT(p.title || ' × ' || oi.quantity, '; ') FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = o.id) goods
    FROM inspections i JOIN orders o ON o.id = i.order_id JOIN companies c ON c.id = o.company_id JOIN provinces pr ON pr.id = i.province_id
    JOIN users b ON b.id = o.buyer_id JOIN destinations d ON d.id = o.destination_id LEFT JOIN users u ON u.id = i.inspector_id
    WHERE ${where} AND o.status != 'cancelled' ORDER BY CASE i.status WHEN 'assigned' THEN 0 WHEN 'scheduled' THEN 1 WHEN 'in_progress' THEN 1 ELSE 2 END, i.created_at DESC`, ...args));
});

api.post('/inspections/:id/schedule', requireRole('support', 'admin'), (req, res) => {
  const b = parse(z.object({ method: z.enum(['onsite', 'video']), scheduledAt: z.string().optional() }), req.body);
  res.json(scheduleInspection(req.user, Number(req.params.id), b));
});

api.post('/inspections/:id/media', requireRole('support', 'admin'), upload.array('files', 12), (req, res) => {
  const ins = one('SELECT * FROM inspections WHERE id = ?', req.params.id);
  if (!ins) throw httpError(404, 'Inspection not found');
  if (req.user.role === 'support' && ins.province_id !== req.user.province_id) throw httpError(403, 'This inspection belongs to another province team.');
  const files = req.files || [];
  if (!files.length) throw httpError(400, 'Choose at least one photo.');
  const lat = req.body.lat ? Number(req.body.lat) : null;
  const lng = req.body.lng ? Number(req.body.lng) : null;
  const rows = files.map((f) => {
    const id = insert('inspection_media', { inspection_id: ins.id, kind: f.mimetype.startsWith('video') ? 'video' : 'photo', url: `/uploads/${f.filename}`, caption: req.body.caption || null, lat, lng, uploaded_by: req.user.id });
    return one('SELECT * FROM inspection_media WHERE id = ?', id);
  });
  if (ins.status === 'scheduled') update('inspections', ins.id, { status: 'in_progress' });
  emit(`order:${ins.order_id}`, 'inspection:media', rows);
  res.status(201).json(rows);
});

api.post('/inspections/:id/complete', requireRole('support', 'admin'), (req, res) => {
  const b = parse(z.object({
    result: z.enum(['passed', 'failed']), checklist: z.array(z.object({ key: z.string(), label: z.string(), ok: z.boolean(), note: z.string().optional() })).optional(),
    quantityChecked: z.number().int().optional(), defectsFound: z.number().int().optional(), notes: z.string().optional(),
  }), req.body);
  res.json(completeInspection(req.user, Number(req.params.id), b));
});

// ───────────────────────── QR scanning ─────────────────────────

api.get('/scan/:code', (req, res) => {
  const unit = lookupUnit(req.params.code);
  const order = one('SELECT * FROM orders WHERE id = ?', unit.order_id);
  if (!canSeeOrder(req.user, order) && !['warehouse', 'driver'].includes(req.user.role)) throw httpError(404, 'No carton with that label.');
  res.json({ unit, actions: allowedScanActions(req.user, unit), scans: all('SELECT s.*, u.name actor FROM scan_events s LEFT JOIN users u ON u.id = s.actor_id WHERE unit_id = ? ORDER BY s.id', unit.id) });
});

api.post('/scan', (req, res) => {
  const b = parse(z.object({ code: z.string().min(4), action: z.enum(['collect', 'inbound', 'load', 'deliver', 'damage']), lat: z.number().optional(), lng: z.number().optional() }), req.body);
  if (b.action === 'inbound') {
    const unit = lookupUnit(b.code);
    const sh = one("SELECT * FROM shipments WHERE id = ?", unit.shipment_id);
    if (sh && sh.leg === 'domestic' && sh.status !== 'arrived') throw httpError(409, `Truck ${sh.code} has not reached the hall yet (${Math.round((sh.progress_km / sh.route_km) * 100)}% of the way).`);
  }
  res.json(scan(req.user, b.code, b.action, b));
});

// ───────────────────────── Warehouse ─────────────────────────

api.get('/warehouse', requireRole('warehouse', 'admin', 'boss', 'support'), (req, res) => {
  const bins = all(`SELECT b.*, (SELECT COUNT(*) FROM goods_units u WHERE u.bin_id = b.id) used,
    (SELECT GROUP_CONCAT(DISTINCT o.code) FROM goods_units u JOIN orders o ON o.id = u.order_id WHERE u.bin_id = b.id) orders
    FROM bins b ORDER BY zone, aisle, level`);
  const zones = all('SELECT zone, COUNT(*) bins, SUM(capacity) capacity FROM bins GROUP BY zone');
  const cats = all("SELECT storage_zone zone, GROUP_CONCAT(name, ', ') categories FROM categories GROUP BY storage_zone");
  for (const z of zones) {
    z.used = bins.filter((b) => b.zone === z.zone).reduce((s, b) => s + b.used, 0);
    z.categories = cats.find((c) => c.zone === z.zone)?.categories || '';
  }
  const arriving = all(`SELECT s.*, v.ref vehicle, (SELECT COUNT(*) FROM goods_units g WHERE g.shipment_id = s.id AND g.status = 'in_transit_domestic') waiting
    FROM shipments s LEFT JOIN vehicles v ON v.id = s.vehicle_id WHERE s.leg = 'domestic' AND (s.status = 'in_transit' OR (s.status = 'arrived' AND EXISTS (SELECT 1 FROM goods_units g WHERE g.shipment_id = s.id AND g.status = 'in_transit_domestic'))) ORDER BY s.status DESC, s.progress_km / s.route_km DESC`);
  const stored = all(`${orderListSelect} WHERE o.status = 'in_storage' ORDER BY d.city, o.updated_at`);
  const outbound = all(`SELECT s.*, v.ref vehicle, v.carrier, (SELECT GROUP_CONCAT(o.code) FROM shipment_orders so JOIN orders o ON o.id = so.order_id WHERE so.shipment_id = s.id) orders,
    (SELECT COUNT(*) FROM goods_units g JOIN shipment_orders so ON so.order_id = g.order_id WHERE so.shipment_id = s.id AND g.status = 'in_storage') to_load,
    (SELECT COUNT(*) FROM goods_units g JOIN shipment_orders so ON so.order_id = g.order_id WHERE so.shipment_id = s.id) cartons
    FROM shipments s LEFT JOIN vehicles v ON v.id = s.vehicle_id WHERE s.leg = 'international' AND s.status = 'planned'`);
  const today = one(`SELECT
    (SELECT COUNT(*) FROM scan_events WHERE action = 'inbound' AND date(created_at) = date('now')) inbound_today,
    (SELECT COUNT(*) FROM scan_events WHERE action = 'load' AND date(created_at) = date('now')) outbound_today,
    (SELECT COUNT(*) FROM goods_units WHERE status = 'in_storage') in_storage,
    (SELECT SUM(capacity) FROM bins) capacity`);
  res.json({ warehouse: WAREHOUSE, zones, bins, arriving, stored, outbound, today });
});

api.get('/shipments', requireRole('warehouse', 'admin', 'boss', 'driver', 'support'), (req, res) => {
  const where = req.query.status ? 's.status = ?' : "s.status IN ('planned','in_transit')";
  const args = req.query.status ? [req.query.status] : [];
  const rows = all(`SELECT s.*, v.ref vehicle, v.carrier, du.name driver,
    (SELECT GROUP_CONCAT(o.code) FROM shipment_orders so JOIN orders o ON o.id = so.order_id WHERE so.shipment_id = s.id) orders
    FROM shipments s LEFT JOIN vehicles v ON v.id = s.vehicle_id LEFT JOIN users du ON du.id = s.driver_id WHERE ${where} ORDER BY s.id DESC LIMIT 200`, ...args);
  for (const s of rows) {
    s.route = JSON.parse(s.route);
    s.position = one('SELECT lat, lng, speed_kmh, heading, source, recorded_at FROM tracking_points WHERE shipment_id = ? ORDER BY id DESC LIMIT 1', s.id);
  }
  res.json(rows);
});

api.post('/shipments', requireRole('warehouse', 'admin'), (req, res) => {
  const b = parse(z.object({ orderIds: z.array(z.number()).min(1), mode: z.enum(['truck', 'rail', 'air', 'sea']).optional(), vehicleId: z.number().optional() }), req.body);
  res.status(201).json(planOutbound(req.user, b));
});

api.post('/shipments/:id/dispatch', requireRole('warehouse', 'admin'), (req, res) => res.json(dispatchShipment(req.user, Number(req.params.id))));

api.get('/vehicles', requireRole('warehouse', 'admin', 'boss'), (req, res) => res.json(all('SELECT id, kind, ref, carrier, capacity_kg FROM vehicles ORDER BY kind, ref')));

// ───────────────────────── Drivers & real GPS ─────────────────────────

api.get('/driver/shipments', requireRole('driver', 'admin'), (req, res) => {
  const rows = all(`SELECT s.*, v.ref vehicle, v.carrier FROM shipments s LEFT JOIN vehicles v ON v.id = s.vehicle_id
    WHERE s.driver_id = ? AND s.status IN ('planned','in_transit') ORDER BY s.status DESC, s.id DESC`, req.user.id);
  for (const s of rows) {
    s.route = JSON.parse(s.route);
    s.position = one('SELECT lat, lng, source, recorded_at FROM tracking_points WHERE shipment_id = ? ORDER BY id DESC LIMIT 1', s.id);
  }
  res.json(rows);
});

/** The driver's phone shares its real GPS position (Capacitor app / mobile browser). */
api.post('/driver/shipments/:id/position', requireRole('driver', 'admin'), (req, res) => {
  const b = parse(z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }), req.body);
  const sh = one("SELECT * FROM shipments WHERE id = ? AND status = 'in_transit'", req.params.id);
  if (!sh) throw httpError(404, 'This shipment is not in transit.');
  if (req.user.role === 'driver' && sh.driver_id !== req.user.id) throw httpError(403, 'This shipment is assigned to another driver.');
  res.json(ingestDevicePosition(sh, b));
});

/** Demo control: move a shipment forward by N km (admin only). */
api.post('/shipments/:id/advance', requireRole('admin'), (req, res) => {
  const sh = one("SELECT * FROM shipments WHERE id = ? AND status = 'in_transit'", req.params.id);
  if (!sh) throw httpError(404, 'This shipment is not in transit.');
  res.json(advanceShipment(sh, Number(req.body?.km || 500)));
});

// ───────────────────────── Seller catalogue ─────────────────────────

api.get('/seller/products', requireRole('seller'), (req, res) => res.json(all(`${productSelect} WHERE p.company_id = ? ORDER BY p.id DESC`, req.user.company_id)));

const productSchema = z.object({
  title: z.string().min(3), description: z.string().optional(), categoryId: z.number(), imageUrl: z.string().optional(),
  unit: z.string().default('pcs'), moq: z.number().int().positive(), unitsPerCarton: z.number().int().positive(), cartonKg: z.number().positive(),
  cartonCbm: z.number().positive(), leadDays: z.number().int().positive().default(7), hsCode: z.string().optional(), stock: z.number().int().nonnegative().default(0),
  tiers: z.array(z.object({ minQty: z.number().int().positive(), unitPriceCents: z.number().int().positive() })).min(1), active: z.boolean().optional(),
});

api.post('/seller/products', requireRole('seller'), (req, res) => {
  const b = parse(productSchema, req.body);
  const id = insert('products', {
    company_id: req.user.company_id, category_id: b.categoryId, sku: 'SKU-' + crypto.randomBytes(3).toString('hex').toUpperCase(), title: b.title,
    description: b.description || null, image_url: b.imageUrl || null, unit: b.unit, moq: b.moq, units_per_carton: b.unitsPerCarton, carton_kg: b.cartonKg,
    carton_cbm: b.cartonCbm, lead_days: b.leadDays, hs_code: b.hsCode || null, stock: b.stock,
  });
  for (const t of b.tiers) insert('price_tiers', { product_id: id, min_qty: t.minQty, unit_price_cents: t.unitPriceCents });
  audit(req.user.id, 'product.create', 'product', id);
  res.status(201).json(one(`${productSelect} WHERE p.id = ?`, id));
});

api.patch('/seller/products/:id', requireRole('seller'), (req, res) => {
  const p = one('SELECT * FROM products WHERE id = ? AND company_id = ?', req.params.id, req.user.company_id);
  if (!p) throw httpError(404, 'Product not found');
  const b = parse(productSchema.partial(), req.body);
  const map = { title: 'title', description: 'description', categoryId: 'category_id', imageUrl: 'image_url', unit: 'unit', moq: 'moq', unitsPerCarton: 'units_per_carton', cartonKg: 'carton_kg', cartonCbm: 'carton_cbm', leadDays: 'lead_days', hsCode: 'hs_code', stock: 'stock' };
  const patch = {};
  for (const [k, col] of Object.entries(map)) if (b[k] !== undefined) patch[col] = b[k];
  if (b.active !== undefined) patch.active = b.active ? 1 : 0;
  update('products', p.id, patch);
  if (b.tiers) {
    run('DELETE FROM price_tiers WHERE product_id = ?', p.id);
    for (const t of b.tiers) insert('price_tiers', { product_id: p.id, min_qty: t.minQty, unit_price_cents: t.unitPriceCents });
  }
  res.json(one(`${productSelect} WHERE p.id = ?`, p.id));
});

// ───────────────────────── Messages ─────────────────────────

function threadVisible(user, t) {
  if (user.role === 'buyer') return t.buyer_id === user.id;
  if (user.role === 'seller') return t.company_id === user.company_id;
  return ['admin', 'boss', 'support'].includes(user.role);
}

api.get('/threads', (req, res) => {
  const w = req.user.role === 'buyer' ? 't.buyer_id = ?' : req.user.role === 'seller' ? 't.company_id = ?' : '1 = 1';
  const a = req.user.role === 'buyer' ? [req.user.id] : req.user.role === 'seller' ? [req.user.company_id] : [];
  res.json(all(`SELECT t.*, c.name company, c.logo_url, u.name buyer, o.code order_code,
    (SELECT body FROM messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) last_message,
    (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id AND m.read_at IS NULL AND m.sender_id != ?) unread
    FROM threads t JOIN companies c ON c.id = t.company_id JOIN users u ON u.id = t.buyer_id LEFT JOIN orders o ON o.id = t.order_id
    WHERE ${w} ORDER BY t.updated_at DESC LIMIT 100`, req.user.id, ...a));
});

api.post('/threads', (req, res) => {
  if (req.user.role !== 'buyer') throw httpError(403, 'Buyers start conversations with suppliers.');
  const b = parse(z.object({ companyId: z.number(), subject: z.string().optional() }), req.body);
  const t = one('SELECT * FROM threads WHERE buyer_id = ? AND company_id = ? AND order_id IS NULL', req.user.id, b.companyId);
  if (t) return res.json(t);
  const id = insert('threads', { buyer_id: req.user.id, company_id: b.companyId, subject: b.subject || 'Product enquiry' });
  res.status(201).json(one('SELECT * FROM threads WHERE id = ?', id));
});

api.get('/threads/:id/messages', (req, res) => {
  const t = one('SELECT t.*, c.name company, u.name buyer FROM threads t JOIN companies c ON c.id = t.company_id JOIN users u ON u.id = t.buyer_id WHERE t.id = ?', req.params.id);
  if (!t || !threadVisible(req.user, t)) throw httpError(404, 'Conversation not found');
  run('UPDATE messages SET read_at = ? WHERE thread_id = ? AND sender_id != ? AND read_at IS NULL', nowSql(), t.id, req.user.id);
  t.messages = all('SELECT m.*, u.name sender, u.role sender_role FROM messages m JOIN users u ON u.id = m.sender_id WHERE thread_id = ? ORDER BY m.id', t.id);
  res.json(t);
});

api.post('/threads/:id/messages', (req, res) => {
  const t = one('SELECT * FROM threads WHERE id = ?', req.params.id);
  if (!t || !threadVisible(req.user, t)) throw httpError(404, 'Conversation not found');
  const b = parse(z.object({ body: z.string().min(1).max(4000) }), req.body);
  const id = insert('messages', { thread_id: t.id, sender_id: req.user.id, body: b.body });
  run('UPDATE threads SET updated_at = ? WHERE id = ?', nowSql(), t.id);
  const m = one('SELECT m.*, u.name sender, u.role sender_role FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?', id);
  emit(`thread:${t.id}`, 'message', m);
  const recipients = req.user.role === 'buyer' ? all("SELECT id FROM users WHERE company_id = ? AND role = 'seller'", t.company_id).map((r) => r.id) : [t.buyer_id];
  for (const r of recipients) {
    notify(r, `Message from ${req.user.name}`, b.body.slice(0, 120), `/messages/${t.id}`);
    emit(`user:${r}`, 'thread:update', { threadId: t.id });
  }
  res.status(201).json(m);
});

// ───────────────────────── Notifications ─────────────────────────

api.get('/notifications', (req, res) => res.json(all('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 60', req.user.id)));
api.post('/notifications/read', (req, res) => { run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', nowSql(), req.user.id); res.json({ ok: true }); });

// ───────────────────────── Control tower (boss & admin) ─────────────────────────

api.get('/dashboard', requireRole('boss', 'admin'), (req, res) => {
  const kpi = one(`SELECT
    (SELECT COALESCE(SUM(total_cents),0) FROM orders WHERE status != 'cancelled') gmv,
    (SELECT COALESCE(SUM(service_fee_cents + inspection_fee_cents),0) FROM orders WHERE status NOT IN ('cancelled','placed','inspection_scheduled','inspection_failed','inspection_passed')) revenue,
    (SELECT COALESCE(SUM(amount_cents),0) FROM payments WHERE status = 'held_in_escrow') escrow,
    (SELECT COUNT(*) FROM orders WHERE status NOT IN ('delivered','cancelled')) open_orders,
    (SELECT COUNT(*) FROM orders WHERE status = 'delivered') delivered,
    (SELECT COUNT(*) FROM shipments WHERE status = 'in_transit') moving,
    (SELECT COUNT(*) FROM goods_units WHERE status = 'in_storage') cartons_stored,
    (SELECT SUM(capacity) FROM bins) capacity,
    (SELECT COUNT(*) FROM inspections WHERE status IN ('assigned','scheduled','in_progress')) inspections_open,
    (SELECT ROUND(100.0 * SUM(status = 'passed') / NULLIF(SUM(status IN ('passed','failed')),0), 1) FROM inspections) pass_rate,
    (SELECT COUNT(*) FROM users WHERE role = 'buyer') buyers,
    (SELECT COUNT(*) FROM companies WHERE verified = 1) suppliers`);
  const pipeline = all('SELECT status, COUNT(*) n FROM orders GROUP BY status');
  const byDestination = all(`SELECT d.country, d.country_code, COUNT(*) orders, SUM(o.total_cents) value FROM orders o JOIN destinations d ON d.id = o.destination_id WHERE o.status != 'cancelled' GROUP BY d.country ORDER BY value DESC`);
  const byProvince = all(`SELECT pr.name province, pr.capital, pr.lat, pr.lng, COUNT(o.id) orders,
    (SELECT COUNT(*) FROM users u WHERE u.role = 'support' AND u.province_id = pr.id) team,
    SUM(CASE WHEN i.status IN ('assigned','scheduled','in_progress') THEN 1 ELSE 0 END) open_inspections
    FROM provinces pr LEFT JOIN companies c ON c.province_id = pr.id LEFT JOIN orders o ON o.company_id = c.id LEFT JOIN inspections i ON i.order_id = o.id
    GROUP BY pr.id ORDER BY orders DESC`);
  const daily = all(`SELECT date(created_at) day, COUNT(*) orders, SUM(total_cents) value FROM orders WHERE created_at >= date('now','-29 day') GROUP BY day ORDER BY day`);
  const byMode = all(`SELECT shipping_mode mode, COUNT(*) n FROM orders WHERE status != 'cancelled' GROUP BY mode`);
  const latest = all(`SELECT e.*, o.code FROM order_events e JOIN orders o ON o.id = e.order_id ORDER BY e.created_at DESC, e.id DESC LIMIT 14`);
  res.json({ kpi, pipeline, byDestination, byProvince, daily, byMode, latest });
});

api.get('/reports', requireRole('boss', 'admin', 'warehouse'), (req, res) => {
  const from = req.query.from || one("SELECT date('now','-29 day') d").d;
  const to = req.query.to || one("SELECT date('now') d").d;
  const days = all(`WITH RECURSIVE dd(day) AS (SELECT date(?) UNION ALL SELECT date(day, '+1 day') FROM dd WHERE day < date(?))
    SELECT dd.day,
      (SELECT COUNT(*) FROM orders o WHERE date(o.created_at) = dd.day) orders,
      (SELECT COALESCE(SUM(total_cents),0) FROM orders o WHERE date(o.created_at) = dd.day AND o.status != 'cancelled') value,
      (SELECT COUNT(*) FROM scan_events s WHERE s.action = 'inbound' AND date(s.created_at) = dd.day) inbound,
      (SELECT COUNT(*) FROM scan_events s WHERE s.action = 'load' AND date(s.created_at) = dd.day) outbound,
      (SELECT COUNT(*) FROM order_events e WHERE e.status = 'delivered' AND date(e.created_at) = dd.day) delivered,
      (SELECT COUNT(*) FROM inspections i WHERE date(i.completed_at) = dd.day AND i.status = 'passed') passed,
      (SELECT COUNT(*) FROM inspections i WHERE date(i.completed_at) = dd.day AND i.status = 'failed') failed
    FROM dd`, from, to);
  const monthly = all(`SELECT strftime('%Y-%m', created_at) month, COUNT(*) orders, SUM(total_cents) value, SUM(total_kg) kg FROM orders WHERE status != 'cancelled' GROUP BY month ORDER BY month DESC LIMIT 12`);
  const leadTimes = all(`SELECT d.country,
      ROUND(AVG(julianday(del.created_at) - julianday(o.created_at)),1) days_total, COUNT(*) n
    FROM orders o JOIN destinations d ON d.id = o.destination_id JOIN order_events del ON del.order_id = o.id AND del.status = 'delivered'
    GROUP BY d.country`);
  const topSuppliers = all(`SELECT c.name, pr.name province, COUNT(o.id) orders, SUM(o.goods_cents) value, ROUND(c.rating,1) rating FROM companies c JOIN provinces pr ON pr.id = c.province_id
    LEFT JOIN orders o ON o.company_id = c.id AND o.status != 'cancelled' GROUP BY c.id ORDER BY value DESC LIMIT 8`);
  res.json({ from, to, days, monthly, leadTimes, topSuppliers });
});

api.get('/reports/export.csv', requireRole('boss', 'admin', 'warehouse'), (req, res) => {
  const type = req.query.type || 'orders';
  const q = {
    orders: `SELECT * FROM v_order_pipeline ORDER BY created_at DESC`,
    inventory: `SELECT g.qr_code, o.code order_code, p.title product, b.code bin, g.kg, g.cbm, g.status, g.updated_at FROM goods_units g JOIN orders o ON o.id = g.order_id JOIN order_items oi ON oi.id = g.order_item_id JOIN products p ON p.id = oi.product_id LEFT JOIN bins b ON b.id = g.bin_id WHERE g.status = 'in_storage' ORDER BY b.code`,
    shipments: `SELECT s.code, s.leg, s.mode, s.origin_name, s.dest_name, ROUND(s.route_km) km, ROUND(100*s.progress_km/s.route_km) pct, s.status, s.departed_at, s.arrived_at FROM shipments s ORDER BY s.id DESC`,
    scans: `SELECT s.created_at, s.action, g.qr_code, o.code order_code, s.place, u.name actor FROM scan_events s JOIN goods_units g ON g.id = s.unit_id JOIN orders o ON o.id = g.order_id LEFT JOIN users u ON u.id = s.actor_id ORDER BY s.id DESC`,
  }[type];
  if (!q) throw httpError(400, 'Unknown report type');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="buy-easy-${type}-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(toCsv(all(q)));
});

// ───────────────────────── Administration ─────────────────────────

api.get('/admin/users', requireRole('admin', 'boss'), (req, res) => {
  const where = req.query.role ? 'WHERE u.role = ?' : '';
  res.json(all(`SELECT u.id, u.public_id, u.name, u.email, u.phone, u.role, u.status, u.country, u.created_at, u.last_login_at, pr.name province, c.name company
    FROM users u LEFT JOIN provinces pr ON pr.id = u.province_id LEFT JOIN companies c ON c.id = u.company_id ${where} ORDER BY u.role, u.name`, ...(req.query.role ? [req.query.role] : [])));
});

api.post('/admin/users', requireRole('admin'), (req, res) => {
  const b = parse(z.object({ name: z.string().min(2), email: z.string().email(), phone: z.string().optional(), password: z.string().min(8), role: z.enum(ROLES), provinceId: z.number().optional(), companyId: z.number().optional() }), req.body);
  if (b.role === 'support' && !b.provinceId) throw httpError(400, 'Support staff need a province hub.');
  if (one('SELECT id FROM users WHERE email = ?', b.email.toLowerCase())) throw httpError(409, 'That email is already in use.');
  const id = insert('users', { public_id: newPublicId(), name: b.name, email: b.email.toLowerCase(), phone: b.phone || null, password_hash: hashPassword(b.password), role: b.role, province_id: b.provinceId || null, company_id: b.companyId || null });
  insert('auth_identities', { user_id: id, provider: 'password', provider_uid: b.email.toLowerCase() });
  audit(req.user.id, 'user.create', 'user', id, { role: b.role });
  res.status(201).json(publicUser(one('SELECT * FROM users WHERE id = ?', id)));
});

api.patch('/admin/users/:id', requireRole('admin'), (req, res) => {
  const b = parse(z.object({ role: z.enum(ROLES).optional(), status: z.enum(['active', 'suspended']).optional(), provinceId: z.number().nullable().optional() }), req.body);
  const patch = {};
  if (b.role) patch.role = b.role;
  if (b.status) patch.status = b.status;
  if (b.provinceId !== undefined) patch.province_id = b.provinceId;
  update('users', Number(req.params.id), patch);
  audit(req.user.id, 'user.update', 'user', req.params.id, patch);
  res.json(publicUser(one('SELECT * FROM users WHERE id = ?', req.params.id)));
});

api.patch('/admin/companies/:id', requireRole('admin'), (req, res) => {
  const b = parse(z.object({ verified: z.boolean() }), req.body);
  update('companies', Number(req.params.id), { verified: b.verified ? 1 : 0, verified_at: b.verified ? nowSql() : null });
  audit(req.user.id, b.verified ? 'company.verify' : 'company.unverify', 'company', req.params.id);
  res.json(one('SELECT * FROM companies WHERE id = ?', req.params.id));
});

api.get('/admin/audit', requireRole('admin', 'boss'), (req, res) => {
  res.json(all(`SELECT a.*, u.name actor, u.role actor_role FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.id DESC LIMIT 300`));
});

api.get('/admin/system', requireRole('admin'), (req, res) => {
  const tables = all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").map((t) => ({ table: t.name, rows: one(`SELECT COUNT(*) n FROM ${t.name}`).n }));
  res.json({ tables, migrations: all('SELECT * FROM schema_migrations'), config: { simulator: config.sim, sms: config.otp.smsProvider, email: config.otp.emailProvider, payments: config.payments.provider, devAuth: config.devAuth } });
});

api.post('/admin/maintenance/prune-tracking', requireRole('admin'), (req, res) => {
  // keep every 5th point of finished shipments to keep the database small
  const r = run(`DELETE FROM tracking_points WHERE shipment_id IN (SELECT id FROM shipments WHERE status = 'arrived') AND id % 5 != 0`);
  audit(req.user.id, 'maintenance.prune_tracking', 'tracking_points', null, { removed: Number(r.changes) });
  res.json({ removed: Number(r.changes) });
});

export { priceFor, notify };

api.post('/admin/maintenance/reseed', requireRole('admin'), wrap(async (req, res) => {
  const { seed } = await import('./seed.js');
  await seed({ quiet: true });
  res.json({ ok: true, message: 'Demo data rebuilt. Sign in again.' });
}));
