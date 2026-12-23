// Integration tests: the warehouse services against a real SQLite file, without HTTP.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const file = path.join(os.tmpdir(), `transit-${process.pid}.db`);
process.env.DATABASE_FILE = file;
const { db, one, all, run, migrate } = await import('../src/db.js');
const { seed } = await import('../src/seed.js');
const inbound = await import('../src/transit/services/inbound.js');
const inventory = await import('../src/transit/services/inventory.js');
const outbound = await import('../src/transit/services/outbound.js');
const purchasing = await import('../src/transit/services/purchasing.js');
const shipping = await import('../src/transit/services/shipping.js');
const catalog = await import('../src/transit/services/catalog.js');
const people = await import('../src/transit/services/people.js');
const maintenance = await import('../src/transit/services/maintenance.js');
const reports = await import('../src/transit/services/reports.js');
const { localDay } = await import('../src/transit/domain/clock.js');
const { subscribe } = await import('../src/transit/domain/events.js');

let boss; let boss2; let clerk; let keeper; let picker; let supplier; let customer; let carrier;
const balance = () => { const r = inventory.reconcile(); assert.deepEqual([r.stockDifferences, r.reservationDifferences], [[], []]); return r; };
const newGoods = (sku, extra = {}) => catalog.registerGoods(boss, { sku, name: `Test ${sku}`, category: 'Test', unit: 'package', storageClass: 'ambient', kg: 5, cbm: 0.02, tracksExpiry: false, reorderPoint: 0, reorderQty: 50, ...extra });
const receive = (lines, { finalCity, partnerId = supplier, check = {} } = {}) => {
  const id = inbound.createReceipt(clerk, { partnerId, finalCity, lines });
  inbound.arrive(clerk, id);
  for (const l of inbound.getReceipt(id).lines) inbound.inspectLine(clerk, id, l.id, { receivedQty: l.expected_qty, ...check });
  for (const t of inbound.putawayTasks({ receiptId: id })) inbound.confirmPutaway(keeper, t.id);
  return id;
};
const order = (goodsId, qty, extra = {}) => outbound.createOutbound(picker, { customerId: customer, dueOn: localDay(1), lines: [{ goodsId, qty }], ...extra });
const pickAll = (id) => { outbound.createWave(picker, [id]); for (const t of outbound.pickTasks({ orderId: id })) outbound.confirmPick(picker, t.id, { locationCode: t.location }); };
const units = (goodsId) => one('SELECT on_hand, available, reserved, quarantined, in_transit FROM tw_v_stock WHERE goods_id = ?', goodsId);

before(async () => {
  migrate(() => {});
  await seed({ quiet: true });
  const user = (login) => one('SELECT id, name, role FROM users WHERE email = ?', `${login}@buyeasy.local`);
  [boss, boss2, clerk, keeper, picker] = ['hub.manager', 'hub.manager2', 'hub.inbound', 'hub.inventory', 'hub.outbound'].map(user);
  const partner = (kind) => one('SELECT id FROM tw_partners WHERE kind = ? ORDER BY id', kind).id;
  [supplier, customer, carrier] = ['supplier', 'customer', 'carrier'].map(partner);
});
after(() => { db.close(); for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true }); });

test('Ten weeks of demo history reconcile with the ledger', () => {
  const r = balance();
  assert.ok(r.ledgerRows > 2000);
});

test('The assignment example: 500 packages from Shanghai reach Beijing through the hub', () => {
  const g = [newGoods('EX-A'), newGoods('EX-B'), newGoods('EX-C')];
  const r = receive([{ goodsId: g[0], qty: 200 }, { goodsId: g[1], qty: 180 }, { goodsId: g[2], qty: 120 }], { finalCity: 'Beijing' });
  assert.equal(inbound.getReceipt(r).status, 'completed');
  assert.equal(units(g[0]).in_transit, 200);
  const o = outbound.createOnward(picker, r, { customerId: customer, dueOn: localDay(1) });
  assert.throws(() => outbound.createOnward(picker, r, { customerId: customer, dueOn: localDay(1) }), /already planned/);
  assert.deepEqual(outbound.allocateOrders(picker, [o]).short, []);
  pickAll(o);
  outbound.packOrder(picker, o, Array.from({ length: 10 }, () => ({ units: 50 })));
  const s = shipping.createShipment(picker, { orderIds: [o], carrierId: carrier });
  shipping.dispatch(picker, s);
  assert.equal(shipping.getShipment(boss, s).dest_city, 'Beijing');
  shipping.deliver(boss, s, { receivedBy: 'Front desk' });
  assert.equal(outbound.getOutbound(o).status, 'delivered');
  assert.equal(g.reduce((n, id) => n + units(id).on_hand, 0), 0);
  assert.equal(one("SELECT SUM(delta) n FROM tw_stock_ledger WHERE reason = 'dispatch' AND ref = ?", outbound.getOutbound(o).code).n, -500);
  balance();
});

