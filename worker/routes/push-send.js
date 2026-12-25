import { buildPushPayload } from '@block65/webcrypto-web-push';
import { adminRequest, authenticateRequest, parseJsonBody } from '../lib/supabase.js';
import { formatActivity } from '../lib/activity-format.js';
import { jsonResponse, methodNotAllowed } from '../lib/http.js';

const asRows = async response => {
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error('Supabase request failed (' + response.status + '): ' + detail.slice(0, 250));
  }
  return response.json();
};

function isMissingColumnError(error) {
  return /PGRST204|42703|column .* does not exist|could not find the .* column|schema cache/i.test(error?.message || '');
}


async function getGroupContext(env, collectionId, senderId) {
  const [memberRows, groupRows] = await Promise.all([
    asRows(await adminRequest(env, 
      'members?select=display_name&collection_id=eq.' + encodeURIComponent(collectionId) +
      '&user_id=eq.' + encodeURIComponent(senderId) + '&limit=1'
    )),
    asRows(await adminRequest(env, 
      'collections?select=name&id=eq.' + encodeURIComponent(collectionId) + '&limit=1'
    ))
  ]);
  return {
    senderName: String(memberRows[0]?.display_name || 'Участник').trim().slice(0, 40),
    groupName: String(groupRows[0]?.name || 'Группа').trim().slice(0, 48)
  };
}

async function getSenderName(env, senderId) {
  const rows = await asRows(await adminRequest(env, 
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
  let visible = lines.slice(-40);
  let omitted = lines.length - visible.length;
  let result = header + '\n' + (omitted ? 'Ещё ' + omitted + ' более ранних\n' : '') + visible.join('\n');
  while (result.length > 2700 && visible.length > 1) {
    visible.shift();
    omitted += 1;
    result = header + '\n' + 'Ещё ' + omitted + ' более ранних\n' + visible.join('\n');
  }
  return result.slice(0, 2800);
}

async function getUnreadMessages(env, { table, recipientId, conversationKey, filters, fallbackMessage }) {
  const stateRows = await asRows(await adminRequest(env, 
    'chat_read_states?select=last_read_at&user_id=eq.' + encodeURIComponent(recipientId) +
    '&conversation_key=eq.' + encodeURIComponent(conversationKey) + '&limit=1'
  ));
  let lastReadAt = stateRows[0]?.last_read_at || null;

  // New groups may not have a cursor row yet; initialize it at the first incoming message.
  if (!lastReadAt) {
    const oldestRows = await asRows(await adminRequest(env, 
      table + '?select=created_at&' + filters + '&order=created_at.asc&limit=1'
    ));
    const oldestAt = oldestRows[0]?.created_at || fallbackMessage?.created_at;
    const oldestTime = Date.parse(oldestAt || '');
    if (!Number.isFinite(oldestTime)) {
      return { tracked: true, messages: fallbackMessage?.deleted_at ? [] : [fallbackMessage].filter(Boolean) };
    }
    lastReadAt = new Date(Math.max(0, oldestTime - 1)).toISOString();
    await adminRequest(env, 'chat_read_states?on_conflict=user_id,conversation_key', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({
        user_id: recipientId,
        conversation_key: conversationKey,
        last_read_at: lastReadAt
      })
    });
  }

  // Fetch every message newer than the recipient's read cursor, not a fixed preview.
  const messages = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const projectionVariants = [
      'id,sender_id,body,message_type,shared_place_name,created_at,edited_at,deleted_at',
      'id,sender_id,body,created_at,deleted_at',
      'id,sender_id,body,created_at'
    ];
    let rows = null;
    for (const projection of projectionVariants) {
      try {
        rows = await asRows(await adminRequest(env, 
          table + '?select=' + projection + '&' + filters +
          '&created_at=gt.' + encodeURIComponent(lastReadAt) +
          '&order=created_at.asc&limit=' + pageSize + '&offset=' + offset
        ));
        break;
      } catch (error) {
        if (!isMissingColumnError(error) || projection === projectionVariants[projectionVariants.length - 1]) throw error;
      }
    }
    const currentRows = rows || [];
    messages.push(...currentRows.filter(message => !message.deleted_at));
    if (currentRows.length < pageSize) break;
    if (offset >= 10000) break;
  }
  return { tracked: true, messages };
}

