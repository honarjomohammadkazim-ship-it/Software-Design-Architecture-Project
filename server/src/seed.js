// Demo data: real provinces, real corridors, realistic suppliers and orders at every stage of the pipeline.
// Run `npm run seed` to rebuild the database from scratch.
import fs from 'node:fs';
import path from 'node:path';
import { db, migrate, one, all, insert, run, update, ROOT } from './db.js';
import { PROVINCES, DESTINATIONS, WAREHOUSE } from './geo.js';
import { hashPassword, newPublicId } from './auth.js';
import {
  createOrder, scheduleInspection, completeInspection, payOrder, scan, planOutbound, dispatchShipment, advanceShipment, confirmDelivery,
} from './ops.js';
import { nowSql, transition } from './flow.js';
import { seedTransit, ensureTransit } from './transit/seed.js';

const DEMO_PASSWORD = 'BuyEasy2027!';

const CATEGORIES = [
  ['electronics', 'Electronics', 'cpu', 'A'],
  ['solar', 'Solar & power', 'sun', 'B'],
  ['building', 'Building materials', 'brick', 'C'],
  ['textiles', 'Textiles & clothing', 'shirt', 'D'],
  ['home', 'Home & kitchen', 'home', 'E'],
  ['machinery', 'Machinery & parts', 'cog', 'F'],
  ['auto', 'Auto & moto parts', 'car', 'F'],
  ['beauty', 'Beauty & personal care', 'sparkles', 'E'],
  ['shoes', 'Shoes & bags', 'footprints', 'D'],
  ['medical', 'Medical supplies', 'cross', 'A'],
];

// name, zh, kind, province, city, years, rating, license
const COMPANIES = [
  ['Pearl River Electronics Co.', '珠江电子有限公司', 'manufacturer', 'GD', 'Shenzhen', 12, 4.8, '91440300MA5F'],
  ['Baiyun Leather & Bags', '白云皮具', 'wholesaler', 'GD', 'Guangzhou', 9, 4.6, '91440111MA59'],
  ['Foshan Ceramic Works', '佛山陶瓷厂', 'manufacturer', 'GD', 'Foshan', 21, 4.7, '91440604MA4W'],
  ['Dongguan Precision Machinery', '东莞精密机械', 'manufacturer', 'GD', 'Dongguan', 15, 4.5, '91441900MA51'],
  ['Yiwu Market Trading House', '义乌商贸行', 'trading', 'ZJ', 'Yiwu', 8, 4.4, '91330782MA2E'],
  ['Ningbo SunGrid Solar', '宁波阳光电网', 'manufacturer', 'ZJ', 'Ningbo', 11, 4.9, '91330201MA2H'],
  ['Suzhou Silk & Textile', '苏州丝绸纺织', 'manufacturer', 'JS', 'Suzhou', 26, 4.7, '91320500MA1M'],
  ['Jinjiang Stride Footwear', '晋江步履鞋业', 'manufacturer', 'FJ', 'Jinjiang', 14, 4.6, '91350582MA31'],
  ['Qingdao Harbor Tyres', '青岛港轮胎', 'manufacturer', 'SD', 'Qingdao', 18, 4.5, '91370200MA3C'],
  ['Hebei Steel Pipe Group', '河北钢管集团', 'manufacturer', 'HE', 'Cangzhou', 23, 4.3, '91130900MA0A'],
  ['Zhengzhou Agri Machinery', '郑州农机', 'manufacturer', 'HA', 'Zhengzhou', 16, 4.4, '91410100MA44'],
  ['Chengdu MedSupply', '成都医疗用品', 'wholesaler', 'SC', 'Chengdu', 7, 4.6, '91510100MA6C'],
  ['Wuhan Optic Valley Devices', '武汉光谷设备', 'manufacturer', 'HB', 'Wuhan', 10, 4.5, '91420100MA4K'],
  ['Guangzhou Glow Cosmetics', '广州光彩化妆品', 'manufacturer', 'GD', 'Guangzhou', 6, 4.2, '91440101MA5D'],
];

