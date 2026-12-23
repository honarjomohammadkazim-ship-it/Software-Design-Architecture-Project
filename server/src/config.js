import 'dotenv/config';
import crypto from 'node:crypto';

const bool = (v, d = false) => (v === undefined || v === '' ? d : ['1', 'true', 'yes'].includes(String(v).toLowerCase()));

export const config = {
  port: Number(process.env.PORT || 4000),
  env: process.env.NODE_ENV || 'development',
  jwtSecret: process.env.JWT_SECRET || (() => {
    if (process.env.NODE_ENV === 'production') throw new Error('JWT_SECRET must be set in production');
    return 'dev-only-' + crypto.createHash('sha256').update('buy-easy-local').digest('hex');
  })(),
  corsOrigins: (process.env.CORS_ORIGINS || '*').split(',').map((s) => s.trim()),
  // Dev conveniences. Turn OFF in production.
  devAuth: bool(process.env.DEV_AUTH, process.env.NODE_ENV !== 'production'),
  google: { clientId: process.env.GOOGLE_CLIENT_ID || '' },
  facebook: { appId: process.env.FACEBOOK_APP_ID || '', appSecret: process.env.FACEBOOK_APP_SECRET || '' },
  otp: {
    smsProvider: process.env.SMS_PROVIDER || 'console', // console | twilio | webhook
    emailProvider: process.env.EMAIL_PROVIDER || 'console', // console | brevo
    twilio: { sid: process.env.TWILIO_ACCOUNT_SID, token: process.env.TWILIO_AUTH_TOKEN, verifySid: process.env.TWILIO_VERIFY_SERVICE_SID },
    webhookUrl: process.env.SMS_WEBHOOK_URL,
    brevo: { apiKey: process.env.BREVO_API_KEY, sender: process.env.BREVO_SENDER_EMAIL },
  },
  payments: { provider: process.env.PAYMENT_PROVIDER || 'sandbox' },
  sim: {
    enabled: bool(process.env.SIM_ENABLED, true),
    tickMs: Number(process.env.SIM_TICK_MS || 3000),
    // how many simulated hours pass per real second (demo time-lapse). 1/3600 = real time.
    hoursPerSecond: Number(process.env.SIM_HOURS_PER_SECOND || 0.05),
  },
};
