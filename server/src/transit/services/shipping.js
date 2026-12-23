// Shipments and tracking. Positions and statuses come from three sources: warehouse staff, the driver's phone
// (GPS) and the carrier's webhook. Each source is translated into the same tracking event.
import crypto from 'node:crypto';
import { one, all, run, insert, update } from '../../db.js';
import { httpError, nowSql } from '../../flow.js';
import { haversineKm, PROVINCES } from '../../geo.js';
import { OUTBOUND, SHIPMENT, move } from '../domain/machines.js';
import { now, asDate } from '../domain/clock.js';
import { publish } from '../domain/events.js';
import { find, nextCode, unitOfWork } from './common.js';
import { post, systemLocation } from './inventory.js';
import { ordersByIds } from './outbound.js';

const ROAD_FACTOR = 1.25; // roads are longer than the straight line
const TRUCK_KMH = 65;

export const CITIES = PROVINCES.map((p) => ({ name: p[4], lat: p[6], lng: p[7] }));
const cityPoint = (name) => CITIES.find((c) => c.name.toLowerCase() === String(name).toLowerCase());
export const transitWarehouse = () => one("SELECT * FROM warehouses WHERE code = 'TNA-02'");

export const createShipment = (actor, { orderIds, carrierId, vehicleRef, driverId }) => unitOfWork(() => {
  const orders = ordersByIds(orderIds);
  if (!orders.length || orders.length !== new Set(orderIds).size) throw httpError(400, 'Choose at least one packed order.');
  if (orders.some((o) => o.status !== 'packed' || o.shipment_id)) throw httpError(409, 'Only packed orders without a shipment can be loaded.');
  if (new Set(orders.map((o) => o.dest_city)).size > 1) throw httpError(400, 'Orders on one shipment must go to the same city.');
  const carrier = find('tw_partners', carrierId, 'Carrier');
  if (carrier.kind !== 'carrier') throw httpError(400, `${carrier.name} is not a carrier.`);
  if (driverId && one('SELECT role FROM users WHERE id = ?', driverId)?.role !== 'driver') throw httpError(400, 'Choose a driver account.');
  const wh = transitWarehouse();
  const dest = cityPoint(orders[0].dest_city);
  if (!dest) throw httpError(400, `No map position is known for ${orders[0].dest_city}.`);
  const code = nextCode('TS', 'tw_shipments');
  const id = insert('tw_shipments', {
    code, tracking_no: `BE${crypto.randomInt(1e9, 1e10)}CN`, carrier_id: carrier.id, vehicle_ref: vehicleRef || null, driver_id: driverId || null,
    origin_city: wh.city, dest_city: dest.name, route: JSON.stringify([[wh.lat, wh.lng, wh.name], [dest.lat, dest.lng, dest.name]]),
    route_km: Math.round(haversineKm([wh.lat, wh.lng], [dest.lat, dest.lng]) * ROAD_FACTOR), created_at: now(),
  });
  for (const o of orders) update('tw_outbound_orders', o.id, { shipment_id: id });
  publish({ type: 'shipment.create', ref: code, text: `Loading for ${dest.name} with ${carrier.name}`, actor });
  return id;
});

/** The goods leave the building: stock goes down and the orders are on the road. */
export const dispatch = (actor, id) => unitOfWork(() => {
  const s = find('tw_shipments', id, 'Shipment');
  const status = move(SHIPMENT, s.status, 'in_transit', s.code);
  const packing = systemLocation('packing').id;
  for (const o of all('SELECT * FROM tw_outbound_orders WHERE shipment_id = ?', id)) {
    for (const t of all('SELECT t.* FROM tw_pick_tasks t JOIN tw_outbound_lines l ON l.id = t.order_line_id WHERE l.order_id = ?', o.id)) {
      post({ lotId: t.lot_id, locationId: packing, delta: -t.qty, reason: 'dispatch', ref: o.code, actor });
    }
    update('tw_outbound_orders', o.id, { status: move(OUTBOUND, o.status, 'shipped', o.code) });
  }
  const eta = nowSql(new Date(asDate(now()).getTime() + (s.route_km / TRUCK_KMH) * 36e5));
  update('tw_shipments', id, { status, dispatched_at: now(), eta });
  const wh = transitWarehouse();
  record(s, { source: 'warehouse', status, place: wh.name, lat: wh.lat, lng: wh.lng, note: 'Left the warehouse' });
  publish({ type: 'shipment.dispatch', ref: s.code, text: `On the road to ${s.dest_city}`, actor, jobs: ['manager'], link: `/transit/shipments/${id}` });
});

