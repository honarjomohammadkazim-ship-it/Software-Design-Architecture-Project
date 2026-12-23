import { one, tx } from '../../db.js';
import { httpError } from '../../flow.js';
import { holdEvents } from '../domain/events.js';

/** Run a use case in one database transaction; its events are published only after the commit. */
export function unitOfWork(fn) {
  const held = holdEvents();
  try {
    const result = tx(fn);
    held.release();
    return result;
  } catch (e) {
    held.drop();
    throw e;
  }
}

export function nextCode(prefix, table) {
  const n = one(`SELECT COALESCE(MAX(id), 0) + 1 n FROM ${table}`).n;
  return `${prefix}-${String(n).padStart(6, '0')}`;
}

export function find(table, id, what) {
  const row = one(`SELECT * FROM ${table} WHERE id = ?`, id);
  if (!row) throw httpError(404, `${what} not found.`);
  return row;
}

export const marks = (list) => list.map(() => '?').join(',');
