// Demo data for the transit warehouse in Jinan. Ten weeks of history are replayed through the same services
// the screens use, with the clock set back, so every balance, ledger row and report is a real result of the rules.
// The companies, people and quantities are invented. The random numbers are seeded: every run gives the same story.
import { db, one, all, insert, run } from '../db.js';
import { hashPassword, newPublicId } from '../auth.js';
import { nowSql } from '../flow.js';
import { setClock, localDay } from './domain/clock.js';
import * as catalog from './services/catalog.js';
import * as inbound from './services/inbound.js';
import * as inventory from './services/inventory.js';
import * as purchasing from './services/purchasing.js';
import * as outbound from './services/outbound.js';
import * as shipping from './services/shipping.js';
import * as maintenance from './services/maintenance.js';

const DAYS = 70;

// sku, name, category, class, kg, m³, expiry (days of shelf life), reorder point, reorder quantity, daily demand
const GOODS = [
  ['PHN-0101', 'Smartphones, carton of 20', 'Electronics', 'ambient', 9.5, 0.04, 0, 260, 700, 38],
  ['LAP-0102', 'Laptops, carton of 5', 'Electronics', 'ambient', 14, 0.06, 0, 90, 300, 9],
  ['HPH-0103', 'Headphones, carton of 40', 'Electronics', 'ambient', 12, 0.09, 0, 80, 260, 7],
  ['TEA-0201', 'Longjing green tea, carton', 'Food', 'ambient', 8, 0.05, 300, 110, 360, 13],
  ['MLK-0202', 'UHT milk, tray of 24', 'Food', 'ambient', 13, 0.03, 120, 320, 900, 48],
  ['DMP-0203', 'Frozen dumplings, carton', 'Food', 'cold', 10, 0.04, 90, 110, 300, 18],
  ['YOG-0204', 'Yoghurt, crate', 'Food', 'cold', 11, 0.03, 45, 70, 180, 9],
  ['SHM-0301', 'Shampoo, carton of 12', 'Household', 'ambient', 11, 0.04, 540, 100, 320, 8],
  ['BLK-0302', 'Winter blankets, bale', 'Household', 'ambient', 22, 0.15, 0, 70, 220, 5],
  ['SHO-0401', 'Running shoes, carton of 12', 'Clothing', 'ambient', 10, 0.10, 0, 100, 320, 14],
  ['BRK-0501', 'Brake pads, carton', 'Auto parts', 'ambient', 21, 0.03, 0, 60, 200, 5],
  ['TIL-0502', 'Floor tiles, pack', 'Building', 'ambient', 32, 0.03, 0, 120, 360, 20],
  ['BAT-0601', 'Lithium battery packs, crate', 'Energy', 'hazard', 18, 0.05, 0, 50, 140, 4],
  ['PNT-0602', 'Wall paint, 20 L drum', 'Building', 'hazard', 24, 0.03, 720, 40, 120, 4],
];

const PARTNERS = [
  ['supplier', 'Huangpu Digital Trading', 'Shanghai', 'Gao Min'], ['supplier', 'West Lake Foods', 'Hangzhou', 'Xu Jia'],
  ['supplier', 'Jiaodong Cold Chain Foods', 'Qingdao', 'Wang Lei'], ['supplier', 'Taihu Home Goods', 'Suzhou', 'Shen Yue'],
  ['supplier', 'Zibo Building Materials', 'Zibo', 'Zhao Peng'], ['supplier', 'Pudong Export Consolidators', 'Shanghai', 'Lu Han'],
  ['customer', 'Chaoyang Retail Group', 'Beijing', 'Han Bing'], ['customer', 'Haihe Supermarkets', 'Tianjin', 'Liu Fang'],
  ['customer', 'Jizhong Wholesale', 'Shijiazhuang', 'Ma Chao'], ['customer', 'Fenhe Stores', 'Taiyuan', 'Guo Li'],
  ['customer', 'Central Plains Distribution', 'Zhengzhou', 'Song Yan'], ['customer', 'Liaohe Department Stores', 'Shenyang', 'Jin Yu'],
  ['carrier', 'Qilu Road Freight', 'Jinan', 'Dispatch desk'], ['carrier', 'North China Express', 'Beijing', 'Dispatch desk'], ['carrier', 'Yellow River Cold Logistics', 'Jinan', 'Dispatch desk'],
];
const SUPPLIER_OF = { Electronics: 0, Food: 1, Household: 3, Clothing: 3, 'Auto parts': 4, Building: 4, Energy: 0 };

