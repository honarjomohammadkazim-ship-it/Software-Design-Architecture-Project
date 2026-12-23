// Business operations: ordering, inspection, escrow payment, QR scanning, warehouse, shipments, GPS.
import crypto from 'node:crypto';
import { one, all, run, insert, update, tx } from './db.js';
import { transition, addEvent, emit, notify, audit, httpError, nowSql, STATUS_LABEL } from './flow.js';
import { internationalRoute, domesticRoute, routeLength, haversineKm, quote, MODE_SPEED_KMH, WAREHOUSE } from './geo.js';

const INSPECTION_FEE_CENTS = 4900; // flat per order
const SERVICE_RATE = 0.03; // platform fee on goods value

export function priceFor(productId, qty) {
  const tiers = all('SELECT * FROM price_tiers WHERE product_id = ? ORDER BY min_qty', productId);
  let price = tiers[0]?.unit_price_cents ?? 0;
  for (const t of tiers) if (qty >= t.min_qty) price = t.unit_price_cents;
  return price;
}

export function nextCode(prefix, table) {
  const n = one(`SELECT COUNT(*) n FROM ${table}`).n + 1;
  return `${prefix}-${String(n).padStart(6, '0')}`;
}

/** Price an order before placing it — used by checkout. */
export function priceOrder({ items, destinationId, mode }) {
  const dest = one('SELECT * FROM destinations WHERE id = ?', destinationId);
  if (!dest) throw httpError(400, 'Choose where the goods should go.');
  if (!dest.modes.split(',').includes(mode)) throw httpError(400, `${mode} is not offered to ${dest.city}. Choose ${dest.modes.replaceAll(',', ', ')}.`);
  let goods = 0, kg = 0, cbm = 0, companyId = null;
  const lines = items.map((it) => {
    const p = one('SELECT * FROM products WHERE id = ? AND active = 1', it.productId);
    if (!p) throw httpError(400, 'One of the products is no longer available.');
    if (companyId && companyId !== p.company_id) throw httpError(400, 'An order can only contain goods from one supplier.');
    companyId = p.company_id;
    const qty = Math.max(1, Math.floor(it.quantity));
    if (qty < p.moq) throw httpError(400, `${p.title} has a minimum order of ${p.moq} ${p.unit}.`);
    const unit = priceFor(p.id, qty);
    const cartons = Math.ceil(qty / p.units_per_carton);
    goods += unit * qty; kg += cartons * p.carton_kg; cbm += cartons * p.carton_cbm;
    return { product: p, quantity: qty, unitPriceCents: unit, cartons };
  });
  const q = quote(dest, mode, kg);
  const service = Math.round(goods * SERVICE_RATE);
  const total = goods + INSPECTION_FEE_CENTS + q.freightCents + service;
  return {
    companyId, dest, lines, goodsCents: goods, inspectionFeeCents: INSPECTION_FEE_CENTS, freightCents: q.freightCents,
    serviceFeeCents: service, totalCents: total, kg: +kg.toFixed(1), cbm: +cbm.toFixed(3), routeKm: q.km, transitDays: q.transitDays,
  };
}

export function createOrder(buyer, body, at) {
  const p = priceOrder(body);
  return tx(() => {
    const company = one('SELECT * FROM companies WHERE id = ?', p.companyId);
    const eta = new Date(Date.now() + (p.transitDays + 10) * 864e5).toISOString().slice(0, 10);
    const orderId = insert('orders', {
      code: 'BE-2027-' + String(one('SELECT COUNT(*) n FROM orders').n + 1).padStart(5, '0'),
      buyer_id: buyer.id, company_id: p.companyId, destination_id: p.dest.id, shipping_mode: body.mode,
      status: 'placed', goods_cents: p.goodsCents, inspection_fee_cents: p.inspectionFeeCents, freight_cents: p.freightCents,
      service_fee_cents: p.serviceFeeCents, total_cents: p.totalCents, total_kg: p.kg, total_cbm: p.cbm,
      notes: body.notes || null, eta, created_at: at || nowSql(), updated_at: at || nowSql(),
    });
    for (const l of p.lines) {
      insert('order_items', { order_id: orderId, product_id: l.product.id, quantity: l.quantity, unit_price_cents: l.unitPriceCents, cartons: l.cartons });
    }
    insert('inspections', { order_id: orderId, province_id: company.province_id, status: 'assigned', created_at: at || nowSql() });
    const prov = one('SELECT * FROM provinces WHERE id = ?', company.province_id);
    addEvent(orderId, 'placed', {
      actorId: buyer.id, title: 'Order placed', at,
      detail: `${p.lines.length} product line(s) from ${company.name}. Our ${prov.capital} support team will inspect the goods before you pay.`,
      lat: company.lat, lng: company.lng, place: `${company.city}, ${prov.name}`,
    });
    for (const s of all("SELECT id FROM users WHERE role='support' AND province_id = ?", company.province_id)) {
      notify(s.id, 'New inspection to schedule', `${company.name}, ${company.city}`, `/support`);
    }
    for (const s of all("SELECT id FROM users WHERE role='seller' AND company_id = ?", company.id)) {
      notify(s.id, 'New order received', `From ${buyer.name}`, `/orders/${orderId}`);
    }
    // open a conversation between buyer and supplier for this order
    insert('threads', { buyer_id: buyer.id, company_id: company.id, order_id: orderId, subject: 'Order chat', updated_at: at || nowSql() });
    audit(buyer.id, 'order.create', 'order', orderId);
    return one('SELECT * FROM orders WHERE id = ?', orderId);
  });
}

