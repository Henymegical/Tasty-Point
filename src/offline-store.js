import { findOrCreateCatalogPlace } from './catalog-places.js';

const DB_NAME = 'mzs-offline-v1';
const DB_VERSION = 1;
const SNAPSHOTS = 'mapSnapshots';
const OUTBOX = 'outbox';

let databasePromise;

function openDatabase() {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('Локальное хранилище недоступно в этом браузере.'));
  }
  if (databasePromise) return databasePromise;

  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(SNAPSHOTS)) {
        const snapshots = database.createObjectStore(SNAPSHOTS, { keyPath: 'key' });
        snapshots.createIndex('byUser', 'userId', { unique: false });
      }
      if (!database.objectStoreNames.contains(OUTBOX)) {
        const outbox = database.createObjectStore(OUTBOX, { keyPath: 'id' });
        outbox.createIndex('byUser', 'userId', { unique: false });
        outbox.createIndex('byCreatedAt', 'createdAt', { unique: false });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        databasePromise = null;
      };
      resolve(database);
    };
    request.onerror = () => {
      databasePromise = null;
      reject(request.error || new Error('Не удалось открыть локальное хранилище.'));
    };
    request.onblocked = () => {
      databasePromise = null;
      reject(new Error('Локальное хранилище занято другой вкладкой. Закрой старую вкладку МЗС и попробуй снова.'));
    };
  });
  return databasePromise;
}

function requestValue(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Ошибка локального хранилища.'));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error || new Error('Транзакция локального хранилища отменена.'));
    transaction.onerror = () => reject(transaction.error || new Error('Ошибка локальной транзакции.'));
  });
}

async function withStore(storeName, mode, action) {
  const database = await openDatabase();
  const transaction = database.transaction(storeName, mode);
  const store = transaction.objectStore(storeName);
  const done = transactionDone(transaction);
  try {
    const result = await action(store, transaction);
    await done;
    return result;
  } catch (error) {
    try { transaction.abort(); } catch {}
    await done.catch(() => {});
    throw error;
  }
}

function snapshotKey(userId, collectionId) {
  return String(userId) + ':' + String(collectionId);
}

export async function saveMapSnapshot(userId, collectionId, data) {
  if (!userId || !collectionId || !data) return false;
  const record = {
    key: snapshotKey(userId, collectionId),
    userId: String(userId),
    collectionId: String(collectionId),
    savedAt: Date.now(),
    data
  };
  await withStore(SNAPSHOTS, 'readwrite', store => requestValue(store.put(record)));
  return true;
}

export async function readMapSnapshot(userId, collectionId = null) {
  if (!userId) return null;
  return withStore(SNAPSHOTS, 'readonly', async store => {
      if (collectionId) {
      return (await requestValue(store.get(snapshotKey(userId, collectionId)))) || null;
    }
    const records = await requestValue(store.index('byUser').getAll(String(userId)));
    return (records || []).sort((a, b) => Number(b.savedAt) - Number(a.savedAt))[0] || null;
  });
}

export async function enqueueMapChange({ userId, collectionId, type, payload }) {
  if (!userId || !collectionId || !type || !payload) {
    throw new Error('Не удалось подготовить локальное изменение для синхронизации.');
  }
  let record;
  await withStore(OUTBOX, 'readwrite', async store => {
    // A readwrite transaction serializes queue writers (including other tabs).
    // Make timestamps strictly increasing so same-millisecond actions cannot
    // be replayed in a random primary-key order.
    const existing = await requestValue(store.index('byUser').getAll(String(userId)));
    const latestCreatedAt = (existing || []).reduce(
      (latest, item) => Math.max(latest, Number(item.createdAt) || 0), 0
    );
    record = {
      id: crypto.randomUUID(),
      userId: String(userId),
      collectionId: String(collectionId),
      type,
      payload,
      createdAt: Math.max(Date.now(), latestCreatedAt + 1),
      attempts: 0,
      lastError: ''
    };
    await requestValue(store.add(record));
  });
  return record;
}

export async function getPendingMapChanges(userId) {
  if (!userId) return [];
  return withStore(OUTBOX, 'readonly', async store => {
    const records = await requestValue(store.index('byUser').getAll(String(userId)));
    return (records || []).sort((a, b) => Number(a.createdAt) - Number(b.createdAt));
  });
}

export async function getPendingMapChangeCount(userId) {
  return (await getPendingMapChanges(userId)).length;
}

async function runDelete(client, table, filters) {
  let query = client.from(table).delete();
  for (const [column, value] of Object.entries(filters || {})) {
    query = query.eq(column, value);
  }
  const { error } = await query;
  if (error) throw error;
}

