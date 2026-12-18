import { createClient } from '@supabase/supabase-js';

// Public browser configuration only. Never read or expose SUPABASE_SECRET_KEY here.
const supabaseUrl = (
  import.meta.env.SUPABASE_URL ||
  import.meta.env.NEXT_PUBLIC_SUPABASE_URL ||
  import.meta.env.VITE_SUPABASE_URL
)?.trim();

const supabaseKey = (
  import.meta.env.SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.SUPABASE_ANON_KEY ||
  import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  import.meta.env.VITE_SUPABASE_ANON_KEY
)?.trim();

export const isSupabaseConfigured = Boolean(
  supabaseUrl && supabaseKey &&
  !supabaseUrl.includes('YOUR_PROJECT') &&
  !supabaseKey.includes('YOUR_')
);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    })
  : null;

// A Yandex JavaScript Maps key is used by the browser and should be restricted
// to this site's HTTP Referer in the Yandex developer console.
export const YANDEX_API_KEY = (
  import.meta.env.YANDEX_MAPS_API_KEY ||
  import.meta.env.VITE_YANDEX_MAPS_API_KEY ||
  ''
).trim();

export const DEMO_STORAGE_KEY = 'our-macs-demo-v1';


export function formatDate(dateString) {
  if (!dateString) return '—';
  const date = new Date(`${dateString}T12:00:00`);
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

export function saveDemoState(state) {
  localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
}

export function readDemoState() {
  try {
    const parsed = JSON.parse(localStorage.getItem(DEMO_STORAGE_KEY));
    if (parsed && Array.isArray(parsed.restaurants) && Array.isArray(parsed.visits)) return parsed;
  } catch { /* use clean demo state */ }
  return {
    restaurants: [],
    visits: [],
    members: [
      { user_id: 'demo-me', display_name: 'Я', role: 'owner' },
      { user_id: 'demo-friend', display_name: 'Друг', role: 'member' }
    ],
    collection: { id: 'demo-collection', name: 'Наши Маки', invite_code: 'DEMO2026' }
  };
}

export function getOsmUrl(restaurant) {
  if (restaurant.lat != null && restaurant.lng != null) {
    const lat = Number(restaurant.lat);
    const lon = Number(restaurant.lng);
    return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=18/${lat}/${lon}`;
  }
  const q = [restaurant.name || 'Вкусно — и точка', restaurant.address, restaurant.city, restaurant.region]
    .filter(Boolean).join(', ');
  return `https://www.openstreetmap.org/search?query=${encodeURIComponent(q)}`;
}
