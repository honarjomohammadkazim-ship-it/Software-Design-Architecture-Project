// The inventory core. `post()` is the only function in the system that changes a stock balance, and it
// always writes the matching ledger row, so stock and history cannot drift apart.
import { one, all, run, insert, update } from '../../db.js';
import { httpError } from '../../flow.js';
import { now, localDay } from '../domain/clock.js';
import { publish } from '../domain/events.js';
import { canLift } from '../domain/strategies.js';
import { find, nextCode, unitOfWork } from './common.js';

const label = (lotId, locationId) => one(`SELECT g.name, g.unit, t.lot_no, l.code FROM tw_lots t JOIN tw_goods g ON g.id = t.goods_id, tw_locations l
  WHERE t.id = ? AND l.id = ?`, lotId, locationId);

/** Change one balance and record why. `releaseReserved` frees units an order had reserved (picking). */
export function post({ lotId, locationId, delta, reason, ref, note, actor, releaseReserved = 0 }) {
  if (delta > 0) {
    run(`INSERT INTO tw_stock (lot_id, location_id, qty) VALUES (?, ?, ?)
         ON CONFLICT (lot_id, location_id) DO UPDATE SET qty = qty + excluded.qty`, lotId, locationId, delta);
  } else {
    const row = one('SELECT qty, reserved FROM tw_stock WHERE lot_id = ? AND location_id = ?', lotId, locationId) || { qty: 0, reserved: 0 };
    const free = row.qty - row.reserved + releaseReserved;
    if (free < -delta) {
      const x = label(lotId, locationId);
      throw httpError(409, `Only ${free} free ${x.unit}(s) of ${x.name} (lot ${x.lot_no}) at ${x.code}; ${-delta} needed.`);
    }
    run('UPDATE tw_stock SET qty = qty + ?, reserved = reserved - ? WHERE lot_id = ? AND location_id = ?', delta, releaseReserved, lotId, locationId);
    run('DELETE FROM tw_stock WHERE lot_id = ? AND location_id = ? AND qty = 0', lotId, locationId);
  }
  insert('tw_stock_ledger', { lot_id: lotId, location_id: locationId, delta, reason, ref: ref || null, note: note || null, actor_id: actor?.id || null, created_at: now() });
}

/** Two postings that cancel out: the total quantity in the building does not change. */
export function shift({ lotId, from, to, qty, ...rest }) {
  post({ lotId, locationId: from, delta: -qty, ...rest });
  post({ lotId, locationId: to, delta: qty, ...rest, releaseReserved: 0 });
}

export const systemLocation = (kind) => one('SELECT * FROM tw_locations WHERE kind = ? AND active = 1 ORDER BY code LIMIT 1', kind);

/** Shelves that may hold this storage class, with free space (goods already promised to a shelf count as used). */
export function openShelves(storageClass) {
  return all(`SELECT * FROM (
      SELECT l.*, COALESCE((SELECT SUM(qty) FROM tw_stock s WHERE s.location_id = l.id), 0)
                + COALESCE((SELECT SUM(qty) FROM tw_putaway_tasks p WHERE p.to_location_id = l.id AND p.status = 'open'), 0) used,
             (SELECT GROUP_CONCAT(DISTINCT t.goods_id) FROM tw_stock s JOIN tw_lots t ON t.id = s.lot_id WHERE s.location_id = l.id) goods
      FROM tw_locations l WHERE l.kind = 'storage' AND l.active = 1 AND l.storage_class = ?)
    WHERE used < capacity`, storageClass)
    .map((l) => ({ ...l, free: l.capacity - l.used, goods_ids: (l.goods || '').split(',').map(Number) }));
}

/** Check that a shelf is suitable before goods go there by hand. */
export function assertFits(locationId, goodsId, qty) {
  const loc = find('tw_locations', locationId, 'Location');
  const goods = find('tw_goods', goodsId, 'Product');
  if (loc.kind !== 'storage' || !loc.active) throw httpError(400, `${loc.code} is not a storage shelf.`);
  if (loc.storage_class !== goods.storage_class) throw httpError(409, `${goods.name} needs ${goods.storage_class} storage; ${loc.code} is ${loc.storage_class}.`);
  if (!canLift(goods.kg, loc.level)) throw httpError(409, `${goods.name} weighs ${goods.kg} kg a unit. Use level 1 or 2.`);
  const shelf = openShelves(goods.storage_class).find((l) => l.id === loc.id);
  if (!shelf || shelf.free < qty) throw httpError(409, `${loc.code} has room for ${shelf?.free || 0} more, not ${qty}.`);
  return loc;
}

