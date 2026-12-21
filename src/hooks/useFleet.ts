import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { limitToLast, onValue, orderByKey, query, ref } from 'firebase/database';
import { auth, database } from '../config/firebase';
import { subscribeLive } from '../monitoring/live';
import type { ServerInfo } from '../types/monitoring';
import { chooseHost, groupSamples, snapshot, type Host, type Point } from '../monitoring/fleet';

const preferred = import.meta.env.VITE_MONITOR_HOST_ID?.trim();
const api = import.meta.env.VITE_MONITOR_SOURCE === 'api' || !!preferred;
const empty: ServerInfo[] = [];

interface ResponseRows<T> {
  path: string;
  rows: T[];
  error: string | null;
  updated: number;
}

// Keep responses scoped to the requested path even during rapid server or range changes.
function useRows<T>(path: string | null, revision: string, poll = false) {
  const [streaming, setStreaming] = useState(false);
  const [result, setResult] = useState<ResponseRows<T>>();
  useEffect(() => {
    if (path === null) {
      setResult(undefined);
      return;
    }
    const resource = path;
    let active = true;
    let timer: number;
    let deadline: number;
    let busy = false;
    let queued = false;
    let controller: AbortController;
    async function read() {
      if (!active) return;
      if (busy) { queued = true; return; }
      busy = true;
      window.clearTimeout(timer);
      controller = new AbortController();
      deadline = window.setTimeout(() => controller.abort(), 12000);
      let retry = poll;
      try {
        const token = await auth.currentUser?.getIdToken();
        if (!active || !token) throw new Error();
        const response = await fetch('/api/v1/hosts' + resource, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal, cache: 'no-store', redirect: 'error',
        });
        if (!active) return;
        if ([401, 403].includes(response.status)) {
          setResult({ path: resource, rows: [], error: 'Monitoring access denied. Check your session and role.', updated: 0 });
          retry = true;
          return;
        }
        if (!response.ok) throw new Error();
        const rows = await response.json();
        if (!Array.isArray(rows)) throw new Error();
        if (active) setResult({ path: resource, rows, error: null, updated: Date.now() });
      } catch {
        retry = true;
        if (active) setResult(old => ({
          path: resource, rows: old?.path === resource ? old.rows : [],
          updated: old?.path === path ? old.updated : 0,
          error: 'Monitoring API unavailable. Retrying in 10 seconds.',
        }));
      } finally {
        window.clearTimeout(deadline);
        busy = false;
        if (active && (queued || retry)) timer = window.setTimeout(read, queued ? 250 : 10000);
        queued = false;
      }
    }
    setStreaming(false);
    const stop = poll && path === '' ? subscribeLive(
      async () => auth.currentUser?.getIdToken(), read, setStreaming,
    ) : undefined;
    void read();
    return () => {
      active = false;
      stop?.();
      window.clearTimeout(timer);
      window.clearTimeout(deadline);
      if (!controller.signal.aborted) controller.abort();
    };
  }, [path, revision, poll]);
  return { result: result?.path === path ? result : undefined, streaming };
}

function useRecent(enabled: boolean, refresh: number) {
  const [groups, setGroups] = useState<Map<string, ServerInfo[]>>();
  const [connected, setConnected] = useState<boolean>();
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const stopConnection = onValue(ref(database, '.info/connected'), s => setConnected(s.val() === true));
    const source = query(ref(database, 'monitoring/server-info'), orderByKey(), limitToLast(100));
    const stopData = onValue(source, s => {
      setGroups(groupSamples(Object.values(s.val() ?? {})));
      setDenied(false);
    }, () => {
      setGroups(new Map());
      setDenied(true);
    });
    return () => { stopConnection(); stopData(); };
  }, [enabled, refresh]);
  const error = denied ? 'Could not read Firebase monitoring data.' :
    connected === false ? 'Firebase disconnected. Waiting to reconnect.' : null;
  return { groups, error };
}

export function useFleetState(uid: string, enabled: boolean) {
  const key = `monitor.host.${api ? 'api' : 'firebase'}.${uid}`;
  const [selection, setSelection] = useState(() => {
    try { return localStorage.getItem(key) || preferred; } catch { return preferred; }
  });
  const [refresh, setRefresh] = useState(0);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, [enabled]);
  const { result: registry, streaming } = useRows<Host>(api && enabled ? '' : null, String(refresh), true);
  const recent = useRecent(!api && enabled, refresh);
  const hosts = api ? registry?.rows ?? [] : Array.from(recent.groups ?? [], ([id, rows]) => ({
    id, last_sample: rows[0].timestamp, interval: 30, poll_failures: 0,
    stale: now - Date.parse(rows[0].timestamp) > 90000,
  }));
  const host = chooseHost(hosts, selection);
  // Keep watching the initial server when it goes offline, even before a manual selection.
  const activeId = host?.id;
  useEffect(() => {
    if (activeId) setSelection(activeId);
  }, [activeId]);
  const path = api && enabled && host?.last_sample ? '/' + encodeURIComponent(host.id) : null;
  const revision = `${refresh}-${host?.revision || host?.last_sample}`;
  const { result: samples } = useRows<ServerInfo>(path && path + '/history?limit=6', revision);
  const legacy = recent.groups?.get(host?.id) ?? empty;
  const history = useMemo(() => api ? samples?.rows ?? empty : legacy.slice(0, 6), [samples, legacy]);
  const error = api ? registry?.error : recent.error;
  const loading = enabled && !error && (api ? !registry : !recent.groups);
  return {
    api, streaming, host, hosts, history, legacy, now, path, revision, loading, error,
    updated: registry?.updated, sampleError: samples?.error,
    pending: !!path && !samples,
    refresh: () => { setNow(Date.now()); setRefresh(n => n + 1); },
    select: (id: string) => {
      setSelection(id);
      try { localStorage.setItem(key, id); } catch { /* Selection still works in memory. */ }
    },
  };
}

export const FleetContext = createContext<ReturnType<typeof useFleetState> | null>(null);

export function useFleet() {
  const fleet = useContext(FleetContext);
  if (!fleet) throw new Error('Missing monitoring context');
  return fleet;
}

export function useSeries(minutes: number) {
  const { path, revision, legacy } = useFleet();
  const { result } = useRows<Point>(path && `${path}/series?minutes=${minutes}`, revision);
  return {
    rows: api ? result?.rows ?? [] : legacy.map(snapshot).reverse(),
    error: result?.error, loading: !!path && !result,
  };
}

interface AlertEvent {
  id: string;
  rule: 'cpu' | 'disk' | 'memory' | 'offline';
  transition: 'opened' | 'resolved';
  occurred: string;
  delivery: 'sent' | 'local' | 'pending' | 'sending' | 'failed';
}

export function useNotifications() {
  const { path, revision } = useFleet();
  return useRows<AlertEvent>(path && path + '/notifications', revision, true).result;
}
