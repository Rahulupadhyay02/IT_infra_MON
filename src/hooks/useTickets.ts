import { useEffect, useState } from 'react';
import { equalTo, onValue, orderByChild, query, ref } from 'firebase/database';
import { database } from '../config/firebase';
import type { Ticket } from '../data/records';
import { canSupport } from '../data/access';
import { useAuth } from './useAuth';

export function useTickets(scope: 'mine' | 'helpdesk') {
  const { user, role } = useAuth();
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!user || (scope === 'helpdesk' && !canSupport(role))) return;
    setLoading(true);
    setError(false);
    const all = ref(database, 'tickets');
    const source = scope === 'mine' ? query(all, orderByChild('creatorUid'), equalTo(user.uid)) : all;
    return onValue(source, snapshot => {
      const records: Record<string, Omit<Ticket, 'id'>> = snapshot.val() ?? {};
      setTickets(Object.entries(records).map(([id, ticket]) => ({ ...ticket, id })));
      setLoading(false);
    }, () => {
      setTickets([]);
      setError(true);
      setLoading(false);
    });
  }, [role, scope, user]);
  return { tickets, ticketsLoading: loading, readError: error };
}