// ───────────────────────── Inspection ─────────────────────────

export const DEFAULT_CHECKLIST = [
  { key: 'quantity', label: 'Quantity matches the order' },
  { key: 'spec', label: 'Model, size and colour match the listing' },
  { key: 'function', label: 'Random samples work as described' },
  { key: 'finish', label: 'No scratches, dents or stains' },
  { key: 'packaging', label: 'Export cartons are strong and sealed' },
  { key: 'labels', label: 'Labels, manuals and certificates present' },
];

export function scheduleInspection(user, inspectionId, { method, scheduledAt }, at) {
  const ins = one('SELECT * FROM inspections WHERE id = ?', inspectionId);
  if (!ins) throw httpError(404, 'Inspection not found');
  assertProvince(user, ins);
  update('inspections', ins.id, { method: method || 'onsite', scheduled_at: scheduledAt || nowSql(), inspector_id: user.id, status: 'scheduled' });
  const order = one('SELECT * FROM orders WHERE id = ?', ins.order_id);
  const c = one('SELECT * FROM companies WHERE id = ?', order.company_id);
  return transition(order.id, 'inspection_scheduled', {
    actorId: user.id, at,
    detail: method === 'video'
      ? `${user.name} will run a live video check with ${c.name}. You can join the call from this page.`
      : `${user.name} will visit ${c.name} in ${c.city} to check the goods in person.`,
    lat: c.lat, lng: c.lng, place: c.city,
  });
}

function assertProvince(user, ins) {
  if (user.role === 'support' && user.province_id !== ins.province_id) throw httpError(403, 'This inspection belongs to another province team.');
}

export function completeInspection(user, inspectionId, { result, checklist, quantityChecked, defectsFound, notes }, at) {
  const ins = one('SELECT * FROM inspections WHERE id = ?', inspectionId);
  if (!ins) throw httpError(404, 'Inspection not found');
  assertProvince(user, ins);
  if (!['passed', 'failed'].includes(result)) throw httpError(400, 'Choose passed or failed.');
  const order = one('SELECT * FROM orders WHERE id = ?', ins.order_id);
  const c = one('SELECT * FROM companies WHERE id = ?', order.company_id);
  const photos = one('SELECT COUNT(*) n FROM inspection_media WHERE inspection_id = ?', ins.id).n;
  if (result === 'passed' && photos === 0 && !at) throw httpError(400, 'Add at least one photo of the goods before passing the inspection.');
  update('inspections', ins.id, {
    status: result, checklist: JSON.stringify(checklist || DEFAULT_CHECKLIST.map((c) => ({ ...c, ok: result === 'passed' }))),
    quantity_checked: quantityChecked ?? null, defects_found: defectsFound ?? 0, notes: notes || null,
    completed_at: at || nowSql(), inspector_id: ins.inspector_id || user.id,
  });
  return transition(order.id, result === 'passed' ? 'inspection_passed' : 'inspection_failed', {
    actorId: user.id, at, lat: c.lat, lng: c.lng, place: c.city,
    detail: result === 'passed'
      ? `${photos} photo(s) on file. ${defectsFound ? defectsFound + ' minor defect(s) noted. ' : ''}You can now pay; the money stays in escrow until delivery.`
      : `The goods did not match the order. ${notes || ''} You have not been charged.`,
  });
}

