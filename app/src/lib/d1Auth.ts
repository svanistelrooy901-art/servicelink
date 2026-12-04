// Browser side of D1 sign-in (/api/auth/*). Keeps the session in localStorage so every tab
// shares it, and tells other tabs about sign-in/sign-out through `storage` events.
export const D1_SESSION_KEY = 'servicelink:d1-session:v1';

export interface D1User {
  id: string;
  email?: string;
}
export interface D1Session {
  token: string;
  expiresAt: string;
  user: D1User;
}

const listeners = new Set<(session: D1Session | null) => void>();

function valid(value: unknown, now = Date.now()): value is D1Session {
  if (!value || typeof value !== 'object') return false;
  const s = value as Record<string, any>;
  return (
    typeof s.token === 'string' &&
    /^[0-9a-f]{64}$/.test(s.token) &&
    typeof s.expiresAt === 'string' &&
    Date.parse(s.expiresAt) > now &&
    !!s.user &&
    typeof s.user.id === 'string'
  );
}

/** The stored, unexpired session, or null (also when storage is unavailable). */
export function readD1Session(): D1Session | null {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(D1_SESSION_KEY) ?? 'null');
    return valid(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function store(session: D1Session | null) {
  try {
    if (session) localStorage.setItem(D1_SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(D1_SESSION_KEY);
  } catch {
    // The session still works for this page if storage is unavailable.
  }
  listeners.forEach((listener) => listener(session));
}

/** Subscribe to sign-in changes in this tab and in other tabs. */
export function onD1SessionChange(listener: (session: D1Session | null) => void) {
  listeners.add(listener);
  const fromOtherTab = (event: StorageEvent) => {
    if (event.key === D1_SESSION_KEY || event.key === null) listener(readD1Session());
  };
  window.addEventListener('storage', fromOtherTab);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', fromOtherTab);
  };
}

export class D1AuthError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function api<T>(path: string, body?: unknown, token?: string): Promise<T> {
  const response = await fetch(`/api/auth/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new D1AuthError(
      response.status,
      typeof result?.error === 'string' ? result.error : 'Service Link is temporarily unavailable.',
      typeof result?.code === 'string' ? result.code : undefined,
    );
  return result as T;
}

function signedIn(session: D1Session) {
  store(session);
  return session;
}

export const d1Auth = {
  signUp: (email: string, password: string, language: string) =>
    api<{ ok: true }>('signup', { email, password, language }),
  forgot: (email: string, language: string) => api<{ ok: true }>('forgot', { email, language }),
  verify: async (token: string) => signedIn(await api<D1Session>('verify', { token })),
  recover: async (token: string) => signedIn(await api<D1Session>('recover', { token })),
  login: async (email: string, password: string) =>
    signedIn(await api<D1Session>('login', { email, password })),
  changePassword: async (password: string) => {
    const session = readD1Session();
    if (!session) throw new D1AuthError(401, 'Sign in again to continue.');
    await api('password', { password }, session.token);
  },
  /** Re-check the stored session with the Worker; a refused session is cleared. */
  check: async (): Promise<D1Session | null> => {
    const session = readD1Session();
    if (!session) return null;
    try {
      const current = await api<{ user: D1User; expiresAt: string }>(
        'session',
        undefined,
        session.token,
      );
      return { ...session, user: current.user, expiresAt: current.expiresAt };
    } catch (error) {
      if (error instanceof D1AuthError && error.status === 401) {
        store(null);
        return null;
      }
      throw error;
    }
  },
  /** Sign out on the server, and always forget the session in this browser. */
  logout: async () => {
    const session = readD1Session();
    try {
      if (session) await api('logout', {}, session.token);
    } finally {
      store(null);
    }
  },
};
