import { useEffect, useState, useCallback, useRef } from 'react';
import { api } from './api.js';

/** Load data from the API with loading / error state and a reload function. */
export function useApi(path, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(!!path);
  const alive = useRef(true);
  const load = useCallback(async (quiet) => {
    if (!path) return;
    if (!quiet) setLoading(true);
    try {
      const d = await api(path);
      if (alive.current) { setData(d); setError(null); }
    } catch (e) {
      if (alive.current) setError(e.message);
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => { alive.current = true; load(); return () => { alive.current = false; }; }, [load, ...deps]);
  return { data, error, loading, reload: load, setData };
}