// sku, company#, category, title, unit, moq, perCarton, kg, cbm, lead, hs, tiers [[min, usd]], description
const PRODUCTS = [
  ['PRE-1001', 0, 'electronics', '6.7" Android smartphone, 8 GB / 256 GB', 'pcs', 20, 20, 9.5, 0.04, 10, '851713', [[20, 118], [100, 109], [500, 99]], 'Dual SIM, 5000 mAh battery, Arabic / Persian / Urdu keyboards preloaded. CE & FCC certified.'],
  ['PRE-1002', 0, 'electronics', 'Wireless over-ear headphones, ANC', 'pcs', 50, 40, 14, 0.09, 7, '851830', [[50, 21.5], [300, 18.9], [1000, 16.4]], 'Active noise cancelling, 40 h battery, foldable with hard case.'],
  ['PRE-1003', 0, 'electronics', '65 W GaN USB-C fast charger', 'pcs', 200, 200, 18, 0.06, 5, '850440', [[200, 4.2], [1000, 3.6], [5000, 3.1]], 'Universal plug options: Type C (AF/IR/PK) and Type G (GCC).'],
  ['PRE-1004', 12, 'electronics', '1080p dash camera with GPS', 'pcs', 50, 50, 12, 0.07, 8, '852580', [[50, 19], [300, 16.5]], 'Night vision, loop recording, built-in GPS logger.'],
  ['SUN-2001', 5, 'solar', '550 W mono PERC solar panel', 'panel', 20, 1, 28, 0.13, 14, '854143', [[20, 78], [100, 71], [400, 64]], 'Tier-1 cells, 25-year output warranty. Ideal for off-grid homes and shops.'],
  ['SUN-2002', 5, 'solar', '5 kW hybrid inverter with MPPT', 'unit', 10, 1, 21, 0.06, 12, '850440', [[10, 365], [50, 329]], 'Pure sine wave, Wi-Fi monitoring, works with lithium and lead-acid batteries.'],
  ['SUN-2003', 5, 'solar', '10 kWh LiFePO4 wall battery', 'unit', 5, 1, 92, 0.12, 15, '850760', [[5, 1290], [20, 1160]], '6000 cycles, BMS included, UN38.3 certified for transport.'],
  ['SUN-2004', 5, 'solar', 'Solar street light, 200 W all-in-one', 'pcs', 30, 2, 16, 0.08, 9, '940540', [[30, 46], [200, 39]], 'Motion sensor, remote control, IP65.'],
  ['CER-3001', 2, 'building', 'Porcelain floor tile 60×120 cm, marble look', 'm²', 300, 1.44, 32, 0.03, 12, '690721', [[300, 9.8], [1500, 8.6], [5000, 7.9]], 'Polished glazed, 9 mm, carrara pattern. Packed on fumigated pallets.'],
  ['CER-3002', 2, 'building', 'Ceramic wall tile 30×60 cm', 'm²', 500, 1.62, 26, 0.03, 10, '690890', [[500, 4.9], [2000, 4.2]], 'Matt finish, kitchen & bathroom range.'],
  ['STL-3003', 9, 'building', 'Galvanised steel pipe DN50, 6 m', 'pcs', 100, 10, 52, 0.12, 18, '730630', [[100, 21], [500, 18.5]], 'Hot-dip galvanised, ASTM A53.'],
  ['TEX-4001', 6, 'textiles', 'Mulberry silk fabric 19 momme', 'm', 500, 100, 12, 0.06, 12, '500720', [[500, 11.2], [2000, 9.6]], 'Grade 6A silk, 114 cm wide, 30 colours.'],
  ['TEX-4002', 6, 'textiles', 'Men’s cotton shalwar kameez fabric set', 'set', 200, 40, 16, 0.08, 9, '520812', [[200, 6.8], [1000, 5.9]], '100% cotton, pre-shrunk, 4 m per set.'],
  ['TEX-4003', 4, 'textiles', 'Women’s embroidered abaya', 'pcs', 100, 30, 15, 0.09, 12, '620442', [[100, 14.5], [500, 12.2]], 'Nida fabric, hand-finished embroidery, sizes 52–60.'],
  ['TEX-4004', 4, 'textiles', 'Wool winter blanket, double size', 'pcs', 100, 10, 22, 0.15, 8, '630120', [[100, 12.6], [500, 10.9]], '2.2 kg, mink-touch finish, gift box.'],
  ['HOM-5001', 4, 'home', 'Stainless steel cookware set, 12 pcs', 'set', 50, 4, 19, 0.11, 10, '732393', [[50, 34], [300, 29]], 'Tri-ply base, induction ready.'],
  ['HOM-5002', 4, 'home', 'Insulated vacuum flask, 1 L', 'pcs', 300, 48, 21, 0.12, 6, '961700', [[300, 3.4], [2000, 2.8]], 'Keeps tea hot 24 h. Custom logo from 1000 pcs.'],
  ['HOM-5003', 2, 'home', 'Porcelain tea set, 15 pcs', 'set', 100, 6, 14, 0.09, 12, '691110', [[100, 17.5], [500, 14.9]], 'Hand-painted Jingdezhen style.'],
  ['MAC-6001', 3, 'machinery', 'CNC lathe, 3-axis, 1.5 m bed', 'unit', 1, 1, 1850, 3.6, 30, '845811', [[1, 18900], [3, 17400]], 'Siemens-compatible controller, operator training video included.'],
  ['MAC-6002', 10, 'machinery', 'Walking tractor 15 HP, diesel', 'unit', 5, 1, 310, 0.9, 20, '870110', [[5, 1180], [20, 1040]], 'Rotary tiller attachment, electric start.'],
  ['MAC-6003', 3, 'machinery', 'Industrial sewing machine, direct drive', 'unit', 10, 1, 58, 0.25, 12, '845221', [[10, 219], [50, 194]], 'Lockstitch, servo motor, table included.'],
  ['MAC-6004', 10, 'machinery', 'Water pump 3", petrol engine', 'unit', 20, 1, 27, 0.11, 10, '841370', [[20, 96], [100, 84]], '60 m³/h, for irrigation and construction.'],
  ['AUT-7001', 8, 'auto', 'Truck tyre 315/80R22.5', 'pcs', 40, 1, 72, 0.38, 15, '401120', [[40, 168], [200, 151]], 'All-position, 20 ply, GCC & ECE certified.'],
  ['AUT-7002', 8, 'auto', 'Passenger car tyre 205/55R16', 'pcs', 100, 1, 9, 0.06, 12, '401110', [[100, 31], [500, 27]], 'All-season, EU label B/B/71 dB.'],
  ['AUT-7003', 12, 'auto', 'Motorcycle 150 cc, CKD kit', 'unit', 10, 1, 128, 0.45, 25, '871120', [[10, 640], [50, 575]], 'Completely knocked down for local assembly. Spare parts catalogue included.'],
  ['BEA-8001', 13, 'beauty', 'Argan oil hair care set', 'set', 200, 24, 13, 0.05, 15, '330590', [[200, 5.4], [1000, 4.6]], 'Shampoo, conditioner and serum. Halal certified.'],
  ['BEA-8002', 13, 'beauty', 'Electric hair dryer 2200 W', 'pcs', 100, 12, 11, 0.07, 8, '851631', [[100, 9.8], [500, 8.4]], 'Ionic, 3 heat settings, Type G plug.'],
  ['SHO-9001', 7, 'shoes', 'Men’s running shoes, knit upper', 'pair', 300, 12, 9, 0.08, 15, '640411', [[300, 11.5], [1500, 9.9]], 'Sizes 39–46, EVA sole, 6 colours.'],
  ['SHO-9002', 7, 'shoes', 'Children’s school shoes, leather', 'pair', 300, 20, 11, 0.09, 15, '640399', [[300, 7.2], [1500, 6.3]], 'Genuine leather, anti-slip sole.'],
  ['BAG-9003', 1, 'shoes', 'Genuine leather handbag', 'pcs', 50, 10, 9, 0.08, 10, '420221', [[50, 26], [300, 22]], 'Cowhide, gold-tone hardware, dust bag included.'],
  ['BAG-9004', 1, 'shoes', 'Hard-shell trolley luggage set, 3 pcs', 'set', 50, 1, 11, 0.17, 12, '420212', [[50, 48], [300, 41]], 'ABS + PC, TSA lock, 20/24/28 inch.'],
  ['MED-1101', 11, 'medical', 'Nitrile examination gloves, box of 100', 'box', 1000, 10, 7, 0.03, 7, '401519', [[1000, 2.3], [10000, 1.95]], 'Powder-free, EN 455, CE.'],
  ['MED-1102', 11, 'medical', 'Digital blood pressure monitor', 'pcs', 100, 20, 8, 0.05, 9, '901890', [[100, 9.4], [500, 8.1]], 'Upper-arm cuff, 2 × 90 memory, Arabic & English display.'],
  ['MED-1103', 11, 'medical', 'Hospital bed, 3-function manual', 'unit', 5, 1, 95, 0.55, 18, '940290', [[5, 430], [20, 385]], 'Steel frame, side rails, IV pole.'],
];

