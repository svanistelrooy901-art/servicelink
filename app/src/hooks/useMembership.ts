// The signed-in provider's membership, loaded once per dashboard visit and shared by the
// dashboard nav (admin entry) and the membership panel. The provider lives inside
// DashboardLayout, so nothing outlives a sign-out.
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { loadMembership, type MembershipInfo } from '../lib/membershipClient';

export interface MembershipValue {
  /** null while loading, on Supabase builds, or after a failed load. */
  membership: MembershipInfo | null;
  loading: boolean;
  error: string;
  refresh: () => Promise<void>;
}

const MembershipContext = createContext<MembershipValue | null>(null);

export function MembershipProvider({ children }: { children: ReactNode }) {
  const [membership, setMembership] = useState<MembershipInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    try {
      setMembership(await loadMembership());
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Service Link is temporarily unavailable.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);
  return createElement(
    MembershipContext.Provider,
    { value: { membership, loading, error, refresh } },
    children,
  );
}

export function useMembership(): MembershipValue {
  const value = useContext(MembershipContext);
  if (!value) throw new Error('useMembership needs MembershipProvider.');
  return value;
}
