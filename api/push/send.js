import { sendNotification, setVapidDetails } from 'web-push';
import { adminRequest, authenticateRequest, readJsonBody } from '../../lib/serverPush.js';

const asRows = async response => {
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error('Supabase request failed (' + response.status + '): ' + detail.slice(0, 250));
  }
  return response.json();
};

const activityCopy = {
  place_added: 'добавил новый мак',
  place_removed: 'убрал мак',
  impression_saved: 'обновил посещение или оценку',
  place_updated: 'изменил мак'
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const vapidPublicKey = process.env.VAPID_PUBLIC_KEY;
  const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;
  if (!vapidPublicKey || !vapidPrivateKey) {
    return res.status(503).json({ error: 'Web Push ещё не настроен на сервере.' });
  }
  try {
    const senderId = await authenticateRequest(req);
    if (!senderId) return res.status(401).json({ error: 'Нужно войти в аккаунт.' });
    const body = readJsonBody(req);
    const kind = body.kind;
    let recipientIds = [];
    let title = '';
    let notificationBody = '';
    let eventTag = '';

    if (kind === 'group') {
      const messageId = String(body.messageId || '');
      if (!messageId) return res.status(400).json({ error: 'Не указано сообщение.' });
      const rows = await asRows(await adminRequest(
        'group_messages?select=id,sender_id,collection_id,body&id=eq.' + encodeURIComponent(messageId) + '&limit=1'
      ));
      const message = rows[0];
      if (!message || message.sender_id !== senderId ||
        (body.collectionId && message.collection_id !== body.collectionId)) {
        return res.status(403).json({ error: 'Нет доступа к этому сообщению.' });
      }
      const memberRows = await asRows(await adminRequest(
        'members?select=user_id&collection_id=eq.' + encodeURIComponent(message.collection_id) +
        '&user_id=neq.' + encodeURIComponent(senderId)
      ));
      recipientIds = memberRows.map(member => member.user_id).filter(Boolean);
      title = 'Новое сообщение · МЗС';
      notificationBody = String(message.body || '').trim().slice(0, 140) || 'Открой МЗС, чтобы посмотреть сообщение.';
      eventTag = 'mzs-group-' + message.id;
    } else if (kind === 'direct') {
      const messageId = String(body.messageId || '');
      if (!messageId) return res.status(400).json({ error: 'Не указано сообщение.' });
      const rows = await asRows(await adminRequest(
        'direct_messages?select=id,sender_id,recipient_id,body&id=eq.' + encodeURIComponent(messageId) + '&limit=1'
      ));
      const message = rows[0];
      if (!message || message.sender_id !== senderId || !message.recipient_id) {
        return res.status(403).json({ error: 'Нет доступа к этому сообщению.' });
      }
      recipientIds = [message.recipient_id];
      title = 'Личное сообщение · МЗС';
      notificationBody = String(message.body || '').trim().slice(0, 140) || 'Открой МЗС, чтобы посмотреть сообщение.';
      eventTag = 'mzs-direct-' + message.id;
    } else if (kind === 'activity') {
      const activityIds = [...new Set((Array.isArray(body.activityIds) ? body.activityIds : []).filter(id =>
        typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)
      ))].slice(0, 20);
      if (!activityIds.length) return res.status(400).json({ error: 'Не указаны события истории.' });
      const events = await asRows(await adminRequest(
        'collection_activity?select=id,actor_id,collection_id,event_type,place_name&id=in.(' +
        activityIds.map(encodeURIComponent).join(',') + ')'
      ));
      if (!events.length || events.some(event => event.actor_id !== senderId)) {
        return res.status(403).json({ error: 'Нет доступа к этим событиям истории.' });
      }
      const collectionIds = [...new Set(events.map(event => event.collection_id).filter(Boolean))];
      const members = collectionIds.length ? await asRows(await adminRequest(
        'members?select=user_id&collection_id=in.(' + collectionIds.join(',') + ')'
      )) : [];
      recipientIds = members.map(member => member.user_id).filter(Boolean);
      const event = events[0];
      title = 'История активности · МЗС';
      notificationBody = `${activityCopy[event.event_type] || 'изменил данные'}: ${event.place_name || 'Мак'}`.slice(0, 140);
      eventTag = 'mzs-activity-' + event.id;
    } else {
      return res.status(400).json({ error: 'Неизвестный тип уведомления.' });
    }

    recipientIds = [...new Set(recipientIds.filter(id => id !== senderId))];
    if (!recipientIds.length) return res.status(200).json({ sent: 0, failed: 0 });
    const preferenceColumn = kind === 'activity' ? 'activity_enabled' : 'messages_enabled';
    const subscriptions = await asRows(await adminRequest(
      'push_subscriptions?select=id,endpoint,subscription&' + preferenceColumn + '=eq.true&user_id=in.(' +
      recipientIds.join(',') + ')'
    ));
    if (!subscriptions.length) return res.status(200).json({ sent: 0, failed: 0 });

    setVapidDetails(
      process.env.VAPID_SUBJECT || 'https://tasty-point-stroch-corp.vercel.app',
      vapidPublicKey,
      vapidPrivateKey
    );
    const payload = JSON.stringify({ title, body: notificationBody, url: '/', tag: eventTag });
    let sent = 0;
    let failed = 0;
    await Promise.all(subscriptions.map(async row => {
      try {
        await sendNotification(row.subscription, payload, { TTL: 120, urgency: 'high' });
        sent += 1;
      } catch (error) {
        failed += 1;
        const statusCode = Number(error?.statusCode || error?.status || 0);
        if (statusCode === 404 || statusCode === 410) {
          await adminRequest('push_subscriptions?endpoint=eq.' + encodeURIComponent(row.endpoint), {
            method: 'DELETE'
          }).catch(() => {});
        } else {
          console.error('Push delivery failed:', statusCode, error?.message || 'unknown error');
        }
      }
    }));
    return res.status(200).json({ sent, failed });
  } catch (error) {
    console.error('Push send error:', error);
    return res.status(502).json({ error: 'Не удалось отправить push-уведомления.' });
  }
}
