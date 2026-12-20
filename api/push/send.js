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


function messageCountLabel(count) {
  if (count === 1) return 'новое сообщение';
  if (count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 12 || count % 100 > 14)) return 'новых сообщения';
  return 'новых сообщений';
}

function formatUnreadMessages(messages, displayNameFor, tracked = true) {
  const lines = messages.map(message => {
    const author = cleanText(displayNameFor(message.sender_id), 36) || 'Участник';
    let content = cleanText(message.body, 180);
    if (message.message_type === 'place') {
      content = '📍 Мак: ' + cleanText(message.shared_place_name || message.body || 'Мак', 120);
    }
    return author + ': ' + (content || 'Отправил сообщение.');
  });
  const header = tracked
    ? messages.length + ' ' + messageCountLabel(messages.length) + ':'
    : 'Последние ' + messages.length + ' сообщений:';
  let visible = lines.slice(-20);
  let omitted = lines.length - visible.length;
  let result = header + '\n' + (omitted ? 'Ещё ' + omitted + ' более ранних\n' : '') + visible.join('\n');
  while (result.length > 1100 && visible.length > 1) {
    visible.shift();
    omitted += 1;
    result = header + '\n' + 'Ещё ' + omitted + ' более ранних\n' + visible.join('\n');
  }
  return result.slice(0, 1200);
}

async function getUnreadMessages({ table, recipientId, conversationKey, filters, fallbackMessage }) {
  try {
    const stateRows = await asRows(await adminRequest(
      'chat_read_states?select=last_read_at&user_id=eq.' + encodeURIComponent(recipientId) +
      '&conversation_key=eq.' + encodeURIComponent(conversationKey) + '&limit=1'
    ));
    let lastReadAt = stateRows[0]?.last_read_at || null;

    // A brand-new conversation has no read cursor yet. Start at its first incoming
    // message, then persist that baseline so subsequent pushes accumulate unread items.
    if (!lastReadAt) {
      const oldestRows = await asRows(await adminRequest(
        table + '?select=created_at&' + filters + '&order=created_at.asc&limit=1'
      ));
      const oldestAt = oldestRows[0]?.created_at || fallbackMessage?.created_at;
      const oldestTime = Date.parse(oldestAt || '');
      if (!Number.isFinite(oldestTime)) {
        return { tracked: true, messages: fallbackMessage?.deleted_at ? [] : [fallbackMessage].filter(Boolean) };
      }
      lastReadAt = new Date(Math.max(0, oldestTime - 1)).toISOString();
      await adminRequest('chat_read_states', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          user_id: recipientId,
          conversation_key: conversationKey,
          last_read_at: lastReadAt
        })
      }).catch(() => null);
    }

    const rows = await asRows(await adminRequest(
      table + '?select=id,sender_id,recipient_id,collection_id,body,message_type,shared_place_name,created_at,edited_at,deleted_at&' +
      filters + '&created_at=gt.' + encodeURIComponent(lastReadAt) + '&order=created_at.asc&limit=100'
    ));
    return { tracked: true, messages: rows.filter(message => !message.deleted_at) };
  } catch {
    // If the read-state table is unavailable, keep the previous multi-message
    // behaviour for both group chats and direct conversations instead of
    // collapsing the notification to only the triggering message.
    try {
      let previewRows;
      try {
        previewRows = await asRows(await adminRequest(
          table + '?select=id,sender_id,body,message_type,shared_place_name,created_at,edited_at,deleted_at&' +
          filters + '&order=created_at.desc&limit=4'
        ));
      } catch {
        previewRows = await asRows(await adminRequest(
          table + '?select=id,sender_id,body,created_at&' +
          filters + '&order=created_at.desc&limit=4'
        ));
      }
      const messages = previewRows.reverse().filter(row =>
        !row.deleted_at && (row.id !== fallbackMessage?.id || !fallbackMessage?.deleted_at)
      );
      return {
        tracked: false,
        messages: messages.length ? messages : (fallbackMessage?.deleted_at ? [] : [fallbackMessage].filter(Boolean))
      };
    } catch {
      return {
        tracked: false,
        messages: fallbackMessage?.deleted_at ? [] : [fallbackMessage].filter(Boolean)
      };
    }
  }
}

