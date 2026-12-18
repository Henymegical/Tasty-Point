import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  // Vercel's Supabase integration provides unprefixed variables. Vite normally
  // exposes only VITE_* to browser code, so explicitly define only browser-safe
  // values here. In particular, never define SUPABASE_SECRET_KEY or DB passwords.
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env };

  const publicEnv = {
    'import.meta.env.SUPABASE_URL': env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || env.VITE_SUPABASE_URL || '',
    'import.meta.env.NEXT_PUBLIC_SUPABASE_URL': env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL || '',
    'import.meta.env.SUPABASE_PUBLISHABLE_KEY': env.SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_PUBLISHABLE_KEY || '',
    'import.meta.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY': env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_PUBLISHABLE_KEY || '',
    'import.meta.env.SUPABASE_ANON_KEY': env.SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '',
    'import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY': env.NEXT_PUBLIC_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY || '',
    'import.meta.env.YANDEX_MAPS_API_KEY': env.YANDEX_MAPS_API_KEY || env.VITE_YANDEX_MAPS_API_KEY || ''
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
