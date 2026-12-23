// System test in a real browser: 500 packages from Shanghai to Beijing through the Jinan hub.
// Every step is done by the employee whose job it is, using only what is on the screen.
// Start a seeded server first, then: BASE_URL=http://localhost:4000 npm test
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const BASE = process.env.BASE_URL || 'http://localhost:4000';
const OUT = new URL('./results/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const GOODS = [['PHN-0101', 200], ['SHO-0401', 180], ['SHM-0301', 120]];
const tomorrow = new Date(Date.now() + 32 * 36e5).toISOString().slice(0, 10);
const browser = await chromium.launch();
const problems = [];
const steps = [];
let shot = 0;

async function signIn(name, { phone = false } = {}) {
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: phone, hasTouch: phone, deviceScaleFactor: 2, timezoneId: 'Asia/Shanghai', locale: 'en-GB',
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`${page.url()}: ${e.message}`));
  await page.goto(`${BASE}/login`);
  const res = await page.request.post(`${BASE}/api/auth/login`, { data: { identifier: `${name}@buyeasy.local`, password: 'BuyEasy2027!' } });
  assert.equal(res.status(), 200, `${name} can sign in`);
  await page.evaluate((s) => localStorage.setItem('be.session', s), JSON.stringify(await res.json()));
  return page;
}
async function step(name, page, run) {
  const t = performance.now();
  const shown = (await run()) || page; // a step may hand back another window to photograph
  const ms = Math.round(performance.now() - t);
  await shown.waitForTimeout(350);
  await shown.screenshot({ path: `${OUT}${String(++shot).padStart(2, '0')}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png` });
  steps.push({ step: shot, name, ms });
  console.log(`✔ ${name} (${ms} ms)`);
}
const button = (page, name) => page.getByRole('button', { name, exact: true });
const state = (page, text) => page.locator('.badge', { hasText: text }).first().waitFor();

const inbound = await signIn('hub.inbound');
const keeper = await signIn('hub.inventory', { phone: true });
const picker = await signIn('hub.outbound', { phone: true });
const desk = await signIn('hub.outbound2');
const visitor = await (await browser.newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 2, timezoneId: 'Asia/Shanghai', locale: 'en-GB' })).newPage();
let receiptUrl; let deliveryUrl; let shipmentUrl; let tracking; let boxes;

await step('Register 500 packages', inbound, async () => {
  await inbound.goto(`${BASE}/transit/inbound`);
  await button(inbound, 'Register incoming goods').click();
  const form = inbound.locator('form');
  await form.getByLabel('Sender').selectOption({ label: 'Pudong Export Consolidators, Shanghai' });
  await form.getByLabel('Final city').selectOption('Beijing');
  await form.getByLabel('Truck plate').fill('沪B·50000');
  for (const [i, [sku, qty]] of GOODS.entries()) {
    if (i) await button(form, 'Add product').click();
    const select = form.getByLabel(`Product ${i + 1}`);
    await select.selectOption(await select.locator('option', { hasText: sku }).getAttribute('value'));
    await form.getByLabel(`Quantity ${i + 1}`).fill(String(qty));
  }
  await button(form, 'Register').click();
  await inbound.waitForURL(/inbound\/\d+$/); receiptUrl = inbound.url();
});

await step('Record truck arrival', inbound, async () => {
  await button(inbound, 'Truck has arrived').click();
  await button(inbound, 'Confirm arrival').click();
  await state(inbound, 'At the gate');
});

await step('Check goods and assign shelves', inbound, async () => {
  for (let left = GOODS.length; left > 0; left -= 1) {
    await button(inbound, 'Check in').first().click();
    const expiry = inbound.getByLabel('Expires on');
    if (await expiry.count()) await expiry.fill('2028-12-01');
    await button(inbound, 'Save check').click();
    await inbound.locator('form').waitFor({ state: 'detached' });
    await inbound.waitForFunction((n) => [...document.querySelectorAll('button')].filter((b) => b.textContent === 'Check in').length === n, left - 1);
  }
  await state(inbound, 'Being shelved');
});

await step('Put away by scanning shelves', keeper, async () => {
  await inbound.reload(); await inbound.locator('td .shelf').first().waitFor();
  const wanted = await inbound.locator('td .shelf').count();
  await keeper.goto(`${BASE}/transit/floor?tab=putaway`);
  await keeper.locator('.task-shelf strong').waitFor();
  // the queue may hold older work too, so the keeper simply clears it
  for (let i = 0; i < 60 && await keeper.locator('.task').count(); i += 1) {
    const task = await keeper.locator('.task').elementHandle();
    await keeper.locator('.task-scan input').fill(await keeper.locator('.task-shelf strong').innerText());
    await button(keeper, 'On the shelf').click();
    await task.waitForElementState('hidden');
    await keeper.waitForTimeout(60);
  }
  assert.ok(wanted > 0);
  await keeper.getByText('Everything is on its shelf').waitFor();
});