// ───────────────────────── Payment & QR labels ─────────────────────────

export async function payOrder(user, orderId, { method = 'sandbox' } = {}, at) {
  const order = one('SELECT * FROM orders WHERE id = ?', orderId);
  if (!order) throw httpError(404, 'Order not found');
  if (order.buyer_id !== user.id && user.role !== 'admin') throw httpError(403, 'Only the buyer can pay for this order.');
  if (order.status !== 'inspection_passed') throw httpError(409, 'You can pay once the inspection has passed.');
  return tx(() => {
    insert('payments', {
      order_id: order.id, provider: method, provider_ref: 'SBX-' + crypto.randomBytes(5).toString('hex').toUpperCase(),
      amount_cents: order.total_cents, status: 'held_in_escrow', created_at: at || nowSql(),
    });
    // One QR label per export carton
    const items = all('SELECT oi.*, p.carton_kg, p.carton_cbm FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE order_id = ?', order.id);
    let n = 0;
    for (const it of items) {
      for (let i = 0; i < it.cartons; i++) {
        n++;
        const base = `BEU-${order.id}-${n}`;
        const check = crypto.createHash('sha1').update(base).digest('hex').slice(0, 4).toUpperCase();
        insert('goods_units', { qr_code: `${base}-${check}`, order_id: order.id, order_item_id: it.id, carton_no: n, kg: it.carton_kg, cbm: it.carton_cbm });
      }
    }
    audit(user.id, 'order.pay', 'order', order.id, { method });
    return transition(order.id, 'paid', {
      actorId: user.id, at, title: 'Paid · held in escrow',
      detail: `${(order.total_cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })} received. ${n} carton label(s) printed. The supplier is paid only after you confirm delivery.`,
    });
  });
}

// ───────────────────────── Scanning ─────────────────────────

const SCAN_RULES = {
  collect: { roles: ['support', 'admin'], from: ['labelled'], to: 'collected' },
  inbound: { roles: ['warehouse', 'admin'], from: ['in_transit_domestic', 'collected'], to: 'in_storage' },
  load: { roles: ['warehouse', 'admin'], from: ['in_storage'], to: 'picked' },
  deliver: { roles: ['driver', 'admin', 'buyer'], from: ['in_transit_international'], to: 'delivered' },
  damage: { roles: ['support', 'warehouse', 'admin', 'driver'], from: null, to: 'damaged' },
};

export function lookupUnit(code) {
  const unit = one(`SELECT u.*, o.code order_code, o.status order_status, o.buyer_id, p.title product, b.code bin
                    FROM goods_units u JOIN orders o ON o.id = u.order_id JOIN order_items oi ON oi.id = u.order_item_id
                    JOIN products p ON p.id = oi.product_id LEFT JOIN bins b ON b.id = u.bin_id WHERE u.qr_code = ?`, String(code).trim().toUpperCase());
  if (!unit) throw httpError(404, `No carton with label ${code}. Check that the whole label is in view.`);
  return unit;
}

export function allowedScanActions(user, unit) {
  return Object.entries(SCAN_RULES)
    .filter(([, r]) => r.roles.includes(user.role) && (!r.from || r.from.includes(unit.status)))
    .map(([k]) => k);
}