test('Goods in transit are never sold to another customer', () => {
  const g = newGoods('TRANSIT-1');
  receive([{ goodsId: g, qty: 40 }], { finalCity: 'Beijing' });
  assert.equal(units(g).available, 0);
  const o = order(g, 10);
  assert.equal(outbound.allocateOrders(picker, [o]).short.length, 1);
});

test('Rejected goods go to quarantine and can only leave by a decision', () => {
  const g = newGoods('QC-1');
  const id = inbound.createReceipt(clerk, { partnerId: supplier, lines: [{ goodsId: g, qty: 30 }] });
  assert.throws(() => inbound.inspectLine(clerk, id, inbound.getReceipt(id).lines[0].id, { receivedQty: 30 }), /arrived first/);
  inbound.arrive(clerk, id);
  const line = inbound.getReceipt(id).lines[0].id;
  assert.throws(() => inbound.inspectLine(clerk, id, line, { receivedQty: 31 }), /more than/);
  assert.throws(() => inbound.inspectLine(clerk, id, line, { receivedQty: 30, rejectedQty: 4 }), /what is wrong/);
  inbound.inspectLine(clerk, id, line, { receivedQty: 28, rejectedQty: 4, note: 'crushed' });
  assert.equal(inbound.getReceipt(id).lines[0].qc_status, 'partial');
  assert.equal(units(g).quarantined, 4);
  const q = inventory.stockRows({ goodsId: g }).find((x) => x.kind === 'quarantine');
  const free = inventory.openShelves('ambient').find((s) => s.free >= 4);
  inventory.resolveQuarantine(boss, { lotId: q.lot_id, locationId: q.location_id, qty: 1, decision: 'release', toId: free.id, note: 'box only' });
  inventory.resolveQuarantine(boss, { lotId: q.lot_id, locationId: q.location_id, qty: 3, decision: 'scrap', note: 'broken' });
  assert.equal(units(g).quarantined, 0);
  assert.equal(units(g).on_hand, 25);
  balance();
});

test('A purchase order is closed only after its last partial receipt', () => {
  const g = newGoods('PO-1');
  const po = purchasing.createPurchaseOrder(keeper, { supplierId: supplier, lines: [{ goodsId: g, qty: 100 }] });
  assert.throws(() => inbound.createReceipt(clerk, { partnerId: supplier, poId: po }), /approved/);
  purchasing.setPurchaseStatus(boss, po, 'approved');
  const deliver = (qty) => {
    const id = inbound.createReceipt(clerk, { partnerId: supplier, poId: po });
    inbound.arrive(clerk, id);
    inbound.inspectLine(clerk, id, inbound.getReceipt(id).lines[0].id, { receivedQty: qty });
    for (const t of inbound.putawayTasks({ receiptId: id })) inbound.confirmPutaway(keeper, t.id);
    return one('SELECT status FROM tw_purchase_orders WHERE id = ?', po).status;
  };
  assert.equal(deliver(60), 'partially_received');
  assert.equal(deliver(40), 'received');
});

test('An order is reserved completely or not at all, and a shortage becomes a replenishment request', () => {
  const g = newGoods('SHORT-1');
  receive([{ goodsId: g, qty: 20 }]);
  const o = order(g, 25);
  assert.equal(outbound.allocateOrders(picker, [o]).short[0].missing[0], '5 package(s) of Test SHORT-1');
  assert.equal(units(g).reserved, 0);
  assert.equal(one("SELECT COUNT(*) n FROM tw_replenishment_requests WHERE goods_id = ? AND status = 'open'", g).n, 1);
  outbound.allocateOrders(picker, [o]);
  assert.equal(one('SELECT COUNT(*) n FROM tw_replenishment_requests WHERE goods_id = ?', g).n, 1, 'no second request');
});

test('Two orders cannot reserve the same units', () => {
  const g = newGoods('RACE-1');
  receive([{ goodsId: g, qty: 30 }]);
  const [a, b] = [order(g, 20), order(g, 20)];
  const r = outbound.allocateOrders(picker, [a, b]);
  assert.equal(r.allocated.length, 1);
  assert.equal(units(g).reserved, 20);
  outbound.withdrawOrder(picker, a, 'cancelled');
  assert.equal(units(g).reserved, 0);
  assert.equal(outbound.allocateOrders(picker, [b]).allocated.length, 1);
  balance();
});

