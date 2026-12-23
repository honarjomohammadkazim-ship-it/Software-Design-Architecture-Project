// Interchangeable decision rules (Strategy pattern). They are pure functions over plain rows,
// so they can be unit-tested without a database and swapped without touching the services.

/** Split `qty` over candidate rows ({ free }) in their given order. */
function fill(candidates, qty) {
  const out = [];
  let left = qty;
  for (const c of candidates) {
    if (left === 0) break;
    const take = Math.min(left, c.free);
    if (take > 0) { out.push({ ...c, qty: take }); left -= take; }
  }
  return { parts: out, short: left };
}

const byDate = (a, b) => (a === b ? 0 : a == null ? 1 : b == null ? -1 : a < b ? -1 : 1);

export const allocation = {
  /** First expired, first out. Lots without an expiry date come last, oldest receipt first. */
  fefo: (stock, qty) => fill([...stock].sort((a, b) => byDate(a.expires_on, b.expires_on) || byDate(a.received_at, b.received_at) || b.free - a.free), qty),
  /** First in, first out. */
  fifo: (stock, qty) => fill([...stock].sort((a, b) => byDate(a.received_at, b.received_at) || b.free - a.free), qty),
};

/** Goods over 25 kg a unit only go to the two lowest levels, whoever chooses the shelf. */
export const canLift = (kg, level) => kg <= 25 || level <= 2;

export const putaway = {
  /**
   * Put a lot next to its own goods first, then in empty bays close to the dock and low down.
   */
  consolidate: (locations, qty, { goodsId, kg }) => fill(
    locations
      .filter((l) => canLift(kg, l.level))
      .sort((a, b) => (b.goods_ids.includes(goodsId) - a.goods_ids.includes(goodsId))
        || (a.used > 0) - (b.used > 0)
        || a.bay - b.bay || a.level - b.level || (a.code < b.code ? -1 : 1)),
    qty,
  ),
};

/** Walk order for pickers: zones in order, odd bays going up and even bays coming back (serpentine). */
export function pickPath(tasks) {
  return [...tasks].sort((a, b) => (a.zone < b.zone ? -1 : a.zone > b.zone ? 1 : 0)
    || a.bay - b.bay || (a.bay % 2 ? a.level - b.level : b.level - a.level));
}
