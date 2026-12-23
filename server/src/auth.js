import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { config } from './config.js';
import { one, all, insert, run } from './db.js';
import { httpError, nowSql } from './flow.js';
import { jobOf } from './transit/domain/access.js';

export const ROLES = ['admin', 'boss', 'support', 'warehouse', 'driver', 'seller', 'buyer'];
export const STAFF = ['admin', 'boss', 'support', 'warehouse', 'driver'];

export function publicUser(u) {
  if (!u) return null;
  const province = u.province_id ? one('SELECT id, code, name, capital FROM provinces WHERE id = ?', u.province_id) : null;
  const company = u.company_id ? one('SELECT id, name, verified FROM companies WHERE id = ?', u.company_id) : null;
  return {
    id: u.id, publicId: u.public_id, name: u.name, email: u.email, phone: u.phone, role: u.role,
    hubJob: u.role === 'warehouse' ? jobOf(u) : undefined, // job at the transit hub, if any
    country: u.country, avatarUrl: u.avatar_url, language: u.language, status: u.status, province, company,
    providers: all('SELECT provider FROM auth_identities WHERE user_id = ?', u.id).map((r) => r.provider),
  };
}

export function issueTokens(user) {
  const access = jwt.sign({ sub: user.id, role: user.role }, config.jwtSecret, { expiresIn: '12h' });
  const refresh = crypto.randomBytes(32).toString('hex');
  insert('refresh_tokens', {
    user_id: user.id, token_hash: sha(refresh), expires_at: nowSql(new Date(Date.now() + 30 * 864e5)),
  });
  run('UPDATE users SET last_login_at = ? WHERE id = ?', nowSql(), user.id);
  return { accessToken: access, refreshToken: refresh, user: publicUser(user) };
}

export function rotateRefresh(token) {
  const row = one('SELECT * FROM refresh_tokens WHERE token_hash = ?', sha(token));
  if (!row || row.revoked_at || row.expires_at < nowSql()) throw httpError(401, 'Your session expired. Sign in again.');
  run('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?', nowSql(), row.id);
  const user = one('SELECT * FROM users WHERE id = ?', row.user_id);
  return issueTokens(user);
}

export const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
export const hashPassword = (p) => bcrypt.hashSync(p, 10);
export const checkPassword = (p, h) => !!h && bcrypt.compareSync(p, h);

export function newPublicId() {
  return 'BE-' + crypto.randomBytes(3).toString('hex').toUpperCase();
}

/** Express middleware: attaches req.user, or 401. */
export function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : req.query.token;
  if (!token) return next(httpError(401, 'Sign in to continue.'));
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    const user = one('SELECT * FROM users WHERE id = ?', payload.sub);
    if (!user || user.status !== 'active') return next(httpError(401, 'This account is not active.'));
    req.user = user;
    next();
  } catch {
    next(httpError(401, 'Your session expired. Sign in again.'));
  }
}

export const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user?.role) ? next() : next(httpError(403, `This needs a ${roles.join(' or ')} account.`));

export function verifySocketToken(token) {
  try {
    const p = jwt.verify(token, config.jwtSecret);
    return one('SELECT * FROM users WHERE id = ?', p.sub);
  } catch {
    return null;
  }
}

/** Find a user by a linked identity, or create a buyer account for it. */
export function upsertIdentity(provider, uid, profile) {
  const link = one('SELECT user_id FROM auth_identities WHERE provider = ? AND provider_uid = ?', provider, uid);
  if (link) return one('SELECT * FROM users WHERE id = ?', link.user_id);
  let user = null;
  if (profile.email) user = one('SELECT * FROM users WHERE email = ?', profile.email.toLowerCase());
  if (!user && profile.phone) user = one('SELECT * FROM users WHERE phone = ?', profile.phone);
  if (!user) {
    const id = insert('users', {
      public_id: newPublicId(), name: profile.name || 'New buyer', email: profile.email?.toLowerCase() || null,
      phone: profile.phone || null, role: 'buyer', avatar_url: profile.avatar || null, country: profile.country || null,
    });
    user = one('SELECT * FROM users WHERE id = ?', id);
  }
  insert('auth_identities', { user_id: user.id, provider, provider_uid: uid });
  return user;
}

// ───────────────────── Social sign-in ─────────────────────

const googleClient = config.google.clientId ? new OAuth2Client(config.google.clientId) : null;

export async function verifyGoogle({ credential, devEmail, devName }) {
  if (googleClient && credential) {
    const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: config.google.clientId });
    const p = ticket.getPayload();
    if (!p.email_verified) throw httpError(401, 'Google did not confirm this email address.');
    return { uid: p.sub, email: p.email, name: p.name, avatar: p.picture };
  }
  if (config.devAuth && devEmail) return { uid: 'dev-google-' + devEmail, email: devEmail, name: devName || devEmail.split('@')[0] };
  throw httpError(400, 'Google sign-in is not configured. Add GOOGLE_CLIENT_ID to server/.env.');
}

