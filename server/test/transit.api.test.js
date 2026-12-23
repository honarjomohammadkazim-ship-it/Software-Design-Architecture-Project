// API tests of the transit warehouse: permissions, public tracking, carrier webhook, live stream, uploads.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'transit-api-'));
const PORT = 5000 + Math.floor(Math.random() * 90);
const B = `http://localhost:${PORT}/api`;
let srv;
const tok = {};

async function call(who, method, url, body) {
  const r = await fetch(`${B}/transit${url}`, { method, headers: { 'content-type': 'application/json', ...(who && { authorization: `Bearer ${tok[who]}` }) }, body: body && JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null) };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[1]} ${a[2]} → ${r.status} ${JSON.stringify(r.data)}`); return r.data; };

before(async () => {
  srv = spawn(process.execPath, ['--no-warnings', 'src/index.js'], { env: { ...process.env, PORT: String(PORT), DATABASE_FILE: path.join(dir, 't.db'), SIM_ENABLED: 'false' }, stdio: 'pipe' });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${B}/health`)).ok) break; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  for (const [who, email] of Object.entries({ manager: 'hub.manager', manager2: 'hub.manager2', inbound: 'hub.inbound', inventory: 'hub.inventory', outbound: 'hub.outbound', tech: 'hub.tech', hall: 'warehouse', driver: 'driver', driver2: 'driver2', buyer: 'buyer', boss: 'boss' })) {
    const r = await fetch(`${B}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: `${email}@buyeasy.local`, password: 'BuyEasy2027!' }) });
    assert.equal(r.status, 200);
    tok[who] = (await r.json()).accessToken;
  }
});
after(() => { srv?.kill(); fs.rmSync(dir, { recursive: true, force: true }); });

test('Each job can do its own work and nothing else', async () => {
  const goods = { sku: 'RBAC-1', name: 'x', category: 'x', kg: 1, cbm: 1 };
  const matrix = [
    ['POST', '/goods', goods, { inbound: 201, outbound: 403, tech: 403, hall: 403, boss: 403, buyer: 403 }],
    ['POST', '/stock/adjust', {}, { manager: 400, inventory: 403, inbound: 403 }],
    ['POST', '/employees', {}, { manager: 400, inbound: 403, outbound: 403 }],
    ['POST', '/outbound', {}, { outbound: 400, inbound: 403 }],
    ['POST', '/equipment/plan', {}, { tech: 200, outbound: 403 }],
    ['GET', '/dashboard', undefined, { hall: 200, boss: 200, tech: 200, buyer: 403, driver: 403 }],
  ];
  for (const [method, url, body, who] of matrix) for (const [name, status] of Object.entries(who)) assert.equal((await call(name, method, url, body)).status, status, `${name} ${method} ${url}`);
  assert.equal((await call(null, 'GET', '/dashboard')).status, 401);
});

test('Bad input is refused with the name of the field', async () => {
  const r = await call('inbound', 'POST', '/goods', { sku: 'a b', name: '', category: 'x', kg: -1, cbm: 1 });
  assert.equal(r.status, 400);
  for (const field of ['sku', 'name', 'kg']) assert.match(r.data.error, new RegExp(field));
});

test('Purchasing and stocktake approval need a second person', async () => {
  const { partners, goods } = await ok('inventory', 'GET', '/options');
  const po = await ok('inventory', 'POST', '/purchase-orders', { supplierId: partners.find((p) => p.kind === 'supplier').id, lines: [{ goodsId: goods[0].id, qty: 10 }] });
  assert.equal((await call('inventory', 'POST', `/purchase-orders/${po.id}/status`, { status: 'approved' })).status, 403);
  await ok('manager', 'POST', `/purchase-orders/${po.id}/status`, { status: 'approved' });
  const st = await ok('manager', 'POST', '/stocktakes', { zone: 'D' });
  assert.ok(st.lines.every((l) => l.system_qty === null), 'the expected number stays hidden while counting');
  for (const l of st.lines) await ok('manager', 'POST', `/stocktakes/${st.id}/lines/${l.id}`, { countedQty: 1 });
  assert.equal((await call('manager', 'POST', `/stocktakes/${st.id}/approve`)).status, 403);
});

test('Public tracking shows the journey but no names', async () => {
  const [s] = (await ok('manager', 'GET', '/shipments')).filter((x) => x.dest_city === 'Beijing' && x.status === 'in_transit');
  const t = await ok(null, 'GET', `/track/${s.tracking_no}`);
  assert.ok(t.progress > 0.5 && t.progress < 1);
  assert.ok(t.events.length > 5);
  for (const hidden of ['driver', 'vehicle_ref', 'received_by', 'orders', 'pod_url', 'carrier_id']) assert.equal(t[hidden], undefined, hidden);
  assert.equal((await call(null, 'GET', '/track/BE0000000000CN')).status, 404);
});

test('Carrier webhook: signature, age, unknown number, and one event stored once', async () => {
  const s = (await ok('manager', 'GET', '/shipments')).find((x) => x.status === 'in_transit');
  const carrier = (await ok('manager', 'GET', '/partners')).find((p) => p.name === s.carrier);
  assert.equal(carrier.webhook_secret, undefined, 'the list never shows secrets');
  assert.equal((await call('outbound', 'GET', `/partners/${carrier.id}/webhook`)).status, 403);
  const { url, secret } = await ok('manager', 'GET', `/partners/${carrier.id}/webhook`);
  const send = async (event, { key = secret, time = Math.floor(Date.now() / 1000), change = '' } = {}) => {
    const body = JSON.stringify(event);
    const signature = crypto.createHmac('sha256', key).update(`${time}.${body}`).digest('hex');
    const r = await fetch(`http://localhost:${PORT}${url}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-timestamp': String(time), 'x-signature': signature }, body: body + change });
    return [r.status, await r.json()];
  };
  const event = { eventId: 'EVT-1', trackingNo: s.tracking_no, status: 'out_for_delivery', place: 'City depot' };
  assert.equal((await send(event, { key: 'wrong' }))[0], 401);
  assert.equal((await send(event, { change: ' ' }))[0], 401);
  assert.equal((await send(event, { time: Math.floor(Date.now() / 1000) - 900 }))[0], 401);
  assert.equal((await send({ ...event, trackingNo: 'BE1' }))[0], 404);
  assert.deepEqual(await send(event), [200, { duplicate: false }]);
  assert.deepEqual(await send(event), [200, { duplicate: true }]);
  const after = await ok('manager', 'GET', `/shipments/${s.id}`);
  assert.equal(after.status, 'out_for_delivery');
  assert.equal(after.events.filter((e) => e.external_id === 'EVT-1').length, 1);
});

