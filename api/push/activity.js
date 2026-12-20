import { adminRequest, authenticateRequest, readJsonBody } from '../../lib/serverPush.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const userId = await authenticateRequest(req);
    if (!userId) return res.status(401).json({ error: 'Нужно войти в аккаунт.' });
    const body = readJsonBody(req);
    const endpoint = String(body.endpoint || '');
    if (!endpoint.startsWith('https://') || endpoint.length > 4096) {
      return res.status(400).json({ error: 'Некорректный адрес устройства.' });
    }

    const filter = 'user_id=eq.' + encodeURIComponent(userId) +
      '&endpoint=eq.' + encodeURIComponent(endpoint);
    const lookup = await adminRequest('push_subscriptions?select=subscription&' + filter + '&limit=1');
    if (!lookup.ok) {
      const detail = await lookup.text().catch(() => '');
      throw new Error('Subscription lookup failed (' + lookup.status + '): ' + detail.slice(0, 200));
    }
    const rows = await lookup.json();
    if (!rows.length) return res.status(404).json({ error: 'Подписка устройства не найдена.' });

    const active = body.active === true;
    const subscription = rows[0].subscription || {};
    const updatedSubscription = {
      ...subscription,
      _mzs_presence: { active, updatedAt: new Date().toISOString() }
    };
    const update = await adminRequest('push_subscriptions?' + filter, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ subscription: updatedSubscription })
    });
    if (!update.ok) {
      const detail = await update.text().catch(() => '');
      throw new Error('Subscription activity update failed (' + update.status + '): ' + detail.slice(0, 200));
    }
    return res.status(200).json({ active });
  } catch (error) {
    console.error('Push activity update failed:', error);
    return res.status(502).json({ error: 'Не удалось обновить состояние устройства.' });
  }
}
