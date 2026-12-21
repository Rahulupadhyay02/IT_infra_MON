import { useState, useEffect, useMemo } from 'react';
import { ref, onValue } from 'firebase/database';
import { database } from '../config/firebase';
import type { MonitoringData } from '../types/monitoring';
import { useFleet } from './useFleet';

// Existing detail pages consume a single selected host, even on a multi-server account.
export const useFirebaseData = (inventory = false) => {
  const fleet = useFleet();
  const { history, pending } = fleet;
  const [info, setInfo] = useState<MonitoringData['monitoring']['info']>();
  const [full, setFull] = useState<MonitoringData['monitoring']['full']>();
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    if (!inventory) return;
    const fail = () => setDenied(true);
    const stopInfo = onValue(ref(database, 'monitoring/info'), snap => setInfo(snap.val() ?? {}), fail);
    const stopFull = onValue(ref(database, 'monitoring/full'), snap => setFull(snap.val() ?? {}), fail);
    return () => { stopInfo(); stopFull(); };
  }, [inventory]);

  const latest = history[0];
  const loading = !denied && (fleet.loading || pending || (inventory && (!info || !full)));
  const error = denied ? 'Could not load asset metadata.' : !inventory && !latest && !loading ?
    fleet.error || fleet.sampleError || 'Waiting for server data.' : null;
  const data = useMemo(() => {
    if (denied || (!latest && !inventory) || (inventory && (!info || !full))) return null;
    return { monitoring: {
      'server-info': latest ? { [latest.timestamp]: latest } : {},
      info: info ?? {}, full: full ?? {}, health: {}, metrics: {}, network: {}, services: {},
    } };
  }, [latest, info, full, inventory, denied]);
  const lastUpdate = useMemo(() => latest ? new Date(latest.timestamp) : null, [latest]);
  return { data, history, loading, error, lastUpdate };
};
