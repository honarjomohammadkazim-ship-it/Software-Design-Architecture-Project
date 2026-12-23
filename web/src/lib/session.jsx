import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, getSession, setSession } from './api.js';
import { closeSocket } from './socket.js';

const Ctx = createContext(null);

export function SessionProvider({ children }) {
  const [session, setS] = useState(getSession());
  const [meta, setMeta] = useState(null);
  const [metaError, setMetaError] = useState(null);

  useEffect(() => {
    const on = () => setS(getSession());
    window.addEventListener('be:session', on);
    return () => window.removeEventListener('be:session', on);
  }, []);

  const loadMeta = useCallback(() => {
    setMetaError(null);
    api('/meta').then(setMeta).catch((e) => setMetaError(e.message));
  }, []);
  useEffect(loadMeta, [loadMeta]);

  const signIn = (s) => setSession(s);
  const signOut = async () => {
    try { await api('/auth/logout', { method: 'POST', body: { refreshToken: getSession()?.refreshToken } }); } catch { /* offline */ }
    closeSocket();
    setSession(null);
  };
  return <Ctx.Provider value={{ user: session?.user, session, signIn, signOut, meta, metaError, reloadMeta: loadMeta }}>{children}</Ctx.Provider>;
}

export const useSession = () => useContext(Ctx);

export const HOME = { buyer: '/market', seller: '/seller', support: '/support', warehouse: '/warehouse', driver: '/driver', boss: '/control', admin: '/control' };
/** Start page: people who work at the transit hub start there. */
export const homeOf = (user) => (user.hubJob ? '/transit' : HOME[user.role] || '/market');
export const ROLE_LABEL = { buyer: 'Buyer', seller: 'Supplier', support: 'Province support', warehouse: 'Storage hall', driver: 'Driver', boss: 'Boss', admin: 'Administrator' };