// name, job, shift, forklift licence, login
const TEAM = [
  ['Liu Wei', 'manager', 'day', 0, 'hub.manager'], ['Sun Na', 'manager', 'evening', 0, 'hub.manager2'],
  ['Zhang Qiang', 'inbound', 'day', 1, 'hub.inbound'], ['Li Xia', 'inbound', 'evening', 0, null],
  ['Chen Jie', 'inventory', 'day', 1, 'hub.inventory'], ['Wu Tao', 'inventory', 'night', 1, null],
  ['Zhou Ting', 'outbound', 'day', 0, 'hub.outbound'], ['Hu Bo', 'outbound', 'evening', 1, 'hub.outbound2'], ['Deng Yan', 'outbound', 'night', 0, null],
  ['Ma Jun', 'technician', 'day', 1, 'hub.tech'],
];

const EQUIPMENT = [
  ['FL-01', 'Counterbalance forklift 2.5 t', 'forklift', 'Receiving dock', 60, 20], ['FL-02', 'Reach truck 1.6 t', 'forklift', 'Zone A–B', 60, 57],
  ['FL-03', 'Electric pallet truck', 'forklift', 'Zone C', 90, 40], ['CV-01', 'Outbound roller conveyor', 'conveyor', 'Packing area', 30, 12],
  ['DD-01', 'Dock door 1', 'dock_door', 'Receiving dock', 120, 80], ['DD-02', 'Dock door 2', 'dock_door', 'Loading dock', 120, 124],
  ['CU-01', 'Cold room compressor', 'cold_unit', 'Zone D', 30, 26], ['SC-01', 'Floor scale 3 t', 'scale', 'Receiving dock', 180, 60],
  ['HS-01', 'Handheld scanners (set of 8)', 'scanner', 'Front office', 90, 30],
];