function getMessageVersionAt(messages, fallbackMessage) {
  const values = [...messages, fallbackMessage].filter(Boolean).flatMap(message =>
    [message.created_at, message.edited_at, message.deleted_at]
      .map(value => Date.parse(value || ''))
      .filter(Number.isFinite)
  );
  return values.length ? new Date(Math.max(...values)).toISOString() : new Date().toISOString();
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
      let rows;
      try {
        rows = await asRows(await adminRequest(
          'group_messages?select=id,sender_id,collection_id,body,message_type,shared_place_name,shared_place_location,reply_to_id,edited_at,deleted_at,created_at&id=eq.' + encodeURIComponent(messageId) + '&limit=1'
        ));
      } catch (error) {
        if (body.action && body.action !== 'new') throw error;
        rows = await asRows(await adminRequest(
          'group_messages?select=id,sender_id,collection_id,body,created_at&id=eq.' + encodeURIComponent(messageId) + '&limit=1'
        ));
      }
      const message = rows[0];
      if (!message || message.sender_id !== senderId ||
        (body.collectionId && message.collection_id !== body.collectionId)) {
        return res.status(403).json({ error: 'Нет доступа к этому сообщению.' });
      }
      const memberRows = await asRows(await adminRequest(
        'members?select=user_id,display_name&collection_id=eq.' + encodeURIComponent(message.collection_id)
      ));
      recipientIds = memberRows.map(member => member.user_id).filter(id => id && id !== senderId);
      const context = await getGroupContext(message.collection_id, senderId);
      const nameByUser = new Map(memberRows.map(member => [member.user_id, cleanText(member.display_name || 'Участник', 40)]));
      title = context.groupName.slice(0, 120);
      eventTag = 'mzs-chat-group-' + message.collection_id;
      body.url = '/?mzsChat=' + encodeURIComponent(message.collection_id);
      body.conversationId = 'group:' + message.collection_id;
      body.conversationName = context.groupName;

      for (const recipientId of recipientIds) {
        const unread = await getUnreadMessages({
          table: 'group_messages',
          recipientId,
          conversationKey: 'group:' + message.collection_id,
          filters: 'collection_id=eq.' + encodeURIComponent(message.collection_id) +
            '&sender_id=neq.' + encodeURIComponent(recipientId),
          fallbackMessage: message
        });
        const count = unread.messages.length;
        notificationVariants.push({
          recipientIds: [recipientId],
          title: count
            ? context.groupName + (unread.tracked
              ? ' · ' + count + ' непрочит.'
              : ' · сообщения')
            : context.groupName,
          body: count ? formatUnreadMessages(
            unread.messages,
            userId => nameByUser.get(userId) || 'Участник',
            unread.tracked
          ) : '',
          clear: count === 0,
          latestMessageAt: getMessageVersionAt(unread.messages, message),
          tag: eventTag,
          url: body.url,
          conversationId: body.conversationId
        });
      }
    } else if (kind === 'direct') {
      const messageId = String(body.messageId || '');
      if (!messageId) return res.status(400).json({ error: 'Не указано сообщение.' });
      let rows;
      try {
        rows = await asRows(await adminRequest(
          'direct_messages?select=id,sender_id,recipient_id,body,message_type,shared_place_name,shared_place_location,reply_to_id,edited_at,deleted_at,created_at&id=eq.' + encodeURIComponent(messageId) + '&limit=1'
        ));
      } catch (error) {
        if (body.action && body.action !== 'new') throw error;
        rows = await asRows(await adminRequest(
          'direct_messages?select=id,sender_id,recipient_id,body,created_at&id=eq.' + encodeURIComponent(messageId) + '&limit=1'
        ));
      }
      const message = rows[0];
      if (!message || message.sender_id !== senderId || !message.recipient_id) {
        return res.status(403).json({ error: 'Нет доступа к этому сообщению.' });
      }
      recipientIds = [message.recipient_id];
      const senderName = await getSenderName(senderId);
      const conversationKey = 'direct:' + senderId;
      const unread = await getUnreadMessages({
        table: 'direct_messages',
        recipientId: message.recipient_id,
        conversationKey,
        filters: 'sender_id=eq.' + encodeURIComponent(senderId) +
          '&recipient_id=eq.' + encodeURIComponent(message.recipient_id),
        fallbackMessage: message
      });
      const count = unread.messages.length;
      title = count
        ? 'Диалог · ' + senderName + (unread.tracked ? ' · ' + count + ' непрочит.' : ' · сообщения')
        : 'Диалог · ' + senderName;
      notificationBody = count ? formatUnreadMessages(unread.messages, () => senderName, unread.tracked) : '';
      eventTag = 'mzs-chat-direct-' + [senderId, message.recipient_id].sort().join('-');
      body.url = '/?mzsDirect=' + encodeURIComponent(senderId);
      body.conversationId = 'direct:' + [senderId, message.recipient_id].sort().join(':');
      body.conversationName = senderName;
      notificationVariants.push({
        recipientIds,
        title,
        body: notificationBody,
        clear: count === 0,
        latestMessageAt: getMessageVersionAt(unread.messages, message),
        tag: eventTag,
        url: body.url,
        conversationId: body.conversationId
      });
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
          clear: Boolean(variant.clear),
          latestMessageAt: variant.latestMessageAt || '',
          timestamp: Date.parse(variant.latestMessageAt || '') || Date.now()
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
