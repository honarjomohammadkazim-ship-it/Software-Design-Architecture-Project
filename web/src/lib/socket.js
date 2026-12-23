import { io } from 'socket.io-client';
import { apiBase, getSession } from './api.js';

let socket = null;
let tokenUsed = null;

export function getSocket() {
  const s = getSession();
  if (!s?.accessToken) return null;
  if (socket && tokenUsed === s.accessToken) return socket;
  socket?.disconnect();
  tokenUsed = s.accessToken;
  socket = io(apiBase() || undefined, { auth: { token: s.accessToken }, transports: ['websocket', 'polling'] });
  return socket;
}
export function closeSocket() { socket?.disconnect(); socket = null; tokenUsed = null; }
