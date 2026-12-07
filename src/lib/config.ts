import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface AppConfig {
  supabaseUrl: string;
  supabaseAnonKey: string;
}

let client: SupabaseClient | null = null;

/**
 * Reads public/app-config.json (filled in by scripts/setup-supabase.mjs).
 * In development, public/app-config.local.json wins when it exists: the
 * fake backend (npm run fake-backend) writes it, and git ignores it.
 */
export async function loadConfig(): Promise<AppConfig | null> {
  const files = import.meta.env.DEV ? ['./app-config.local.json', './app-config.json'] : ['./app-config.json'];
  for (const file of files) {
    try {
      const res = await fetch(file, { cache: 'no-cache' });
      if (!res.ok) continue;
      const cfg = (await res.json()) as Partial<AppConfig>;
      if (cfg.supabaseUrl && cfg.supabaseAnonKey) {
        return { supabaseUrl: cfg.supabaseUrl.replace(/\/$/, ''), supabaseAnonKey: cfg.supabaseAnonKey };
      }
    } catch {
      // not there, or not JSON (the dev server answers unknown paths with index.html)
    }
  }
  return null;
}

export function initSupabase(cfg: AppConfig): SupabaseClient {
  client = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'beer1000-auth' },
  });
  return client;
}

export function sb(): SupabaseClient {
  if (!client) throw new Error('Supabase is not configured');
  return client;
}
