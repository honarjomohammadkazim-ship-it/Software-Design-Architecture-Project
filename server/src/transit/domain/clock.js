// One place to ask for the time. Timestamps are stored in UTC; a "day" in reports is a day at the warehouse.
import { nowSql } from '../../flow.js';

export const LOCAL_OFFSET = '+8 hours'; // China Standard Time, no daylight saving
const OFFSET_MS = 8 * 36e5;

let fixed = null;
export const now = () => fixed || nowSql();
/** Used by the demo data and the tests to replay history. Pass null to return to real time. */
export const setClock = (sqlTime) => { fixed = sqlTime; };

export const asDate = (sqlTime) => new Date(`${sqlTime.replace(' ', 'T')}Z`);
/** Today's date at the warehouse, optionally shifted by some days. */
export const localDay = (shiftDays = 0) => new Date(asDate(now()).getTime() + OFFSET_MS + shiftDays * 864e5).toISOString().slice(0, 10);