/** Small seeded generator (mulberry32). */
function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedTransit({ password, log = () => {} }) {
  db.exec('PRAGMA synchronous = OFF'); // thousands of small transactions; safe because the data can be rebuilt
  const rnd = random(2027);
  const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const pick = (list) => list[int(0, list.length - 1)];

  // ── Master data ──
  const site = insert('warehouses', { code: 'TNA-02', name: 'Jinan Transit Hub', city: 'Jinan', address: 'Licheng Logistics Park, Jinan, Shandong', lat: 36.7053, lng: 117.2136 });
  const loc = (code, kind, zone, bay, level, cls, capacity) => insert('tw_locations', { warehouse_id: site, code, kind, zone, bay, level, storage_class: cls, capacity });
  loc('RCV-01', 'receiving', 'RCV', 1, 1, 'ambient', 5000);
  loc('QTN-01', 'quarantine', 'QTN', 1, 1, 'ambient', 1000);
  loc('PCK-01', 'packing', 'PCK', 1, 1, 'ambient', 5000);
  for (const [zone, bays, levels, cls, cap] of [['A', 10, 3, 'ambient', 100], ['B', 10, 3, 'ambient', 100], ['C', 8, 3, 'ambient', 100], ['D', 6, 3, 'cold', 80], ['E', 4, 3, 'hazard', 60]]) {
    for (let bay = 1; bay <= bays; bay++) for (let level = 1; level <= levels; level++) loc(`${zone}-${String(bay).padStart(2, '0')}-${level}`, 'storage', zone, bay, level, cls, cap);
  }
  const start = localDay(-DAYS - 5);
  const hash = hashPassword(password);
  const staff = {};
  TEAM.forEach(([name, job, shift, licence, login], i) => {
    let userId = null;
    if (login) {
      const email = `${login}@buyeasy.local`;
      userId = insert('users', { public_id: newPublicId(), name, email, password_hash: hash, role: 'warehouse', created_at: `${start} 01:00:00` });
      insert('auth_identities', { user_id: userId, provider: 'password', provider_uid: email });
      (staff[job] ??= []).push({ id: userId, name, role: 'warehouse' });
    }
    insert('tw_employees', { user_id: userId, employee_no: `EMP-${String(i + 1).padStart(4, '0')}`, name, job, shift, forklift_licence: licence, hired_on: localDay(-900 + i * 70), status: name === 'Deng Yan' ? 'on_leave' : 'active' });
  });
  const [boss, boss2] = staff.manager;
  const [receiver] = staff.inbound; const [keeper] = staff.inventory; const [tech] = staff.technician;
  const driver = one("SELECT id, name, role FROM users WHERE email = 'driver@buyeasy.local'");

  // The clock for the replay: a day before today and an hour at the warehouse.
  const at = (daysAgo, hour) => setClock(nowSql(new Date(Date.parse(`${isoDay(daysAgo)}T00:00:00+08:00`) + hour * 36e5)));
  const isoDay = (daysAgo) => new Date(Date.now() + 8 * 36e5 - daysAgo * 864e5).toISOString().slice(0, 10);
  const minutesAgo = (m) => setClock(nowSql(new Date(Date.now() - m * 60e3)));

  at(DAYS + 5, 9);
  const partners = PARTNERS.map(([kind, name, city, contact]) => catalog.createPartner(boss, { kind, name, city, contact, address: `${city} depot` }));
  const suppliers = partners.slice(0, 6); const customers = partners.slice(6, 12); const carriers = partners.slice(12);
  const goods = GOODS.map((g) => ({
    id: catalog.registerGoods(receiver, { sku: g[0], name: g[1], category: g[2], unit: 'package', storageClass: g[3], kg: g[4], cbm: g[5], tracksExpiry: g[6] > 0, reorderPoint: g[7], reorderQty: g[8] }),
    name: g[1], category: g[2], cls: g[3], life: g[6], reorder: g[8], demand: g[9],
  }));
  for (const [code, name, kind, location, every, ago] of EQUIPMENT) insert('tw_equipment', { code, name, kind, location, service_every_days: every, last_service_on: isoDay(ago) });

  // ── Steps that several days share ──
  const checkIn = (receiptId, { rejects = 0 } = {}) => {
    inbound.arrive(receiver, receiptId, { vehicleRef: `鲁A·${int(10000, 99999)}` });
    for (const line of inbound.getReceipt(receiptId).lines) {
      const g = goods.find((x) => x.id === line.goods_id);
      const rejected = rejects && rnd() < rejects ? int(2, 6) : 0;
      inbound.inspectLine(receiver, receiptId, line.id, {
        receivedQty: line.expected_qty, rejectedQty: rejected, note: rejected ? pick(['Cartons crushed in transport', 'Water damage on the outer box', 'Seal broken']) : undefined,
        expiresOn: g.life ? localDay(g.life - int(5, 20)) : undefined,
      });
    }
  };
  const store = (receiptId) => { for (const t of inbound.putawayTasks({ receiptId }).filter((x) => x.status === 'open')) inbound.confirmPutaway(rnd() < 0.4 ? receiver : keeper, t.id); };
  const preparePacked = (orderIds) => {
    outbound.createWave(pick(staff.outbound), orderIds);
    for (const id of orderIds) for (const t of outbound.pickTasks({ orderId: id })) outbound.confirmPick(pick(staff.outbound), t.id);
    for (const id of orderIds) pack(id);
  };
  const pack = (id) => {
    let left = outbound.getOutbound(id).lines.reduce((s, l) => s + l.qty, 0);
    const packages = [];
    while (left > 0) { const units = Math.min(left, 40); packages.push({ units }); left -= units; }
    outbound.packOrder(pick(staff.outbound), id, packages);
  };
  const load = (orderIds, withDriver) => shipping.createShipment(pick(staff.outbound), { orderIds, carrierId: pick(carriers), vehicleRef: `鲁A·${int(10000, 99999)}`, driverId: withDriver ? driver?.id : undefined });
  /** Positions along the road from the hub to the destination. */
  const drive = (shipmentId, from, to, steps, source, clock) => {
    const s = one('SELECT * FROM tw_shipments WHERE id = ?', shipmentId);
    const [a, b] = JSON.parse(s.route);
    for (let i = 1; i <= steps; i++) {
      const f = from + ((to - from) * i) / steps;
      clock(i, steps);
      const bend = Math.sin(f * Math.PI) * 0.25;
      const p = { lat: +(a[0] + (b[0] - a[0]) * f + bend * 0.4).toFixed(4), lng: +(a[1] + (b[1] - a[1]) * f - bend).toFixed(4) };
      shipping.driverPosition({ id: driver?.id, role: 'warehouse' }, shipmentId, { ...p, place: `${Math.round(s.route_km * f)} km from ${s.origin_city}` });
    }
  };

  // ── Opening stock ──
  at(DAYS + 2, 9);
  for (let i = 0; i < goods.length; i += 3) {
    const set = goods.slice(i, i + 3);
    const id = inbound.createReceipt(receiver, { partnerId: suppliers[SUPPLIER_OF[set[0].category]], lines: set.map((g) => ({ goodsId: g.id, qty: g.reorder })), notes: 'Opening stock' });
    checkIn(id); store(id);
  }

  // ── Ten weeks of work ──
  const arriving = new Map(); // day → receipts
  const onRoad = new Map(); // day → shipments
  const later = (map, day, value) => map.set(day, [...(map.get(day) || []), value]);
  for (let d = DAYS; d >= 1; d--) {
    const weekend = [0, 6].includes(new Date(`${isoDay(d)}T12:00:00Z`).getUTCDay());
    // morning: yesterday's trucks deliver
    for (const s of onRoad.get(d) || []) {
      at(d, s.hour); shipping.updateStatus(boss, s.id, { status: 'out_for_delivery', place: s.city });
      at(d, s.hour + 1 + rnd() * 2); shipping.deliver(boss, s.id, { receivedBy: pick(['Front desk', 'Night guard', 'Store manager', 'Dock supervisor']) });
    }
    // trucks arrive
    (arriving.get(d) || []).forEach((id, i) => {
      const hour = 8.5 + i * 0.7 + rnd() * 0.5;
      at(d, hour); checkIn(id, { rejects: 0.09 });
      at(d, hour + 1.2 + rnd() * 2.8); store(id);
    });
    // every fourth day a consignment that only passes through
    if (d % 4 === 2) {
      at(d, 10);
      const g = [goods[int(0, 2)], goods[int(7, 9)]];
      const c = int(0, 5);
      const id = inbound.createReceipt(receiver, { partnerId: suppliers[5], finalCity: one('SELECT city FROM tw_partners WHERE id = ?', customers[c]).city, lines: g.map((x) => ({ goodsId: x.id, qty: int(4, 9) * 10 })) });
      at(d, 10.5); checkIn(id); at(d, 12); store(id);
      at(d, 13);
      const order = outbound.createOnward(pick(staff.outbound), id, { customerId: customers[c], dueOn: isoDay(d - 1), priority: 1 });
      outbound.allocateOrders(pick(staff.outbound), [order]);
      at(d, 14); preparePacked([order]);
      at(d, 16); const s = load([order]); at(d, 17); shipping.dispatch(pick(staff.outbound), s);
      later(onRoad, d - 1, { id: s, hour: 9, city: one('SELECT dest_city c FROM tw_shipments WHERE id = ?', s).c });
    }
    // deliveries from stock
    const byCity = new Map();
    for (let n = weekend ? int(0, 1) : int(3, 5); n > 0; n--) {
      const c = int(0, 5);
      const lines = [...new Set([int(0, 13), int(0, 13), int(0, 13)])].map((i) => ({ goodsId: goods[i].id, qty: Math.max(4, Math.round(goods[i].demand * (0.7 + rnd()))) }));
      at(d, 8 + rnd() * 2);
      const id = outbound.createOutbound(pick(staff.outbound), { customerId: customers[c], dueOn: isoDay(d - (rnd() < 0.08 ? -1 : int(0, 2))), priority: rnd() < 0.2 ? 1 : 2, lines });
      byCity.set(c, [...(byCity.get(c) || []), id]);
    }
    at(d, 10.5);
    const waiting = all("SELECT id, customer_id FROM tw_outbound_orders WHERE status = 'new'");
    if (waiting.length) {
      outbound.allocateOrders(pick(staff.outbound), waiting.map((o) => o.id));
      const ready = all("SELECT id, dest_city FROM tw_outbound_orders WHERE status = 'allocated'");
      if (ready.length) {
        at(d, 11 + rnd() * 2); preparePacked(ready.map((o) => o.id));
        for (const city of new Set(ready.map((o) => o.dest_city))) {
          at(d, 15 + rnd()); const s = load(ready.filter((o) => o.dest_city === city).map((o) => o.id));
          at(d, 16.5 + rnd() * 2); shipping.dispatch(pick(staff.outbound), s);
          if (d > 1 && rnd() < 0.08) { at(d, 21); shipping.updateStatus(boss, s, { status: 'exception', note: pick(['Heavy fog on the G2 expressway', 'Flat tyre, waiting for service']) }); at(d - 1, 5); shipping.updateStatus(boss, s, { status: 'in_transit', note: 'Back on the road' }); }
          later(onRoad, d - 1, { id: s, hour: 8 + rnd() * 5, city });
        }
      }
    }
    // purchasing in the afternoon
    at(d, 15);
    purchasing.requestAllLow(keeper);
    const open = purchasing.purchasing().requests;
    for (const supplier of new Set(open.map((r) => supplierFor(r)))) {
      const mine = open.filter((r) => supplierFor(r) === supplier);
      const po = purchasing.createPurchaseOrder(keeper, { supplierId: supplier, requestIds: mine.map((r) => r.id), expectedOn: isoDay(d - 2) });
      purchasing.setPurchaseStatus(boss, po, 'approved');
      const eta = d - int(1, 3);
      const receipt = inbound.createReceipt(receiver, { partnerId: supplier, poId: po, expectedAt: `${isoDay(eta)} 01:00:00` });
      if (eta >= 1) later(arriving, eta, receipt);
    }
    // quarantine is cleared once a week, one zone is counted once a week
    if (d % 7 === 3) {
      at(d, 16);
      for (const q of inventory.stockRows().filter((x) => x.kind === 'quarantine')) inventory.resolveQuarantine(boss, { lotId: q.lot_id, locationId: q.location_id, qty: q.qty, decision: 'scrap', note: 'Damaged goods, returned value claimed' });
    }
    if (d % 7 === 5) {
      const zone = 'ABCDE'[Math.floor(d / 7) % 5];
      at(d, 19);
      const st = inventory.openStocktake(keeper, { zone });
      count(st, 0.05);
      at(d, 20.5); inventory.approveStocktake(boss, st);
    }
    if (d === 41 || d === 18) { at(d, 11); maintenance.reportProblem(receiver, 1 + (d % 4), { problem: d === 41 ? 'Mast chain is noisy when lifting' : 'Belt slips at the second roller', outOfUse: d === 18 }); at(d, 14); finishAll('Repaired, tested and returned to use'); }
  }
  function supplierFor(r) { const g = goods.find((x) => x.id === r.goods_id); return g.cls === 'cold' ? suppliers[2] : suppliers[SUPPLIER_OF[g.category]]; }
  function count(id, errorRate) {
    for (const l of all('SELECT * FROM tw_stocktake_lines WHERE stocktake_id = ?', id)) inventory.countLine(keeper, id, l.id, Math.max(0, l.system_qty + (rnd() < errorRate ? pick([-2, -1, 1]) : 0)));
  }
  function finishAll(resolution) { for (const w of all("SELECT id FROM tw_work_orders WHERE status != 'done'")) { maintenance.startWork(tech, w.id); maintenance.finishWork(tech, w.id, { resolution }); } }

  // last night's trucks: most have delivered by now, one is still in town
  (onRoad.get(0) || []).forEach((s, i, list) => {
    minutesAgo(100 - i); shipping.updateStatus(boss, s.id, { status: 'out_for_delivery', place: s.city });
    if (i < list.length - 1) { minutesAgo(60 - i); shipping.deliver(boss, s.id, { receivedBy: 'Store manager' }); }
  });

  // ── The example from the assignment: 500 packages from Shanghai to Beijing ──
  minutesAgo(26 * 60);
  const big = inbound.createReceipt(receiver, {
    partnerId: suppliers[5], originCity: 'Shanghai', finalCity: 'Beijing', vehicleRef: '沪B·61527', driverName: 'He Long', notes: '500 packages from Shanghai for Beijing',
    lines: [{ goodsId: goods[0].id, qty: 200 }, { goodsId: goods[9].id, qty: 180 }, { goodsId: goods[7].id, qty: 120 }],
  });
  minutesAgo(24 * 60); inbound.arrive(receiver, big);
  minutesAgo(23.4 * 60);
  for (const [i, line] of inbound.getReceipt(big).lines.entries()) inbound.inspectLine(receiver, big, line.id, { receivedQty: line.expected_qty, lotNo: `SHA-BJS-${i + 1}`, expiresOn: goods.find((g) => g.id === line.goods_id).life ? isoDay(-500) : undefined });
  minutesAgo(22 * 60); store(big);
  minutesAgo(20 * 60);
  const bigOrder = outbound.createOnward(staff.outbound[0], big, { customerId: customers[0], dueOn: isoDay(-1), priority: 1 });
  outbound.allocateOrders(staff.outbound[0], [bigOrder]);
  minutesAgo(8 * 60); preparePacked([bigOrder]);
  minutesAgo(5 * 60); const bigShip = load([bigOrder], true);
  minutesAgo(4.5 * 60); shipping.dispatch(staff.outbound[0], bigShip);
  drive(bigShip, 0, 0.72, 9, 'gps', (i, n) => minutesAgo(4.5 * 60 * (1 - i / n) + 3));

  // ── What is waiting right now ──
  const order = (c, lines, priority, due) => outbound.createOutbound(staff.outbound[0], { customerId: customers[c], dueOn: isoDay(-due), priority, lines: lines.map(([g, qty]) => ({ goodsId: goods[g].id, qty })) });
  const plenty = [...goods.keys()].sort((a, b) => available(goods[b].id) - available(goods[a].id));
  minutesAgo(360);
  const road = order(1, [[plenty[0], 20], [plenty[1], 16]], 2, 1); outbound.allocateOrders(staff.outbound[1], [road]); preparePacked([road]);
  const s2 = load([road]); minutesAgo(200); shipping.dispatch(staff.outbound[1], s2); drive(s2, 0, 0.45, 4, 'gps', (i, n) => minutesAgo(190 * (1 - i / n) + 20));
  minutesAgo(15); shipping.updateStatus(boss, s2, { status: 'exception', place: 'G3 expressway', note: 'Closed lane near Dezhou, about 2 hours late' });
  minutesAgo(180);
  const packed = order(2, [[plenty[2], 24]], 2, 1); outbound.allocateOrders(staff.outbound[1], [packed]); preparePacked([packed]);
  const picking = [order(3, [[plenty[0], 18], [plenty[3], 12]], 1, 1), order(4, [[plenty[1], 14], [plenty[4], 10]], 2, 2)];
  outbound.allocateOrders(staff.outbound[0], picking); minutesAgo(70); outbound.createWave(staff.outbound[0], picking);
  minutesAgo(50); outbound.allocateOrders(staff.outbound[0], [order(5, [[plenty[5], 15]], 3, 3)]);
  minutesAgo(35); order(0, [[plenty[0], 12], [plenty[6], 10]], 1, 1);
  minutesAgo(25); order(2, [[plenty[2], 9]], 2, 2);

  minutesAgo(150);
  const checking = inbound.createReceipt(receiver, { partnerId: suppliers[3], lines: [{ goodsId: goods[8].id, qty: 90 }, { goodsId: goods[7].id, qty: 60 }] });
  minutesAgo(120); checkIn(checking, { rejects: 1 }); // stays in put-away
  minutesAgo(40);
  const gate = inbound.createReceipt(receiver, { partnerId: suppliers[5], originCity: 'Shanghai', finalCity: 'Tianjin', lines: [{ goodsId: goods[1].id, qty: 80 }, { goodsId: goods[2].id, qty: 60 }] });
  minutesAgo(18); inbound.arrive(receiver, gate, { vehicleRef: '沪D·30418', driverName: 'Fan Rui' });
  minutesAgo(16);
  const st = inventory.openStocktake(keeper, { zone: 'E' }); count(st, 0.12);
  minutesAgo(12); purchasing.requestAllLow(keeper);
  maintenance.reportProblem(receiver, one("SELECT id FROM tw_equipment WHERE code = 'CV-01'").id, { problem: 'Roller 7 stops when a heavy carton passes', outOfUse: false });
  maintenance.planService(boss2);
  setClock(null);
  db.exec('PRAGMA synchronous = FULL');

  function available(id) { return one('SELECT available n FROM tw_v_stock WHERE goods_id = ?', id).n; }
  // keep only today's notes unread in the inboxes
  run("UPDATE notifications SET read_at = created_at WHERE created_at < datetime('now', '-6 hours')");
  const check = inventory.reconcile();
  if (check.stockDifferences.length || check.reservationDifferences.length) throw new Error('Demo data does not reconcile.');
  log(`  Transit hub: ${one('SELECT COUNT(*) n FROM tw_receipts').n} receipts, ${one('SELECT COUNT(*) n FROM tw_outbound_orders').n} deliveries, ${one('SELECT COUNT(*) n FROM tw_shipments').n} shipments, ${check.ledgerRows} ledger rows. Balances match the ledger.`);
}

/** Add the transit hub to a database that does not have it yet. */
export function ensureTransit(options) {
  if (!one("SELECT id FROM warehouses WHERE code = 'TNA-02'")) seedTransit(options);
}