export function scan(user, code, action, { lat, lng } = {}, at) {
  const rule = SCAN_RULES[action];
  if (!rule) throw httpError(400, 'Unknown scan action.');
  if (!rule.roles.includes(user.role)) throw httpError(403, `A ${user.role} account can't ${action} cartons.`);
  const unit = lookupUnit(code);
  if (rule.from && !rule.from.includes(unit.status)) {
    throw httpError(409, `Carton ${unit.qr_code} is "${unit.status.replaceAll('_', ' ')}", so it can't be ${action === 'inbound' ? 'received' : action + 'ed'} now.`);
  }
  const order = one('SELECT * FROM orders WHERE id = ?', unit.order_id);
  if (action === 'deliver' && user.role === 'buyer' && order.buyer_id !== user.id) throw httpError(403, 'This carton belongs to another buyer.');
  return tx(() => {
    const patch = { status: rule.to, updated_at: at || nowSql() };
    let place = null;
    let bin = null;
    if (action === 'collect') {
      if (!['paid', 'collected'].includes(order.status)) throw httpError(409, 'Cartons are collected after the buyer has paid.');
      const c = one('SELECT * FROM companies WHERE id = ?', order.company_id);
      place = `${c.name}, ${c.city}`; lat ??= c.lat; lng ??= c.lng;
    }
    if (action === 'inbound') {
      bin = assignBin(unit);
      patch.bin_id = bin.id;
      place = `${WAREHOUSE.name} · bin ${bin.code}`; lat ??= WAREHOUSE.lat; lng ??= WAREHOUSE.lng;
    }
    if (action === 'load') {
      const sh = one(`SELECT s.* FROM shipments s JOIN shipment_orders so ON so.shipment_id = s.id
                      WHERE so.order_id = ? AND s.leg = 'international' AND s.status = 'planned'`, order.id);
      if (!sh) throw httpError(409, 'Plan an outbound shipment for this order before loading its cartons.');
      patch.shipment_id = sh.id; patch.bin_id = null;
      place = `Loading dock → ${sh.code}`; lat ??= WAREHOUSE.lat; lng ??= WAREHOUSE.lng;
    }
    update('goods_units', unit.id, patch);
    insert('scan_events', { unit_id: unit.id, action, actor_id: user.id, place, lat: lat ?? null, lng: lng ?? null, created_at: at || nowSql() });
    emit(`order:${order.id}`, 'unit:scan', { unitId: unit.id, qr: unit.qr_code, action, status: rule.to, bin: bin?.code });
    emit('control', 'unit:scan', { orderId: order.id, action });

    // Roll the order forward when every carton has reached the step
    const left = one('SELECT COUNT(*) n FROM goods_units WHERE order_id = ? AND status != ? AND status != ?', order.id, rule.to, 'damaged').n;
    const total = one('SELECT COUNT(*) n FROM goods_units WHERE order_id = ?', order.id).n;
    let orderAfter = order;
    if (left === 0) {
      if (action === 'collect' && order.status === 'paid') {
        orderAfter = transition(order.id, 'collected', { actorId: user.id, at, lat, lng, place, detail: `All ${total} carton(s) scanned and sealed at the supplier by ${user.name}.` });
        startDomesticShipment(order.id, user, at);
      } else if (action === 'inbound' && order.status === 'to_warehouse') {
        const bins = all('SELECT DISTINCT b.code FROM goods_units u JOIN bins b ON b.id = u.bin_id WHERE u.order_id = ?', order.id).map((b) => b.code);
        orderAfter = transition(order.id, 'in_storage', { actorId: user.id, at, lat: WAREHOUSE.lat, lng: WAREHOUSE.lng, place: WAREHOUSE.name, detail: `All ${total} carton(s) checked in. Stored at ${bins.join(', ')}.` });
      } else if (action === 'deliver' && order.status === 'out_for_delivery') {
        orderAfter = confirmDelivery(user, order.id, at);
      }
    }
    audit(user.id, `scan.${action}`, 'goods_unit', unit.id);
    return { unit: lookupUnit(unit.qr_code), order: orderAfter, remaining: left, total };
  });
}

function assignBin(unit) {
  const product = one('SELECT c.storage_zone FROM order_items oi JOIN products p ON p.id = oi.product_id JOIN categories c ON c.id = p.category_id WHERE oi.id = ?', unit.order_item_id);
  // keep an order's cartons together: prefer a bin that already holds this order
  const same = one(`SELECT b.* FROM bins b JOIN goods_units u ON u.bin_id = b.id WHERE u.order_id = ?
                    GROUP BY b.id HAVING COUNT(u.id) < b.capacity LIMIT 1`, unit.order_id);
  if (same) return same;
  const free = one(`SELECT b.*, (SELECT COUNT(*) FROM goods_units u WHERE u.bin_id = b.id) used FROM bins b
                    WHERE b.zone = ? AND (SELECT COUNT(*) FROM goods_units u WHERE u.bin_id = b.id) < b.capacity
                    ORDER BY used DESC, b.code LIMIT 1`, product?.storage_zone || 'A')
    || one(`SELECT b.* FROM bins b WHERE (SELECT COUNT(*) FROM goods_units u WHERE u.bin_id = b.id) < b.capacity ORDER BY b.code LIMIT 1`);
  if (!free) throw httpError(507, 'The storage hall is full. Dispatch some shipments first.');
  return free;
}

// ───────────────────────── Shipments ─────────────────────────

