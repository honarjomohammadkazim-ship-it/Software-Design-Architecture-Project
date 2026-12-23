// Helpers shared by the HTTP layers.
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import QRCode from 'qrcode';
import { ROOT } from './db.js';
import { httpError } from './flow.js';

/** Validate input with a zod schema; a bad request names every field that is wrong. */
export function parse(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) throw httpError(400, r.error.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; '));
  return r.data;
}

export const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(ROOT, 'uploads'),
    filename: (req, file, cb) => cb(null, crypto.randomBytes(8).toString('hex') + path.extname(file.originalname || '.jpg').toLowerCase()),
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^(image|video)\//.test(file.mimetype)),
});

export const qrDataUrl = (text) => QRCode.toDataURL(text, { margin: 1, width: 240, color: { dark: '#13202B', light: '#FFFFFF' } });

/** CSV with a byte-order mark so Excel reads UTF-8. Cells that look like formulas are neutralised. */
export function toCsv(rows) {
  if (!rows.length) return '\uFEFF';
  const keys = Object.keys(rows[0]);
  const cell = (v) => {
    if (v == null) return '';
    let s = String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return '\uFEFF' + [keys.join(','), ...rows.map((r) => keys.map((k) => cell(r[k])).join(','))].join('\n');
}

/** Fixed-window request limit per address, for routes that work without a session. */
export function limit(max, seconds = 60) {
  const seen = new Map();
  return (req, res, next) => {
    const now = Date.now();
    if (seen.size > 5000) for (const [k, v] of seen) if (v.until < now) seen.delete(k);
    let w = seen.get(req.ip);
    if (!w || w.until < now) seen.set(req.ip, w = { n: 0, until: now + seconds * 1000 });
    if (++w.n > max) {
      res.set('Retry-After', String(Math.ceil((w.until - now) / 1000)));
      return next(httpError(429, 'Too many requests. Wait a minute and try again.'));
    }
    return next();
  };
}
