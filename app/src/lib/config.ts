const backend = import.meta.env.VITE_DATA_BACKEND ?? 'local';
if (!['local', 'supabase', 'd1'].includes(backend))
  throw new Error('Choose local or supabase for VITE_DATA_BACKEND.');
export const usingLocal = backend === 'local';
export const usingD1 = backend === 'd1';
export const DEMO_ACCESS_KEY = 'servicelink:demo-access:v1';

export const bookingsEnabled = usingLocal || import.meta.env.VITE_SL_BOOKINGS_ENABLED === 'true';
export const mediaEnabled = usingLocal || import.meta.env.VITE_SL_MEDIA_ENABLED === 'true';

export const isStaging = !usingLocal;
