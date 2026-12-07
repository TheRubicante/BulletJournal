import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../config.js';

// vendor/supabase.js is a classic script that defines window.supabase.
// If it failed to load, db is null and main.js shows an error instead of hanging.
export const db = window.supabase
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false, // email and password only; no links to sign in from
      },
    })
  : null;