// ───────────────────────── Use cases ─────────────────────────

export const transfer = (actor, { lotId, fromId, toId, qty, note }) => unitOfWork(() => {
  if (fromId === toId) throw httpError(400, 'Choose a different shelf to move to.');
  const lot = find('tw_lots', lotId, 'Lot');
  const from = find('tw_locations', fromId, 'Location');
  if (from.kind !== 'storage') throw httpError(400, 'Transfers are between storage shelves. Use put-away or quarantine for other areas.');
  const to = assertFits(toId, lot.goods_id, qty);
  shift({ lotId, from: from.id, to: to.id, qty, reason: 'transfer', note, actor });
  publish({ type: 'stock.transfer', ref: lot.lot_no, text: `${qty} moved from ${from.code} to ${to.code}`, actor });
});

export const adjust = (actor, { lotId, locationId, delta, note }) => unitOfWork(() => {
  if (!delta) throw httpError(400, 'The adjustment is zero.');
  const lot = find('tw_lots', lotId, 'Lot');
  const loc = find('tw_locations', locationId, 'Location');
  if (delta > 0) assertFits(locationId, lot.goods_id, delta);
  post({ lotId, locationId, delta, reason: 'adjust', note, actor });
  publish({ type: 'stock.adjust', ref: lot.lot_no, text: `Stock at ${loc.code} adjusted by ${delta > 0 ? '+' : ''}${delta}: ${note}`, actor, jobs: ['manager'], link: '/transit/inventory' });
});

/** Decide what happens to goods in quarantine: back to a shelf, or scrapped. */
export const resolveQuarantine = (actor, { lotId, locationId, qty, decision, toId, note }) => unitOfWork(() => {
  const lot = find('tw_lots', lotId, 'Lot');
  const from = find('tw_locations', locationId, 'Location');
  if (from.kind !== 'quarantine') throw httpError(400, `${from.code} is not a quarantine area.`);
  if (decision === 'release') {
    const to = assertFits(toId, lot.goods_id, qty);
    shift({ lotId, from: from.id, to: to.id, qty, reason: 'release', note, actor });
  } else {
    post({ lotId, locationId: from.id, delta: -qty, reason: 'scrap', note, actor });
  }
  publish({ type: `stock.${decision}`, ref: lot.lot_no, text: `${qty} ${decision === 'release' ? 'released from' : 'scrapped in'} quarantine`, actor });
});

/** Compare every balance with its ledger, and every reservation with its open pick tasks. */
export function reconcile() {
  const balances = all(`SELECT lot_id, location_id, SUM(q) stock, SUM(d) ledger FROM (
      SELECT lot_id, location_id, qty q, 0 d FROM tw_stock
      UNION ALL SELECT lot_id, location_id, 0, delta FROM tw_stock_ledger)
    GROUP BY lot_id, location_id`);
  const reservations = all(`SELECT lot_id, location_id, SUM(r) reserved, SUM(t) tasks FROM (
      SELECT lot_id, location_id, reserved r, 0 t FROM tw_stock
      UNION ALL SELECT lot_id, location_id, 0, qty FROM tw_pick_tasks WHERE status = 'reserved')
    GROUP BY lot_id, location_id`);
  return {
    checked: balances.length,
    ledgerRows: one('SELECT COUNT(*) n FROM tw_stock_ledger').n,
    stockDifferences: balances.filter((b) => b.stock !== b.ledger),
    reservationDifferences: reservations.filter((r) => r.reserved !== r.tasks),
    at: now(),
  };
}

// ───────────────────────── Stocktakes ─────────────────────────

export const openStocktake = (actor, { zone }) => unitOfWork(() => {
  if (one("SELECT id FROM tw_stocktakes WHERE zone = ? AND status IN ('counting','review')", zone)) throw httpError(409, `Zone ${zone} already has an open count.`);
  const rows = all(`SELECT s.lot_id, s.location_id, s.qty FROM tw_stock s JOIN tw_locations l ON l.id = s.location_id
    WHERE l.zone = ? AND l.kind = 'storage' ORDER BY l.code`, zone);
  if (!rows.length) throw httpError(400, `Zone ${zone} holds no stock to count.`);
  const code = nextCode('ST', 'tw_stocktakes');
  const id = insert('tw_stocktakes', { code, zone, created_by: actor.id, created_at: now() });
  for (const r of rows) insert('tw_stocktake_lines', { stocktake_id: id, lot_id: r.lot_id, location_id: r.location_id, system_qty: r.qty });
  publish({ type: 'stocktake.open', ref: code, text: `Count of zone ${zone} started`, actor, jobs: ['inventory'], link: `/transit/stocktakes/${id}` });
  return id;
});

