// Unit tests for the decision rules of the transit warehouse: no database, no server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { allocation, putaway, pickPath } from '../src/transit/domain/strategies.js';
import { RECEIPT, OUTBOUND, SHIPMENT, PURCHASE, move } from '../src/transit/domain/machines.js';
import { ean13 } from '../src/transit/services/catalog.js';
import { signWebhook } from '../src/transit/services/shipping.js';
import { toCsv } from '../src/http.js';

const lots = [
  { id: 'late', expires_on: '2027-09-01', received_at: '2026-10-01', free: 50 },
  { id: 'none', expires_on: null, received_at: '2026-09-01', free: 50 },
  { id: 'soon', expires_on: '2027-01-10', received_at: '2026-11-01', free: 30 },
];
const parts = (r) => r.parts.map((p) => [p.id, p.qty]);

test('FEFO takes the lot that expires first and splits over lots', () => {
  const r = allocation.fefo(lots, 60);
  assert.deepEqual(parts(r), [['soon', 30], ['late', 30]]);
  assert.equal(r.short, 0);
});
test('FEFO puts lots without an expiry date last', () => assert.deepEqual(parts(allocation.fefo(lots, 90)), [['soon', 30], ['late', 50], ['none', 10]]));
test('FIFO takes the oldest receipt first', () => assert.deepEqual(parts(allocation.fifo(lots, 60)), [['none', 50], ['late', 10]]));
test('Allocation reports what is missing and leaves its input alone', () => {
  const before = structuredClone(lots);
  assert.equal(allocation.fefo(lots, 200).short, 70);
  assert.deepEqual(lots, before);
});

const shelf = (code, o) => ({ id: code, code, bay: Number(code.slice(2, 4)), level: Number(code.slice(5)), used: 0, free: 100, goods_ids: [], ...o });
test('Put-away joins the same product first, then the nearest empty shelf', () => {
  const shelves = [shelf('A-05-1'), shelf('A-01-1'), shelf('A-09-1', { used: 60, free: 40, goods_ids: [7] })];
  assert.deepEqual(parts(putaway.consolidate(shelves, 90, { goodsId: 7, kg: 10 })), [['A-09-1', 40], ['A-01-1', 50]]);
});
test('Heavy goods never go above the second level', () => {
  const r = putaway.consolidate([shelf('A-01-3'), shelf('A-01-2')], 150, { goodsId: 1, kg: 32 });
  assert.deepEqual(parts(r), [['A-01-2', 100]]);
  assert.equal(r.short, 50);
});
test('The pick path visits each zone and bay once', () => {
  const t = (zone, bay, level) => ({ zone, bay, level });
  const walk = pickPath([t('B', 1, 1), t('A', 2, 1), t('A', 1, 2), t('A', 2, 3), t('A', 1, 1)]).map((x) => `${x.zone}${x.bay}${x.level}`);
  assert.deepEqual(walk, ['A11', 'A12', 'A23', 'A21', 'B11']);
});

test('State machines allow the normal flow and refuse every shortcut', () => {
  for (const [machine, path] of [
    [RECEIPT, ['expected', 'arrived', 'inspecting', 'putaway', 'completed']],
    [OUTBOUND, ['new', 'allocated', 'picking', 'picked', 'packed', 'shipped', 'delivered']],
    [SHIPMENT, ['loading', 'in_transit', 'out_for_delivery', 'delivered']],
    [PURCHASE, ['draft', 'approved', 'partially_received', 'received']],
  ]) {
    for (let i = 1; i < path.length; i++) assert.equal(move(machine, path[i - 1], path[i], 'X'), path[i]);
    assert.throws(() => move(machine, path[0], path.at(-1), 'X'), { status: 409 });
    for (const to of Object.keys(machine)) assert.throws(() => move(machine, path.at(-1), to, 'X'), { status: 409 }, `${path.at(-1)} must be final`);
  }
});

test('EAN-13 check digit matches the published example method', () => {
  assert.equal(ean13(1).length, 13);
  for (let n = 1; n < 200; n++) {
    const sum = [...ean13(n)].reduce((s, d, i) => s + Number(d) * (i % 2 ? 3 : 1), 0);
    assert.equal(sum % 10, 0);
  }
});
test('A webhook signature changes with the body, the time and the secret', () => {
  const a = signWebhook('s1', '100', '{"a":1}');
  assert.match(a, /^[0-9a-f]{64}$/);
  for (const b of [signWebhook('s1', '100', '{"a":2}'), signWebhook('s1', '101', '{"a":1}'), signWebhook('s2', '100', '{"a":1}')]) assert.notEqual(a, b);
});
test('CSV quotes separators and neutralises formulas', () => {
  const csv = toCsv([{ name: 'a "b", c', note: '=1+1', delta: -5 }]);
  assert.equal(csv, '\uFEFFname,note,delta\n"a ""b"", c",\'=1+1,-5');
});
