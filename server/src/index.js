import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import { Server } from 'socket.io';
import { config } from './config.js';
import { migrate, one, ROOT } from './db.js';
import { api } from './api.js';
import { setIo } from './flow.js';
import { verifySocketToken, STAFF } from './auth.js';
import { startSimulator } from './ops.js';

migrate();
if (!one('SELECT COUNT(*) n FROM users').n) {
  console.log('Empty database — loading demo data…');
  await (await import('./seed.js')).seed();
} else if (!one("SELECT id FROM warehouses WHERE code = 'TNA-02'")) {
  console.log('Adding the Jinan transit hub…');
  (await import('./seed.js')).addTransitHub();
}

const app = express();
app.set('trust proxy', 1);
app.use(cors({ origin: config.corsOrigins.includes('*') ? true : config.corsOrigins }));
// keep the raw body: carrier webhooks are signed over the exact bytes
app.use(express.json({ limit: '2mb', verify: (req, res, buf) => { req.rawBody = buf.toString('utf8'); } }));
app.use('/uploads', express.static(path.join(ROOT, 'uploads'), { maxAge: '7d' }));
app.use('/seed-images', express.static(path.join(ROOT, 'seed-images'), { maxAge: '7d' }));
app.use('/api', api);

// Serve the built web app (npm run build in /web) from the same port for easy hosting.
const dist = path.resolve(ROOT, '..', 'web', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^\/(?!api|uploads|socket\.io).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, req, res, next) => {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 && config.env === 'production' ? 'Something went wrong on the server.' : err.message });
});

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });
setIo(io);

io.use((socket, next) => {
  const user = verifySocketToken(socket.handshake.auth?.token);
  if (!user) return next(new Error('unauthorized'));
  socket.data.user = user;
  next();
});

io.on('connection', (socket) => {
  const u = socket.data.user;
  socket.join(`user:${u.id}`);
  if (STAFF.includes(u.role)) socket.join('control');
  socket.on('watch:order', (id) => socket.join(`order:${Number(id)}`));
  socket.on('unwatch:order', (id) => socket.leave(`order:${Number(id)}`));
  socket.on('watch:thread', (id) => socket.join(`thread:${Number(id)}`));

  // WebRTC signalling for live video inspections: support agent ⇄ supplier ⇄ buyer
  socket.on('rtc:join', (room) => {
    const r = `rtc:${String(room).slice(0, 40)}`;
    socket.join(r);
    socket.to(r).emit('rtc:peer', { id: socket.id, name: u.name, role: u.role });
  });
  socket.on('rtc:signal', ({ to, data }) => io.to(to).emit('rtc:signal', { from: socket.id, name: u.name, role: u.role, data }));
  socket.on('rtc:leave', (room) => { socket.to(`rtc:${room}`).emit('rtc:bye', { id: socket.id }); socket.leave(`rtc:${room}`); });
  socket.on('disconnecting', () => {
    for (const r of socket.rooms) if (r.startsWith('rtc:')) socket.to(r).emit('rtc:bye', { id: socket.id });
  });
});

if (config.sim.enabled) startSimulator(config.sim);

server.listen(config.port, '0.0.0.0', () => {
  console.log(`\n  Buy Easy API  →  http://localhost:${config.port}/api`);
  if (fs.existsSync(dist)) console.log(`  Web app       →  http://localhost:${config.port}`);
  console.log(`  GPS simulator ${config.sim.enabled ? 'ON' : 'OFF'} · SMS: ${config.otp.smsProvider} · dev sign-in: ${config.devAuth ? 'ON' : 'OFF'}\n`);
});
