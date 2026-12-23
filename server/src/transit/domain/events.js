// In-process event bus (Observer pattern). Services publish what happened; the live stream,
// notifications and audit log subscribe. A service does not know who is listening.
import { EventEmitter } from 'node:events';
import { all } from '../../db.js';
import { audit, notify } from '../../flow.js';
import { now } from './clock.js';

const bus = new EventEmitter();
bus.setMaxListeners(200); // one listener per open browser tab
let queue = null;

/** @param {{type:string, ref:string, text:string, actor?:object, jobs?:string[], link?:string}} e */
export function publish(e) {
  const event = { ...e, at: new Date().toISOString() };
  if (queue) queue.push(event); else bus.emit('event', event);
}
export const subscribe = (fn) => { bus.on('event', fn); return () => bus.off('event', fn); };

/** Hold events while a transaction runs, so a rollback never announces something that did not happen. */
export function holdEvents() {
  if (queue) return { release() {}, drop() {} }; // nested call: the outer one decides
  queue = [];
  return {
    release() { const q = queue; queue = null; for (const e of q) bus.emit('event', e); },
    drop() { queue = null; },
  };
}

/** Send a note to every active employee doing one of these jobs. */
function notifyJobs(jobs, title, body, link) {
  const users = all(`SELECT user_id id FROM tw_employees WHERE user_id IS NOT NULL AND status = 'active' AND job IN (${jobs.map(() => '?').join(',')})`, ...jobs);
  for (const u of users) notify(u.id, title, body, link, now());
}

subscribe((e) => {
  audit(e.actor?.id, `transit.${e.type}`, 'transit', e.ref, { text: e.text }, null, now());
  if (e.jobs?.length) notifyJobs(e.jobs, e.text, e.ref, e.link);
});