test('Reserved stock cannot be moved or adjusted away', () => {
  const g = newGoods('HOLD-1');
  receive([{ goodsId: g, qty: 10 }]);
  outbound.allocateOrders(picker, [order(g, 8)]);
  const s = inventory.stockRows({ goodsId: g })[0];
  const other = inventory.openShelves('ambient').find((x) => x.id !== s.location_id && x.free > 10);
  assert.throws(() => inventory.transfer(keeper, { lotId: s.lot_id, fromId: s.location_id, toId: other.id, qty: 5 }), /Only 2 free/);
  assert.throws(() => inventory.adjust(boss, { lotId: s.lot_id, locationId: s.location_id, delta: -3, note: 'x' }), /Only 2 free/);
  inventory.transfer(keeper, { lotId: s.lot_id, fromId: s.location_id, toId: other.id, qty: 2 });
  balance();
});

test('A shelf refuses the wrong storage class, too many units and heavy goods up high', () => {
  const g = newGoods('COLD-1', { storageClass: 'cold' });
  receive([{ goodsId: g, qty: 5 }]);
  const s = inventory.stockRows({ goodsId: g })[0];
  const warm = inventory.openShelves('ambient')[0];
  assert.throws(() => inventory.transfer(keeper, { lotId: s.lot_id, fromId: s.location_id, toId: warm.id, qty: 1 }), /needs cold storage/);
  assert.throws(() => receive([{ goodsId: g, qty: 100_000 }]), { status: 507 });
  balance();
  const heavy = newGoods('HEAVY-1', { kg: 32 });
  receive([{ goodsId: heavy, qty: 5 }]);
  const h = inventory.stockRows({ goodsId: heavy })[0];
  const high = one("SELECT id FROM tw_locations WHERE kind = 'storage' AND storage_class = 'ambient' AND level = 3").id;
  assert.throws(() => inventory.transfer(keeper, { lotId: h.lot_id, fromId: h.location_id, toId: high, qty: 1 }), /level 1 or 2/);
});

test('Picking the wrong shelf or packing a wrong quantity is refused', () => {
  const g = newGoods('PICK-1');
  receive([{ goodsId: g, qty: 12 }]);
  const o = order(g, 12);
  outbound.allocateOrders(picker, [o]);
  const [t] = outbound.pickTasks({ orderId: o });
  assert.throws(() => outbound.confirmPick(picker, t.id), /wave first/);
  outbound.createWave(picker, [o]);
  assert.throws(() => outbound.confirmPick(picker, t.id, { locationCode: 'Z-99-9' }), /Wrong shelf/);
  outbound.confirmPick(picker, t.id);
  assert.throws(() => outbound.confirmPick(picker, t.id), /already picked/);
  assert.throws(() => outbound.packOrder(picker, o, [{ units: 11 }]), /11 units but 12/);
  outbound.packOrder(picker, o, [{ units: 12 }]);
});

test('The person who counted cannot approve, and only the difference is posted', () => {
  const g = newGoods('COUNT-1');
  receive([{ goodsId: g, qty: 50 }]);
  const zone = inventory.stockRows({ goodsId: g })[0].zone;
  const st = inventory.openStocktake(boss, { zone });
  const lines = all('SELECT l.*, t.goods_id FROM tw_stocktake_lines l JOIN tw_lots t ON t.id = l.lot_id WHERE stocktake_id = ?', st);
  assert.throws(() => inventory.approveStocktake(boss2, st), /Every line/);
  // 10 units leave the shelf while the count is running
  const o = order(g, 10); outbound.allocateOrders(picker, [o]); pickAll(o);
  for (const l of lines) inventory.countLine(boss, st, l.id, l.goods_id === g ? 38 : l.system_qty); // the book says 40 now, the shelf holds 38
  assert.throws(() => inventory.approveStocktake(boss, st), { status: 403 });
  assert.equal(inventory.approveStocktake(boss2, st).changed, 1);
  assert.equal(inventory.stockRows({ goodsId: g }).filter((s) => s.kind === 'storage').reduce((n, s) => n + s.qty, 0), 38);
  balance();
});

test('The ledger cannot be edited or deleted', () => {
  assert.throws(() => run('UPDATE tw_stock_ledger SET delta = 1 WHERE id = 1'), /append-only/);
  assert.throws(() => run('DELETE FROM tw_stock_ledger WHERE id = 1'), /append-only/);
});