function isMissingOptionalTable(error) {
  return /PGRST205|42P01|schema cache|does not exist|could not find the table/i.test(error?.message || '');
}

async function runDeleteIfTableExists(client, table, filters) {
  try {
    await runDelete(client, table, filters);
  } catch (error) {
    if (!isMissingOptionalTable(error)) throw error;
  }
}

async function recordPlaceVisitDay(client, operationId, restaurantId, visitedOn, countDelta) {
  const delta = Math.max(0, Math.min(999, Math.floor(Number(countDelta) || 0)));
  if (!delta) return;
  const { error } = await client.rpc('mzs_record_place_visit_day', {
    p_operation_id: operationId,
    p_restaurant_id: restaurantId,
    p_visited_on: visitedOn,
    p_visit_count_delta: delta
  });
  if (error) throw error;
}

async function removePlaceVisitDays(client, operationId, restaurantId, countDelta) {
  const delta = Math.max(0, Math.min(999, Math.floor(Number(countDelta) || 0)));
  if (!delta) return;
  const { error } = await client.rpc('mzs_remove_place_visit_days', {
    p_operation_id: operationId,
    p_restaurant_id: restaurantId,
    p_count_delta: delta
  });
  if (error) throw error;
}

async function movePlaceVisitDay(client, operationId, restaurantId, fromDate, toDate) {
  if (!fromDate || !toDate || fromDate === toDate) return;
  const { error } = await client.rpc('mzs_move_place_visit_day', {
    p_operation_id: operationId,
    p_restaurant_id: restaurantId,
    p_from_date: fromDate,
    p_to_date: toDate
  });
  if (error) throw error;
}

function locationFromPlace(place) {
  return [place?.address, place?.city, place?.region].filter(value => String(value || '').trim()).join(', ');
}

async function recordQueuedActivities(client, item, restaurantId, events) {
  if (!Array.isArray(events) || !events.length) return;
  const payload = item.payload || {};
  const groupIds = [...new Set((payload.groupIds || [item.collectionId]).filter(Boolean))];
  if (!groupIds.length) return;

  let placeName = payload.placeName || payload.customName || payload.restaurant?.name || 'Мак';
  let locationSnapshot = payload.locationSnapshot || locationFromPlace(payload.restaurant);
  if ((!placeName || placeName === 'Мак') || !locationSnapshot) {
    const { data: place, error: placeError } = await client.from('restaurant_catalog')
      .select('name,address,city,region').eq('id', restaurantId).maybeSingle();
    if (placeError) throw placeError;
    placeName = payload.placeName || payload.customName || place?.name || placeName;
    locationSnapshot = payload.locationSnapshot || locationFromPlace(place) || locationSnapshot;
  }

  const rows = groupIds.flatMap(collectionId => events.map(event => ({
    operation_id: item.id,
    collection_id: collectionId,
    actor_id: item.userId,
    event_type: event.eventType,
    restaurant_id: restaurantId,
    place_name: placeName || 'Мак',
    location_snapshot: locationSnapshot || '',
    details: event.details || {}
  })));
  const { data, error } = await client.from('collection_activity')
    .upsert(rows, { onConflict: 'operation_id,collection_id,event_type', ignoreDuplicates: true })
    .select('id');
  if (error) throw error;

  const activityIds = (data || []).map(row => row.id).filter(Boolean);
  if (activityIds.length) {
    try {
      const { data: sessionData } = await client.auth.getSession();
      const accessToken = sessionData?.session?.access_token;
      if (accessToken) {
        await fetch('/api/push/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
          body: JSON.stringify({ kind: 'activity', activityIds })
        });
      }
    } catch {
      // The activity rows are already stored; push delivery is best-effort.
    }
  }
}

async function upsertFirstVisit(client, visit, { allowDateChange = false } = {}) {
  const { data: existing, error: lookupError } = await client.from('place_visits')
    .select('visited_on')
    .eq('restaurant_id', visit.restaurant_id)
    .eq('user_id', visit.user_id)
    .maybeSingle();
  if (lookupError) throw lookupError;

  const firstVisitedOn = allowDateChange ? visit.visited_on : existing?.visited_on || visit.visited_on;
  const { error } = await client.from('place_visits').upsert({
    ...visit,
    visited_on: firstVisitedOn
  }, { onConflict: 'restaurant_id,user_id' });
  if (error) throw error;
  return firstVisitedOn;
}

