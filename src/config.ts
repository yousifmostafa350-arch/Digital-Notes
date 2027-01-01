import type { RuntimeConfig } from './types';

/** Runtime configuration. Loaded from `<base>/config.json` (and optional VITE_* build variables). */
let current: RuntimeConfig = { supabaseUrl: '', supabaseAnonKey: '', aiEnabled: false, appVersion: '3.0.0' };

export function getConfig(): RuntimeConfig { return current; }

export async function loadRuntimeConfig(): Promise<RuntimeConfig> {
  let remote: Record<string, unknown> = {};
  try {
    const base = (import.meta as any).env?.BASE_URL || '/';
    const res = await fetch(`${base}config.json`, { cache: 'no-store' });
    if (res.ok) {
      const j = await res.json();
      if (j && typeof j === 'object') remote = j;
    }
  } catch { /* configuration is optional; the app works fully offline without it */ }
  const env = (import.meta as any).env || {};
  const envUrl = typeof env.VITE_SUPABASE_URL === 'string' ? env.VITE_SUPABASE_URL.trim() : '';
  const envKey = typeof env.VITE_SUPABASE_ANON_KEY === 'string' ? env.VITE_SUPABASE_ANON_KEY.trim() : '';
  const cleanUrl = (envUrl || (typeof remote.supabaseUrl === 'string' ? remote.supabaseUrl.trim() : '')).replace(/\/+$/, '');
  current = {
    supabaseUrl: cleanUrl,
    supabaseAnonKey: envKey || (typeof remote.supabaseAnonKey === 'string' ? remote.supabaseAnonKey.trim() : ''),
    aiEnabled: env.VITE_AI_ENABLED === 'true' || remote.aiEnabled === true,
    appVersion: (typeof env.VITE_APP_VERSION === 'string' && env.VITE_APP_VERSION) || '3.0.0',
  };
  return current;
}

/** Cloud features are only enabled with a syntactically valid project URL and an anon key. */
export function cloudConfigured(): boolean {
  const c = current;
  return /^https:\/\/[^\s]+$/i.test(c.supabaseUrl) && c.supabaseAnonKey.length >= 30 && !/your-|example|changeme/i.test(c.supabaseUrl + c.supabaseAnonKey);
}

export function aiConfigured(): boolean {
  return cloudConfigured() && current.aiEnabled;
}