test('A driver sees and updates only their own shipment, and delivers with a photo', async () => {
  const mine = await ok('driver', 'GET', '/shipments');
  assert.equal(mine.length, 1);
  const s = mine[0];
  assert.equal((await call('driver2', 'GET', `/shipments/${s.id}`)).status, 404);
  assert.equal((await call('driver2', 'POST', `/shipments/${s.id}/position`, { lat: 39, lng: 117 })).status, 403);
  if (s.status !== 'delivered') await ok('driver', 'POST', `/shipments/${s.id}/position`, { lat: 39.5, lng: 116.6 });
  const form = new FormData();
  form.append('receivedBy', 'Warehouse desk');
  form.append('photo', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' }), 'pod.png');
  const r = await fetch(`${B}/transit/shipments/${s.id}/deliver`, { method: 'POST', headers: { authorization: `Bearer ${tok.driver}` }, body: form });
  assert.equal(r.status, 200);
  const done = await r.json();
  assert.equal(done.status, 'delivered');
  assert.match(done.pod_url, /^\/uploads\/[0-9a-f]{16}\.png$/);
  assert.equal((await fetch(`http://localhost:${PORT}${done.pod_url}`)).status, 200);
  fs.rmSync(path.join(import.meta.dirname, '..', done.pod_url), { force: true });
});

test('The live stream sends an event to the right job only', async () => {
  const listen = async (who) => {
    const abort = new AbortController();
    const r = await fetch(`${B}/transit/stream?token=${tok[who]}`, { signal: abort.signal });
    assert.match(r.headers.get('content-type'), /text\/event-stream/);
    const seen = [];
    (async () => { try { for await (const c of r.body) seen.push(Buffer.from(c).toString()); } catch { /* closed */ } })();
    return { seen, close: () => abort.abort() };
  };
  const [tech, picker] = [await listen('tech'), await listen('outbound')];
  const { equipment } = await ok('inbound', 'GET', '/equipment');
  await ok('inbound', 'POST', `/equipment/${equipment[0].id}/report`, { problem: 'Strange noise' });
  await new Promise((r) => setTimeout(r, 200));
  tech.close(); picker.close();
  assert.match(tech.seen.join(''), /maintenance\.open.*Strange noise/);
  assert.equal(picker.seen.join(''), '');
});

test('Lookup finds everything that carries a code, and exports are readable CSV', async () => {
  const [s] = await ok('manager', 'GET', '/shipments');
  for (const [code, type] of [['a-01-1', 'shelf'], ['PHN-0101', 'product'], ['GRN-000001', 'receipt'], ['DO-000001', 'delivery'], ['PKG-000001-1', 'delivery'], [s.tracking_no, 'shipment']]) assert.equal((await ok('hall', 'GET', `/lookup/${code}`)).type, type, code);
  assert.equal((await call('hall', 'GET', '/lookup/NOPE')).status, 404);
  const csv = Buffer.from(await (await fetch(`${B}/transit/export/stock?token=${tok.manager}`)).arrayBuffer()).toString();
  assert.match(csv, /^\uFEFFsku,name,lot_no/);
  assert.equal((await call('manager', 'GET', '/reports/daily?date=yesterday')).status, 400);
  const labels = await ok('manager', 'GET', '/labels?type=shelves&zone=E');
  assert.equal(labels.length, 12);
  assert.match(labels[0].qr, /^data:image\/png/);
});

test('Public tracking refuses a caller who guesses numbers too fast', async () => {
  const codes = await Promise.all(Array.from({ length: 80 }, () => call(null, 'GET', '/track/BE0000000000CN').then((r) => r.status)));
  assert.ok(codes.includes(404), 'the first calls are answered');
  assert.ok(codes.includes(429), 'later calls are refused');
});
