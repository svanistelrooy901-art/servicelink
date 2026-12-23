const backend = import.meta.env.VITE_DATA_BACKEND ?? 'local';
if (!['local', 'supabase', 'd1'].includes(backend))
  throw new Error('Choose local or supabase for VITE_DATA_BACKEND.');
export const usingLocal = backend === 'local';
export const usingD1 = backend === 'd1';
export const DEMO_ACCESS_KEY = 'servicelink:demo-access:v1';

export const bookingsEnabled = usingLocal || import.meta.env.VITE_SL_BOOKINGS_ENABLED === 'true';
export const mediaEnabled = usingLocal || import.meta.env.VITE_SL_MEDIA_ENABLED === 'true';

// Drives the staging banner. Only an explicit 'production' build turns it off; a build that does
// not set VITE_SL_ENVIRONMENT keeps showing it.
const slEnvironment = import.meta.env.VITE_SL_ENVIRONMENT ?? 'staging';
export const isStaging = !usingLocal && slEnvironment !== 'production';