export const countLine = (actor, stocktakeId, lineId, countedQty) => unitOfWork(() => {
  const st = find('tw_stocktakes', stocktakeId, 'Stocktake');
  if (st.status !== 'counting') throw httpError(409, `${st.code} is no longer being counted.`);
  // compare with the balance at the moment of counting: goods may have moved since the count was opened
  const r = run(`UPDATE tw_stocktake_lines AS l SET counted_qty = ?, counted_by = ?,
      system_qty = COALESCE((SELECT qty FROM tw_stock s WHERE s.lot_id = l.lot_id AND s.location_id = l.location_id), 0)
    WHERE id = ? AND stocktake_id = ?`, countedQty, actor.id, lineId, st.id);
  if (!r.changes) throw httpError(404, 'Count line not found.');
  if (!one('SELECT id FROM tw_stocktake_lines WHERE stocktake_id = ? AND counted_qty IS NULL', st.id)) {
    update('tw_stocktakes', st.id, { status: 'review' });
    publish({ type: 'stocktake.review', ref: st.code, text: `Count of zone ${st.zone} is ready for approval`, actor, jobs: ['manager'], link: `/transit/stocktakes/${st.id}` });
  }
});

/**
 * Approve a count. The difference found (counted - system) is posted, not the counted number itself,
 * so goods that moved between the count and the approval are not overwritten. The counter cannot approve.
 */
export const approveStocktake = (actor, id) => unitOfWork(() => {
  const st = find('tw_stocktakes', id, 'Stocktake');
  if (st.status !== 'review') throw httpError(409, 'Every line must be counted before approval.');
  const lines = all('SELECT * FROM tw_stocktake_lines WHERE stocktake_id = ?', id);
  if (lines.some((l) => l.counted_by === actor.id)) throw httpError(403, 'Someone who counted this zone can’t approve it. Ask another manager.');
  let changed = 0;
  for (const l of lines) {
    const delta = l.counted_qty - l.system_qty;
    if (!delta) continue;
    post({ lotId: l.lot_id, locationId: l.location_id, delta, reason: 'stocktake', ref: st.code, actor });
    changed++;
  }
  update('tw_stocktakes', id, { status: 'posted', approved_by: actor.id, posted_at: now() });
  publish({ type: 'stocktake.post', ref: st.code, text: `Count of zone ${st.zone} approved: ${changed} of ${lines.length} lines corrected`, actor });
  return { lines: lines.length, changed };
});

// ───────────────────────── Queries ─────────────────────────

export function stockRows({ goodsId, locationId } = {}) {
  const where = [];
  const args = [];
  if (goodsId) { where.push('g.id = ?'); args.push(goodsId); }
  if (locationId) { where.push('l.id = ?'); args.push(locationId); }
  return all(`SELECT s.lot_id, s.location_id, s.qty, s.reserved, t.lot_no, t.expires_on, t.received_at, g.id goods_id, g.sku, g.name, g.unit, l.code location, l.kind, l.zone
    FROM tw_stock s JOIN tw_lots t ON t.id = s.lot_id JOIN tw_goods g ON g.id = t.goods_id JOIN tw_locations l ON l.id = s.location_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY g.name, t.expires_on, l.code`, ...args);
}

export function warehouseMap() {
  const shelves = all(`SELECT l.*, COALESCE(SUM(s.qty), 0) used, GROUP_CONCAT(DISTINCT g.name) goods
    FROM tw_locations l LEFT JOIN tw_stock s ON s.location_id = l.id LEFT JOIN tw_lots t ON t.id = s.lot_id LEFT JOIN tw_goods g ON g.id = t.goods_id
    WHERE l.active = 1 GROUP BY l.id ORDER BY l.zone, l.bay, l.level`);
  const zones = Object.values(shelves.filter((s) => s.kind === 'storage').reduce((acc, s) => {
    const z = (acc[s.zone] ??= { zone: s.zone, storage_class: s.storage_class, shelves: 0, capacity: 0, used: 0 });
    z.shelves++; z.capacity += s.capacity; z.used += s.used;
    return acc;
  }, {}));
  return { zones, shelves };
}

export const expiring = (days = 30) => stockRows().filter((s) => s.expires_on && s.expires_on <= localDay(days)).sort((a, b) => (a.expires_on < b.expires_on ? -1 : 1));