function pickVehicle(kind) {
  return one(`SELECT v.* FROM vehicles v WHERE v.kind = ? ORDER BY (SELECT COUNT(*) FROM shipments s WHERE s.vehicle_id = v.id AND s.status = 'in_transit'), v.id LIMIT 1`, kind);
}

export function startDomesticShipment(orderId, actor, at) {
  const order = one('SELECT * FROM orders WHERE id = ?', orderId);
  const c = one('SELECT * FROM companies WHERE id = ?', order.company_id);
  const route = domesticRoute({ lat: c.lat, lng: c.lng, label: c.name });
  const km = routeLength(route);
  const vehicle = pickVehicle('truck');
  const driver = one("SELECT id FROM users WHERE role = 'driver' ORDER BY RANDOM() LIMIT 1");
  const sid = insert('shipments', {
    code: nextCode('SH', 'shipments'), leg: 'domestic', mode: 'truck', vehicle_id: vehicle?.id ?? null, driver_id: driver?.id ?? null,
    origin_name: `${c.name}, ${c.city}`, dest_name: WAREHOUSE.name, route: JSON.stringify(route), route_km: km,
    status: 'in_transit', departed_at: at || nowSql(), eta: nowSql(new Date(Date.now() + (km / MODE_SPEED_KMH.truck) * 36e5)),
  });
  insert('shipment_orders', { shipment_id: sid, order_id: orderId });
  run("UPDATE goods_units SET status = 'in_transit_domestic', shipment_id = ? WHERE order_id = ? AND status = 'collected'", sid, orderId);
  transition(orderId, 'to_warehouse', {
    actorId: actor?.id, at, lat: c.lat, lng: c.lng, place: c.city,
    detail: `Truck ${vehicle?.ref || ''} left ${c.city} for the Guangzhou storage hall (${Math.round(km)} km). Follow it live on the map.`,
  });
  return sid;
}

export function planOutbound(user, { orderIds, mode, vehicleId }) {
  if (!orderIds?.length) throw httpError(400, 'Choose at least one order to ship.');
  const orders = orderIds.map((id) => one('SELECT * FROM orders WHERE id = ?', id));
  if (orders.some((o) => !o || o.status !== 'in_storage')) throw httpError(409, 'Only orders stored in the hall can be shipped.');
  const destIds = new Set(orders.map((o) => o.destination_id));
  if (destIds.size > 1) throw httpError(400, 'Orders in one shipment must go to the same city.');
  const dest = one('SELECT * FROM destinations WHERE id = ?', orders[0].destination_id);
  const m = mode || orders[0].shipping_mode;
  const route = internationalRoute(dest, m);
  const vehicle = vehicleId ? one('SELECT * FROM vehicles WHERE id = ?', vehicleId) : pickVehicle(m);
  const driver = one("SELECT id FROM users WHERE role = 'driver' ORDER BY RANDOM() LIMIT 1");
  const km = routeLength(route);
  const sid = insert('shipments', {
    code: nextCode('SH', 'shipments'), leg: 'international', mode: m, vehicle_id: vehicle?.id ?? null, driver_id: driver?.id ?? null,
    origin_name: WAREHOUSE.name, dest_name: `${dest.city}, ${dest.country}`, destination_id: dest.id,
    route: JSON.stringify(route), route_km: km, status: 'planned',
  });
  for (const o of orders) insert('shipment_orders', { shipment_id: sid, order_id: o.id });
  audit(user.id, 'shipment.plan', 'shipment', sid, { orderIds });
  return one('SELECT * FROM shipments WHERE id = ?', sid);
}

