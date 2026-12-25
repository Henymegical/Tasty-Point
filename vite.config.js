import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// Wrangler config is the source of truth for the public Supabase client values.
// It is valid JSONC without comments, so Node can parse it directly.
const wranglerConfig = JSON.parse(
  readFileSync(new URL('./wrangler.jsonc', import.meta.url), 'utf8')
);
const wranglerVars = wranglerConfig.vars || {};

export default defineConfig(({ mode }) => {
  // Explicitly expose browser-safe values only. Never define service-role,
  // private VAPID, or database credentials in the client bundle.
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };
  const supabaseUrl =
    env.SUPABASE_URL ||
    env.NEXT_PUBLIC_SUPABASE_URL ||
    env.VITE_SUPABASE_URL ||
    wranglerVars.SUPABASE_URL ||
    '';
  const publishableKey =
    env.SUPABASE_PUBLISHABLE_KEY ||
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    env.SUPABASE_ANON_KEY ||
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    env.VITE_SUPABASE_ANON_KEY ||
    wranglerVars.SUPABASE_PUBLISHABLE_KEY ||
    '';

  const publicEnv = {
    'import.meta.env.SUPABASE_URL': supabaseUrl,
    'import.meta.env.NEXT_PUBLIC_SUPABASE_URL': supabaseUrl,
    'import.meta.env.SUPABASE_PUBLISHABLE_KEY': publishableKey,
    'import.meta.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY': publishableKey,
    'import.meta.env.SUPABASE_ANON_KEY': publishableKey,
    'import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY': publishableKey
  };

  return {
    plugins: [react()],
    define: Object.fromEntries(
      Object.entries(publicEnv).map(([key, value]) => [key, JSON.stringify(value)])
    ),
    server: { host: '0.0.0.0' },
    preview: { host: '0.0.0.0' }
  };
});
