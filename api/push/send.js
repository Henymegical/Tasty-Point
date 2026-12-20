import { sendNotification, setVapidDetails } from 'web-push';
import { adminRequest, authenticateRequest, readJsonBody } from '../../lib/serverPush.js';

const asRows = async response => {
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error('Supabase request failed (' + response.status + '): ' + detail.slice(0, 250));
  }
  return response.json();
};


async function getGroupContext(collectionId, senderId) {
  const [memberRows, groupRows] = await Promise.all([
    asRows(await adminRequest(
      'members?select=display_name&collection_id=eq.' + encodeURIComponent(collectionId) +
      '&user_id=eq.' + encodeURIComponent(senderId) + '&limit=1'
    )),
    asRows(await adminRequest(
      'collections?select=name&id=eq.' + encodeURIComponent(collectionId) + '&limit=1'
    ))
  ]);
  return {
    senderName: String(memberRows[0]?.display_name || 'Участник').trim().slice(0, 40),
    groupName: String(groupRows[0]?.name || 'Группа').trim().slice(0, 48)
  };
}

async function getSenderName(senderId) {
  const rows = await asRows(await adminRequest(
    'members?select=display_name&user_id=eq.' + encodeURIComponent(senderId) + '&limit=1'
  ));
  return String(rows[0]?.display_name || 'Участник').trim().slice(0, 40);
}


function cleanText(value, maxLength = 100) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

async function getGroupMessagesPreview(collectionId) {
  return asRows(await adminRequest(
    'group_messages?select=sender_id,body,created_at&collection_id=eq.' +
    encodeURIComponent(collectionId) + '&order=created_at.desc&limit=4'
  ));
}

async function getDirectMessagesPreview(senderId, recipientId) {
  const filter = `and(sender_id.eq.${senderId},recipient_id.eq.${recipientId}),and(sender_id.eq.${recipientId},recipient_id.eq.${senderId})`;
  return asRows(await adminRequest(
    'direct_messages?select=sender_id,body,created_at&or=(' + encodeURIComponent(filter) +
    ')&order=created_at.desc&limit=4'
  ));
}

function messageDigest(messages, nameByUser, ownId) {
  return messages.slice().reverse().map(message => {
    const name = message.sender_id === ownId ? 'Ты' : (nameByUser.get(message.sender_id) || 'Участник');
    const body = cleanText(message.body, 86);
    return body ? `${name}: ${body}` : '';
  }).filter(Boolean).join('\n').slice(0, 360) || 'Открой МЗС, чтобы посмотреть переписку.';
}

function formatDate(value) {
  if (!value) return '';
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : cleanText(value, 16);
}