function record(s, e) {
  return insert('tw_tracking_events', { shipment_id: s.id, source: e.source, status: e.status, place: e.place || null, lat: e.lat ?? null, lng: e.lng ?? null, note: e.note || null, external_id: e.externalId || null, created_at: now() });
}

/** Apply one tracking event from any source. Deliveries need proof, so they only go through deliver(). */
function track(s, e, actor) {
  if (e.status !== s.status) update('tw_shipments', s.id, { status: move(SHIPMENT, s.status, e.status, s.code) });
  record(s, e);
  const bad = e.status === 'exception';
  publish({ type: bad ? 'shipment.exception' : 'shipment.track', ref: s.code, text: bad ? `Problem on the road: ${e.note || 'no details'}` : `${e.place || 'Position updated'}`, actor, jobs: bad ? ['manager', 'outbound'] : undefined, link: `/transit/shipments/${s.id}` });
}

export const driverPosition = (user, id, { lat, lng, place }) => unitOfWork(() => {
  const s = find('tw_shipments', id, 'Shipment');
  if (user.role === 'driver' && s.driver_id !== user.id) throw httpError(403, 'This shipment belongs to another driver.');
  if (!['in_transit', 'out_for_delivery'].includes(s.status)) throw httpError(409, `${s.code} is not on the road.`);
  track(s, { source: 'gps', status: s.status, place, lat, lng }, user);
});

export const updateStatus = (actor, id, { status, note, place }) => unitOfWork(() => {
  const s = find('tw_shipments', id, 'Shipment');
  track(s, { source: 'warehouse', status, note, place }, actor);
});

/** Proof of delivery: who received the goods, with an optional photo. Closes the shipment and its orders. */
export const deliver = (user, id, { receivedBy, podUrl }) => unitOfWork(() => {
  const s = find('tw_shipments', id, 'Shipment');
  if (user.role === 'driver' && s.driver_id !== user.id) throw httpError(403, 'This shipment belongs to another driver.');
  update('tw_shipments', id, { status: move(SHIPMENT, s.status, 'delivered', s.code), delivered_at: now(), received_by: receivedBy, pod_url: podUrl || null });
  for (const o of all('SELECT * FROM tw_outbound_orders WHERE shipment_id = ?', id)) update('tw_outbound_orders', o.id, { status: move(OUTBOUND, o.status, 'delivered', o.code) });
  const dest = cityPoint(s.dest_city);
  record(s, { source: user.role === 'driver' ? 'gps' : 'warehouse', status: 'delivered', place: s.dest_city, lat: dest.lat, lng: dest.lng, note: `Received by ${receivedBy}` });
  publish({ type: 'shipment.deliver', ref: s.code, text: `Delivered in ${s.dest_city}, received by ${receivedBy}`, actor: user, jobs: ['outbound', 'manager'], link: `/transit/shipments/${id}` });
});

// ───────────────────────── Carrier webhook ─────────────────────────

const MAX_AGE_S = 300;
export const signWebhook = (secret, timestamp, rawBody) => crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');

