// Shared state of the transit hub screens: form options, permissions and the live event stream.
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { api, apiBase, getSession } from '../lib/api.js';
import { useApi } from '../lib/useApi.js';
import { ErrorBox, useToast } from '../components/ui.jsx';

const Ctx = createContext(null);
export const useTransit = () => useContext(Ctx);

export default function TransitLayout() {
  const { data: options, error, reload } = useApi('/transit/options');
  const [tick, setTick] = useState(0);
  const [online, setOnline] = useState(false);

  useEffect(() => {
    const es = new EventSource(`${apiBase()}/api/transit/stream?token=${getSession()?.accessToken}`);
    let wait;
    es.onopen = () => setOnline(true);
    es.onerror = () => setOnline(false);
    // several events of one action arrive together: refresh the screen once
    es.onmessage = () => { clearTimeout(wait); wait = setTimeout(() => setTick((t) => t + 1), 250); };
    return () => { clearTimeout(wait); es.close(); };
  }, []);

  const value = useMemo(() => ({
    options: options || { permissions: [], goods: [], partners: [], cities: [], drivers: [], shelves: [] },
    ready: !!options, tick, online, reloadOptions: reload,
    can: (permission) => !!options?.permissions.includes(permission),
  }), [options, tick, online, reload]);

  if (error) return <div style={{ padding: 24 }}><ErrorBox error={error} retry={reload} /></div>;
  return <Ctx.Provider value={value}><Outlet /></Ctx.Provider>;
}

/** Load data and refresh it quietly whenever something happens in the warehouse. */
export function useLive(path) {
  const state = useApi(path);
  const { tick } = useTransit();
  const first = useRef(true);
  const { reload } = state;
  useEffect(() => { if (first.current) first.current = false; else reload(true); }, [tick, reload]);
  return state;
}

/** Send a change, show the result or the reason it was refused. Returns the answer, or null on failure. */
export function useAction(after) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const act = async (path, body, message, options = {}) => {
    setBusy(true);
    try {
      const r = await api(`/transit${path}`, { method: 'POST', body: options.form ? undefined : body ?? {}, ...options });
      if (message) toast(typeof message === 'function' ? message(r) : message);
      after?.(r);
      return r ?? {};
    } catch (e) {
      toast(e.message, 'err');
      return null;
    } finally { setBusy(false); }
  };
  return [act, busy];
}