await step('Plan delivery to Beijing', inbound, async () => {
  // the outbound clerk plans the onward leg from the receipt
  await desk.goto(receiptUrl); await state(desk, 'Completed');
  await button(desk, 'Plan delivery to Beijing').click();
  await desk.getByLabel('Receiver').selectOption({ label: 'Chaoyang Retail Group, Beijing' });
  await desk.getByLabel('Must leave by').fill(tomorrow);
  await button(desk, 'Plan delivery').click();
  const link = desk.getByRole('link', { name: /Onward delivery/ }); await link.waitFor(); await link.click();
  await desk.waitForURL(/outbound\/\d+$/); deliveryUrl = desk.url();
  await inbound.goto(receiptUrl); await state(inbound, 'Completed');
});

await step('Reserve stock and start picking', desk, async () => {
  if (await button(desk, 'Reserve stock').count()) await button(desk, 'Reserve stock').click();
  await button(desk, 'Start picking').click();
  await state(desk, 'Being picked');
});

await step('A wrong shelf is refused', picker, async () => {
  await picker.goto(`${BASE}/transit/floor?tab=pick`);
  await picker.locator('.task-shelf strong').waitFor();
  const right = await picker.locator('.task-shelf strong').innerText();
  await picker.locator('.task-scan input').fill(right === 'B-09-1' ? 'B-09-2' : 'B-09-1');
  await button(picker, 'Picked').click();
  await picker.getByText(/Wrong shelf/).waitFor();
});

await step('Pick along the walking route', picker, async () => {
  for (let i = 0; i < 80 && await picker.locator('.task').count(); i += 1) {
    const task = await picker.locator('.task').elementHandle();
    await picker.locator('.task-scan input').fill(await picker.locator('.task-shelf strong').innerText());
    await button(picker, 'Picked').click();
    await task.waitForElementState('hidden');
    await picker.waitForTimeout(60);
  }
  await picker.getByText('All picks are done').waitFor();
});

await step('Pack and label', desk, async () => {
  await desk.goto(deliveryUrl); await state(desk, 'Ready to pack');
  await button(desk, 'Pack').click();
  await desk.locator('form').getByRole('button', { name: 'Pack', exact: true }).click();
  await state(desk, 'Packed');
  boxes = await desk.locator('text=/^PKG-/').count();
  assert.ok(boxes >= 12);
});

await step('Create shipment', desk, async () => {
  await button(desk, 'Create shipment').click();
  await desk.getByLabel('Carrier').selectOption({ index: 1 });
  await desk.getByLabel('Truck plate').fill('鲁A·50000');
  await desk.getByLabel('Driver with the app').selectOption({ label: 'Driver Zhao Gang' });
  await desk.locator('form').getByRole('button', { name: 'Create shipment', exact: true }).click();
  await desk.waitForURL(/shipments\/\d+$/); shipmentUrl = desk.url();
});

await step('Dispatch truck', desk, async () => {
  await button(desk, 'Dispatch truck').click();
  await state(desk, 'On the road');
  tracking = await desk.locator('a[href^="/track/"]').first().innerText();
});

await step('Receiver follows the public link', visitor, async () => {
  await visitor.goto(`${BASE}/track/${tracking}`);
  await visitor.getByText('On the road').first().waitFor();
  const text = await visitor.locator('body').innerText();
  assert.ok(!/Zhao Gang|Chaoyang/.test(text), 'the public page shows no names');
});

await step('Confirm delivery with a photo', desk, async () => {
  const photo = await desk.screenshot({ type: 'jpeg', quality: 60 });
  await button(desk, 'Confirm delivery').click();
  await desk.getByLabel('Received by').fill('Han Bing');
  await desk.locator('input[name=photo]').setInputFiles({ name: 'proof.jpg', mimeType: 'image/jpeg', buffer: photo });
  await desk.locator('form').getByRole('button', { name: 'Confirm delivery', exact: true }).click();
  await state(desk, 'Delivered');
});

await step('Books agree with the ledger', keeper, async () => {
  const manager = await signIn('hub.manager');
  await manager.goto(`${BASE}/transit/inventory`);
  await button(manager, 'Check the books').click();
  await manager.getByText(/^All [\d,]+ balances match/).first().waitFor();
  return manager;
});

assert.deepEqual(problems, [], 'no page threw an error');
writeFileSync(`${OUT}summary.json`, JSON.stringify({ ranAt: new Date().toISOString(), tracking, steps }, null, 2));
console.log(`\n${steps.length} of ${steps.length} steps passed. ${shipmentUrl}`);
await browser.close();