/** Verify the signature and age of a carrier message, then store it once even if the carrier sends it again. */
export function carrierWebhook(carrierCode, { timestamp, signature, rawBody, event }) {
  const carrier = one("SELECT * FROM tw_partners WHERE code = ? AND kind = 'carrier' AND active = 1", carrierCode);
  const expected = signWebhook(carrier?.webhook_secret || crypto.randomBytes(16).toString('hex'), timestamp, rawBody);
  const given = String(signature || '');
  if (!carrier?.webhook_secret || given.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected))) throw httpError(401, 'Bad webhook signature.');
  if (!(Math.abs(Date.now() / 1000 - Number(timestamp)) <= MAX_AGE_S)) throw httpError(401, 'The webhook message is too old.');
  return unitOfWork(() => {
    const s = one('SELECT * FROM tw_shipments WHERE tracking_no = ? AND carrier_id = ?', event.trackingNo, carrier.id);
    if (!s) throw httpError(404, 'Unknown tracking number.');
    if (one('SELECT id FROM tw_tracking_events WHERE shipment_id = ? AND external_id = ?', s.id, event.eventId)) return { duplicate: true };
    track(s, { source: 'carrier', status: event.status, place: event.place, lat: event.lat, lng: event.lng, note: event.note, externalId: event.eventId });
    return { duplicate: false };
  });
}

// ───────────────────────── Queries ─────────────────────────

/** `trail` is the driven line for the map. Lists leave it out for delivered shipments, which no map draws. */
const shape = (s, trail = true) => {
  if (!s) return s;
  s.route = JSON.parse(s.route);
  s.trail = !trail ? [] : all('SELECT lat, lng FROM tw_tracking_events WHERE shipment_id = ? AND lat IS NOT NULL ORDER BY created_at, id', s.id).map((p) => [p.lat, p.lng]);
  s.position = !trail ? null : one('SELECT lat, lng, source, place, created_at FROM tw_tracking_events WHERE shipment_id = ? AND lat IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1', s.id) || null;
  const [, dest] = s.route;
  const straight = haversineKm(s.route[0], dest);
  s.progress = s.status === 'delivered' ? 1 : s.status === 'out_for_delivery' ? 0.99 : s.position ? Math.max(0, Math.min(0.99, 1 - haversineKm([s.position.lat, s.position.lng], dest) / straight)) : 0;
  return s;
};

const SELECT = `SELECT s.*, p.name carrier, u.name driver, (SELECT GROUP_CONCAT(code, ', ') FROM tw_outbound_orders o WHERE o.shipment_id = s.id) orders,
  (SELECT COUNT(*) FROM tw_packages k JOIN tw_outbound_orders o ON o.id = k.order_id WHERE o.shipment_id = s.id) packages
  FROM tw_shipments s JOIN tw_partners p ON p.id = s.carrier_id LEFT JOIN users u ON u.id = s.driver_id`;

export const listShipments = (user) => all(`${SELECT} WHERE ? != 'driver' OR s.driver_id = ? ORDER BY s.status = 'delivered', s.id DESC LIMIT 150`, user.role, user.id).map((s) => shape(s, s.status !== 'delivered'));

export function getShipment(user, id) {
  const s = shape(one(`${SELECT} WHERE s.id = ?`, id));
  if (!s || (user.role === 'driver' && s.driver_id !== user.id)) throw httpError(404, 'Shipment not found.');
  s.events = all('SELECT * FROM tw_tracking_events WHERE shipment_id = ? ORDER BY created_at DESC, id DESC', id);
  return s;
}

/** What anyone with the tracking number may see: no names of people, customers or prices. */
export function publicTracking(trackingNo) {
  const s = shape(one(`${SELECT} WHERE s.tracking_no = ?`, String(trackingNo).trim().toUpperCase()));
  if (!s) throw httpError(404, 'No shipment has this tracking number. Check the number on your package label.');
  const events = all('SELECT status, place, source, created_at FROM tw_tracking_events WHERE shipment_id = ? ORDER BY created_at DESC, id DESC', s.id);
  const { code, tracking_no, carrier, origin_city, dest_city, status, eta, dispatched_at, delivered_at, packages, route, trail, position, progress, id } = s;
  return { id, code, tracking_no, carrier, origin_city, dest_city, status, eta, dispatched_at, delivered_at, packages, route, trail, position, progress, events };
}
