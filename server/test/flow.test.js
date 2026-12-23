// End-to-end test of the whole order life-cycle through the HTTP API.
// Runs against a fresh temporary database: `npm test`
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buyeasy-'));
const PORT = 4900 + Math.floor(Math.random() * 90);
const B = `http://localhost:${PORT}/api`;
let srv;
const tok = {};

async function call(who, method, url, body) {
  const r = await fetch(B + url, { method, headers: { 'content-type': 'application/json', ...(who && { authorization: `Bearer ${tok[who]}` }) }, body: body && JSON.stringify(body) });
  const data = await r.json().catch(() => null);
  return { status: r.status, data };
}
const login = async (who, email) => { const r = await call(null, 'POST', '/auth/login', { identifier: email, password: 'BuyEasy2027!' }); assert.equal(r.status, 200, JSON.stringify(r.data)); tok[who] = r.data.accessToken; };

before(async () => {
  srv = spawn(process.execPath, ['--no-warnings', 'src/index.js'], { env: { ...process.env, PORT: String(PORT), DATABASE_FILE: path.join(dir, 't.db'), SIM_ENABLED: 'false' }, stdio: 'pipe' });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(B + '/health')).ok) break; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  await login('buyer', 'buyer@buyeasy.local');
  await login('support', 'support.gd@buyeasy.local');
  await login('otherSupport', 'support.zj@buyeasy.local');
  await login('wh', 'warehouse@buyeasy.local');
  await login('admin', 'admin@buyeasy.local');
});
after(() => { srv?.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

let order, inspection;

test('rejects a wrong password and unknown roles', async () => {
  const r = await call(null, 'POST', '/auth/login', { identifier: 'buyer@buyeasy.local', password: 'nope' });
  assert.equal(r.status, 401);
  const w = await call('buyer', 'GET', '/dashboard');
  assert.equal(w.status, 403);
});

test('phone OTP sign-in creates a buyer account', async () => {
  const req = await call(null, 'POST', '/auth/otp/request', { target: '+93 79 555 0101' });
  assert.equal(req.status, 200);
  assert.match(req.data.devCode, /^\d{6}$/);
  const bad = await call(null, 'POST', '/auth/otp/verify', { target: '+93795550101', code: '000000' });
  assert.equal(bad.status, 400);
  const ok = await call(null, 'POST', '/auth/otp/verify', { target: '+93795550101', code: req.data.devCode, name: 'Test Buyer' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.user.role, 'buyer');
});

test('enforces minimum order quantity', async () => {
  const p = (await call(null, 'GET', '/products?q=charger')).data[0];
  const r = await call('buyer', 'POST', '/orders', { items: [{ productId: p.id, quantity: 1 }], destinationId: 1, mode: 'truck' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /minimum/);
});

test('buyer places an order from a Guangdong supplier', async () => {
  const p = (await call(null, 'GET', '/products?q=charger')).data[0];
  const dest = (await call(null, 'GET', '/meta')).data.destinations.find((d) => d.city === 'Kabul');
  const r = await call('buyer', 'POST', '/orders', { items: [{ productId: p.id, quantity: p.moq }], destinationId: dest.id, mode: 'air' });
  assert.equal(r.status, 201);
  order = r.data;
  assert.equal(order.status, 'placed');
});

test('only the supplier province team can inspect, and paying before inspection fails', async () => {
  inspection = (await call('support', 'GET', '/inspections')).data.find((i) => i.order_id === order.id);
  assert.ok(inspection, 'Guangdong team sees the inspection');
  const other = (await call('otherSupport', 'GET', '/inspections')).data.find((i) => i.order_id === order.id);
  assert.equal(other, undefined, 'Zhejiang team does not');
  const early = await call('buyer', 'POST', `/orders/${order.id}/pay`, {});
  assert.equal(early.status, 409);
});

test('inspection: schedule, require a photo, then pass', async () => {
  assert.equal((await call('support', 'POST', `/inspections/${inspection.id}/schedule`, { method: 'video' })).status, 200);
  const noPhoto = await call('support', 'POST', `/inspections/${inspection.id}/complete`, { result: 'passed' });
  assert.equal(noPhoto.status, 400);
  const fd = new FormData();
  fd.append('files', new Blob([Buffer.from('/9j/4AAQSkZJRgABAQ', 'base64')], { type: 'image/jpeg' }), 'check.jpg');
  const up = await fetch(`${B}/inspections/${inspection.id}/media`, { method: 'POST', headers: { authorization: `Bearer ${tok.support}` }, body: fd });
  assert.equal(up.status, 201);
  const pass = await call('support', 'POST', `/inspections/${inspection.id}/complete`, { result: 'passed', defectsFound: 0 });
  assert.equal(pass.data.status, 'inspection_passed');
});

test('payment goes to escrow and prints one QR label per carton', async () => {
  const r = await call('buyer', 'POST', `/orders/${order.id}/pay`, { method: 'sandbox' });
  assert.equal(r.data.status, 'paid');
  const d = (await call('buyer', 'GET', `/orders/${order.id}`)).data;
  assert.equal(d.payments[0].status, 'held_in_escrow');
  assert.ok(d.units.length >= 1);
  order.units = d.units;
});

test('collect scan at the factory starts the truck to Guangzhou', async () => {
  const wrongRole = await call('wh', 'POST', '/scan', { code: order.units[0].qr_code, action: 'collect' });
  assert.equal(wrongRole.status, 403);
  for (const u of order.units) assert.equal((await call('support', 'POST', '/scan', { code: u.qr_code, action: 'collect' })).status, 200);
  const d = (await call('buyer', 'GET', `/orders/${order.id}`)).data;
  assert.equal(d.status, 'to_warehouse');
  assert.equal(d.shipments[0].leg, 'domestic');
  order.domestic = d.shipments[0];
});

test('cartons cannot be received before the truck arrives; then are shelved', async () => {
  const early = await call('wh', 'POST', '/scan', { code: order.units[0].qr_code, action: 'inbound' });
  assert.equal(early.status, 409);
  await call('admin', 'POST', `/shipments/${order.domestic.id}/advance`, { km: 5000 });
  for (const u of order.units) {
    const r = await call('wh', 'POST', '/scan', { code: u.qr_code, action: 'inbound' });
    assert.equal(r.status, 200);
    assert.match(r.data.unit.bin, /^[A-F]-\d\d-\d$/);
  }
  assert.equal((await call('buyer', 'GET', `/orders/${order.id}`)).data.status, 'in_storage');
});

test('outbound: plan, refuse dispatch until loaded, load, dispatch, arrive at customs', async () => {
  const sh = (await call('wh', 'POST', '/shipments', { orderIds: [order.id] })).data;
  assert.equal(sh.status, 'planned');
  assert.equal((await call('wh', 'POST', `/shipments/${sh.id}/dispatch`)).status, 409);
  for (const u of order.units) assert.equal((await call('wh', 'POST', '/scan', { code: u.qr_code, action: 'load' })).status, 200);
  assert.equal((await call('wh', 'POST', `/shipments/${sh.id}/dispatch`)).data.status, 'in_transit');
  await call('admin', 'POST', `/shipments/${sh.id}/advance`, { km: 20000 });
  let d = (await call('buyer', 'GET', `/orders/${order.id}`)).data;
  assert.equal(d.status, 'customs');
  assert.ok(d.events.some((e) => /airport|Passed|Cleared/.test(e.title + e.place)), 'route events recorded');
  const cancel = await call('admin', 'POST', `/orders/${order.id}/cancel`, {});
  assert.equal(cancel.status, 409);
  d = (await call('buyer', 'GET', `/orders/${order.id}`)).data;
  assert.equal(d.status, 'customs', 'state machine refuses cancelling goods at customs');
});

test('reports and CSV export work for the boss', async () => {
  await login('boss', 'boss@buyeasy.local');
  const r = await call('boss', 'GET', '/reports');
  assert.ok(r.data.days.length >= 28);
  const csv = await fetch(`${B}/reports/export.csv?type=orders&token=${tok.boss}`).then((x) => x.text());
  assert.match(csv, /code,status/);
});