test('A failed use case changes nothing and announces nothing', () => {
  const g = newGoods('ROLL-1');
  const seen = [];
  const stop = subscribe((e) => seen.push(e.type));
  const rows = () => one('SELECT (SELECT COUNT(*) FROM tw_purchase_orders) a, (SELECT COUNT(*) FROM tw_stock_ledger) b, (SELECT COUNT(*) FROM audit_logs) c');
  const was = rows();
  assert.throws(() => purchasing.createPurchaseOrder(keeper, { supplierId: supplier, lines: [{ goodsId: g, qty: 5 }, { goodsId: 999_999, qty: 5 }] }), { status: 404 });
  stop();
  assert.deepEqual([rows(), seen], [was, []]);
});

test('Employees: a leaver loses the login, a manager keeps their own rights', () => {
  const id = people.addEmployee(boss, { name: 'Temp Worker', job: 'inbound', shift: 'day', email: 'temp@buyeasy.local', password: 'Temporary1' });
  people.editEmployee(boss, id, { name: 'Temp Worker', job: 'inbound', shift: 'day', status: 'left' });
  assert.equal(one("SELECT status FROM users WHERE email = 'temp@buyeasy.local'").status, 'suspended');
  const me = one('SELECT * FROM tw_employees WHERE user_id = ?', boss.id);
  assert.throws(() => people.editEmployee(boss, me.id, { name: me.name, job: 'inbound', shift: 'day', status: 'active' }), /your own manager rights/);
});

test('Maintenance: a repair brings equipment back only when nothing else is open', () => {
  const eq = one("SELECT id FROM tw_equipment WHERE code = 'FL-03'").id;
  const status = () => one('SELECT status FROM tw_equipment WHERE id = ?', eq).status;
  const [a, b] = [1, 2].map(() => maintenance.reportProblem(clerk, eq, { problem: 'x', outOfUse: true }));
  maintenance.startWork(boss, a); maintenance.finishWork(boss, a, { resolution: 'ok' });
  assert.equal(status(), 'down');
  maintenance.finishWork(boss, b, { resolution: 'ok' });
  assert.equal(status(), 'working');
  maintenance.planService(boss);
  assert.equal(maintenance.planService(boss), 0, 'planning twice adds nothing');
});

test('Daily figures add up to the monthly report', () => {
  const month = reports.report('monthly', localDay(-35));
  let inUnits = 0; let outUnits = 0; let orders = 0;
  for (const { day } of month.series) { const f = reports.report('daily', day).figures; inUnits += f.inboundUnits; outUnits += f.outboundUnits; orders += f.ordersShipped; }
  assert.deepEqual([inUnits, outUnits, orders], [month.figures.inboundUnits, month.figures.outboundUnits, month.figures.ordersShipped]);
  assert.equal(month.abc.reduce((n, r) => n + r.units, 0), month.figures.outboundUnits);
});

test('300 random operations keep stock, ledger and reservations equal', () => {
  let x = 42; const rnd = (n) => { x = (x * 1103515245 + 12345) % 2147483648; return x % n; };
  const g = [newGoods('RND-1'), newGoods('RND-2'), newGoods('RND-3')];
  const open = [];
  let refused = 0;
  for (let i = 0; i < 300; i++) {
    try {
      const op = rnd(6); const goodsId = g[rnd(3)];
      if (op === 0) receive([{ goodsId, qty: 1 + rnd(40) }]);
      else if (op === 1) { const o = order(goodsId, 1 + rnd(30)); if (outbound.allocateOrders(picker, [o]).allocated.length) open.push(o); }
      else if (op === 2 && open.length) pickAll(open.splice(rnd(open.length), 1)[0]);
      else if (op === 3 && open.length) outbound.withdrawOrder(picker, open.splice(rnd(open.length), 1)[0], 'cancelled');
      else {
        const s = inventory.stockRows({ goodsId }).filter((r) => r.kind === 'storage'); if (!s.length) continue;
        const row = s[rnd(s.length)];
        if (op === 4) inventory.adjust(boss, { lotId: row.lot_id, locationId: row.location_id, delta: rnd(9) - 6 || 1, note: 'random' });
        else { const to = inventory.openShelves('ambient'); inventory.transfer(keeper, { lotId: row.lot_id, fromId: row.location_id, toId: to[rnd(to.length)].id, qty: 1 + rnd(20) }); }
      }
    } catch (e) { if (!e.status) throw e; refused++; }
  }
  balance();
  assert.ok(refused > 0, 'some operations must have been refused by the rules');
});