export function dispatchShipment(user, shipmentId, at) {
  const sh = one('SELECT * FROM shipments WHERE id = ?', shipmentId);
  if (!sh || sh.status !== 'planned') throw httpError(409, 'Only a planned shipment can be dispatched.');
  const orders = all('SELECT o.* FROM orders o JOIN shipment_orders so ON so.order_id = o.id WHERE so.shipment_id = ?', sh.id);
  const notLoaded = one(`SELECT COUNT(*) n FROM goods_units WHERE order_id IN (${orders.map((o) => o.id).join(',')}) AND status = 'in_storage'`).n;
  if (notLoaded > 0) throw httpError(409, `${notLoaded} carton(s) are still on the shelves. Scan each one at the loading dock first.`);
  const v = sh.vehicle_id ? one('SELECT * FROM vehicles WHERE id = ?', sh.vehicle_id) : null;
  const km = sh.route_km;
  const hours = km / MODE_SPEED_KMH[sh.mode];
  update('shipments', sh.id, { status: 'in_transit', departed_at: at || nowSql(), eta: nowSql(new Date(Date.now() + hours * 36e5)) });
  run(`UPDATE goods_units SET status = 'in_transit_international', shipment_id = ? WHERE order_id IN (${orders.map((o) => o.id).join(',')}) AND status = 'picked'`, sh.id);
  const how = { truck: 'truck', rail: 'freight train', air: 'cargo flight', sea: 'container vessel' }[sh.mode];
  for (const o of orders) {
    transition(o.id, 'dispatched', { actorId: user.id, at, lat: WAREHOUSE.lat, lng: WAREHOUSE.lng, place: WAREHOUSE.name, detail: `Loaded on ${how} ${v?.ref || ''} (${v?.carrier || ''}), shipment ${sh.code}.` });
    transition(o.id, 'in_transit', { actorId: user.id, at, detail: `${sh.code} is on its way to ${sh.dest_name}: ${Math.round(km).toLocaleString()} km by ${how}.` });
  }
  emit('control', 'shipment:update', { id: sh.id });
  return one('SELECT * FROM shipments WHERE id = ?', sh.id);
}

export function confirmDelivery(user, orderId, at) {
  const order = one('SELECT * FROM orders WHERE id = ?', orderId);
  if (user.role === 'buyer' && order.buyer_id !== user.id) throw httpError(403, 'This order belongs to another buyer.');
  run("UPDATE goods_units SET status = 'delivered' WHERE order_id = ? AND status = 'in_transit_international'", orderId);
  run("UPDATE payments SET status = 'released', released_at = ? WHERE order_id = ? AND status = 'held_in_escrow'", at || nowSql(), orderId);
  const d = one('SELECT * FROM destinations WHERE id = ?', order.destination_id);
  return transition(orderId, 'delivered', {
    actorId: user.id, at, lat: d.lat, lng: d.lng, place: `${d.city}, ${d.country}`,
    detail: `Received by ${user.role === 'buyer' ? 'you' : 'the buyer'}. Escrow released to the supplier.`,
  });
}

// ───────────────────────── GPS: positions, simulator and real devices ─────────────────────────

export function positionAt(route, km) {
  let acc = 0;
  for (let i = 1; i < route.length; i++) {
    const seg = haversineKm(route[i - 1], route[i]);
    if (acc + seg >= km) {
      const f = seg === 0 ? 0 : (km - acc) / seg;
      const a = route[i - 1], b = route[i];
      const heading = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
      return { lat: a[0] + (b[0] - a[0]) * f, lng: a[1] + (b[1] - a[1]) * f, segment: i, heading };
    }
    acc += seg;
  }
  const last = route[route.length - 1];
  return { lat: last[0], lng: last[1], segment: route.length - 1, heading: 0 };
}

function waypointKms(route) {
  const out = [];
  let acc = 0;
  for (let i = 0; i < route.length; i++) {
    if (i > 0) acc += haversineKm(route[i - 1], route[i]);
    if (route[i][2] && i > 0 && i < route.length - 1) out.push({ km: acc, label: route[i][2], lat: route[i][0], lng: route[i][1] });
  }
  return out;
}

/** Move a shipment forward by `km`. Records a GPS point, timeline events for named places, and arrival. */
export function advanceShipment(sh, km, source = 'simulated', at) {
  const route = JSON.parse(sh.route);
  const before = sh.progress_km;
  const after = Math.min(sh.route_km, before + km);
  const pos = positionAt(route, after);
  const speed = MODE_SPEED_KMH[sh.mode] * (0.85 + Math.random() * 0.3);
  run('UPDATE shipments SET progress_km = ? WHERE id = ?', after, sh.id);
  insert('tracking_points', { shipment_id: sh.id, lat: pos.lat, lng: pos.lng, speed_kmh: +speed.toFixed(1), heading: +pos.heading.toFixed(1), source, recorded_at: at || nowSql() });
  const orders = all('SELECT order_id FROM shipment_orders WHERE shipment_id = ?', sh.id).map((r) => r.order_id);
  for (const w of waypointKms(route)) {
    if (w.km > before && w.km <= after) {
      for (const oid of orders) {
        const st = one('SELECT status FROM orders WHERE id = ?', oid).status;
        addEvent(oid, st, { title: /customs|border/i.test(w.label) ? `Cleared ${w.label}` : `Passed ${w.label}`, place: w.label, lat: w.lat, lng: w.lng, at, detail: `${sh.code} · ${source === 'device' ? 'device GPS' : 'simulated GPS'}` });
      }
    }
  }
  const payload = { id: sh.id, code: sh.code, lat: pos.lat, lng: pos.lng, heading: pos.heading, speed, progress: after / sh.route_km, source };
  for (const oid of orders) emit(`order:${oid}`, 'shipment:position', payload);
  emit('control', 'shipment:position', payload);
  if (after >= sh.route_km - 0.01) arrive(sh, orders, at);
  return payload;
}