function formatActivity(event, actorName, groupName) {
  const details = event.details || {};
  const placeName = cleanText(event.place_name || 'Мак', 75);
  const title = `${actorName} · ${groupName}`.slice(0, 120);
  const ratingLabels = [
    ['room', 'Интерьер'],
    ['location', 'Расположение'],
    ['food', 'Еда'],
    ['vibe', 'Атмосфера']
  ];
  const score = rating => ratingLabels
    .filter(([key]) => Number(rating?.[key]) > 0)
    .map(([key, label]) => `${label.toLowerCase()} ${Number(rating[key])}/5`)
    .join(', ');
  let action = '';

  if (event.event_type === 'place_added') {
    action = 'Добавил в коллекцию';
    if (details.visited) action += ' и отметил посещение';
    if (details.rated) action += ' с оценкой';
  } else if (event.event_type === 'place_removed') {
    action = details.personal ? 'Убрал из своей коллекции' : 'Удалил из коллекции';
  } else if (event.event_type === 'place_updated') {
    const changes = [];
    if (details.name_changed) {
      changes.push(`название: «${cleanText(details.old_name, 48)}» → «${cleanText(details.new_name, 48)}»`);
    }
    if (details.location_changed) {
      changes.push(`адрес: «${cleanText(details.old_location, 65) || 'не указан'}» → «${cleanText(details.new_location, 65) || 'не указан'}»`);
    }
    action = changes.length ? changes.join(' · ') : 'изменил данные';
  } else if (event.event_type === 'impression_saved') {
    const parts = [];
    if (details.rating_changed) {
      if (details.rating_cleared) {
        parts.push('оценка удалена');
      } else if (details.rating_before && details.rating_after) {
        const diffs = ratingLabels
          .filter(([key]) => Number(details.rating_before?.[key]) !== Number(details.rating_after?.[key]))
          .map(([key, label]) => `${label.toLowerCase()} ${Number(details.rating_before[key]) || '—'} → ${Number(details.rating_after[key]) || '—'}`);
        parts.push(diffs.length ? `оценка: ${diffs.join(', ')}` : 'оценка обновлена');
      } else if (details.rating_after) {
        parts.push(`оценки: ${score(details.rating_after)}`);
      }
    }
    if (details.note_changed) {
      parts.push(details.note
        ? `комментарий: «${cleanText(details.note, 190)}»`
        : 'комментарий удалён');
    }
    if (details.visited_on && details.visited_on !== details.visited_on_before) {
      parts.push(details.visited_on_before
        ? `дата: ${formatDate(details.visited_on_before)} → ${formatDate(details.visited_on)}`
        : `посещение: ${formatDate(details.visited_on)}`);
    }
    action = parts.join(' · ') || (details.rated ? `оценил мак: ${score(details.rating_after || {})}` : 'обновил впечатления');
  }

  return {
    title,
    body: `«${placeName}» — ${action || 'обновил запись'}`.slice(0, 360)
  };
}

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
    const notificationVariants = [];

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
        'members?select=user_id,display_name&collection_id=eq.' + encodeURIComponent(message.collection_id) +
        '&user_id=neq.' + encodeURIComponent(senderId)
      ));
      recipientIds = memberRows.map(member => member.user_id).filter(Boolean);
      const context = await getGroupContext(message.collection_id, senderId);
      const roster = await asRows(await adminRequest(
        'members?select=user_id,display_name&collection_id=eq.' + encodeURIComponent(message.collection_id)
      ));
      const nameByUser = new Map(roster.map(member => [member.user_id, cleanText(member.display_name || 'Участник', 40)]));
      nameByUser.set(senderId, context.senderName);
      const recentMessages = await getGroupMessagesPreview(message.collection_id);
      title = context.groupName.slice(0, 120);
      notificationBody = messageDigest(recentMessages, nameByUser, '');
      eventTag = 'mzs-chat-group-' + message.collection_id;
      body.url = '/?mzsChat=' + encodeURIComponent(message.collection_id);
      body.conversationId = 'group:' + message.collection_id;
      body.conversationName = context.groupName;
      notificationVariants.push({ recipientIds, title, body: notificationBody, tag: eventTag, url: body.url, conversationId: body.conversationId });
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
      const senderName = await getSenderName(senderId);
      const [recentMessages, roster] = await Promise.all([
        getDirectMessagesPreview(senderId, message.recipient_id),
        asRows(await adminRequest(
          'members?select=user_id,display_name&user_id=in.(' +
          [senderId, message.recipient_id].join(',') + ')'
        ))
      ]);
      const nameByUser = new Map(roster.map(member => [member.user_id, cleanText(member.display_name || 'Участник', 40)]));
      nameByUser.set(senderId, senderName);
      title = `Диалог · ${senderName}`.slice(0, 120);
      notificationBody = messageDigest(recentMessages, nameByUser, message.recipient_id);
      eventTag = 'mzs-chat-direct-' + [senderId, message.recipient_id].sort().join('-');
      body.url = '/?mzsDirect=' + encodeURIComponent(senderId);
      body.conversationId = 'direct:' + [senderId, message.recipient_id].sort().join(':');
      body.conversationName = senderName;
      notificationVariants.push({ recipientIds, title, body: notificationBody, tag: eventTag, url: body.url, conversationId: body.conversationId });
    } else if (kind === 'activity') {
      const activityIds = [...new Set((Array.isArray(body.activityIds) ? body.activityIds : []).filter(id =>
        typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)
      ))].slice(0, 20);
      if (!activityIds.length) return res.status(400).json({ error: 'Не указаны события истории.' });
      const events = await asRows(await adminRequest(
        'collection_activity?select=id,actor_id,collection_id,event_type,place_name,details,created_at&id=in.(' +
        activityIds.map(encodeURIComponent).join(',') + ')&order=created_at.desc'
      ));
      if (!events.length || events.some(event => event.actor_id !== senderId)) {
        return res.status(403).json({ error: 'Нет доступа к этим событиям истории.' });
      }

      const byGroup = new Map();
      events.forEach(event => {
        if (!byGroup.has(event.collection_id)) byGroup.set(event.collection_id, []);
        byGroup.get(event.collection_id).push(event);
      });

      for (const [groupId, groupEvents] of byGroup) {
        const context = await getGroupContext(groupId, senderId);
        const members = await asRows(await adminRequest(
          'members?select=user_id&collection_id=eq.' + encodeURIComponent(groupId) +
          '&user_id=neq.' + encodeURIComponent(senderId)
        ));
        const recipients = members.map(member => member.user_id).filter(Boolean);
        if (!recipients.length) continue;
        recipientIds.push(...recipients);

        const event = groupEvents[0];
        const formatted = formatActivity(event, context.senderName, context.groupName);
        title = formatted.title;
        notificationBody = formatted.body;
        eventTag = 'mzs-activity-' + event.id;
        body.url = '/?mzsActivity=' + encodeURIComponent(groupId);
        body.conversationId = 'activity:' + groupId;
        body.conversationName = context.groupName;
        notificationVariants.push({
          recipientIds: recipients,
          title: formatted.title,
          body: formatted.body,
          tag: 'mzs-activity-' + event.id,
          url: '/?mzsActivity=' + encodeURIComponent(groupId),
          conversationId: 'activity:' + groupId
        });
      }
    } else {
      return res.status(400).json({ error: 'Неизвестный тип уведомления.' });
    }

    recipientIds = [...new Set(recipientIds.filter(id => id !== senderId))];
    if (!notificationVariants.length && recipientIds.length) {
      notificationVariants.push({
        recipientIds,
        title,
        body: notificationBody,
        tag: eventTag,
        url: body.url || '/',
        conversationId: body.conversationId || ''
      });
    }
    if (!notificationVariants.length) return res.status(200).json({ sent: 0, failed: 0 });

    const eligibleIds = [...new Set(notificationVariants.flatMap(variant => variant.recipientIds))];
    if (!eligibleIds.length) return res.status(200).json({ sent: 0, failed: 0 });
    const preferenceColumn = kind === 'activity' ? 'activity_enabled' : 'messages_enabled';
    const subscriptions = await asRows(await adminRequest(
      'push_subscriptions?select=id,user_id,endpoint,subscription&' + preferenceColumn + '=eq.true&user_id=in.(' +
      eligibleIds.join(',') + ')'
    ));
    if (!subscriptions.length) return res.status(200).json({ sent: 0, failed: 0 });

    const now = Date.now();
    const activeWindowMs = 75000;
    const sendableSubscriptions = subscriptions.filter(row => {
      const presence = row.subscription?._mzs_presence;
      const lastActive = Date.parse(presence?.updatedAt || '');
      return !(presence?.active === true && Number.isFinite(lastActive) && now - lastActive < activeWindowMs);
    });
    const skippedActive = subscriptions.length - sendableSubscriptions.length;
    if (!sendableSubscriptions.length) {
      return res.status(200).json({ sent: 0, failed: 0, skippedActive });
    }

    setVapidDetails(
      process.env.VAPID_SUBJECT || 'https://tasty-point-stroch-corp.vercel.app',
      vapidPublicKey,
      vapidPrivateKey
    );
    let sent = 0;
    let failed = 0;
    const deliveries = sendableSubscriptions.flatMap(row =>
      notificationVariants.filter(variant => variant.recipientIds.includes(row.user_id))
        .map(variant => ({ row, variant }))
    );
    await Promise.all(deliveries.map(async ({ row, variant }) => {
      try {
        const { _mzs_presence, ...webPushSubscription } = row.subscription || {};
        const payload = JSON.stringify({
          title: variant.title,
          body: variant.body,
          url: variant.url || '/',
          tag: variant.tag,
          conversationId: variant.conversationId || '',
          timestamp: Date.now()
        });
        await sendNotification(webPushSubscription, payload, { TTL: 120, urgency: 'high' });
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
    return res.status(200).json({ sent, failed, skippedActive });
  } catch (error) {
    console.error('Push send error:', error);
    return res.status(502).json({ error: 'Не удалось отправить push-уведомления.' });
  }
}