async function resolveQueuedRestaurantId(client, payload) {
  if (payload.restaurantSource && payload.restaurantSourceId) {
    const { data, error } = await client.from('restaurant_catalog').select('id')
      .eq('source', payload.restaurantSource).eq('source_id', payload.restaurantSourceId).maybeSingle();
    if (error) throw error;
    if (data?.id) return data.id;
  }
  return payload.restaurantId;
}

async function runQueuedChange(client, item) {
  const payload = item.payload || {};
  const userId = item.userId;

  if (item.type === 'place-add') {
    const place = await findOrCreateCatalogPlace(client, payload.restaurant);
    const restaurantId = place.id;

    await runDelete(client, 'place_exclusions', {
      user_id: userId,
      restaurant_id: restaurantId
    });

    const links = (payload.groupIds || [item.collectionId]).map(collectionId => ({
      collection_id: collectionId,
      restaurant_id: restaurantId,
      added_by: userId,
      custom_name: collectionId === item.collectionId ? (payload.customName || 'Мак') : 'Мак'
    }));
    const { error: linkError } = await client.from('collection_places')
      .upsert(links, { onConflict: 'collection_id,restaurant_id', ignoreDuplicates: true });
    if (linkError) throw linkError;

    const saves = (payload.groupIds || [item.collectionId]).map(collectionId => ({
      collection_id: collectionId,
      restaurant_id: restaurantId,
      user_id: userId
    }));
    const { error: saveError } = await client.from('collection_place_saves')
      .upsert(saves, { onConflict: 'collection_id,restaurant_id,user_id', ignoreDuplicates: true });
    if (saveError) throw saveError;

    if (payload.markVisited) {
      await upsertFirstVisit(client, {
        restaurant_id: restaurantId,
        user_id: userId,
        visited_on: payload.visitedOn,
        visit_count: payload.visitCount,
        note: payload.note || ''
      });
      await recordPlaceVisitDay(client, item.id, restaurantId,
        payload.visitedOn, payload.visitCount || 1);
    }
    if (payload.markVisited && payload.scores) {
      const { error: ratingError } = await client.from('place_ratings').upsert({
        restaurant_id: restaurantId,
        user_id: userId,
        ...payload.scores,
        updated_at: payload.updatedAt || new Date().toISOString()
      }, { onConflict: 'restaurant_id,user_id' });
      if (ratingError) throw ratingError;
    }
    if (payload.photoBlob) {
      if (payload.photoBlob.type !== 'image/webp' || payload.photoBlob.size > 12288) {
        throw new Error('Локальное фото не прошло проверку формата или размера.');
      }
      const storagePath = restaurantId + '/' + userId + '.webp';
      const imageRow = {
        restaurant_id: restaurantId, user_id: userId,
        storage_path: storagePath, byte_size: payload.photoBlob.size,
        updated_at: payload.updatedAt || new Date().toISOString()
      };
      const { error: imageRowError } = await client.from('place_card_images')
        .upsert(imageRow, { onConflict: 'restaurant_id,user_id' });
      if (imageRowError) throw imageRowError;
      const { error: photoUploadError } = await client.storage.from('place-card-images').upload(storagePath, payload.photoBlob, {
        contentType: 'image/webp', cacheControl: '31536000', upsert: true
      });
      if (photoUploadError) throw photoUploadError;
    }
    const addEvents = [{
      eventType: 'place_added',
      details: payload.addActivityDetails || {
        visited: Boolean(payload.markVisited),
        suggested: !payload.markVisited,
        rated: Boolean(payload.markVisited && payload.scores),
        visited_on: payload.markVisited ? payload.visitedOn : null,
        visit_count: payload.markVisited ? Number(payload.visitCount || 1) : 0
      }
    }];
    if (payload.markVisited && (payload.note || payload.scores)) {
      addEvents.push({ eventType: 'impression_saved', details: payload.impressionActivityDetails || {} });
    }
    await recordQueuedActivities(client, item, restaurantId, addEvents);
    return;
  }

  if (item.type === 'impression-remove') {
    const restaurantId = await resolveQueuedRestaurantId(client, payload);
    const filters = { restaurant_id: restaurantId, user_id: userId };

    // Keep the personal collection save intact. Removing a visit must not
    // remove the shared place or another member's data.
    const imageResult = await client.from('place_card_images')
      .select('storage_path').eq('restaurant_id', restaurantId).eq('user_id', userId).maybeSingle();
    if (imageResult.error && !isMissingOptionalTable(imageResult.error)) {
      throw imageResult.error;
    }
    if (!imageResult.error && imageResult.data?.storage_path) {
      const { error: storageError } = await client.storage.from('place-card-images').remove([imageResult.data.storage_path]);
      if (storageError) throw storageError;
    }
    await runDeleteIfTableExists(client, 'place_card_images', filters);
    await runDeleteIfTableExists(client, 'place_ratings', filters);
    await runDeleteIfTableExists(client, 'place_visit_days', filters);
    await runDelete(client, 'place_visits', filters);
    await recordQueuedActivities(client, item, restaurantId, [{
      eventType: 'impression_saved',
      details: payload.activityDetails || {
        visited: false, visit_removed: true, rating_cleared: true,
        photo_cleared: true, note: '', visit_count: 0
      }
    }]);
    return;
  }

  if (item.type === 'impression-save') {
    const restaurantId = await resolveQueuedRestaurantId(client, payload);
    await upsertFirstVisit(client, {
      restaurant_id: restaurantId,
      user_id: userId,
      visited_on: payload.visitedOn,
      visit_count: payload.visitCount,
      note: payload.note || ''
    }, { allowDateChange: Boolean(payload.firstVisitDateEdited) });

    if (payload.scores) {
      const { error } = await client.from('place_ratings').upsert({
        restaurant_id: restaurantId,
        user_id: userId,
        ...payload.scores,
        updated_at: payload.updatedAt || new Date().toISOString()
      }, { onConflict: 'restaurant_id,user_id' });
      if (error) throw error;
    } else if (payload.clearRating) {
      await runDelete(client, 'place_ratings', {
        restaurant_id: restaurantId,
        user_id: userId
      });
    }

    const saves = (payload.groupIds || [item.collectionId]).map(collectionId => ({
      collection_id: collectionId,
      restaurant_id: restaurantId,
      user_id: userId
    }));
    const { error: saveError } = await client.from('collection_place_saves')
      .upsert(saves, { onConflict: 'collection_id,restaurant_id,user_id', ignoreDuplicates: true });
    if (saveError) throw saveError;
    if (payload.firstVisitDateEdited && payload.previousFirstVisitDate) {
      await movePlaceVisitDay(client, payload.visitDateMoveOperationId || crypto.randomUUID(),
        restaurantId, payload.previousFirstVisitDate, payload.visitedOn);
    }
    if (Number(payload.visitCountDelta) > 0) {
      await recordPlaceVisitDay(client, payload.visitDayOperationId || item.id, restaurantId,
        payload.visitEventDate || new Date().toISOString().slice(0, 10), payload.visitCountDelta);
    } else if (Number(payload.visitCountDelta) < 0) {
      await removePlaceVisitDays(client, payload.visitDayOperationId || item.id, restaurantId,
        Math.abs(payload.visitCountDelta));
    }
    await recordQueuedActivities(client, item, restaurantId, [{
      eventType: 'impression_saved',
      details: payload.activityDetails || {
        visited_on: payload.visitedOn, visit_count: payload.visitCount
      }
    }]);
    return;
  }

  if (item.type === 'photo-save') {
    const restaurantId = await resolveQueuedRestaurantId(client, payload);
    const blob = payload.photoBlob;
    if (!blob || blob.type !== 'image/webp' || blob.size > 12288) {
      throw new Error('Локальное фото не прошло проверку формата или размера.');
    }
    const storagePath = restaurantId + '/' + userId + '.webp';
    const imageRow = {
      restaurant_id: restaurantId,
      user_id: userId,
      storage_path: storagePath,
      byte_size: blob.size,
      updated_at: payload.updatedAt || new Date().toISOString()
    };
    const { error: metadataError } = await client.from('place_card_images')
      .upsert(imageRow, { onConflict: 'restaurant_id,user_id' });
    if (metadataError) throw metadataError;
    const { error: uploadError } = await client.storage.from('place-card-images').upload(storagePath, blob, {
      contentType: 'image/webp', cacheControl: '31536000', upsert: true
    });
    if (uploadError) throw uploadError;
    return;
  }

  if (item.type === 'photo-delete') {
    const restaurantId = await resolveQueuedRestaurantId(client, payload);
    const imageResult = await client.from('place_card_images')
      .select('storage_path').eq('restaurant_id', restaurantId).eq('user_id', userId).maybeSingle();
    if (imageResult.error && !isMissingOptionalTable(imageResult.error)) {
      throw imageResult.error;
    }
    if (!imageResult.error && imageResult.data?.storage_path) {
      const { error: storageError } = await client.storage.from('place-card-images').remove([imageResult.data.storage_path]);
      if (storageError) throw storageError;
      await runDelete(client, 'place_card_images', { restaurant_id: restaurantId, user_id: userId });
    }
    return;
  }

  if (item.type === 'favorite-toggle') {
    const restaurantId = await resolveQueuedRestaurantId(client, payload);
    if (payload.favorite) {
      const { error } = await client.from('place_favorites').upsert({
        restaurant_id: restaurantId,
        user_id: userId
      }, { onConflict: 'restaurant_id,user_id', ignoreDuplicates: true });
      if (error) throw error;
    } else {
      await runDelete(client, 'place_favorites', {
        restaurant_id: restaurantId,
        user_id: userId
      });
    }

    await recordQueuedActivities(client, item, restaurantId, [{
      eventType: payload.favorite ? 'favorite_added' : 'favorite_removed',
      details: { favorite: Boolean(payload.favorite) }
    }]);
    return;
  }

  if (item.type === 'place-unsave') {
    const restaurantId = await resolveQueuedRestaurantId(client, payload);
    // Delete only the current user's own photo and personal records.
    const imageResult = await client.from('place_card_images')
      .select('storage_path').eq('restaurant_id', restaurantId).eq('user_id', userId).maybeSingle();
    if (imageResult.error && !isMissingOptionalTable(imageResult.error)) {
      throw imageResult.error;
    }
    if (!imageResult.error && imageResult.data?.storage_path) {
      const { error: storageError } = await client.storage.from('place-card-images').remove([imageResult.data.storage_path]);
      if (storageError) throw storageError;
      await runDelete(client, 'place_card_images', { restaurant_id: restaurantId, user_id: userId });
    }
    await runDelete(client, 'place_visits', { restaurant_id: restaurantId, user_id: userId });
    await runDeleteIfTableExists(client, 'place_visit_days', { restaurant_id: restaurantId, user_id: userId });
    await runDelete(client, 'place_ratings', { restaurant_id: restaurantId, user_id: userId });
    await runDeleteIfTableExists(client, 'place_favorites', { restaurant_id: restaurantId, user_id: userId });
    await runDelete(client, 'collection_place_saves', { restaurant_id: restaurantId, user_id: userId });
    await recordQueuedActivities(client, item, restaurantId, [{
      eventType: 'place_removed', details: { personal: true }
    }]);
    return;
  }

  if (item.type === 'place-rename') {
    const restaurantId = await resolveQueuedRestaurantId(client, payload);
    const { error } = await client.from('collection_places')
      .update({ custom_name: payload.customName })
      .eq('collection_id', item.collectionId)
      .eq('restaurant_id', restaurantId);
    if (error) throw error;
    await recordQueuedActivities(client, item, restaurantId, [{
      eventType: 'place_updated',
      details: {
        name_changed: true,
        old_name: payload.oldCustomName || 'Мак',
        new_name: payload.customName || 'Мак',
        location_changed: false
      }
    }]);
    return;
  }

  throw new Error('Неизвестный тип локального изменения: ' + item.type);
}