export async function verifyFacebook({ accessToken, devEmail, devName }) {
  const { appId, appSecret } = config.facebook;
  if (appId && appSecret && accessToken) {
    const dbg = await fetch(`https://graph.facebook.com/debug_token?input_token=${encodeURIComponent(accessToken)}&access_token=${appId}|${appSecret}`).then((r) => r.json());
    if (!dbg.data?.is_valid || dbg.data.app_id !== appId) throw httpError(401, 'Facebook could not confirm this sign-in.');
    const me = await fetch(`https://graph.facebook.com/me?fields=id,name,email,picture&access_token=${encodeURIComponent(accessToken)}`).then((r) => r.json());
    return { uid: me.id, email: me.email, name: me.name, avatar: me.picture?.data?.url };
  }
  if (config.devAuth && devEmail) return { uid: 'dev-facebook-' + devEmail, email: devEmail, name: devName || devEmail.split('@')[0] };
  throw httpError(400, 'Facebook sign-in is not configured. Add FACEBOOK_APP_ID and FACEBOOK_APP_SECRET to server/.env.');
}

// ───────────────────── One-time codes (phone SMS or email) ─────────────────────

export function normalizeTarget(raw) {
  const s = String(raw || '').trim();
  if (s.includes('@')) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) throw httpError(400, 'Enter a valid email address.');
    return { target: s.toLowerCase(), channel: 'email' };
  }
  const phone = '+' + s.replace(/[^\d]/g, '');
  if (!/^\+\d{8,15}$/.test(phone)) throw httpError(400, 'Enter the phone number with its country code, for example +93 70 123 4567.');
  return { target: phone, channel: 'sms' };
}

export async function requestOtp(raw) {
  const { target, channel } = normalizeTarget(raw);
  const recent = one("SELECT COUNT(*) n FROM otp_codes WHERE target = ? AND created_at > datetime('now','-1 hour')", target).n;
  if (recent >= 5) throw httpError(429, 'Too many codes requested. Try again in an hour.');

  // Twilio Verify generates and checks its own code.
  if (channel === 'sms' && config.otp.smsProvider === 'twilio') {
    const { sid, token, verifySid } = config.otp.twilio;
    const r = await fetch(`https://verify.twilio.com/v2/Services/${verifySid}/Verifications`, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: target, Channel: 'sms' }),
    });
    if (!r.ok) throw httpError(502, 'The SMS provider rejected the request: ' + (await r.text()).slice(0, 200));
    insert('otp_codes', { target, channel, code_hash: 'twilio', expires_at: nowSql(new Date(Date.now() + 10 * 6e4)) });
    return { target, channel, provider: 'twilio' };
  }

  const code = String(crypto.randomInt(100000, 1000000));
  insert('otp_codes', { target, channel, code_hash: sha(code + target), expires_at: nowSql(new Date(Date.now() + 5 * 6e4)) });
  const text = `Buy Easy code: ${code}. It expires in 5 minutes. Never share it.`;

  if (channel === 'sms' && config.otp.smsProvider === 'webhook' && config.otp.webhookUrl) {
    // Generic HTTP SMS gateway (e.g. a self-hosted Android SMS gateway, or any provider with a JSON API)
    const r = await fetch(config.otp.webhookUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to: target, message: text }) });
    if (!r.ok) throw httpError(502, 'The SMS gateway did not accept the message.');
    return { target, channel, provider: 'webhook' };
  }
  if (channel === 'email' && config.otp.emailProvider === 'brevo' && config.otp.brevo.apiKey) {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': config.otp.brevo.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sender: { email: config.otp.brevo.sender, name: 'Buy Easy' }, to: [{ email: target }], subject: 'Your Buy Easy sign-in code', textContent: text }),
    });
    if (!r.ok) throw httpError(502, 'The email provider did not accept the message.');
    return { target, channel, provider: 'brevo' };
  }
  // Development: print the code in the server terminal and hand it back to the app.
  console.log(`\n  [OTP] ${target}  →  ${code}\n`);
  return { target, channel, provider: 'console', devCode: config.devAuth ? code : undefined };
}

export async function verifyOtp(raw, code) {
  const { target, channel } = normalizeTarget(raw);
  const row = one('SELECT * FROM otp_codes WHERE target = ? AND consumed_at IS NULL ORDER BY id DESC LIMIT 1', target);
  if (!row || row.expires_at < nowSql()) throw httpError(400, 'That code has expired. Request a new one.');
  if (row.attempts >= 5) throw httpError(429, 'Too many wrong codes. Request a new one.');
  let ok;
  if (row.code_hash === 'twilio') {
    const { sid, token, verifySid } = config.otp.twilio;
    const r = await fetch(`https://verify.twilio.com/v2/Services/${verifySid}/VerificationCheck`, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(`${sid}:${token}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: target, Code: String(code) }),
    }).then((r) => r.json());
    ok = r.status === 'approved';
  } else {
    ok = crypto.timingSafeEqual(Buffer.from(sha(String(code) + target)), Buffer.from(row.code_hash));
  }
  if (!ok) {
    run('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?', row.id);
    throw httpError(400, 'That code is not right. Check the latest message and try again.');
  }
  run('UPDATE otp_codes SET consumed_at = ? WHERE id = ?', nowSql(), row.id);
  return { target, channel };
}
