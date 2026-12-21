const supabaseUrl = (
  process.env.SUPABASE_URL ||
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL ||
  ''
).replace(/\/$/, '');

const publishableKey =
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY;

const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;

export function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return {};
}

export async function getAuthenticatedUser(req) {
  const authorization = String(req.headers?.authorization || '');
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token || !supabaseUrl || !publishableKey) return null;
  const response = await fetch(supabaseUrl + '/auth/v1/user', {
    headers: { apikey: publishableKey, Authorization: 'Bearer ' + token },
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) return null;
  const user = await response.json();
  return user?.id ? user : null;
}

export async function authenticateRequest(req) {
  return (await getAuthenticatedUser(req))?.id || null;
}

export function getServerConfig() {
  return { supabaseUrl, publishableKey, serviceKey };
}

export async function adminAuthRequest(path, options = {}) {
  if (!supabaseUrl || !serviceKey) throw new Error('Supabase server credentials are not configured.');
  return fetch(supabaseUrl + path, {
    method: options.method || 'GET',
    headers: {
      apikey: serviceKey,
      Authorization: 'Bearer ' + serviceKey,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    body: options.body,
    signal: AbortSignal.timeout(10000)
  });
}

export async function adminRequest(path, options = {}) {
  if (!supabaseUrl || !serviceKey) throw new Error('Supabase server credentials are not configured.');
  return fetch(supabaseUrl + '/rest/v1/' + path, {
    method: options.method || 'GET',
    headers: {
      apikey: serviceKey,
      Authorization: 'Bearer ' + serviceKey,
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    body: options.body,
    signal: AbortSignal.timeout(10000)
  });
}
