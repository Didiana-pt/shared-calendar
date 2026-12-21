import { createClient } from '@supabase/supabase-js';

// trim quotes/spaces that easily sneak in when pasting into a hosting dashboard
const clean = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/^['"]|['"]$/g, '').replace(/\/+$/, '') : undefined);
const url = clean(import.meta.env.VITE_SUPABASE_URL);
const key = clean(import.meta.env.VITE_SUPABASE_ANON_KEY);

export const isConfigured = Boolean(url && key);

export const supabase = createClient(url || 'http://localhost', key || 'missing', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  realtime: { params: { eventsPerSecond: 20 } },
});
