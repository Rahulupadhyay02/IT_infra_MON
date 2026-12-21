import { createContext, useContext, useEffect, useState } from 'react';
import { onIdTokenChanged, type User } from 'firebase/auth';
import { auth } from '../config/firebase';
import { parseRole, type Role } from '../data/access';

interface Session {
  user: User | null;
  role: Role;
  loading: boolean;
  error: boolean;
}

const initial: Session = { user: null, role: 'requester', loading: true, error: false };
export const AuthContext = createContext<Session>(initial);
export const useAuth = () => useContext(AuthContext);

export function useSession() {
  const [session, setSession] = useState(initial);
  useEffect(() => {
    let generation = 0;
    const unsubscribe = onIdTokenChanged(auth, async user => {
      const current = ++generation;
      if (!user) {
        setSession({ ...initial, loading: false });
        return;
      }
      // A slow token lookup must never restore an account after sign-out.
      setSession(old => old.user?.uid === user.uid ? old : initial);
      try {
        const { claims } = await user.getIdTokenResult();
        if (generation === current) {
          setSession({ user, role: parseRole(claims.role), loading: false, error: false });
        }
      } catch {
        if (generation === current) setSession({ ...initial, loading: false, error: true });
      }
    });
    return () => { generation++; unsubscribe(); };
  }, []);
  return session;
}
