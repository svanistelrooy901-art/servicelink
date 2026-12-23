/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_DATA_BACKEND?: 'local' | 'supabase' | 'd1';
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  readonly VITE_SL_PROJECT_REF?: string;
  readonly VITE_SL_ENVIRONMENT?: 'staging' | 'production';
}
