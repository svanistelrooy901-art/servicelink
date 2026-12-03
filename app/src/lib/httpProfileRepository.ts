// Profile repository over the Service Link Worker (/api/profile/*), used with the D1 backend.
// It never falls back to browser storage: a missing sign-in or a server failure is an error.
import { emptyWorkspace } from '../data/demo.ts';
import { publicSnapshot, validateForPublish, withProfileDefaults } from './profile.ts';
import type { ProfileRepository, ProviderProfile, PublicListing, Workspace } from './types.ts';

interface WireWorkspace {
  draft: ProviderProfile;
  published: ProviderProfile | null;
  revision: number;
  savedAt: string | null;
  publishedAt: string | null;
}

export function createHttpProfileRepository(
  getToken: () => Promise<string | null>,
  request: typeof fetch = fetch,
): ProfileRepository {
  async function api<T>(path: string, body?: unknown, token?: string): Promise<T> {
    const response = await request(`/api/profile/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    const result = await response
      .json()
      .catch(() => ({ error: 'Service Link is temporarily unavailable.' }));
    if (!response.ok)
      throw new Error(result?.error ?? 'Service Link is temporarily unavailable.');
    return result as T;
  }
  const workspace = (w: WireWorkspace | null): Workspace =>
    w
      ? {
          draft: withProfileDefaults(w.draft),
          published: w.published ? withProfileDefaults(w.published) : null,
          revision: w.revision,
          savedAt: w.savedAt,
          publishedAt: w.publishedAt,
        }
      : emptyWorkspace();
  const listing = (l: PublicListing): PublicListing => ({
    profile: withProfileDefaults(l.profile),
    publishedAt: l.publishedAt,
  });
  async function write(profile: ProviderProfile | null, revision: number, action: string) {
    const token = await getToken();
    if (!token) throw new Error('Sign in before editing a profile.');
    if (profile && action === 'publish') {
      const errors = validateForPublish(profile);
      if (errors.length) throw new Error(errors.join(' '));
    }
    return workspace(
      await api<WireWorkspace | null>(
        'write',
        {
          action,
          revision,
          draft: profile,
          snapshot: action === 'publish' && profile ? publicSnapshot(profile) : null,
        },
        token,
      ),
    );
  }
  return {
    load: async () => {
      const token = await getToken();
      if (!token) throw new Error('Sign in to load your profile.');
      return workspace(await api<WireWorkspace | null>('workspace', undefined, token));
    },
    save: (p, r) => write(p, r, 'save'),
    publish: (p, r) => write(p, r, 'publish'),
    unpublish: (r) => write(null, r, 'unpublish'),
    getPublic: async (slug) => {
      const found = await api<PublicListing | null>('public', { slug });
      return found ? listing(found) : null;
    },
    listPublic: async () => (await api<PublicListing[]>('list')).map(listing),
  };
}