const BUYERS = [
  ['Ahmad Karimi', 'AF', 'ahmad@kabul-trading.af', '+93701234567'],
  ['Zarghuna Noori', 'AF', 'zarghuna@herat-textiles.af', '+93791112233'],
  ['Imran Qureshi', 'PK', 'imran@lahore-electro.pk', '+923001234567'],
  ['Sara Rezaei', 'IR', 'sara@tehran-home.ir', '+989121234567'],
  ['Khalid Al Mansoori', 'AE', 'khalid@dubai-solar.ae', '+971501234567'],
  ['Faisal Al Harbi', 'SA', 'faisal@riyadh-build.sa', '+966501234567'],
  ['Jonas Weber', 'DE', 'jonas@weber-import.de', '+491701234567'],
  ['Elif Yılmaz', 'TR', 'elif@istanbul-moda.tr', '+905321234567'],
];

const SUPPORT_NAMES = ['Li Wei', 'Wang Fang', 'Zhang Min', 'Liu Yang', 'Chen Jing', 'Yang Lei', 'Huang Lin', 'Zhao Qiang', 'Wu Xia', 'Zhou Jie', 'Xu Hong', 'Sun Tao', 'Ma Lan', 'Zhu Feng', 'Hu Ying', 'Guo Bin', 'He Na', 'Lin Hao', 'Luo Mei', 'Gao Peng', 'Liang Yu', 'Zheng Kai', 'Xie Ting', 'Song Bo', 'Tang Li', 'Han Xue', 'Feng Rui', 'Deng Hui', 'Cao Yi', 'Peng Fei', 'Zeng Ning'];

