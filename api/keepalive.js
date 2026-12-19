const supabaseUrl = (
  process.env.SUPABASE_URL ||
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL ||
  ''
).replace(/\/$/, '');

const publishableKey =
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY;

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && req.headers.authorization !== 'Bearer ' + cronSecret) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  if (!supabaseUrl || !publishableKey) {
    return res.status(503).json({ error: 'Supabase URL or publishable key is not configured for server functions.' });
  }

  try {
    for (let index = 0; index < 3; index += 1) {
      const response = await fetch(supabaseUrl + '/rest/v1/rpc/mzs_keepalive', {
        method: 'POST',
        headers: {
          apikey: publishableKey,
          Authorization: 'Bearer ' + publishableKey,
          'Content-Type': 'application/json'
        },
        body: '{}',
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error('Supabase keepalive failed (' + response.status + '): ' + detail.slice(0, 300));
      }
      await response.text().catch(() => '');
      if (index < 2) await wait(1200);
    }
    return res.status(200).json({ status: 'ok', databaseRequests: 3 });
  } catch (error) {
    return res.status(502).json({ error: error.message || 'Database check failed.' });
  }
}