function arrive(sh, orderIds, at) {
  update('shipments', sh.id, { status: 'arrived', arrived_at: at || nowSql() });
  for (const oid of orderIds) {
    if (sh.leg === 'domestic') {
      addEvent(oid, 'to_warehouse', { title: 'Arrived at Guangzhou storage hall', detail: 'Unloading. Each carton is scanned in and given a shelf location.', lat: WAREHOUSE.lat, lng: WAREHOUSE.lng, place: WAREHOUSE.name, at });
      for (const w of all("SELECT id FROM users WHERE role = 'warehouse'")) notify(w.id, 'Truck arrived — scan cartons in', sh.code, '/warehouse');
    } else {
      const o = one('SELECT * FROM orders WHERE id = ?', oid);
      const d = one('SELECT * FROM destinations WHERE id = ?', o.destination_id);
      if (o.status === 'in_transit') transition(oid, 'customs', { at, lat: d.lat, lng: d.lng, place: `${d.city}, ${d.country}`, detail: `${sh.code} arrived in ${d.city}. Customs paperwork submitted by our broker.` });
    }
  }
  emit('control', 'shipment:update', { id: sh.id });
}

/** Real GPS from a tracker or the driver's phone. Switches the shipment to device tracking. */
export function ingestDevicePosition(sh, { lat, lng }) {
  const route = JSON.parse(sh.route);
  // project the reported point onto the route to keep progress (and timeline events) consistent
  let best = { d: Infinity, km: 0 }, acc = 0;
  for (let i = 0; i < route.length; i++) {
    if (i > 0) acc += haversineKm(route[i - 1], route[i]);
    const d = haversineKm(route[i], [lat, lng]);
    if (d < best.d) best = { d, km: acc };
  }
  run("UPDATE shipments SET tracking_source = 'device' WHERE id = ?", sh.id);
  const km = Math.max(0, best.km - sh.progress_km);
  const payload = advanceShipment({ ...sh, progress_km: sh.progress_km }, km, 'device');
  // store the exact reported position as well
  run('UPDATE tracking_points SET lat = ?, lng = ? WHERE id = (SELECT MAX(id) FROM tracking_points WHERE shipment_id = ?)', lat, lng, sh.id);
  return { ...payload, lat, lng, offRouteKm: Math.round(best.d) };
}

let simTimer = null;
const customsClock = new Map();
export function startSimulator({ tickMs, hoursPerSecond }) {
  if (simTimer) return;
  simTimer = setInterval(() => {
    try {
      const list = all("SELECT * FROM shipments WHERE status = 'in_transit' AND tracking_source = 'simulated'");
      for (const sh of list) {
        const km = MODE_SPEED_KMH[sh.mode] * hoursPerSecond * (tickMs / 1000) * (0.8 + Math.random() * 0.4);
        advanceShipment(sh, km);
      }
      // destination customs → out for delivery after a few ticks (simulated broker)
      for (const o of all("SELECT * FROM orders WHERE status = 'customs'")) {
        const n = (customsClock.get(o.id) || 0) + 1;
        customsClock.set(o.id, n);
        if (n >= 4) {
          const d = one('SELECT * FROM destinations WHERE id = ?', o.destination_id);
          transition(o.id, 'out_for_delivery', { lat: d.lat, lng: d.lng, place: d.city, detail: `Customs cleared in ${d.city}. A local driver is bringing the goods to your address.` });
          customsClock.delete(o.id);
        }
      }
    } catch (e) {
      console.error('[simulator]', e.message);
    }
  }, tickMs);
}
export const stopSimulator = () => { clearInterval(simTimer); simTimer = null; };

export { STATUS_LABEL };