function getMessageVersionAt(messages, fallbackMessage) {
  const values = [...messages, fallbackMessage].filter(Boolean).flatMap(message =>
    [message.created_at, message.edited_at, message.deleted_at]
      .map(value => Date.parse(value || ''))
      .filter(Number.isFinite)
  );
  return values.length ? new Date(Math.max(...values)).toISOString() : new Date().toISOString();
}

export async function handlePushSend(request, env) {
  if (request.method !== 'POST') {
    
    return jsonResponse(405, { error: 'Method not allowed' });
  }
  const vapidPublicKey = env.VAPID_PUBLIC_KEY;
  const vapidPrivateKey = env.VAPID_PRIVATE_KEY;
  if (!vapidPublicKey || !vapidPrivateKey) {
    return jsonResponse(503, { error: 'Web Push ещё не настроен на сервере.' });
  }
  try {
    const senderId = await authenticateRequest(request, env);
    if (!senderId) return jsonResponse(401, { error: 'Нужно войти в аккаунт.' });
    const body = await parseJsonBody(request);
    const kind = body.kind;
    let recipientIds = [];
    let title = '';
    let notificationBody = '';
    let eventTag = '';
    const notificationVariants = [];

    if (kind === 'group') {
      const messageId = String(body.messageId || '');
      if (!messageId) return jsonResponse(400, { error: 'Не указано сообщение.' });
      let rows;
      try {
        rows = await asRows(await adminRequest(env, 
          'group_messages?select=id,sender_id,collection_id,body,message_type,shared_place_name,shared_place_location,reply_to_id,edited_at,deleted_at,created_at&id=eq.' + encodeURIComponent(messageId) + '&limit=1'
        ));
      } catch (error) {
        if (body.action && body.action !== 'new') throw error;
        rows = await asRows(await adminRequest(env, 
          'group_messages?select=id,sender_id,collection_id,body,created_at&id=eq.' + encodeURIComponent(messageId) + '&limit=1'
        ));
      }
      const message = rows[0];
      if (!message || message.sender_id !== senderId ||
        (body.collectionId && message.collection_id !== body.collectionId)) {
        return jsonResponse(403, { error: 'Нет доступа к этому сообщению.' });
      }
      const memberRows = await asRows(await adminRequest(env, 
        'members?select=user_id,display_name&collection_id=eq.' + encodeURIComponent(message.collection_id)
      ));
      recipientIds = memberRows.map(member => member.user_id).filter(id => id && id !== senderId);
      const context = await getGroupContext(env, message.collection_id, senderId);
      const nameByUser = new Map(memberRows.map(member => [member.user_id, cleanText(member.display_name || 'Участник', 40)]));
      title = context.groupName.slice(0, 120);
      eventTag = 'mzs-chat-group-' + message.collection_id;
      body.url = '/?mzsChat=' + encodeURIComponent(message.collection_id);
      body.conversationId = 'group:' + message.collection_id;
      body.conversationName = context.groupName;

      for (const recipientId of recipientIds) {
        const unread = await getUnreadMessages(env, {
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
      if (!messageId) return jsonResponse(400, { error: 'Не указано сообщение.' });
      let rows;
      try {
        rows = await asRows(await adminRequest(env, 
          'direct_messages?select=id,sender_id,recipient_id,body,message_type,shared_place_name,shared_place_location,reply_to_id,edited_at,deleted_at,created_at&id=eq.' + encodeURIComponent(messageId) + '&limit=1'
        ));
      } catch (error) {
        if (body.action && body.action !== 'new') throw error;
        rows = await asRows(await adminRequest(env, 
          'direct_messages?select=id,sender_id,recipient_id,body,created_at&id=eq.' + encodeURIComponent(messageId) + '&limit=1'
        ));
      }
      const message = rows[0];
      if (!message || message.sender_id !== senderId || !message.recipient_id) {
        return jsonResponse(403, { error: 'Нет доступа к этому сообщению.' });
      }
      recipientIds = [message.recipient_id];
      const senderName = await getSenderName(env, senderId);
      const conversationKey = 'direct:' + senderId;
      const unread = await getUnreadMessages(env, {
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
      if (!activityIds.length) return jsonResponse(400, { error: 'Не указаны события истории.' });
      const events = await asRows(await adminRequest(env, 
        'collection_activity?select=id,actor_id,collection_id,event_type,place_name,location_snapshot,details,created_at&id=in.(' +
        activityIds.map(encodeURIComponent).join(',') + ')&order=created_at.desc'
      ));
      if (!events.length || events.some(event => event.actor_id !== senderId)) {
        return jsonResponse(403, { error: 'Нет доступа к этим событиям истории.' });
      }

      const byGroup = new Map();
      events.forEach(event => {
        if (!byGroup.has(event.collection_id)) byGroup.set(event.collection_id, []);
        byGroup.get(event.collection_id).push(event);
      });

      for (const [groupId, groupEvents] of byGroup) {
        const context = await getGroupContext(env, groupId, senderId);
        const members = await asRows(await adminRequest(env, 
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
      return jsonResponse(400, { error: 'Неизвестный тип уведомления.' });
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
    if (!notificationVariants.length) return jsonResponse(200, { sent: 0, failed: 0, reason: "no_notification_recipients" });

    const eligibleIds = [...new Set(notificationVariants.flatMap(variant => variant.recipientIds))];
    if (!eligibleIds.length) return jsonResponse(200, { sent: 0, failed: 0, reason: "no_eligible_users" });
    const preferenceColumn = kind === 'activity' ? 'activity_enabled' : 'messages_enabled';
    const subscriptionsUrl = 'push_subscriptions?select=id,user_id,endpoint,subscription&user_id=in.(' +
      eligibleIds.join(',') + ')';
    const preferenceResponse = await adminRequest(env, 
      'push_subscriptions?select=id,user_id,endpoint,subscription&' + preferenceColumn + '=eq.true&user_id=in.(' +
      eligibleIds.join(',') + ')'
    );
    let subscriptions;
    if (preferenceResponse.ok) {
      subscriptions = await preferenceResponse.json();
    } else {
      const detail = await preferenceResponse.text().catch(() => '');
      const preferenceError = new Error('Supabase request failed (' + preferenceResponse.status + '): ' + detail.slice(0, 250));
      if (!isMissingColumnError(preferenceError)) throw preferenceError;
      // Old v18 installations have no preference columns. Messages default to on;
      // activity remains opt-in and is skipped until that preference exists.
      subscriptions = kind === 'activity' ? [] : await asRows(await adminRequest(env, subscriptionsUrl));
    }
    if (!subscriptions.length) return jsonResponse(200, { sent: 0, failed: 0, reason: "no_saved_subscriptions" });

    const now = Date.now();
    const activeWindowMs = 75000;
    const sendableSubscriptions = subscriptions.filter(row => {
      const presence = row.subscription?._mzs_presence;
      const lastActive = Date.parse(presence?.updatedAt || '');
      return !(presence?.active === true && Number.isFinite(lastActive) && now - lastActive < activeWindowMs);
    });
    const skippedActive = subscriptions.length - sendableSubscriptions.length;
    if (!sendableSubscriptions.length) {
      return jsonResponse(200, { sent: 0, failed: 0, skippedActive, reason: "all_devices_recently_active" });
    }

    const vapid = {
      subject: env.VAPID_SUBJECT || new URL(request.url).origin,
      publicKey: vapidPublicKey,
      privateKey: vapidPrivateKey
    };
    let sent = 0;
    let failed = 0;
    const failureReasons = {};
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
        const pushRequest = await buildPushPayload({
          data: JSON.parse(payload),
          options: { ttl: 120, urgency: 'high' }
        }, webPushSubscription, vapid);
        const pushResponse = await fetch(webPushSubscription.endpoint, pushRequest);
        if (!pushResponse.ok) {
          const pushError = new Error('Push service HTTP ' + pushResponse.status);
          pushError.statusCode = pushResponse.status;
          throw pushError;
        }
        sent += 1;
      } catch (error) {
        failed += 1;
        const statusCode = Number(error?.statusCode || error?.status || 0);
        const reason = statusCode ? "http_" + statusCode
          : String(error?.name || "push_error").replace(/[^a-z0-9_-]/gi, "").slice(0, 48) || "push_error";
        failureReasons[reason] = (failureReasons[reason] || 0) + 1;
        if (statusCode === 404 || statusCode === 410) {
          await adminRequest(env, 'push_subscriptions?endpoint=eq.' + encodeURIComponent(row.endpoint), {
            method: 'DELETE'
          }).catch(() => {});
        } else {
          console.error('Push delivery failed:', statusCode, error?.message || 'unknown error');
        }
      }
    }));
    return jsonResponse(200, { sent, failed, skippedActive, failureReasons });
  } catch (error) {
    console.error('Push send error:', error);
    return jsonResponse(502, { error: 'Не удалось отправить push-уведомления.' });
  }
}