export async function flushPendingMapChanges(client, userId) {
  if (!client || !userId || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { synced: 0, remaining: await getPendingMapChangeCount(userId), error: null };
  }
  const pending = await getPendingMapChanges(userId);
  let synced = 0;
  let error = null;
  for (const item of pending) {
    try {
      await runQueuedChange(client, item);
      await withStore(OUTBOX, 'readwrite', store => requestValue(store.delete(item.id)));
      synced += 1;
    } catch (syncError) {
      error = syncError;
      await withStore(OUTBOX, 'readwrite', async store => {
        const latest = await requestValue(store.get(item.id));
        if (latest) {
          latest.attempts = (latest.attempts || 0) + 1;
          latest.lastError = String(syncError?.message || syncError || 'Sync failed').slice(0, 500);
          await requestValue(store.put(latest));
        }
      });
      // Keep later changes in order. A dependent item may require this one.
      break;
    }
  }
  return { synced, remaining: await getPendingMapChangeCount(userId), error };
}

export async function clearUserOfflineData(userId) {
  if (!userId) return;
  const snapshots = await withStore(SNAPSHOTS, 'readonly', store => requestValue(store.index('byUser').getAll(String(userId))));
  const pending = await getPendingMapChanges(userId);
  await withStore(SNAPSHOTS, 'readwrite', async store => {
    for (const item of snapshots || []) await requestValue(store.delete(item.key));
  });
  await withStore(OUTBOX, 'readwrite', async store => {
    for (const item of pending || []) await requestValue(store.delete(item.id));
  });
}
