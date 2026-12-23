// State machines of the transit warehouse documents. A service never writes a status directly:
// it asks `move()` first, so an illegal jump is refused in one place.
import { httpError } from '../../flow.js';

export const RECEIPT = {
  expected: ['arrived', 'cancelled'],
  arrived: ['inspecting'],
  inspecting: ['putaway', 'completed'],
  putaway: ['completed'],
  completed: [],
  cancelled: [],
};

export const OUTBOUND = {
  new: ['allocated', 'cancelled'],
  allocated: ['picking', 'new', 'cancelled'],
  picking: ['picked'],
  picked: ['packed'],
  packed: ['shipped'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
};

export const SHIPMENT = {
  loading: ['in_transit'],
  in_transit: ['out_for_delivery', 'delivered', 'exception'],
  out_for_delivery: ['delivered', 'exception'],
  exception: ['in_transit', 'out_for_delivery', 'delivered'],
  delivered: [],
};

export const PURCHASE = {
  draft: ['approved', 'cancelled'],
  approved: ['partially_received', 'received', 'cancelled'],
  partially_received: ['partially_received', 'received'],
  received: [],
  cancelled: [],
};

const words = (s) => s.replaceAll('_', ' ');

/** Returns `to` when the move is allowed, otherwise throws 409 with a message people can act on. */
export function move(machine, from, to, what) {
  if (!(machine[from] || []).includes(to)) throw httpError(409, `${what} is "${words(from)}", so it can't become "${words(to)}".`);
  return to;
}