const VEHICLES = [
  ['truck', '粤A·7K2391', 'Global Trade Fleet', 30000], ['truck', '粤A·3M8820', 'Global Trade Fleet', 30000], ['truck', '粤B·9Q1176', 'Shenzhen Haulage', 28000], ['truck', '新A·5T0042', 'Silk Road Haulage', 32000],
  ['rail', 'X8042 Guangzhou freight', 'China Railway Express', 900000], ['rail', 'X9017 Guangzhou freight', 'China Railway Express', 900000], ['rail', 'X8805 Guangzhou freight', 'China Railway Express', 900000],
  ['air', 'CZ 6091F (B777F)', 'China Southern Cargo', 102000], ['air', 'EK 9893 (B777F)', 'Emirates SkyCargo', 102000],
  ['sea', 'MV Pearl Horizon', 'Global Trade Lines', 45000000], ['sea', 'MV Canton Star', 'COSCO-partner slot', 60000000],
];

function daysAgo(d, h = 10) {
  const t = new Date(Date.now() - d * 864e5);
  t.setUTCHours(h, Math.floor(Math.random() * 60), 0, 0);
  return nowSql(t);
}

export async function seed({ quiet = false } = {}) {
  const log = quiet ? () => {} : console.log;
  migrate(log);
  db.exec('PRAGMA foreign_keys = OFF');
  run("INSERT OR REPLACE INTO tw_settings (key, value) VALUES ('demo_reset', '1')"); // lets the reset clear the append-only stock ledger
  for (const t of all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT IN ('schema_migrations', 'tw_settings') AND name NOT LIKE 'sqlite_%'")) db.exec(`DELETE FROM ${t.name}`);
  run("DELETE FROM tw_settings WHERE key = 'demo_reset'");
  db.exec('PRAGMA foreign_keys = ON');

  for (const p of PROVINCES) insert('provinces', { code: p[0], name: p[1], name_zh: p[2], kind: p[3], capital: p[4], capital_zh: p[5], lat: p[6], lng: p[7], hub_phone: '+86 400 820 ' + String(1000 + PROVINCES.indexOf(p)).slice(-4) });
  for (const d of DESTINATIONS) insert('destinations', { country_code: d[0], country: d[1], region: d[2], city: d[3], lat: d[4], lng: d[5], modes: d[6] });
  for (const c of CATEGORIES) insert('categories', { slug: c[0], name: c[1], icon: c[2], storage_zone: c[3] });
  const prov = (code) => one('SELECT * FROM provinces WHERE code = ?', code);
  const cat = (slug) => one('SELECT * FROM categories WHERE slug = ?', slug);

  insert('warehouses', WAREHOUSE);
  for (const zone of ['A', 'B', 'C', 'D', 'E', 'F']) for (let aisle = 1; aisle <= 6; aisle++) for (let level = 1; level <= 4; level++) {
    insert('bins', { warehouse_id: 1, zone, aisle, level, code: `${zone}-${String(aisle).padStart(2, '0')}-${level}`, capacity: 12 });
  }
  for (const v of VEHICLES) insert('vehicles', { kind: v[0], ref: v[1], carrier: v[2], capacity_kg: v[3], device_token: null });

  const companyIds = COMPANIES.map((c) => {
    const p = prov(c[3]);
    return insert('companies', {
      name: c[0], name_zh: c[1], kind: c[2], province_id: p.id, city: c[4], address: `${c[4]}, ${p.name}`,
      lat: p.lat + (Math.random() - 0.5) * 0.6, lng: p.lng + (Math.random() - 0.5) * 0.6,
      license_no: c[7] + Math.random().toString(36).slice(2, 8).toUpperCase(), verified: 1, verified_at: daysAgo(200), rating: c[6], years_active: c[5],
      description: `${c[0]} is a ${c[2]} in ${c[4]}, ${p.name}, trading for ${c[5]} years. Factory visits and live video checks are available through Buy Easy.`,
    });
  });
  // fix city coordinates for a few well-known industrial cities
  const CITY = { Shenzhen: [22.5431, 114.0579], Foshan: [23.0215, 113.1214], Dongguan: [23.0207, 113.7518], Yiwu: [29.3069, 120.0751], Ningbo: [29.8683, 121.544], Suzhou: [31.2989, 120.5853], Jinjiang: [24.7814, 118.552], Qingdao: [36.0671, 120.3826], Cangzhou: [38.3037, 116.8388] };
  for (const id of companyIds) {
    const c = one('SELECT * FROM companies WHERE id = ?', id);
    if (CITY[c.city]) update('companies', id, { lat: CITY[c.city][0], lng: CITY[c.city][1] });
  }

  const imgDir = path.join(ROOT, 'seed-images');
  for (const p of PRODUCTS) {
    const file = ['jpg', 'png', 'webp'].map((e) => `${p[0]}.${e}`).find((f) => fs.existsSync(path.join(imgDir, f)));
    const id = insert('products', {
      company_id: companyIds[p[1]], category_id: cat(p[2]).id, sku: p[0], title: p[3], description: p[12], unit: p[4], moq: p[5],
      units_per_carton: Math.max(1, Math.round(p[6])), carton_kg: p[7], carton_cbm: p[8], lead_days: p[9], hs_code: p[10],
      stock: p[5] * (20 + Math.floor(Math.random() * 50)), image_url: file ? `/seed-images/${file}` : null,
    });
    for (const [min, usd] of p[11]) insert('price_tiers', { product_id: id, min_qty: min, unit_price_cents: Math.round(usd * 100) });
  }

  const pw = hashPassword(DEMO_PASSWORD);
  const mk = (o) => {
    const id = insert('users', { public_id: newPublicId(), password_hash: pw, created_at: daysAgo(300), ...o });
    insert('auth_identities', { user_id: id, provider: 'password', provider_uid: o.email });
    return id;
  };
  mk({ name: 'System Admin', email: 'admin@buyeasy.local', role: 'admin' });
  mk({ name: 'Boss — Global Trade', email: 'boss@buyeasy.local', phone: '+8613800000001', role: 'boss' });
  PROVINCES.forEach((p, i) => {
    const pr = prov(p[0]);
    mk({ name: `${SUPPORT_NAMES[i]} (${p[4]} team)`, email: `support.${p[0].toLowerCase()}@buyeasy.local`, role: 'support', province_id: pr.id });
  });
  mk({ name: 'Chen Hall (warehouse lead)', email: 'warehouse@buyeasy.local', role: 'warehouse' });
  mk({ name: 'Mei Lin (warehouse)', email: 'warehouse2@buyeasy.local', role: 'warehouse' });
  mk({ name: 'Driver Zhao Gang', email: 'driver@buyeasy.local', role: 'driver' });
  mk({ name: 'Driver Abdul Rahim', email: 'driver2@buyeasy.local', role: 'driver' });
  companyIds.forEach((cid, i) => mk({ name: `${COMPANIES[i][0].split(' ')[0]} sales desk`, email: `seller${i + 1}@buyeasy.local`, role: 'seller', company_id: cid }));
  const buyerIds = BUYERS.map((b) => mk({ name: b[0], country: b[1], email: b[2], phone: b[3], role: 'buyer' }));
  // the account people try first
  const demoBuyer = mk({ name: 'Demo Buyer (Kabul)', country: 'AF', email: 'buyer@buyeasy.local', phone: '+93700000000', role: 'buyer' });
  buyerIds.unshift(demoBuyer);

  await seedOrders(buyerIds, log);
  seedTransit({ password: DEMO_PASSWORD, log });
  log(`  Seeded ${one('SELECT COUNT(*) n FROM users').n} users, ${one('SELECT COUNT(*) n FROM products').n} products, ${one('SELECT COUNT(*) n FROM orders').n} orders, ${one('SELECT COUNT(*) n FROM shipments').n} shipments.`);
  log(`  Demo password for every account: ${DEMO_PASSWORD}`);
}

/** Walk orders through the real operations so every stage exists with a consistent history. */
async function seedOrders(buyers, log) {
  const user = (email) => one('SELECT * FROM users WHERE email = ?', email);
  const supportFor = (orderId) => one(`SELECT u.* FROM users u JOIN companies c ON c.province_id = u.province_id JOIN orders o ON o.company_id = c.id WHERE o.id = ? AND u.role = 'support'`, orderId);
  const wh = user('warehouse@buyeasy.local');
  const admin = user('admin@buyeasy.local');
  const dest = (city) => one('SELECT * FROM destinations WHERE city = ?', city).id;
  const prod = (sku) => one('SELECT * FROM products WHERE sku = ?', sku);
  const buyer = (i) => one('SELECT * FROM users WHERE id = ?', buyers[i % buyers.length]);

  // [buyerIdx, [[sku, qty]], city, mode, stage, daysAgo]
  const PLAN = [
    [0, [['SUN-2001', 60], ['SUN-2002', 10]], 'Kabul', 'rail', 'in_transit', 24, 0.62],
    [0, [['PRE-1001', 100]], 'Kabul', 'air', 'delivered', 40],
    [0, [['MAC-6004', 40]], 'Kabul', 'truck', 'to_warehouse', 9, 0.35],
    [0, [['TEX-4004', 200]], 'Kabul', 'rail', 'inspection_passed', 4],
    [0, [['HOM-5002', 600]], 'Kabul', 'truck', 'placed', 1],
    [1, [['TEX-4002', 400]], 'Herat', 'rail', 'in_transit', 20, 0.81],
    [1, [['TEX-4001', 600]], 'Herat', 'truck', 'in_storage', 12],
    [2, [['PRE-1002', 300], ['PRE-1003', 1000]], 'Lahore', 'truck', 'in_transit', 16, 0.44],
    [2, [['AUT-7003', 20]], 'Karachi', 'sea', 'in_transit', 30, 0.55],
    [2, [['BEA-8002', 200]], 'Islamabad', 'truck', 'inspection_scheduled', 3],
    [3, [['HOM-5001', 100], ['HOM-5002', 600]], 'Tehran', 'rail', 'in_transit', 22, 0.33],
    [3, [['CER-3002', 800]], 'Mashhad', 'rail', 'paid', 6],
    [4, [['SUN-2003', 20], ['SUN-2004', 60]], 'Dubai', 'sea', 'customs', 35],
    [4, [['PRE-1004', 100]], 'Dubai', 'air', 'in_transit', 5, 0.5],
    [5, [['CER-3001', 1500]], 'Riyadh', 'sea', 'out_for_delivery', 38],
    [5, [['STL-3003', 200]], 'Riyadh', 'sea', 'in_storage', 11],
    [6, [['MAC-6003', 20]], 'Duisburg', 'rail', 'in_transit', 26, 0.71],
    [6, [['MED-1101', 2000]], 'Duisburg', 'rail', 'delivered', 55],
    [7, [['TEX-4003', 200], ['TEX-4004', 100]], 'Istanbul', 'rail', 'in_transit', 18, 0.28],
    [7, [['SHO-9001', 600]], 'Istanbul', 'rail', 'collected', 7],
    [8, [['AUT-7001', 80]], 'Kabul', 'truck', 'in_transit', 19, 0.9],
    [8, [['MED-1102', 200], ['MED-1103', 5]], 'Kabul', 'air', 'inspection_failed', 6],
    [1, [['SHO-9002', 600]], 'Mazar-i-Sharif', 'rail', 'delivered', 48],
    [3, [['MAC-6002', 5]], 'Tehran', 'rail', 'delivered', 60],
    [2, [['BAG-9004', 60]], 'Karachi', 'air', 'placed', 0],
    [6, [['MAC-6001', 1]], 'Warsaw', 'rail', 'inspection_passed', 5],
    [5, [['BEA-8001', 400]], 'Doha', 'air', 'to_warehouse', 8, 0.7],
    [4, [['AUT-7002', 300]], 'Dubai', 'sea', 'in_storage', 10],
  ];
  const ORDER = ['placed', 'inspection_scheduled', 'inspection_passed', 'paid', 'collected', 'to_warehouse', 'in_storage', 'in_transit', 'customs', 'out_for_delivery', 'delivered'];
  const reached = (stage, s) => ORDER.indexOf(stage) >= ORDER.indexOf(s);

  for (const [bi, lines, city, mode, stage, ago, progress] of PLAN) {
    const b = buyer(bi);
    let t = ago;
    const step = () => { t = Math.max(0, t - Math.max(0.2, ago / 14)); return daysAgo(t, 8 + Math.floor(Math.random() * 9)); };
    const order = createOrder(b, { items: lines.map(([sku, q]) => ({ productId: prod(sku).id, quantity: q })), destinationId: dest(city), mode }, daysAgo(ago, 9));
    const ins = one('SELECT * FROM inspections WHERE order_id = ?', order.id);
    const sup = supportFor(order.id);
    if (stage === 'placed') continue;
    const method = Math.random() > 0.5 ? 'video' : 'onsite';
    scheduleInspection(sup, ins.id, { method, scheduledAt: step() }, step());
    if (stage === 'inspection_scheduled') continue;
    insert('inspection_media', { inspection_id: ins.id, kind: 'photo', url: one('SELECT p.image_url FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ?', order.id).image_url || '/seed-images/placeholder.jpg', caption: 'Random sample from production line', uploaded_by: sup.id });
    if (stage === 'inspection_failed') {
      completeInspection(sup, ins.id, { result: 'failed', defectsFound: 14, quantityChecked: 40, notes: 'Cuff seams split on 14 of 40 samples; supplier asked to rework the batch.' }, step());
      continue;
    }
    completeInspection(sup, ins.id, { result: 'passed', defectsFound: Math.random() > 0.7 ? 1 : 0, quantityChecked: 50, notes: 'Samples match listing. Cartons double-walled and sealed.' }, step());
    if (stage === 'inspection_passed') continue;
    await payOrder(b, order.id, { method: 'sandbox' }, step());
    if (stage === 'paid') continue;
    const units = all('SELECT * FROM goods_units WHERE order_id = ?', order.id);
    const tCollect = step();
    // 'collected' in the plan = support team is still scanning at the factory: leave the last carton for the demo
    const toCollect = stage === 'collected' ? units.slice(0, -1) : units;
    for (const u of toCollect) scan(sup, u.qr_code, 'collect', {}, tCollect);
    if (stage === 'collected') continue;
    const dom = one("SELECT s.* FROM shipments s JOIN shipment_orders so ON so.shipment_id = s.id WHERE so.order_id = ? AND s.leg = 'domestic'", order.id);
    if (stage === 'to_warehouse') {
      advanceTo(dom, progress, step);
      continue;
    }
    advanceTo(dom, 1, step);
    const tIn = step();
    for (const u of units) scan(wh, u.qr_code, 'inbound', {}, tIn);
    if (stage === 'in_storage') continue;
    const sh = planOutbound(wh, { orderIds: [order.id], mode });
    const tLoad = step();
    for (const u of units) scan(wh, u.qr_code, 'load', {}, tLoad);
    dispatchShipment(wh, sh.id, step());
    const intl = one('SELECT * FROM shipments WHERE id = ?', sh.id);
    if (stage === 'in_transit') { advanceTo(intl, progress, step); continue; }
    advanceTo(intl, 1, step);
    if (reached(stage, 'out_for_delivery')) {
      const d = one('SELECT * FROM destinations WHERE id = ?', order.destination_id);
      transition(order.id, 'out_for_delivery', { at: step(), lat: d.lat, lng: d.lng, place: d.city, detail: `Customs cleared in ${d.city}. A local driver is bringing the goods to your address.` });
    }
    if (stage === 'delivered') confirmDelivery(b, order.id, step());
  }
  // backdate the 'updated_at' stamp to the latest event
  run('UPDATE orders SET updated_at = (SELECT MAX(created_at) FROM order_events e WHERE e.order_id = orders.id)');
  log(`  Walked ${PLAN.length} orders through the pipeline.`);
}

/** Move a shipment to a fraction of its route in ~25 GPS steps with backdated timestamps. */
function advanceTo(sh, fraction, step) {
  const target = sh.route_km * fraction;
  const steps = 40;
  const t0 = new Date(one('SELECT departed_at d FROM shipments WHERE id = ?', sh.id).d.replace(' ', 'T') + 'Z').getTime();
  const t1 = fraction < 1 ? Date.now() - 60e3 : new Date(step().replace(' ', 'T') + 'Z').getTime();
  let cur = one('SELECT * FROM shipments WHERE id = ?', sh.id);
  for (let i = 1; i <= steps && cur.status === 'in_transit'; i++) {
    const goal = (target * i) / steps;
    advanceShipment(cur, goal - cur.progress_km, 'simulated', nowSql(new Date(t0 + ((t1 - t0) * i) / steps)));
    cur = one('SELECT * FROM shipments WHERE id = ?', sh.id);
  }
}

/** Databases made before the transit hub existed keep their data and only get the hub added. */
export const addTransitHub = () => ensureTransit({ password: DEMO_PASSWORD, log: console.log });

if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  seed().then(() => process.exit(0));
}
