// Goods register and business partners.
import crypto from 'node:crypto';
import { one, all, insert, update } from '../../db.js';
import { httpError } from '../../flow.js';
import { publish } from '../domain/events.js';
import { now } from '../domain/clock.js';
import { find, unitOfWork } from './common.js';

/** EAN-13 in the in-store range (prefix 20), so a printed label scans on any reader. */
export function ean13(n) {
  const body = `20${String(n).padStart(10, '0')}`;
  const sum = [...body].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
  return body + ((10 - (sum % 10)) % 10);
}

const columns = (b) => ({
  name: b.name, category: b.category, unit: b.unit, storage_class: b.storageClass, kg: b.kg, cbm: b.cbm,
  tracks_expiry: b.tracksExpiry ? 1 : 0, reorder_point: b.reorderPoint, reorder_qty: b.reorderQty,
});

export const registerGoods = (actor, b) => unitOfWork(() => {
  const sku = b.sku.toUpperCase();
  if (one('SELECT id FROM tw_goods WHERE sku = ?', sku)) throw httpError(409, `SKU ${sku} is already registered.`);
  const n = one('SELECT COALESCE(MAX(id), 0) + 1 n FROM tw_goods').n;
  const barcode = b.barcode || ean13(n);
  if (one('SELECT id FROM tw_goods WHERE barcode = ?', barcode)) throw httpError(409, `Barcode ${barcode} belongs to another product.`);
  const id = insert('tw_goods', { sku, barcode, ...columns(b), created_by: actor.id, created_at: now() });
  publish({ type: 'goods.register', ref: sku, text: `${b.name} registered`, actor });
  return id;
});

export const editGoods = (actor, id, b) => unitOfWork(() => {
  const g = find('tw_goods', id, 'Product');
  if (b.storageClass !== g.storage_class && one('SELECT 1 FROM tw_stock s JOIN tw_lots t ON t.id = s.lot_id WHERE t.goods_id = ?', id)) {
    throw httpError(409, 'The storage class can’t change while the product is in stock.');
  }
  update('tw_goods', id, { ...columns(b), active: b.active === false ? 0 : 1 });
  publish({ type: 'goods.edit', ref: g.sku, text: `${b.name} updated`, actor });
});

export const listGoods = () => all('SELECT g.*, v.on_hand, v.reserved, v.available, v.quarantined, v.in_transit FROM tw_goods g JOIN tw_v_stock v ON v.goods_id = g.id ORDER BY g.active DESC, g.name');

const PREFIX = { supplier: 'SUP', customer: 'CUS', carrier: 'CAR' };
export const createPartner = (actor, b) => unitOfWork(() => {
  const n = one('SELECT COUNT(*) + 1 n FROM tw_partners WHERE kind = ?', b.kind).n;
  const code = `${PREFIX[b.kind]}-${String(n).padStart(3, '0')}`;
  const id = insert('tw_partners', {
    code, name: b.name, kind: b.kind, contact: b.contact || null, phone: b.phone || null, email: b.email || null, city: b.city, address: b.address || null,
    webhook_secret: b.kind === 'carrier' ? crypto.randomBytes(24).toString('hex') : null, created_at: now(),
  });
  publish({ type: 'partner.create', ref: code, text: `${b.name} added`, actor });
  return id;
});

export const editPartner = (actor, id, b) => unitOfWork(() => {
  const p = find('tw_partners', id, 'Partner');
  update('tw_partners', id, { name: b.name, contact: b.contact || null, phone: b.phone || null, email: b.email || null, city: b.city, address: b.address || null, active: b.active === false ? 0 : 1 });
  publish({ type: 'partner.edit', ref: p.code, text: `${b.name} updated`, actor });
});

// The webhook secret is never listed; a manager asks for it one carrier at a time.
export const listPartners = () => all(`SELECT id, code, name, kind, contact, phone, email, city, address, active, webhook_secret IS NOT NULL has_webhook,
  (SELECT COUNT(*) FROM tw_receipts r WHERE r.partner_id = p.id) receipts, (SELECT COUNT(*) FROM tw_outbound_orders o WHERE o.customer_id = p.id) deliveries,
  (SELECT COUNT(*) FROM tw_shipments s WHERE s.carrier_id = p.id) shipments FROM tw_partners p ORDER BY kind, name`);
