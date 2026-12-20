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
    const subscription = body.subscription;
    const preferences = body.preferences || {};
    const active = body.active === true;
    const endpoint = String(subscription?.endpoint || '');
    if (!endpoint.startsWith('https://') || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
      return res.status(400).json({ error: 'Некорректная push-подписка устройства.' });
    }
    const response = await adminRequest('push_subscriptions?on_conflict=endpoint', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        user_id: userId, endpoint,
        subscription: { ...subscription, _mzs_presence: { active, updatedAt: new Date().toISOString() } },
        messages_enabled: preferences.messagesEnabled !== false,
        activity_enabled: preferences.activityEnabled === true
      })
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      console.error('Push subscription save failed:', response.status, detail.slice(0, 300));
      return res.status(502).json({ error: 'Не удалось сохранить push-подписку. Проверь миграцию v18.' });
    }
    return res.status(200).json({ status: 'subscribed' });
  } catch (error) {
    console.error('Push subscription error:', error);
    return res.status(500).json({ error: 'Не удалось подключить уведомления.' });
  }
}
