import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity, ArrowDownRight, ArrowLeft, ArrowRight, BadgeCheck, Bell, CalendarDays, Check,
  CheckCheck, ChevronDown, ChevronRight, CircleHelp, Coffee, Compass, Copy, ExternalLink, Star,
  CloudOff, CloudUpload,
  Filter, Flame, Heart, Info, ImagePlus, Layers3, LogIn, LogOut, Map as MapIcon, MapPin, Menu,
  MessageCircle, MoreHorizontal, PanelLeft, PanelLeftOpen, Plus, Reply, Search, Send, Share2,
  ShieldCheck, SlidersHorizontal, Pencil, RotateCcw, Sparkles, Store, Trash2, TrendingUp, User, UserRound,
  Users, X, LoaderCircle, Maximize2, Minimize2
} from 'lucide-react';
import MapView from './components/MapView.jsx';
import { findOrCreateCatalogPlace } from './catalog-places.js';
import { enqueueMapChange, flushPendingMapChanges, getPendingMapChangeCount, getPendingMapChanges, readMapSnapshot, saveMapSnapshot } from './offline-store.js';
import AdminPanel from './components/AdminPanel.jsx';
import { formatActivity } from '../lib/activity-format.js';
import {
  DEMO_STORAGE_KEY, formatDate, getOsmUrl, isSupabaseConfigured, readDemoState,
  saveDemoState, supabase
} from './lib.js';
import { getWinterGarlandShape } from './winter-garland.js';

const today = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return year + '-' + month + '-' + day;
};
// This only controls visibility of the admin entry; every API still enforces the server-side allowlist.
const ADMIN_PANEL_UI_USER_IDS = new Set(['c0ee6761-5087-463f-a737-f99075a181e1']);
// Public release stays in the 0.1 line; the last digit tracks small maintenance updates.
const APP_DISPLAY_VERSION = '0.1.25';

const WINTER_GARLAND_LIGHTS = [
  { left: '8.5%', tone: 'ice', delay: '-0.6s' },
  { left: '18%', tone: 'pearl', delay: '-2.1s' },
  { left: '28%', tone: 'ice', delay: '-1.2s' },
  { left: '38%', tone: 'pearl', delay: '-3.0s' },
  { left: '49%', tone: 'ice', delay: '-1.8s' },
  { left: '59%', tone: 'pearl', delay: '-0.3s' },
  { left: '69%', tone: 'ice', delay: '-2.7s' },
  { left: '78%', tone: 'pearl', delay: '-1.5s' },
  { left: '86.5%', tone: 'ice', delay: '-3.4s' }
];

function base64UrlToUint8Array(value) {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from(raw, character => character.charCodeAt(0));
}

function hasDifferentApplicationServerKey(subscription, expectedKey) {
  const currentKey = subscription?.options?.applicationServerKey;
  // Some browsers do not expose the key. In that case, keep the existing
  // subscription rather than unexpectedly removing a working one.
  if (!currentKey) return false;
  const currentBytes = new Uint8Array(currentKey);
  return currentBytes.length !== expectedKey.length ||
    currentBytes.some((byte, index) => byte !== expectedKey[index]);
}

async function ensurePushSubscription(registration, publicKey) {
  const applicationServerKey = base64UrlToUint8Array(publicKey);
  const storageKey = 'mzs-push-public-key-v1';
  let knownPublicKey = '';
  try { knownPublicKey = localStorage.getItem(storageKey) || ''; } catch {}
  let subscription = await registration.pushManager.getSubscription();
  const browserKeyIsUnavailable = Boolean(subscription && !subscription.options?.applicationServerKey);
  const storedKeyChanged = Boolean(knownPublicKey && knownPublicKey !== publicKey);
  const browserKeyChanged = Boolean(subscription && hasDifferentApplicationServerKey(subscription, applicationServerKey));

  let previousEndpoint = '';
  if (subscription && (storedKeyChanged || browserKeyChanged || (!knownPublicKey && browserKeyIsUnavailable))) {
    previousEndpoint = subscription.endpoint || '';
    const removed = await subscription.unsubscribe();
    if (!removed && await registration.pushManager.getSubscription()) {
      throw new Error('Не удалось обновить старую push-подписку. Попробуй отключить и снова включить уведомления.');
    }
    subscription = null;
  }

  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey
    });
  }
  try { localStorage.setItem(storageKey, publicKey); } catch {}
  return { subscription, previousEndpoint };
}

function readableError(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Error) return readableError(value.message);
  if (value && typeof value === 'object') {
    for (const key of ['message', 'error_description', 'error', 'details', 'hint']) {
      const candidate = value[key];
      if (candidate && candidate !== value) {
        const message = readableError(candidate);
        if (message) return message;
      }
    }
    try { return JSON.stringify(value).slice(0, 420); } catch { return 'Неизвестная ошибка'; }
  }
  return '';
}

function readNotificationPreferences() {
  const defaults = { messages: true, activity: false };
  try {
    const saved = JSON.parse(localStorage.getItem('mzs-notification-preferences-v1') || '{}');
    return { messages: saved.messages !== false, activity: saved.activity === true };
  } catch { return defaults; }
}

const EMPTY_PLACE = { name: 'Мак', customName: 'Мак', city: '', region: '', address: '', lat: '', lng: '', visitedOn: today(), visitCount: 1, note: '' };

function normalizeLocationPart(value) {
  return String(value || '').trim().toLocaleLowerCase('ru')
    .replace(/^г(?:ород)?\.?\s*/i, '')
    .replace(/[.,\s]+$/g, '');
}

function formatLocationLine(place = {}) {
  const parts = [place.address, place.city, place.region]
    .map(value => String(value || '').trim())
    .filter(Boolean);
  const seen = new Set();
  return parts.filter(part => {
    const key = normalizeLocationPart(part);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join(', ');
}

function parseLocationLine(value) {
  const parts = String(value || '').split(',').map(part => part.trim()).filter(Boolean);
  if (!parts.length) return { address: '', city: '', region: '' };
  if (parts.length === 1) return { address: parts[0].slice(0, 240), city: '', region: '' };

  const regionPattern = /(?:область|край|республика|автономн(?:ая|ый)\s+округ|федеральн(?:ый)?\s+округ|штат|провинция|province|state|region|county|prefecture|canton|land)$/i;
  const housePattern = /^(?:д\.?\s*)?\d+[а-яa-z]?(?:[/-]\d+[а-яa-z]?)?(?:\s*(?:к\.?|корп\.?|стр\.?|лит\.?|офис|кв\.?|пом\.?|building|bldg|suite|unit)\s*\w+)?$/i;
  const last = parts[parts.length - 1];

  if (regionPattern.test(last) && parts.length >= 3) {
    const region = last;
    const city = parts[parts.length - 2];
    const address = parts.slice(0, -2).join(', ');
    const duplicate = normalizeLocationPart(city) === normalizeLocationPart(region);
    return {
      address: address.slice(0, 240),
      city: duplicate ? '' : city.slice(0, 120),
      region: duplicate ? '' : region.slice(0, 120)
    };
  }

  if (parts.length >= 2 && !housePattern.test(last)) {
    const city = last;
    const address = parts.slice(0, -1).join(', ');
    return { address: address.slice(0, 240), city: city.slice(0, 120), region: '' };
  }

  return { address: parts.join(', ').slice(0, 240), city: '', region: '' };
}

function cx(...values) { return values.filter(Boolean).join(' '); }

const MEMBER_COLORS = [
  '#E59A7A', '#73B5A5', '#8EA3E3', '#B48BCB', '#D6AF62', '#69AFC7', '#D786A0', '#9EB96F', '#C18D79', '#8299AA'
];

function getMemberColor(userId) {
  let hash = 2166136261;
  for (const char of String(userId || 'mzs')) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return MEMBER_COLORS[(hash >>> 0) % MEMBER_COLORS.length];
}

function averageHexColors(values = []) {
  const parsed = values.filter(value => /^#[0-9a-f]{6}$/i.test(String(value || '')))
    .map(value => [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16)));
  if (!parsed.length) return null;
  const channels = [0, 1, 2].map(channel =>
    Math.round(parsed.reduce((sum, color) => sum + color[channel], 0) / parsed.length)
  );
  return '#' + channels.map(value => value.toString(16).padStart(2, '0')).join('').toUpperCase();
}

function personColor(member) {
  return member?.color_hex || getMemberColor(member?.user_id);
}

function getGroupColor(id, memberColors = []) {
  return averageHexColors(memberColors) || getMemberColor('group:' + String(id || 'mzs'));
}

const AVATAR_PENDING_KEY = 'mzs-pending-avatar-v1';

async function compressAvatar(file) {
  if (!file || !/^image\/(jpeg|png|webp)$/.test(file.type || '')) {
    throw new Error('Выбери изображение JPG, PNG или WebP.');
  }
  if (file.size > 12 * 1024 * 1024) throw new Error('Исходное фото должно быть меньше 12 МБ.');
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error('Не удалось открыть это изображение.'); }
  const side = Math.min(bitmap.width, bitmap.height);
  const sx = Math.round((bitmap.width - side) / 2);
  const sy = Math.round((bitmap.height - side) / 2);
  const canvas = document.createElement('canvas');
  canvas.width = 640; canvas.height = 640;
  const context = canvas.getContext('2d');
  if (!context) { bitmap.close?.(); throw new Error('Браузер не смог обработать изображение.'); }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, sx, sy, side, side, 0, 0, 640, 640);
  bitmap.close?.();
  let dataUrl = canvas.toDataURL('image/webp', 0.9);
  if (!dataUrl.startsWith('data:image/webp')) dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  if (dataUrl.length > 2650000) throw new Error('Фото получилось слишком тяжёлым. Выбери другое изображение.');
  return dataUrl;
}

const PROFILE_COVER_LIMIT = 4 * 1024 * 1024;

async function compressProfileCover(file) {
  if (!file || !/^image\/(jpeg|png|webp|avif)$/.test(file.type || '')) {
    throw new Error('Выбери изображение JPG, PNG, WebP или AVIF.');
  }
  if (file.size > 24 * 1024 * 1024) throw new Error('Исходное изображение должно быть меньше 24 МБ.');
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error('Не удалось открыть это изображение.'); }
  try {
    const scale = Math.min(1, 1800 / bitmap.width, 1200 / bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Браузер не смог обработать изображение.');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.86, 0.82, 0.78, 0.72]) {
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
      if (!blob || blob.type !== 'image/webp' || blob.size > PROFILE_COVER_LIMIT) continue;
      return await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Не удалось подготовить обложку.'));
        reader.readAsDataURL(blob);
      });
    }
    throw new Error('Не удалось сжать фон профиля до 4 МБ. Попробуй изображение попроще.');
  } finally {
    bitmap.close?.();
  }
}

const PLACE_IMAGE_LIMIT = 12 * 1024;

function readBlobAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error || new Error('Не удалось подготовить локальный просмотр фото.'));
    reader.readAsDataURL(blob);
  });
}
async function applyPendingChangesToSnapshot(snapshot, pendingChanges, userId) {
  const next = {
    ...snapshot,
    restaurants: [...(snapshot.restaurants || [])],
    visits: [...(snapshot.visits || [])],
    visitDays: [...(snapshot.visitDays || [])],
    ratings: [...(snapshot.ratings || [])],
    placeFavorites: [...(snapshot.placeFavorites || [])],
    placeCardImages: [...(snapshot.placeCardImages || [])]
  };
  const currentGroupId = String(next.collection?.id || '');
  const currentUserId = String(userId);

  const findPlace = payload => next.restaurants.find(place =>
    (payload.restaurantId && place.id === payload.restaurantId) ||
    (payload.restaurantSource && payload.restaurantSourceId &&
      place.source === payload.restaurantSource &&
      String(place.source_id) === String(payload.restaurantSourceId))
  );
  const belongsToSnapshot = (item, payload) => {
    const groupIds = payload.groupIds || [item.collectionId];
    return groupIds.some(id => String(id) === currentGroupId) ||
      String(item.collectionId) === currentGroupId;
  };
  const upsertPersonalRow = (rows, row) => [
    row,
    ...rows.filter(item => !(item.restaurant_id === row.restaurant_id && item.user_id === row.user_id))
  ];

  const addVisitDayCount = (rows, restaurantId, date, delta, rowId) => {
    const count = Math.max(0, Math.min(999, Math.floor(Number(delta) || 0)));
    if (!count || !date) return rows;
    const existing = rows.find(item => item.restaurant_id === restaurantId
      && item.user_id === currentUserId && item.visited_on === date);
    if (existing) return rows.map(item => item === existing
      ? { ...item, visit_count: Math.min(999, Number(item.visit_count || 0) + count), legacy_seed: false, offline_pending: true }
      : item);
    return [{
      id: rowId || 'offline-visit-day-' + Date.now(),
      restaurant_id: restaurantId,
      user_id: currentUserId,
      visited_on: date,
      visit_count: count,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      offline_pending: true
    }, ...rows];
  };

  const removeVisitDayCount = (rows, restaurantId, delta) => {
    let remaining = Math.max(0, Math.min(999, Math.floor(Number(delta) || 0)));
    if (!remaining) return rows;
    const next = [...rows];
    const candidates = next
      .filter(item => item.restaurant_id === restaurantId && item.user_id === currentUserId && !item.legacy_seed)
      .sort((a, b) => String(b.visited_on).localeCompare(String(a.visited_on)));
    for (const candidate of candidates) {
      if (remaining <= 0) break;
      const index = next.indexOf(candidate);
      if (index < 0) continue;
      const count = Math.max(1, Number(candidate.visit_count) || 1);
      const take = Math.min(remaining, count);
      if (take >= count) next.splice(index, 1);
      else next[index] = { ...candidate, visit_count: count - take, offline_pending: true };
      remaining -= take;
    }
    return next;
  };

  const moveVisitDay = (rows, restaurantId, fromDate, toDate) => {
    if (!fromDate || !toDate || fromDate === toDate) return rows;
    const next = [...rows];
    const index = next.findIndex(item => item.restaurant_id === restaurantId
      && item.user_id === currentUserId && item.visited_on === fromDate);
    if (index >= 0) {
      const current = next[index];
      if (Number(current.visit_count || 0) <= 1) next.splice(index, 1);
      else next[index] = { ...current, visit_count: Number(current.visit_count) - 1, offline_pending: true };
    }
    return addVisitDayCount(next, restaurantId, toDate, 1, 'offline-date-move-' + Date.now());
  };

  for (const item of pendingChanges || []) {
    if (String(item.userId) !== currentUserId) continue;
    const payload = item.payload || {};
    const userIdForRow = String(item.userId);
    const place = findPlace(payload);

    if (item.type === 'place-add') {
      if (!belongsToSnapshot(item, payload) || !payload.restaurant) continue;
      const restaurant = payload.restaurant;
      const existing = next.restaurants.find(entry =>
        entry.id === payload.localId ||
        (restaurant.source && restaurant.source_id &&
          entry.source === restaurant.source &&
          String(entry.source_id) === String(restaurant.source_id))
      );
      const localId = existing?.id || payload.localId ||
        'offline-' + String(restaurant.source || 'manual') + '-' + String(restaurant.source_id || item.id);
      const localPlace = {
        ...restaurant,
        id: localId,
        custom_name: String(item.collectionId) === currentGroupId
          ? (payload.customName || existing?.custom_name || 'Мак')
          : 'Мак',
        created_at: existing?.created_at || new Date(item.createdAt || Date.now()).toISOString(),
        offline_pending: true
      };
      next.restaurants = [localPlace, ...next.restaurants.filter(entry => entry.id !== localId)];
      if (payload.markVisited) {
        next.visits = upsertPersonalRow(next.visits, {
          id: 'offline-visit-' + item.id,
          restaurant_id: localId,
          user_id: userIdForRow,
          visited_on: payload.visitedOn || today(),
          visit_count: payload.visitCount || 1,
          note: payload.note || '',
          created_at: item.createdAt
        });
      }
      if (payload.markVisited) {
        next.visitDays = addVisitDayCount(next.visitDays, localId,
          payload.visitedOn || today(), payload.visitCount || 1, 'offline-day-' + item.id);
      }
      if (payload.markVisited && payload.scores) {
        next.ratings = upsertPersonalRow(next.ratings, {
          id: 'offline-rating-' + item.id,
          restaurant_id: localId,
          user_id: userIdForRow,
          ...payload.scores,
          updated_at: payload.updatedAt || new Date(item.createdAt || Date.now()).toISOString()
        });
      }
      if (payload.photoBlob) {
        const imageUrl = await readBlobAsDataUrl(payload.photoBlob).catch(() => '');
        if (imageUrl) {
          next.placeCardImages = upsertPersonalRow(next.placeCardImages, {
            restaurant_id: localId,
            user_id: userIdForRow,
            storage_path: null,
            byte_size: payload.photoBlob.size || 0,
            updated_at: payload.updatedAt || item.createdAt,
            image_url: imageUrl,
            offline_pending: true
          });
        }
      }
      continue;
    }

    if (item.type === 'place-rename') {
      if (String(item.collectionId) !== currentGroupId || !place) continue;
      next.restaurants = next.restaurants.map(entry => entry.id === place.id
        ? { ...entry, custom_name: payload.customName || entry.custom_name, offline_pending: true }
        : entry);
      continue;
    }

    if (item.type === 'place-unsave') {
      if (!place) continue;
      next.restaurants = next.restaurants.filter(entry => entry.id !== place.id);
      next.visits = next.visits.filter(entry => !(entry.restaurant_id === place.id && entry.user_id === userIdForRow));
      next.visitDays = next.visitDays.filter(entry => !(entry.restaurant_id === place.id && entry.user_id === userIdForRow));
      next.ratings = next.ratings.filter(entry => !(entry.restaurant_id === place.id && entry.user_id === userIdForRow));
      next.placeFavorites = next.placeFavorites.filter(entry => !(entry.restaurant_id === place.id && entry.user_id === userIdForRow));
      next.placeCardImages = next.placeCardImages.filter(entry => !(entry.restaurant_id === place.id && entry.user_id === userIdForRow));
      continue;
    }

    if (item.type === 'impression-remove') {
      if (!place) continue;
      next.visits = next.visits.filter(entry => !(entry.restaurant_id === place.id && entry.user_id === userIdForRow));
      next.visitDays = next.visitDays.filter(entry => !(entry.restaurant_id === place.id && entry.user_id === userIdForRow));
      next.ratings = next.ratings.filter(entry => !(entry.restaurant_id === place.id && entry.user_id === userIdForRow));
      next.placeCardImages = next.placeCardImages.filter(entry => !(entry.restaurant_id === place.id && entry.user_id === userIdForRow));
      continue;
    }

    if (item.type === 'impression-save') {
      if (!belongsToSnapshot(item, payload) || !place) continue;
      const updatedAt = payload.updatedAt || item.createdAt;
      next.visits = upsertPersonalRow(next.visits, {
        id: 'offline-visit-' + item.id,
        restaurant_id: place.id,
        user_id: userIdForRow,
        visited_on: payload.visitedOn || today(),
        visit_count: payload.visitCount || 1,
        note: payload.note || '',
        created_at: updatedAt
      });
      if (payload.scores) {
        next.ratings = upsertPersonalRow(next.ratings, {
          id: 'offline-rating-' + item.id,
          restaurant_id: place.id,
          user_id: userIdForRow,
          ...payload.scores,
          updated_at: updatedAt
        });
      } else if (payload.clearRating) {
        next.ratings = next.ratings.filter(entry => !(entry.restaurant_id === place.id && entry.user_id === userIdForRow));
      }
      if (payload.firstVisitDateEdited && payload.previousFirstVisitDate) {
        next.visitDays = moveVisitDay(next.visitDays, place.id,
          payload.previousFirstVisitDate, payload.visitedOn);
      }
      if (Number(payload.visitCountDelta) > 0) {
        next.visitDays = addVisitDayCount(next.visitDays, place.id,
          payload.visitEventDate || today(), payload.visitCountDelta, 'offline-day-' + item.id);
      } else if (Number(payload.visitCountDelta) < 0) {
        next.visitDays = removeVisitDayCount(next.visitDays, place.id, Math.abs(payload.visitCountDelta));
      }
      continue;
    }

    if (item.type === 'photo-save') {
      if (!place || !payload.photoBlob) continue;
      const imageUrl = await readBlobAsDataUrl(payload.photoBlob).catch(() => '');
      if (imageUrl) {
        next.placeCardImages = upsertPersonalRow(next.placeCardImages, {
          restaurant_id: place.id,
          user_id: userIdForRow,
          storage_path: place.id + '/' + userIdForRow + '.webp',
          byte_size: payload.photoBlob.size || 0,
          updated_at: payload.updatedAt || item.createdAt,
          image_url: imageUrl,
          offline_pending: true
        });
      }
      continue;
    }

    if (item.type === 'photo-delete') {
      if (place) {
        next.placeCardImages = next.placeCardImages.filter(entry =>
          !(entry.restaurant_id === place.id && entry.user_id === userIdForRow));
      }
      continue;
    }

    if (item.type === 'favorite-toggle') {
      if (!belongsToSnapshot(item, payload) || !place) continue;
      next.placeFavorites = payload.favorite
        ? upsertPersonalRow(next.placeFavorites, {
            restaurant_id: place.id,
            user_id: userIdForRow,
            created_at: item.createdAt
          })
        : next.placeFavorites.filter(entry =>
            !(entry.restaurant_id === place.id && entry.user_id === userIdForRow));
    }
  }

  return next;
}


async function compressPlaceCardImage(file) {
  if (!file || !/^image\/(jpeg|png|webp|avif)$/.test(file.type || '')) {
    throw new Error('Выбери изображение JPG, PNG, WebP или AVIF.');
  }
  if (file.size > 20 * 1024 * 1024) throw new Error('Исходное изображение должно быть меньше 20 МБ.');
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error('Не удалось открыть это изображение. Попробуй другой файл.'); }
  const targets = [
    { width: 160, height: 108, quality: 0.42 },
    { width: 144, height: 96, quality: 0.34 },
    { width: 128, height: 88, quality: 0.28 },
    { width: 112, height: 76, quality: 0.22 },
    { width: 96, height: 64, quality: 0.16 }
  ];
  let best = null;
  try {
    for (const target of targets) {
      const canvas = document.createElement('canvas');
      canvas.width = target.width;
      canvas.height = target.height;
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new Error('Браузер не смог обработать изображение.');
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      // Fill the thumbnail edge-to-edge. Never bake empty card-colour margins into the photo.
      const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height);
      const drawWidth = bitmap.width * scale;
      const drawHeight = bitmap.height * scale;
      const offsetX = (canvas.width - drawWidth) / 2;
      const offsetY = (canvas.height - drawHeight) / 2;
      context.drawImage(bitmap, offsetX, offsetY, drawWidth, drawHeight);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', target.quality));
      if (!blob || blob.type !== 'image/webp') continue;
      if (!best || blob.size < best.size) best = blob;
      if (blob.size <= 8 * 1024) return blob;
      if (blob.size <= PLACE_IMAGE_LIMIT) best = blob;
    }
  } finally {
    bitmap.close?.();
  }
  if (best && best.size <= PLACE_IMAGE_LIMIT) return best;
  throw new Error('Фото не удалось сжать до 12 КБ. Попробуй менее детальное изображение.');
}

async function persistAvatar(userId, dataUrl, previousPath = null) {
  if (!supabase || !userId || !dataUrl) throw new Error('Не удалось определить аккаунт.');
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  const contentType = blob.type || 'image/webp';
  const extension = contentType.includes('jpeg') ? 'jpg' : 'webp';
  // Versioned paths prevent old signed URLs and browser caches from showing the previous image.
  const version = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  const path = userId + '/avatar-' + version + '.' + extension;
  const { error: uploadError } = await supabase.storage.from('avatars').upload(path, blob, {
    contentType, cacheControl: '31536000', upsert: false
  });
  if (uploadError) throw uploadError;
  const profilePayload = { avatar_path: path, updated_at: new Date().toISOString() };
  const { data: existingProfile, error: lookupError } = await supabase.from('user_profiles')
    .select('user_id').eq('user_id', userId).maybeSingle();
  if (lookupError) {
    if (path !== previousPath) await supabase.storage.from('avatars').remove([path]).catch(() => {});
    throw new Error('Не удалось проверить профиль перед сохранением фото: ' + lookupError.message);
  }
  const profileWrite = existingProfile
    ? await supabase.from('user_profiles').update(profilePayload).eq('user_id', userId)
    : await supabase.from('user_profiles').insert({ user_id: userId, ...profilePayload });
  if (profileWrite.error) {
    if (path !== previousPath) await supabase.storage.from('avatars').remove([path]).catch(() => {});
    throw new Error('Фото загружено, но профиль не разрешил сохранить ссылку на него: ' + profileWrite.error.message);
  }
  let cleanupWarning = '';
  if (previousPath && previousPath !== path) {
    const { error: cleanupError } = await supabase.storage.from('avatars').remove([previousPath]);
    if (cleanupError) cleanupWarning = cleanupError.message || 'Не удалось удалить прежний файл.';
  }
  return { path, cleanupWarning };
}

async function persistProfileCover(userId, dataUrl, previousPath = null) {
  if (!supabase || !userId || !dataUrl) throw new Error('Не удалось определить аккаунт.');
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  if (blob.type !== 'image/webp' || blob.size > PROFILE_COVER_LIMIT) {
    throw new Error('Обложка должна быть WebP размером не больше 4 МБ.');
  }
  const version = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  const path = userId + '/cover-' + version + '.webp';
  const { error: uploadError } = await supabase.storage.from('avatars').upload(path, blob, {
    contentType: 'image/webp', cacheControl: '31536000', upsert: false
  });
  if (uploadError) throw uploadError;
  const profilePayload = { cover_path: path, updated_at: new Date().toISOString() };
  const { data: existingProfile, error: lookupError } = await supabase.from('user_profiles')
    .select('user_id').eq('user_id', userId).maybeSingle();
  if (lookupError) {
    await supabase.storage.from('avatars').remove([path]).catch(() => {});
    throw new Error('Не удалось проверить профиль перед сохранением обложки: ' + lookupError.message);
  }
  const profileWrite = existingProfile
    ? await supabase.from('user_profiles').update(profilePayload).eq('user_id', userId)
    : await supabase.from('user_profiles').insert({ user_id: userId, ...profilePayload });
  if (profileWrite.error) {
    await supabase.storage.from('avatars').remove([path]).catch(() => {});
    throw new Error('Обложка загружена, но профиль не разрешил сохранить её: ' + profileWrite.error.message);
  }
  let cleanupWarning = '';
  if (previousPath && previousPath !== path) {
    const { error: cleanupError } = await supabase.storage.from('avatars').remove([previousPath]);
    if (cleanupError) cleanupWarning = cleanupError.message || 'Не удалось удалить прежнюю обложку.';
  }
  return { path, cleanupWarning };
}

function isMissingAvatarSchema(error) {
  return /user_profiles|avatars|schema cache|does not exist|bucket not found/i.test(error?.message || '');
}

function ProfileAvatar({ member, className = '', role = '', fallback = '', onClick, ariaLabel }) {
  const name = member?.display_name || fallback || '?';
  const color = personColor(member);
  const isPairBauble = String(className).split(' ').includes('pair-person-avatar');
  const avatarClass = cx('profile-avatar', role, className, onClick && 'profile-avatar-clickable', isPairBauble && 'winter-swing-bauble');
  const avatarStyle = { borderColor: color, backgroundColor: color + '35' };
  const avatarContent = member?.avatar_url
    ? <img src={member.avatar_url} alt="" draggable="false" />
    : <span>{name.slice(0, 1).toUpperCase()}</span>;
  const title = member?.display_name || fallback || '';
  if (onClick) {
    const button = <button type="button" className={avatarClass} style={avatarStyle}
      title={title} aria-label={ariaLabel || 'Открыть профиль: ' + (title || 'Участник')}
      onClick={onClick}>
      {isPairBauble && <span className="winter-bauble-hardware" aria-hidden="true" />}
      {avatarContent}
    </button>;
    return isPairBauble ? <span className="pair-bauble-hover-zone">{button}</span> : button;
  }
  return <span className={avatarClass} style={avatarStyle} title={title}>{avatarContent}</span>;
}

function UserMiniProfileModal({ member, currentUserId, onlineMemberIds = [], presenceReady, onOpenStatistics, onClose }) {
  useEffect(() => {
    const handleTopmostEscape = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      onClose();
    };
    document.addEventListener('keydown', handleTopmostEscape, true);
    return () => document.removeEventListener('keydown', handleTopmostEscape, true);
  }, [onClose]);
  if (!member) return null;
  const isOnline = onlineMemberIds.includes(member.user_id);
  const presence = !presenceReady ? 'Статус не определён' : isOnline ? 'В сети' : 'Не в сети';
  const displayName = member.display_name || (member.user_id === currentUserId ? 'Ты' : 'Участник');
  const hasStatus = Boolean(String(member.status_text || '').trim());
  return createPortal(<Modal title={displayName}
    onClose={onClose} className="chat-mini-profile-modal" backdropClassName="chat-mini-profile-backdrop">
    <div className="chat-mini-profile">
      <section className="chat-mini-profile-hero">
        {member.cover_url
          ? <img className="chat-mini-profile-cover" src={member.cover_url} alt="" draggable="false"/>
          : <div className="chat-mini-profile-cover-placeholder"/>}
        <div className="chat-mini-profile-shade"/>
        <div className="chat-mini-profile-topline">
          <span>ПРОФИЛЬ УЧАСТНИКА</span>
          <button type="button" className="chat-mini-profile-close" onClick={onClose} aria-label="Закрыть профиль">
            <X size={17}/>
          </button>
        </div>
      </section>
      <section className="chat-mini-profile-identity">
        <ProfileAvatar member={member} className="chat-mini-profile-avatar"
          role={member.user_id === currentUserId ? 'mine' : 'friend'} fallback="?"/>
        <div className="chat-mini-profile-identity-copy">
          <b>{displayName}</b>
          <span className={cx('chat-mini-profile-presence', presenceReady && isOnline && 'is-online')}>
            {presence}
          </span>
        </div>
      </section>
      <div className="chat-mini-profile-body">
        <section className="chat-mini-profile-status-card">
          <div className="chat-mini-profile-section-heading">
            <span className="chat-mini-profile-status-icon"><MessageCircle size={14}/></span>
            <b>Статус</b>
          </div>
          {hasStatus
            ? <p>{member.status_text}</p>
            : <p className="muted">Пока не заполнен</p>}
        </section>
        <button type="button" className="chat-mini-profile-stats-button" onClick={() => onOpenStatistics?.(member)}>
          <span className="chat-mini-profile-stats-icon"><TrendingUp size={17}/></span>
          <span className="chat-mini-profile-stats-copy">
            <b>Личная статистика</b>
            <small>Посещения, оценки и избранное</small>
          </span>
          <ChevronRight size={17} className="chat-mini-profile-stats-chevron"/>
        </button>
      </div>
    </div>
  </Modal>, document.body);
}

function ImpressionPhoto({ src }) {
  const [displaySrc, setDisplaySrc] = useState(src);
  const normalizedSourceRef = useRef('');

  useEffect(() => {
    setDisplaySrc(src);
    normalizedSourceRef.current = '';
  }, [src]);

  function normalizeLegacyMatte() {
    if (!src || normalizedSourceRef.current === src) return;
    normalizedSourceRef.current = src;

    // Keep the original visible immediately. A CORS-enabled probe only trims
    // the exact card-colour padding used by the legacy thumbnail compressor.
    const probe = new Image();
    probe.crossOrigin = 'anonymous';
    probe.onload = () => {
      const width = probe.naturalWidth;
      const height = probe.naturalHeight;
      if (!width || !height || width * height > 1200000) return;

      try {
        const scan = document.createElement('canvas');
        scan.width = width;
        scan.height = height;
        const scanContext = scan.getContext('2d', { willReadFrequently: true });
        if (!scanContext) return;
        scanContext.drawImage(probe, 0, 0);
        const pixels = scanContext.getImageData(0, 0, width, height).data;
        const isCardFill = (x, y) => {
          const index = (y * width + x) * 4;
          return pixels[index + 3] > 240
            && Math.abs(pixels[index] - 25)
              + Math.abs(pixels[index + 1] - 30)
              + Math.abs(pixels[index + 2] - 40) <= 42;
        };
        const isBlankColumn = x => {
          let count = 0;
          for (let y = 0; y < height; y++) if (isCardFill(x, y)) count++;
          return count / height >= 0.985;
        };
        const isBlankRow = y => {
          let count = 0;
          for (let x = 0; x < width; x++) if (isCardFill(x, y)) count++;
          return count / width >= 0.985;
        };

        let left = 0, right = width - 1, top = 0, bottom = height - 1;
        while (left < width * 0.28 && isBlankColumn(left)) left++;
        while (right > width * 0.72 && isBlankColumn(right)) right--;
        while (top < height * 0.28 && isBlankRow(top)) top++;
        while (bottom > height * 0.72 && isBlankRow(bottom)) bottom--;

        const cropWidth = right - left + 1;
        const cropHeight = bottom - top + 1;
        const hasLegacyMargins = left + (width - right - 1) + top + (height - bottom - 1) >= 4;
        if (!hasLegacyMargins || cropWidth < width * 0.6 || cropHeight < height * 0.6) return;

        const cropped = document.createElement('canvas');
        cropped.width = cropWidth;
        cropped.height = cropHeight;
        const cropContext = cropped.getContext('2d');
        if (!cropContext) return;
        cropContext.imageSmoothingEnabled = true;
        cropContext.imageSmoothingQuality = 'high';
        cropContext.drawImage(probe, left, top, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);
        setDisplaySrc(cropped.toDataURL('image/webp', 0.96));
      } catch {
        // If storage CORS or canvas access is unavailable, the original still renders.
      }
    };
    probe.onerror = () => {};
    probe.src = src;
  }

  return <img src={displaySrc} alt="" draggable="false" loading="lazy" onLoad={normalizeLegacyMatte}/>;
}

function brandPlaceName(name) {
  if (!name || /вкусно\s*(?:[—–-]\s*)?и\s*точка/i.test(name)) return 'Мака';
  return name;
}

const RATING_CATEGORIES = [
  { key: 'room', label: 'Помещение' },
  { key: 'location', label: 'Место' },
  { key: 'food', label: 'Пища' },
  { key: 'vibe', label: 'Вайб' }
];

function emptyRatingDraft() {
  return Object.fromEntries(RATING_CATEGORIES.map(category => [category.key, 0]));
}

function getRatingAverage(rating) {
  if (!rating) return null;
  const values = RATING_CATEGORIES.map(category => Number(rating[category.key]))
    .filter(value => Number.isFinite(value) && value >= 1 && value <= 5);
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function AnimatedNumber({ value = 0, decimals = 0, suffix = '' }) {
  const numericValue = Number(value);
  const target = Number.isFinite(numericValue) ? numericValue : 0;
  const [displayValue, setDisplayValue] = useState(target);
  const displayValueRef = useRef(target);

  useEffect(() => {
    const from = displayValueRef.current;
    if (Math.abs(from - target) < 0.0001) return undefined;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion || typeof window.requestAnimationFrame !== 'function') {
      displayValueRef.current = target;
      setDisplayValue(target);
      return undefined;
    }

    let frame = 0;
    let startedAt = 0;
    const duration = Math.min(560, Math.max(260, 260 + Math.abs(target - from) * 18));
    const animate = now => {
      if (!startedAt) startedAt = now;
      const progress = Math.min(1, (now - startedAt) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const nextValue = from + (target - from) * eased;
      displayValueRef.current = nextValue;
      setDisplayValue(nextValue);
      if (progress < 1) frame = window.requestAnimationFrame(animate);
      else {
        displayValueRef.current = target;
        setDisplayValue(target);
      }
    };
    frame = window.requestAnimationFrame(animate);
    return () => window.cancelAnimationFrame(frame);
  }, [target]);

  return <span className="mzs-animated-number" aria-label={target.toFixed(decimals) + suffix}>
    {displayValue.toFixed(decimals)}{suffix}
  </span>;
}

function getVisitCount(visit) {
  return Math.max(1, Math.min(999, Math.floor(Number(visit?.visit_count) || 1)));
}
function formatVisitCount(value) {
  const count = Math.max(0, Math.floor(Number(value) || 0));
  const lastTwo = count % 100, last = count % 10;
  const word = lastTwo >= 11 && lastTwo <= 14 ? 'посещений'
    : last === 1 ? 'посещение' : last >= 2 && last <= 4 ? 'посещения' : 'посещений';
  return count + ' ' + word;
}
function getGroupRatingSummary(ratingRows) {
  const values = ratingRows.map(getRatingAverage).filter(value => value !== null);
  return {
    average: values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
    count: values.length
  };
}

function getListRatingAverage(ratingRows, mode, currentUserId, friendUserId) {
  if (mode === 'mine') {
    return getRatingAverage(ratingRows.find(rating => rating.user_id === currentUserId));
  }
  if (mode === 'friend') {
    return getRatingAverage(ratingRows.find(rating => rating.user_id === friendUserId));
  }
  return getGroupRatingSummary(ratingRows).average;
}


const RATING_FILTER_OPTIONS = [
  { value: 'all', label: 'Любая оценка' },
  { value: 'top', label: 'Сначала лучшие' },
  { value: '4plus', label: 'От 4.0 и выше' },
  { value: '3plus', label: 'От 3.0 и выше' },
  { value: 'rated', label: 'Только оценённые' },
  { value: 'unrated', label: 'Без оценок' }
];

function RatingFilterDropdown({ value, onChange, disabled = false, disabledLabel = 'Оценки недоступны' }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const selectedOption = RATING_FILTER_OPTIONS.find(option => option.value === value) || RATING_FILTER_OPTIONS[0];

  function measurePosition() {
    const trigger = triggerRef.current;
    if (!trigger || typeof window === 'undefined') return;
    const triggerRect = trigger.getBoundingClientRect();
    const rowRect = trigger.closest('.rating-filter-row')?.getBoundingClientRect() || triggerRect;
    const menuHeight = Math.min(280, Math.max(120, window.innerHeight - 24));
    const desiredHeight = Math.min(menuHeight, RATING_FILTER_OPTIONS.length * 38 + 14);
    const spaceBelow = window.innerHeight - rowRect.bottom - 12;
    const spaceAbove = rowRect.top - 12;
    const openUp = spaceBelow < desiredHeight && spaceAbove > spaceBelow;
    const width = Math.min(Math.max(220, rowRect.width), 280, window.innerWidth - 24);
    setPosition({
      left: Math.max(12, Math.min(rowRect.right - width, window.innerWidth - width - 12)),
      top: openUp
        ? Math.max(12, rowRect.top - desiredHeight - 7)
        : Math.min(rowRect.bottom + 7, window.innerHeight - desiredHeight - 12),
      width
    });
  }

  useEffect(() => {
    if (!open) return undefined;
    const closeOnOutside = event => {
      if (triggerRef.current?.contains(event.target) || menuRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const closeOnEscape = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', closeOnOutside, true);
    document.addEventListener('keydown', closeOnEscape);
    document.addEventListener('scroll', measurePosition, true);
    window.addEventListener('resize', measurePosition);
    const focusFrame = window.requestAnimationFrame(() => {
      menuRef.current?.querySelector('[aria-checked="true"]')?.focus();
    });
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside, true);
      document.removeEventListener('keydown', closeOnEscape);
      document.removeEventListener('scroll', measurePosition, true);
      window.removeEventListener('resize', measurePosition);
      window.cancelAnimationFrame(focusFrame);
    };
  }, [open]);

  function toggleMenu() {
    if (disabled) return;
    if (open) {
      setOpen(false);
      return;
    }
    measurePosition();
    setOpen(true);
  }

  function handleMenuKeyDown(event) {
    const items = Array.from(menuRef.current?.querySelectorAll('[role="menuitemradio"]') || []);
    const currentIndex = items.indexOf(document.activeElement);
    let nextIndex = currentIndex;
    if (event.key === 'ArrowDown') nextIndex = Math.min(items.length - 1, currentIndex + 1);
    else if (event.key === 'ArrowUp') nextIndex = Math.max(0, currentIndex - 1);
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = items.length - 1;
    else return;
    event.preventDefault();
    items[nextIndex]?.focus();
  }

  function chooseOption(option) {
    onChange(option.value);
    setOpen(false);
    triggerRef.current?.focus();
  }

  return (
    <>
      <div className="rating-filter-select">
        <button
          ref={triggerRef}
          type="button"
          className="rating-filter-select-trigger"
          disabled={disabled}
          aria-label="Фильтр по оценке"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={toggleMenu}
        >
          <span>{disabled ? disabledLabel : selectedOption.label}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      </div>
      {open && position && typeof document !== 'undefined' && createPortal(
        <div
          ref={menuRef}
          className="rating-filter-dropdown-menu"
          role="menu"
          aria-label="Выбрать оценку"
          style={{ position: 'fixed', top: position.top, left: position.left, width: position.width }}
          onKeyDown={handleMenuKeyDown}
        >
          {RATING_FILTER_OPTIONS.map(option => (
            <button
              key={option.value}
              type="button"
              role="menuitemradio"
              aria-checked={value === option.value}
              className={value === option.value ? 'selected' : ''}
              onClick={() => chooseOption(option)}
            >
              <span>{option.label}</span>
              {value === option.value && <Check size={15} aria-hidden="true" />}
            </button>
          ))}
        </div>,
        document.body
      )}
    </>
  );
}

function AuthScreen() {
  const [isSignup, setIsSignup] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [accountName, setAccountName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [avatarData, setAvatarData] = useState('');

  async function handleAvatarChange(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try { setAvatarData(await compressAvatar(file)); setError(''); }
    catch (avatarError) { setError(avatarError.message || 'Не удалось обработать фото.'); }
    finally { event.target.value = ''; }
  }

  async function requestPasswordReset() {
    setError('');
    setMessage('');
    const normalizedEmail = email.trim();
    if (!normalizedEmail) {
      setError('Сначала введи почту, на которую зарегистрирован аккаунт.');
      return;
    }
    setBusy(true);
    try {
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo: window.location.origin + '/?resetPassword=1'
      });
      if (resetError) throw resetError;
      setMessage('Если аккаунт с этой почтой существует, письмо со ссылкой для сброса пароля отправлено.');
    } catch (resetError) {
      const details = [resetError?.code, resetError?.message].filter(Boolean).join(' ').toLowerCase();
      if (details.includes('over_email_send_rate_limit') || details.includes('email rate limit exceeded') || details.includes('over_email_rate_limit')) {
        setError('Supabase временно ограничил отправку писем: на весь проект доступно только 2 письма в час через встроенную почту. Это общий лимит для входа, подтверждения регистрации и восстановления пароля. Повторные нажатия его не сбросят. Для нормальной работы нужно подключить собственный SMTP-сервис.');
      } else if (details.includes('over_request_rate_limit')) {
        setError('Слишком много запросов за короткое время. Подожди несколько минут и попробуй ещё раз.');
      } else {
        setError(resetError.message || 'Не удалось отправить письмо для сброса пароля.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function submit(event) {
    event.preventDefault(); setError(''); setMessage(''); setBusy(true);
    try {
      if (isSignup) {
        const displayName = accountName.trim().replace(/\s+/g, ' ').slice(0, 24);
        if (!displayName) throw new Error('Введи имя, которое будет видно в группах.');
        if (avatarData) localStorage.setItem(AVATAR_PENDING_KEY, JSON.stringify({ email: email.trim().toLowerCase(), data: avatarData }));
        const { data, error: authError } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: { data: { display_name: displayName } }
        });
        if (authError) throw authError;
        if (data.session && avatarData) {
          try {
            await persistAvatar(data.user.id, avatarData);
            localStorage.removeItem(AVATAR_PENDING_KEY);
            setMessage('Аккаунт создан. Фото профиля сохранено.');
          } catch {
            setMessage('Аккаунт создан. Фото сохранено в браузере и попробует загрузиться при следующем входе.');
          }
        } else if (!data.session) {
          setMessage(avatarData
            ? 'Письмо для подтверждения отправлено. Фото загрузится при первом входе с этого браузера.'
            : 'Письмо для подтверждения отправлено. Подтверди почту и вернись сюда.');
        }
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (authError) throw authError;
      }
    } catch (err) { setError(err.message || 'Не получилось войти. Проверь данные.'); }
    finally { setBusy(false); }
  }

  return <div className="auth-screen">
    <div className="auth-art">
      <div className="auth-glow" />
      <div className="auth-logo"><img className="auth-text-logo" src="/text.webp?v=1" alt="" width="42" height="42" decoding="async" fetchPriority="high" /><span>Мака за строчество</span></div>
      <div className="auth-copy">
        <h1>Сколько маков<br /><em>вы уже собрали?</em></h1>
        <p>Одна карта для вас двоих. Сохраняйте любимые места и впечатления о поездках.</p>
      </div>
      <div className="auth-stamp"><span>2 FRIENDS</span><strong>∞</strong><span>MEMORIES</span></div>
      <div className="auth-bottom"><span>Сделано для двоих</span><span>•</span><span>Синхронизация между устройствами</span></div>
    </div>
    <div className="auth-form-side">
      <div className="auth-form-wrap">
        <div className="mobile-auth-logo"><img className="auth-text-logo" src="/text.webp?v=1" alt="" width="31" height="31" decoding="async" fetchPriority="high" /><b>Мака за строчество</b></div>
        <div className="form-kicker">ВАШ ЛИЧНЫЙ АРХИВ ПОЕЗДОК</div>
        <h2>{isSignup ? 'Создать аккаунт' : 'С возвращением'}</h2>
        <p className="muted">{isSignup ? 'Создай аккаунт, открой свою первую группу и пригласи одного человека.' : 'Войдите, чтобы продолжить отмечать ваши места.'}</p>
        <form onSubmit={submit} className="auth-fields">
          {isSignup && <label>Как тебя называть
            <input type="text" autoComplete="nickname" required maxLength={24}
              placeholder="Например, Егор" value={accountName}
              onChange={event => setAccountName(event.target.value)} />
          </label>}
          <label>Электронная почта<input type="email" autoComplete="email" required placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} /></label>
          <label>Пароль<input type="password" autoComplete={isSignup ? 'new-password' : 'current-password'} required minLength={6} placeholder="Не менее 6 символов" value={password} onChange={e => setPassword(e.target.value)} /></label>
          {!isSignup && <div className="auth-forgot-row"><button type="button" onClick={requestPasswordReset} disabled={busy}>Забыл пароль?</button></div>}
          {isSignup && <div className="signup-avatar-field">
            <div className="signup-avatar-copy"><b>Фото профиля</b><small>Необязательно. Его можно добавить позже в настройках.</small></div>
            <div className="signup-avatar-controls">
              <span className="signup-avatar-preview">{avatarData ? <img src={avatarData} alt="Предпросмотр" /> : <UserRound size={20} />}</span>
              <label className="button secondary compact">{avatarData ? 'Выбрать другое' : 'Добавить фото'}
                <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handleAvatarChange} />
              </label>
              {avatarData && <button type="button" className="text-button" onClick={() => setAvatarData('')}>Убрать</button>}
            </div>
          </div>}
          {error && <div className="form-error">{error}</div>}
          {message && <div className="form-success">{message}</div>}
          <button className="button primary full" disabled={busy}>{busy ? 'Подожди…' : isSignup ? 'Создать аккаунт' : 'Войти'} <ArrowRight size={17} /></button>
        </form>
        <div className="auth-switch">{isSignup ? 'Уже есть аккаунт?' : 'Впервые здесь?'} <button onClick={() => { setIsSignup(!isSignup); setError(''); setMessage(''); if (isSignup) setAvatarData(''); }}>{isSignup ? 'Войти' : 'Создать аккаунт'}</button></div>
        <div className="auth-security"><ShieldCheck size={15} /> Данные коллекции доступны её участникам и техническому администратору сервиса.</div>
      </div>
    </div>
  </div>;
}

function PasswordRecoveryScreen({ hasSession }) {
  const [password, setPassword] = useState('');
  const [passwordAgain, setPasswordAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (password.length < 6) { setError('Пароль должен содержать не менее 6 символов.'); return; }
    if (password !== passwordAgain) { setError('Пароли не совпадают.'); return; }
    setBusy(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) throw updateError;
      setDone(true);
    } catch (updateError) {
      setError(updateError.message || 'Не удалось обновить пароль. Запроси новую ссылку.');
    } finally {
      setBusy(false);
    }
  }

  function returnToApp() {
    window.location.replace(window.location.pathname);
  }

  return <div className="auth-screen">
    <div className="auth-form-side" style={{ gridColumn: '1 / -1' }}>
      <div className="auth-form-wrap">
        <div className="mobile-auth-logo"><FriesMark /><b>Мака за строчество</b></div>
        <div className="form-kicker">ВОССТАНОВЛЕНИЕ ДОСТУПА</div>
        <h2>{done ? 'Пароль обновлён' : 'Новый пароль'}</h2>
        <p className="muted">{done
          ? 'Теперь можно войти в аккаунт с новым паролем.'
          : 'Придумай новый пароль для своего аккаунта.'}</p>
        {!hasSession && !done
          ? <div className="form-error">Ссылка недействительна или устарела. Вернись ко входу и запроси новое письмо.</div>
          : done
            ? <div className="auth-recovery-actions"><div className="form-success">Пароль успешно изменён.</div><button className="button primary full" type="button" onClick={returnToApp}>Продолжить <ArrowRight size={17} /></button></div>
            : <form className="auth-fields" onSubmit={submit}>
              <label>Новый пароль<input type="password" autoComplete="new-password" minLength={6} required value={password} onChange={event => setPassword(event.target.value)} placeholder="Не менее 6 символов" /></label>
              <label>Повтори новый пароль<input type="password" autoComplete="new-password" minLength={6} required value={passwordAgain} onChange={event => setPasswordAgain(event.target.value)} placeholder="Ещё раз" /></label>
              {error && <div className="form-error">{error}</div>}
              <button className="button primary full" type="submit" disabled={busy}>{busy ? 'Сохраняем…' : 'Сохранить новый пароль'} <ArrowRight size={17} /></button>
            </form>}
        {!done && <div className="auth-switch"><button type="button" onClick={returnToApp}>Вернуться ко входу</button></div>}
      </div>
    </div>
  </div>;
}

function FriesMark({ small = false }) {
  return <div className={cx('fries-mark mzs-mark', small && 'small')} aria-label="МЗС">
    <img src="/icon.png?v=20" alt="" draggable="false" />
  </div>;
}

function GroupSetup({ user, onCreate, onJoin, onSignOut }) {
  const [tab, setTab] = useState('create');
  const [name, setName] = useState('МЗС');
  const [code, setCode] = useState('');
  const displayName = String(user?.user_metadata?.display_name || user?.email?.split('@')[0] || 'Я')
    .trim().replace(/\s+/g, ' ').slice(0, 24);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  async function run() {
    setBusy(true); setError(''); setInfo('');
    try {
      if (tab === 'create') await onCreate(name.trim() || 'МЗС', displayName);
      else await onJoin(code.trim().toUpperCase(), displayName);
    } catch (err) { setError(err.message || 'Не получилось выполнить действие.'); }
    finally { setBusy(false); }
  }

  return <div className="setup-screen">
    <div className="setup-card">
      <div className="setup-brand"><FriesMark /><span>Мака за строчество</span></div>
      <div className="setup-icon"><Users size={23} /></div>
      <div className="form-kicker">ПОЧТИ ГОТОВО</div>
      <h1>Соберём вашу<br /><em>общую коллекцию</em></h1>
      <p className="muted">Имя «{displayName}» уже сохранено в аккаунте. Создай свою группу или вступи по коду.</p>
      <div className="segmented">
        <button className={tab === 'create' ? 'active' : ''} onClick={() => { setTab('create'); setError(''); }}>Создать новую</button>
        <button className={tab === 'join' ? 'active' : ''} onClick={() => { setTab('join'); setError(''); }}>Ввести код</button>
      </div>
      <div className="setup-fields">
        {tab === 'create' ? <label>Название коллекции<input value={name} onChange={e => setName(e.target.value)} maxLength={40} /></label> : <label>Код приглашения друга<input className="invite-input" value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="Например, 8F2KQ9" maxLength={10} /></label>}
        {error && <div className="form-error">{error}</div>}
        {info && <div className="form-success">{info}</div>}
        <button className="button primary full" onClick={run} disabled={busy || (tab === 'join' && !code.trim())}>{busy ? 'Подожди…' : tab === 'create' ? 'Создать коллекцию' : 'Присоединиться'} <ArrowRight size={17} /></button>
      </div>
      <button className="text-button setup-signout" onClick={onSignOut}><LogOut size={14} /> Выйти из аккаунта</button>
    </div>
  </div>;
}

function GroupManager({ groups, current, groupColors = {}, displayName, onSwitch, onCreate, onJoin, onLeave, onClose }) {
  const [mode, setMode] = useState('groups');
  const [tab, setTab] = useState('create');
  const [name, setName] = useState('Новая группа');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [leaveTarget, setLeaveTarget] = useState(null);

  async function submit() {
    setBusy(true); setError('');
    try {
      if (tab === 'create') await onCreate(name.trim() || 'Новая группа', displayName || 'Участник');
      else await onJoin(code.trim().toUpperCase(), displayName || 'Участник');
      onClose();
    } catch (err) {
      setError(err.message || 'Не получилось выполнить действие.');
    } finally { setBusy(false); }
  }

  async function confirmLeave() {
    if (!leaveTarget) return;
    setBusy(true); setError('');
    try {
      await onLeave(leaveTarget.id);
      setLeaveTarget(null);
    } catch (err) {
      setError(err.message || 'Не получилось выйти из группы.');
    } finally { setBusy(false); }
  }

  return <Modal title="Твои группы" subtitle="В каждой группе два человека. Личные посещения общие для всех твоих групп." onClose={onClose} wide className="group-manager-modal">
    <div className="group-manager">
      {mode === 'groups' ? leaveTarget ? <>
        <button type="button" className="group-manager-back" onClick={() => { setLeaveTarget(null); setError(''); }}
          title="Назад к списку групп" aria-label="Назад к списку групп"><ArrowLeft size={17}/></button>
        <div className="group-manager-confirm">
          <div className="group-manager-confirm-mark"><LogOut size={18} /></div>
          <div>
            <b>Выйти из группы «{leaveTarget.name}»?</b>
            <p>Если второй участник останется, он станет владельцем группы. Если ты последний участник, группа будет удалена.</p>
            <p>Твои личные посещения, заметки и оценки сохранятся. Названия мест, заданные только в этой группе, исчезнут, если группа будет удалена целиком.</p>
          </div>
          {error && <div className="form-error">{error}</div>}
          <div className="modal-actions">
            <button className="button ghost" onClick={() => { setLeaveTarget(null); setError(''); }} disabled={busy}>Отмена</button>
            <button className="button danger" onClick={confirmLeave} disabled={busy}>{busy ? 'Выхожу…' : 'Выйти из группы'} <LogOut size={14} /></button>
          </div>
        </div>
      </> : <>
        <div className="group-manager-list">
          {groups.map(group => {
            const color = groupColors[group.id] || getGroupColor(group.id);
            return <div className="group-manager-row" key={group.id}>
              <button className={'group-manager-item ' + (current?.id === group.id ? 'active' : '')} style={{ '--group-color': color }} onClick={() => onSwitch(group.id)}>
                <span className="group-manager-icon" style={{ '--group-color': color }}><Users size={17} /></span>
                <span className="group-manager-copy"><b>{group.name}</b><small>{current?.id === group.id ? 'Открыта сейчас' : 'Переключиться на группу'}</small></span>
                {current?.id === group.id ? <Check size={17} /> : <ChevronRight size={17} />}
              </button>
              <button type="button" className="group-manager-leave" onClick={() => { setLeaveTarget(group); setError(''); }} title={'Выйти из группы «' + group.name + '»'}>
                <LogOut size={14} /><span>Выйти</span>
              </button>
            </div>;
          })}
        </div>
        <div className="group-manager-footer">
          <button type="button" className="button group-manager-create-action" onClick={() => { setMode('form'); setTab('create'); setError(''); }}><Plus size={16}/> Создать группу</button>
          <button type="button" className="button group-manager-join-action" onClick={() => { setMode('form'); setTab('join'); setError(''); }}><Users size={16}/> Ввести код</button>
        </div>
      </> : <>
        <button type="button" className="group-manager-back" onClick={() => { setMode('groups'); setError(''); }}
          title="Назад к списку групп" aria-label="Назад к списку групп"><ArrowLeft size={17}/></button>
        <div className="segmented">
          <button className={tab === 'create' ? 'active' : ''} onClick={() => { setTab('create'); setError(''); }}>Создать</button>
          <button className={tab === 'join' ? 'active' : ''} onClick={() => { setTab('join'); setError(''); }}>Вступить по коду</button>
        </div>
        {tab === 'create'
          ? <label>Название группы<input value={name} onChange={event => setName(event.target.value)} maxLength={40} placeholder="Например, Универ" /></label>
          : <label>Код приглашения<input className="invite-input" value={code} onChange={event => setCode(event.target.value.toUpperCase())} maxLength={10} placeholder="Например, 8F2KQ9" /></label>}
        {error && <div className="form-error">{error}</div>}
        <button className="button primary full" onClick={submit} disabled={busy || (tab === 'join' && !code.trim())}>
          {busy ? 'Подожди…' : tab === 'create' ? 'Создать группу' : 'Вступить в группу'} <ArrowRight size={16} />
        </button>
      </>}
    </div>
  </Modal>;
}

function Modal({ title, subtitle, onClose, children, wide = false, className = '', fixedHeader = false, backdropClassName = '' }) {
  useEffect(() => {
    const onKey = event => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return <div className={cx('modal-backdrop', backdropClassName)} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={cx('modal-card', wide && 'wide', className, fixedHeader && 'fixed-header-modal')}>
      <div className="modal-head">
        <div><h3>{title}</h3>{subtitle && <p>{subtitle}</p>}</div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Закрыть окно"><X size={19} /></button>
      </div>
      {fixedHeader ? <div className="modal-scroll-body">{children}</div> : children}
    </div>
  </div>;
}

function VisitCountControl({ value = 1, onChange }) {
  const count = Math.max(1, Math.min(999, Math.floor(Number(value) || 1)));
  return <div className="visit-count-control-wrap">
    <span>Количество посещений</span>
    <div className="visit-count-control" role="group" aria-label="Количество посещений">
      <button type="button" onClick={() => onChange(Math.max(1, count - 1))}
        disabled={count <= 1} aria-label="Уменьшить количество посещений">−</button>
      <output aria-live="polite">{count}</output>
      <button type="button" onClick={() => onChange(Math.min(999, count + 1))}
        disabled={count >= 999} aria-label="Добавить посещение за сегодня"
        title="Добавить посещение за сегодня">+</button>
    </div>
  </div>;
}
function PlaceForm({ initial, onSave, onClose, onPick, busy, isDemo = false, placeImagesSchemaReady = true }) {
  const [form, setForm] = useState(() => ({
    ...EMPTY_PLACE,
    ...(initial || {}),
    customName: initial?.customName || initial?.custom_name || 'Мак',
    visitDayOperationId: initial?.visitDayOperationId || crypto.randomUUID()
  }));
  const [formError, setFormError] = useState('');
  const [ratingDraft, setRatingDraft] = useState(() => ({
    ...emptyRatingDraft(),
    ...(initial?.ratingDraft || {})
  }));
  const [markVisited, setMarkVisited] = useState(initial?.markVisited !== false);
  const [photoBlob, setPhotoBlob] = useState(initial?.photoBlob || null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const photoInputRef = useRef(null);
  const set = (key, value) => setForm(old => ({ ...old, [key]: value }));

  useEffect(() => {
    if (!photoBlob) { setPhotoPreviewUrl(''); return undefined; }
    const url = URL.createObjectURL(photoBlob);
    setPhotoPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photoBlob]);

  async function handleAddPhoto(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setPhotoBusy(true);
    setPhotoError('');
    try {
      const compressed = await compressPlaceCardImage(file);
      setPhotoBlob(compressed);
    } catch (error) {
      setPhotoError(error.message || 'Не удалось обработать фотографию.');
    } finally {
      setPhotoBusy(false);
    }
  }
  const hasSelectedPoint = form.lat !== '' && form.lat != null && form.lng !== '' && form.lng != null;

  async function submit(event) {
    event.preventDefault();
    if (form.lat === '' || form.lng === '') {
      setFormError('Сначала выбери ресторан на карте или поставь точку вручную.');
      return;
    }
    if (!initial?.id && markVisited) {
      const visitCount = Number(form.visitCount);
      if (!Number.isInteger(visitCount) || visitCount < 1 || visitCount > 999) {
        setFormError('Количество посещений должно быть от 1 до 999.');
        return;
      }
      const selectedScores = RATING_CATEGORIES.filter(category => Number(ratingDraft[category.key]) > 0).length;
      if (selectedScores > 0 && selectedScores < RATING_CATEGORIES.length) {
        setFormError('Для оценки заполни все четыре критерия или оставь их пустыми.');
        return;
      }
    }
    await onSave({ ...form, markVisited, ratingDraft, photoBlob });
  }

  return <Modal title={initial?.id ? 'Изменить место' : 'Добавить мак'}
    subtitle={initial?.id ? 'Адрес и координаты общие для всех групп. Название — только в этой группе.' : 'Один адрес — одна точка на вашей общей карте.'}
    onClose={onClose} className="place-form-modal" fixedHeader>
    <form className="place-form place-form-simple" onSubmit={submit}>

      <label className="place-custom-name-field">Название мака в этой группе
        <input type="text" value={form.customName || 'Мак'} onChange={event => set('customName', event.target.value)} maxLength={40} placeholder="Например, Мак на Невском" />
        <small>В остальных группах он останется под названием «Мак» — там его можно назвать отдельно.</small>
      </label>

      <div className={cx('address-map-state', hasSelectedPoint && 'ready')}>
        <div><MapPin size={16} /><span>
          <b>{hasSelectedPoint ? 'Точка выбрана' : 'Точка ещё не выбрана'}</b>
          <small>{hasSelectedPoint ? 'Координаты сохранены. Город и адрес определены автоматически — их можно исправить ниже.' : 'Сначала выбери ресторан на карте или поставь точку вручную.'}</small>
        </span></div>
        <button type="button" className="button secondary compact" onClick={() => onPick({ ...form, markVisited, ratingDraft, photoBlob })}>
          {form.lat && form.lng ? 'Изменить' : 'Выбрать на карте'}
        </button>
      </div>

      {hasSelectedPoint && <label className="place-address-field">
        Город и адрес
        <input
          type="text"
          value={formatLocationLine(form)}
          onChange={event => setForm(old => ({ ...old, ...parseLocationLine(event.target.value) }))}
          placeholder="Улица, дом, город, регион"
          maxLength={240}
        />
        <small>Заполняется по координатам. Всю строку можно сразу поправить вручную.</small>
      </label>}

      {!initial?.id && <div className="impression-form-section place-add-mode-section">
        <div className="impression-form-heading">
          <div><b>{markVisited ? 'Впечатления' : 'В список на будущее'}</b></div>
        </div>
        <label className={cx('visit-mark-toggle', markVisited && 'is-active')}>
          <input type="checkbox" checked={markVisited} onChange={event => setMarkVisited(event.target.checked)} />
          <span><b>Посетил</b></span>
        </label>
        {markVisited ? <>
          <label>Дата первого посещения
            <input type="date" value={form.visitedOn || today()} max={today()} onChange={event => set('visitedOn', event.target.value)} />
          </label>
          <VisitCountControl value={form.visitCount || 1} onChange={value => set('visitCount', value)} />
          <div className="place-add-photo">
            <div className="place-add-photo-preview">
              {photoPreviewUrl ? <img src={photoPreviewUrl} alt="Фото впечатления"/> : <ImagePlus size={20}/>}
            </div>
            <div className="place-add-photo-copy">
              <b>Фотография</b>
              <small>{photoBlob ? 'Фото добавится к твоему личному впечатлению' : 'Можно добавить снимок этого места'}</small>
            </div>
            <div className="place-add-photo-actions">
              <button type="button" className="place-add-photo-button" onClick={() => photoInputRef.current?.click()}
                disabled={photoBusy || isDemo || !placeImagesSchemaReady}>
                {photoBusy ? <LoaderCircle size={14} className="spin"/> : photoBlob ? 'Заменить' : 'Добавить'}
              </button>
              {photoBlob && <button type="button" className="place-add-photo-remove" onClick={() => { setPhotoBlob(null); setPhotoError(''); }}
                disabled={photoBusy} aria-label="Убрать выбранное фото"><Trash2 size={14}/></button>}
              {!isDemo && placeImagesSchemaReady && <input ref={photoInputRef} className="place-add-photo-input"
                type="file" accept="image/jpeg,image/png,image/webp,image/avif" onChange={handleAddPhoto}/>}
            </div>
          </div>
          {isDemo && <small className="place-add-photo-hint">Добавление фотографий доступно после входа в аккаунт.</small>}
          {!isDemo && !placeImagesSchemaReady && <small className="place-add-photo-hint error">Для фотографий нужно включить хранилище по supabase/migrate-v23.sql.</small>}
          {photoBusy && <small className="place-add-photo-hint"><LoaderCircle size={11} className="spin"/> Сжимаю фотографию…</small>}
          {photoError && <small className="place-add-photo-hint error">{photoError}</small>}
          <label>Впечатления
            <textarea rows="3" value={form.note || ''} onChange={event => set('note', event.target.value)}
              placeholder="Что запомнилось? Что брали? Как вам это место?" />
          </label>
          <div className="impression-rating-heading"><b>Оценка по критериям</b><small>Необязательно, можно заполнить позже</small></div>
          <div className="rating-editor">
            {RATING_CATEGORIES.map(category => <div className="rating-editor-row" key={category.key}>
              <span>{category.label}</span>
              <div className="rating-score-buttons" role="group" aria-label={category.label}>
                {[1, 2, 3, 4, 5].map(score => <button key={score} type="button"
                  className={ratingDraft[category.key] >= score ? 'selected' : ''}
                  aria-label={score + ' из 5'} aria-pressed={ratingDraft[category.key] === score}
                  onClick={() => setRatingDraft(old => ({ ...old, [category.key]: score }))}>
                  <Star size={16} fill={ratingDraft[category.key] >= score ? 'currentColor' : 'none'}/>
                </button>)}
              </div>
            </div>)}
          </div>
          {RATING_CATEGORIES.some(category => category.key && ratingDraft[category.key] > 0) && <button type="button"
            className="text-button impression-clear-rating" onClick={() => setRatingDraft(emptyRatingDraft())}>Сбросить оценку</button>}
        </> : null}
      </div>}

      {formError && <div className="form-error">{formError}</div>}
      <div className="modal-actions">
        <button className="button ghost" type="button" onClick={onClose}>Отмена</button>
        <button className="button primary" disabled={busy}>
          {busy ? 'Сохраняю…' : 'Добавить на карту'} <Plus size={16} />
        </button>
      </div>
    </form>
  </Modal>;
}

function PlaceDetails({
  place, visits, ratings, favorites = [], favoriteSchemaReady = true, ratingSchemaReady, members, currentUser,
  placeImages = [], placeImagesSchemaReady = true, isDemo = false,
  onSaveImpression, onSavePlaceImage, onDeletePlaceImage, onToggleFavorite, onUnvisit, onOpenProfile,
  onClose, onDelete, onRename, onShareToGroup, busy
}) {
  const placeVisits = visits.filter(visit => visit.restaurant_id === place.id);
  const placeRatings = ratings.filter(rating => rating.restaurant_id === place.id);
  const myVisit = placeVisits.find(visit => visit.user_id === currentUser?.id);
  const friend = members.find(member => member.user_id !== currentUser?.id);
  const friendVisit = friend ? placeVisits.find(visit => visit.user_id === friend.user_id) : null;
  const myRating = placeRatings.find(rating => rating.user_id === currentUser?.id);
  const friendRating = friend ? placeRatings.find(rating => rating.user_id === friend.user_id) : null;
  const isFavorite = favorites.some(item => item.restaurant_id === place.id && item.user_id === currentUser?.id);
  const favoriteColor = members.find(member => member.user_id === currentUser?.id)?.color_hex || '#B8A09F';
  const groupRating = getGroupRatingSummary(placeRatings);
  const totalVisitCount = placeVisits.reduce((sum, visit) => sum + getVisitCount(visit), 0);
  const [editingMyImpression, setEditingMyImpression] = useState(false);
  const [impressionError, setImpressionError] = useState('');
  const [confirmUnvisit, setConfirmUnvisit] = useState(false);
  const [impressionDraft, setImpressionDraft] = useState(() => ({
    visitedOn: myVisit?.visited_on || today(),
    visitCount: getVisitCount(myVisit),
    note: myVisit?.note || '',
    ratings: {
      ...emptyRatingDraft(),
      ...Object.fromEntries(RATING_CATEGORIES.map(category => [category.key, Number(myRating?.[category.key]) || 0]))
    },
    clearRating: false
  }));
  const [editingDetails, setEditingDetails] = useState(false);
  const [placePhotoBusy, setPlacePhotoBusy] = useState(false);
  const [placePhotoError, setPlacePhotoError] = useState('');
  const placePhotoInputRef = useRef(null);
  const [nameDraft, setNameDraft] = useState(place.custom_name || 'Мак');
  const [locationDraft, setLocationDraft] = useState(formatLocationLine(place));
  const osmUrl = getOsmUrl(place);

  useEffect(() => {
    setNameDraft(place.custom_name || 'Мак');
    setLocationDraft(formatLocationLine(place));
    setEditingDetails(false);
    setEditingMyImpression(false);
    setImpressionError('');
    setConfirmUnvisit(false);
    setImpressionDraft({
      visitedOn: myVisit?.visited_on || today(),
      visitCount: getVisitCount(myVisit),
      note: myVisit?.note || '',
      ratings: {
        ...emptyRatingDraft(),
        ...Object.fromEntries(RATING_CATEGORIES.map(category => [category.key, Number(myRating?.[category.key]) || 0]))
      },
      clearRating: false
    });
  }, [place.id, place.custom_name, place.address, place.city, place.region, myVisit?.id, myVisit?.visited_on, myVisit?.visit_count, myVisit?.note,
      myRating?.updated_at, myRating?.room, myRating?.location, myRating?.food, myRating?.vibe]);

  async function handlePlacePhotoChange(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setPlacePhotoBusy(true);
    setPlacePhotoError('');
    try {
      const blob = await compressPlaceCardImage(file);
      const saved = await onSavePlaceImage?.(place, blob);
      if (!saved) throw new Error('Не удалось сохранить фото.');
    } catch (error) {
      setPlacePhotoError(error.message || 'Не удалось обработать изображение.');
    } finally {
      setPlacePhotoBusy(false);
    }
  }

  async function removeMyPlacePhoto() {
    if (placePhotoBusy) return;
    setPlacePhotoBusy(true);
    setPlacePhotoError('');
    try {
      const removed = await onDeletePlaceImage?.(place);
      if (!removed) throw new Error('Не удалось удалить фото.');
    } catch (error) {
      setPlacePhotoError(error.message || 'Не удалось удалить фото.');
    } finally {
      setPlacePhotoBusy(false);
    }
  }

  function beginEditDetails() {
    setNameDraft(place.custom_name || 'Мак');
    setLocationDraft(formatLocationLine(place));
    setEditingDetails(true);
  }

  async function savePlaceDetails(event) {
    event.preventDefault();
    const saved = await onRename(place, { customName: nameDraft, locationLine: locationDraft });
    if (saved) setEditingDetails(false);
  }

  function beginEditImpression() {
    setImpressionDraft({
      visitedOn: myVisit?.visited_on || today(),
      visitCount: getVisitCount(myVisit),
      note: myVisit?.note || '',
      ratings: {
        ...emptyRatingDraft(),
        ...Object.fromEntries(RATING_CATEGORIES.map(category => [category.key, Number(myRating?.[category.key]) || 0]))
      },
      clearRating: false,
      visitDayOperationId: crypto.randomUUID(),
      visitDateMoveOperationId: crypto.randomUUID()
    });
    setImpressionError('');
    setConfirmUnvisit(false);
    setEditingMyImpression(true);
  }

  async function saveMyImpression(event) {
    event.preventDefault();
    const selectedScores = RATING_CATEGORIES.filter(category => Number(impressionDraft.ratings[category.key]) > 0).length;
    if (selectedScores > 0 && selectedScores < RATING_CATEGORIES.length) {
      setImpressionError('Заполни все четыре критерия или убери оценку целиком.');
      return;
    }
    if (!Number.isInteger(Number(impressionDraft.visitCount)) || Number(impressionDraft.visitCount) < 1 || Number(impressionDraft.visitCount) > 999) {
      setImpressionError('Количество посещений должно быть от 1 до 999.');
      return;
    }
    const saved = await onSaveImpression(place, impressionDraft);
    if (saved) {
      setEditingMyImpression(false);
      setImpressionError('');
    }
  }

  const impressionPersonCard = (member, visit, rating, isMe) => {
    const average = getRatingAverage(rating);
    const photo = placeImages.find(image => image.restaurant_id === place.id && image.user_id === member?.user_id);
    return (
      <div className={cx('rating-person-card', isMe ? 'mine' : 'friend', photo?.image_url && 'has-photo', editingMyImpression && 'is-editing')}>
        {photo?.image_url && <div className="rating-person-photo-background" aria-hidden="true">
          <ImpressionPhoto src={photo.image_url}/>
        </div>}
        <div className="rating-person-head">
          <ProfileAvatar member={member} className={cx('avatar', isMe ? 'avatar-mine' : 'avatar-friend')} role={isMe ? 'mine' : 'friend'} fallback={isMe ? 'Я' : 'Друг'} onClick={() => onOpenProfile?.(member)} />
          <div className="rating-person-title">
            <b>{member?.display_name || (isMe ? 'Ты' : 'Друг')}{isMe ? <i>это ты</i> : null}</b>
            <small>{visit ? `${formatVisitCount(getVisitCount(visit))} · с ${formatDate(visit.visited_on)}` : 'Пока не посещал'}</small>
          </div>
          <strong className="rating-person-average">{average !== null ? <AnimatedNumber value={average} decimals={1}/> : '—'}</strong>
          {isMe && !editingMyImpression && <button className="rating-edit-button" type="button"
            title="Изменить мои впечатления" aria-label="Изменить мои впечатления"
            onClick={beginEditImpression}><Pencil size={13}/></button>}

        </div>
        {!(isMe && editingMyImpression) && (visit?.note?.trim()
          ? <p className="impression-note">{visit.note}</p>
          : <p className="impression-note muted-impression">{visit ? 'Текст впечатлений пока не добавлен' : 'Личная запись пока не добавлена'}</p>)}

        {rating && !editingMyImpression && <div className="rating-criteria-values">
          {RATING_CATEGORIES.map(category => <span key={category.key}>
            <small>{category.label}</small><b><AnimatedNumber value={rating[category.key]}/></b>
          </span>)}
        </div>}
        {!rating && !editingMyImpression && <p className="rating-not-set">Оценка пока не добавлена</p>}

        {isMe && editingMyImpression && <form className="rating-editor impression-editor" onSubmit={saveMyImpression}>
          {myVisit && <div className="unvisit-place-action impression-editor-unvisit impression-visit-state">
            <label className={cx('visit-mark-toggle', 'unvisit-place-toggle', confirmUnvisit && 'is-pending')}>
              <input type="checkbox" checked={!confirmUnvisit}
                onChange={event => setConfirmUnvisit(!event.target.checked)} disabled={busy}/>
              <span><b>Посетил</b></span>
            </label>
            {confirmUnvisit && <div className="unvisit-place-confirm">
              <div><b>Снять отметку о посещении?</b><small>Твои впечатления, оценка и фото будут удалены. Мак останется в списке.</small></div>
              <div className="unvisit-place-confirm-actions">
                <button type="button" className="button ghost compact" onClick={() => setConfirmUnvisit(false)} disabled={busy}>Отмена</button>
                <button type="button" className="button danger compact" onClick={async () => {
                  const removed = await onUnvisit?.(place);
                  if (removed) {
                    setConfirmUnvisit(false);
                    setEditingMyImpression(false);
                    setImpressionError('');
                  }
                }} disabled={busy}>{busy ? 'Удаляю…' : 'Подтвердить'}</button>
              </div>
            </div>}
          </div>}
          <div className="impression-photo-editor">
            <div className="impression-photo-preview">
              {photo?.image_url ? <img src={photo.image_url} alt="Твоё фото впечатления" loading="lazy"/> : <ImagePlus size={19}/>}
            </div>
            <div className="impression-photo-copy">
              <b>Фото впечатления</b>
              <small>{photo?.image_url ? 'Фото видно участникам этой группы' : 'Добавь снимок этого места'}</small>
            </div>
            <div className="impression-photo-actions">
              {!isDemo && placeImagesSchemaReady && <>
                <button type="button" className="rating-edit-button" title={photo?.image_url ? 'Заменить фото' : 'Добавить фото'}
                  aria-label={photo?.image_url ? 'Заменить фото' : 'Добавить фото'}
                  onClick={() => placePhotoInputRef.current?.click()} disabled={placePhotoBusy}>
                  {photo?.image_url ? <Pencil size={13}/> : <ImagePlus size={15}/>}
                </button>
                {photo?.image_url && <button type="button" className="rating-photo-remove" title="Удалить фото"
                  aria-label="Удалить фото" onClick={removeMyPlacePhoto} disabled={placePhotoBusy}><Trash2 size={14}/></button>}
                <input ref={placePhotoInputRef} className="rating-person-photo-input"
                  type="file" accept="image/jpeg,image/png,image/webp,image/avif" onChange={handlePlacePhotoChange}/>
              </>}
            </div>
          </div>
          {placePhotoBusy && <small className="rating-person-photo-status"><LoaderCircle size={11} className="spin"/> Сжимаю и сохраняю фото</small>}
          {placePhotoError && <small className="rating-person-photo-status error">{placePhotoError}</small>}
          {!placeImagesSchemaReady && <small className="rating-person-photo-status error">Для фото выполни supabase/migrate-v23.sql.</small>}
          {isDemo && <small className="rating-person-photo-status">Загрузка фото доступна после входа в аккаунт.</small>}
          <div className="impression-editor-fields">
            <label>Дата первого посещения<input type="date" max={today()} value={impressionDraft.visitedOn}
              onChange={event => setImpressionDraft(old => ({ ...old, visitedOn: event.target.value }))}/></label>
            <VisitCountControl value={impressionDraft.visitCount || 1}
              onChange={value => setImpressionDraft(old => ({ ...old, visitCount: value }))}/>
            <label>Впечатления<textarea rows="3" value={impressionDraft.note}
              onChange={event => setImpressionDraft(old => ({ ...old, note: event.target.value }))}
              placeholder="Что запомнилось? Что брали?"/></label>
          </div>
          <div className="impression-rating-section">
            <div className="impression-rating-heading">
              <div className="impression-rating-copy">
                <b>Оценка по критериям</b>
                <small>Все четыре оценки или ни одной</small>
              </div>
              {(myRating || RATING_CATEGORIES.some(category => impressionDraft.ratings[category.key] > 0)) && <button type="button" className="text-button impression-clear-rating" onClick={() =>
                setImpressionDraft(old => ({ ...old, ratings: emptyRatingDraft(), clearRating: Boolean(myRating) }))
              }>Убрать оценку</button>}
            </div>
            <div className="impression-rating-rows">
            {RATING_CATEGORIES.map(category => <div className="rating-editor-row" key={category.key}>
              <span>{category.label}</span>
              <div className="rating-score-buttons" role="group" aria-label={category.label}>
                {[1, 2, 3, 4, 5].map(score => <button key={score} type="button"
                  className={impressionDraft.ratings[category.key] >= score ? 'selected' : ''}
                  aria-label={score + ' из 5'} aria-pressed={impressionDraft.ratings[category.key] === score}
                  onClick={() => setImpressionDraft(old => ({
                    ...old, clearRating: false,
                    ratings: { ...old.ratings, [category.key]: score }
                  }))}>
                  <Star size={16} fill={impressionDraft.ratings[category.key] >= score ? 'currentColor' : 'none'}/>
                </button>)}
              </div>
            </div>)}
            </div>
          </div>
          <div className="impression-editor-actions">
            <button type="button" className="button ghost compact" onClick={() => {
              setEditingMyImpression(false);
              setImpressionError('');
              setConfirmUnvisit(false);
            }}>Отмена</button>
            <button type="submit" className="button primary compact" disabled={busy || !impressionDraft.visitedOn || confirmUnvisit}>Сохранить</button>
          </div>
          {impressionError && <p className="form-error impression-inline-error">{impressionError}</p>}
          {!ratingSchemaReady && <p className="rating-migration-hint">Для сохранения оценок выполни supabase/migrate-v7.sql.</p>}
        </form>}
      </div>
    );
  };
  return <div className="place-detail">
    <div className="detail-topline">
      <span className="detail-tag"><Store size={13}/> Мак на карте</span>
      <div className="detail-actions">
        <button className="icon-button" title="Закрыть" onClick={onClose}><X size={18}/></button>
      </div>
    </div>
    <div className="detail-scroll-content">
      <div className="detail-title-row">
        <h3>{place.custom_name || 'Мак'}</h3>
        <div className="detail-title-actions">
          <button type="button" className={'detail-favorite-inline' + (isFavorite ? ' is-favorite' : '')}
            style={{ '--favorite-color': favoriteColor }}
            title={!favoriteSchemaReady ? 'Сначала выполни supabase/migrate-v28.sql' : isFavorite ? 'Убрать из избранного' : 'Добавить в избранное'}
            aria-label={isFavorite ? 'Убрать из избранного' : 'Добавить в избранное'}
            aria-pressed={isFavorite} aria-disabled={!favoriteSchemaReady}
            onClick={() => onToggleFavorite?.(place)}>
            <Heart size={15} fill={isFavorite ? 'currentColor' : 'none'}/>
          </button>
          {!editingDetails && <button className="detail-rename-button" type="button" title="Изменить название и адрес" aria-label="Изменить название и адрес" onClick={beginEditDetails}><Pencil size={14} /></button>}
          <button type="button" className="detail-share-inline" onClick={() => onShareToGroup?.(place)}
            title="Поделиться в сообщениях группы" aria-label="Поделиться в сообщениях группы"><MessageCircle size={14}/></button>
          <button className="detail-delete-inline" type="button" title="Убрать из моей коллекции" aria-label="Убрать из моей коллекции" onClick={() => onDelete(place)}><Trash2 size={14}/></button>
        </div>
      </div>
      <p className="detail-address">{formatLocationLine(place) || 'Адрес пока не указан'}</p>
      {editingDetails && <form className="place-details-edit" onSubmit={savePlaceDetails}>
        <label>Название мака
          <input autoFocus maxLength={40} value={nameDraft} onChange={event => setNameDraft(event.target.value)} placeholder="Название этого мака" />
        </label>
        <label>Город и адрес
          <input maxLength={240} value={locationDraft} readOnly aria-readonly="true"
            placeholder="Улица, дом, город, регион" />
        </label>
        <small>Адрес и положение мака общие для всех групп. Здесь можно изменить только название в текущей группе.</small>
        <div className="place-details-edit-actions">
          <button type="button" className="button ghost compact" onClick={() => setEditingDetails(false)}>Отмена</button>
          <button type="submit" className="button primary compact" disabled={busy || !nameDraft.trim()}>Сохранить</button>
        </div>
      </form>}
      <div className="detail-place-actions">
        <a className="detail-yandex" href={osmUrl} target="_blank" rel="noreferrer"><MapPin size={14}/> Открыть карту <ExternalLink size={13}/></a>
      </div>
      <div className="detail-divider"/>
      <div className="impression-summary">
        <div><b>Ваши впечатления</b><small><AnimatedNumber value={placeVisits.length}/> из <AnimatedNumber value={members.length}/> посетили · <AnimatedNumber value={totalVisitCount}/> {formatVisitCount(totalVisitCount).replace(/^\d+\s*/, '')}</small></div>
        <strong><Star size={15} fill="currentColor"/>{groupRating.average !== null ? <AnimatedNumber value={groupRating.average} decimals={1}/> : '—'}</strong>
      </div>
      {!ratingSchemaReady && <p className="rating-migration-hint">Для оценок и исправления создания групп выполни supabase/migrate-v7.sql в Supabase SQL Editor.</p>}
      <div className="rating-people-list">
        {impressionPersonCard(members.find(member => member.user_id === currentUser?.id), myVisit, myRating, true)}
        {friend && impressionPersonCard(friend, friendVisit, friendRating, false)}
      </div>

      <div className="detail-coords"><MapPin size={12}/> {Number(place.lat).toFixed(4)}, {Number(place.lng).toFixed(4)}</div>
    </div>
  </div>;
}


function RestaurantRow({
  place, visits, ratings, currentUserId, friendUserId,
  ratingMode, active, onClick
}) {
  const placeVisits = visits.filter(v => v.restaurant_id === place.id);
  const totalVisitCount = placeVisits.reduce((sum, visit) => sum + getVisitCount(visit), 0);
  const mine = placeVisits.some(v => v.user_id === currentUserId);
  const friend = placeVisits.some(v => v.user_id !== currentUserId);
  const status = mine && friend ? 'both' : mine ? 'mine' : friend ? 'friend' : 'planned';
  const placeRatings = ratings.filter(rating => rating.restaurant_id === place.id);
  const ratingAverage = getListRatingAverage(placeRatings, ratingMode, currentUserId, friendUserId);
  const mineRated = placeRatings.some(rating => rating.user_id === currentUserId && getRatingAverage(rating) !== null);
  const friendRated = placeRatings.some(rating => rating.user_id === friendUserId && getRatingAverage(rating) !== null);
  const ratingSource = ratingMode === 'mine'
    ? (mineRated ? 'Ты оценил' : '')
    : ratingMode === 'friend'
      ? (friendRated ? 'Друг оценил' : '')
      : mineRated && friendRated
        ? 'Оба оценили'
        : mineRated ? 'Ты оценил' : friendRated ? 'Друг оценил' : '';
  return <button className={cx('restaurant-row', active && 'active')} onClick={onClick}>
    <div className={cx('place-thumb', status)} title={
      status === 'both' ? `Были оба · ${formatVisitCount(totalVisitCount)}` : status === 'mine' ? `Был(а) ты · ${formatVisitCount(totalVisitCount)}` : status === 'friend' ? `Был(а) друг · ${formatVisitCount(totalVisitCount)}` : 'В списке · ещё не посещали'
    }><Store size={17} /></div>
    <div className="restaurant-main">
      <b>{place.custom_name || 'Мак'}</b>
      <span>{formatLocationLine(place) || 'Адрес не указан'}</span>
      {(totalVisitCount > 0 || ratingAverage !== null) && <div className="restaurant-row-meta">
        {totalVisitCount > 0 && <span className="restaurant-row-visits" title={formatVisitCount(totalVisitCount)} aria-label={formatVisitCount(totalVisitCount)}>
          <RotateCcw size={10} aria-hidden="true"/><AnimatedNumber value={totalVisitCount}/>
        </span>}
        {ratingAverage !== null && <>
          <span className="restaurant-row-rating"><Star size={11} fill="currentColor"/><AnimatedNumber value={ratingAverage} decimals={1}/></span>
          <span className="restaurant-row-rating-source">{ratingSource}</span>
        </>}
      </div>}
    </div>
  </button>;
}

function ShareModal({ collection, members, isDemo, onClose, onCopy, onOpenProfile }) {
  return <Modal title="Ваша группа" subtitle="Пригласи одного человека в вашу общую карту." onClose={onClose}>
    <div className="share-preview"><div className="share-avatars">{members.slice(0, 2).map((m, i) => <ProfileAvatar member={m} className="avatar" role={i === 0 ? 'mine' : 'friend'} key={m.user_id} onClick={() => onOpenProfile?.(m)} />)}</div><div><b>{collection?.name || 'МЗС'}</b><small>{members.length} / 2 участника</small></div><BadgeCheck size={18} /></div>
    <div className="invite-code-box"><span>КОД ПРИГЛАШЕНИЯ</span><div><strong>{collection?.invite_code || '—'}</strong><button className="button secondary compact" onClick={onCopy}><Copy size={14} /> Копировать</button></div></div>
    {isDemo ? <div className="demo-note"><Info size={15} /> Сейчас открыт локальный предпросмотр. Чтобы код работал у друга на другом устройстве, подключи Supabase и опубликуй сайт.</div> : <div className="demo-note"><ShieldCheck size={15} /> Код даёт доступ к общей коллекции. Передавай его только другу.</div>}
    <div className="modal-actions"><button className="button primary full" onClick={onCopy}><Share2 size={16} /> Скопировать код приглашения</button></div>
  </Modal>;
}


function SettingsModal({
  user, member, avatarSchemaReady, coverSchemaReady, colorSchemaReady, profileCustomizationSchemaReady, isDemo,
  notificationPermission, notificationPushReady, notificationPreferences,
  onEnableNotifications, onToggleNotification,
  onSaveName, onSaveAvatar, onRemoveAvatar, onSaveCover, onRemoveCover, onSaveColor, onSaveStatus, onSignOut, onClose,
  onOpenProfile
}) {
  const [avatarDraft, setAvatarDraft] = useState('');
  const [coverDraft, setCoverDraft] = useState('');
  const [nameDraft, setNameDraft] = useState(member?.display_name || user?.email?.split('@')[0] || '');
  const [colorDraft, setColorDraft] = useState(member?.color_hex || getMemberColor(member?.user_id));
  const [statusDraft, setStatusDraft] = useState(member?.status_text || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showMediaDeleteMenu, setShowMediaDeleteMenu] = useState(false);

  const currentName = member?.display_name || user?.email?.split('@')[0] || '';
  const currentColor = member?.color_hex || getMemberColor(member?.user_id);
  const currentStatus = member?.status_text || '';
  // Match the personal-statistics hero: the cover is the card background,
  // while the avatar remains a separate foreground identity element.
  const profileCardBackground = coverDraft || member?.cover_url || '';
  useEffect(() => setNameDraft(currentName), [currentName]);
  useEffect(() => setColorDraft(currentColor), [currentColor]);
  useEffect(() => setStatusDraft(currentStatus), [currentStatus]);
  useEffect(() => setCoverDraft(''), [member?.cover_path]);

  async function chooseCover(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true); setError('');
    try { setCoverDraft(await compressProfileCover(file)); }
    catch (chooseError) { setError(chooseError.message || 'Не удалось обработать обложку.'); }
    finally { setBusy(false); event.target.value = ''; }
  }
  async function saveCover() {
    if (!coverDraft) return;
    setBusy(true); setError('');
    try { await onSaveCover(coverDraft); setCoverDraft(''); }
    catch (saveError) { setError(saveError.message || 'Не удалось сохранить обложку.'); }
    finally { setBusy(false); }
  }
  async function removeCover() {
    setBusy(true); setError('');
    try { await onRemoveCover(); setCoverDraft(''); }
    catch (removeError) { setError(removeError.message || 'Не удалось удалить обложку.'); }
    finally { setBusy(false); }
  }

  async function chooseAvatar(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    try { setAvatarDraft(await compressAvatar(file)); setError(''); }
    catch (chooseError) { setError(chooseError.message || 'Не удалось обработать фото.'); }
    finally { event.target.value = ''; }
  }
  async function saveAvatar() {
    if (!avatarDraft) return;
    setBusy(true); setError('');
    try { await onSaveAvatar(avatarDraft); setAvatarDraft(''); }
    catch (saveError) { setError(saveError.message || 'Не удалось сохранить фото.'); }
    finally { setBusy(false); }
  }
  async function removeAvatar() {
    setBusy(true); setError('');
    try { await onRemoveAvatar(); setAvatarDraft(''); }
    catch (removeError) { setError(removeError.message || 'Не удалось удалить фото.'); }
    finally { setBusy(false); }
  }
  async function saveName() {
    const nextName = nameDraft.trim().replace(/\s+/g, ' ').slice(0, 24);
    if (!nextName || nextName === currentName) return;
    setBusy(true); setError('');
    try { await onSaveName(nextName); }
    catch (saveError) { setError(saveError.message || 'Не удалось изменить имя.'); }
    finally { setBusy(false); }
  }
  async function saveColor() {
    if (!colorDraft || colorDraft === currentColor) return;
    setBusy(true); setError('');
    try { await onSaveColor(colorDraft); }
    catch (saveError) { setError(saveError.message || 'Не удалось изменить цвет профиля.'); }
    finally { setBusy(false); }
  }
  async function saveStatus() {
    const status = statusDraft.trim().replace(/\s+/g, ' ').slice(0, 60);
    if (status === currentStatus) return;
    setBusy(true); setError('');
    try { await onSaveStatus(status); }
    catch (saveError) { setError(saveError.message || 'Не удалось обновить статус.'); }
    finally { setBusy(false); }
  }

  return <Modal title="Аккаунт" subtitle="Твой профиль и настройки" onClose={onClose}
    className="account-settings-modal" fixedHeader>
    <div className={cx('settings-profile', profileCardBackground && 'has-background')}>
      {profileCardBackground
        ? <img className="settings-profile-backdrop" src={profileCardBackground} alt="" draggable="false"/>
        : <div className="settings-profile-cover-placeholder" style={{ '--profile-accent': currentColor }} aria-hidden="true"/>}
      <div className="settings-profile-shade" aria-hidden="true"/>
      <div className="settings-profile-heading">
        <span className="settings-avatar-wrap">
          {avatarDraft
            ? <button type="button" className="profile-avatar profile-avatar-clickable settings-avatar"
                title="Открыть мой профиль" aria-label="Открыть мой профиль" onClick={() => onOpenProfile?.(member)}>
                <img src={avatarDraft} alt="Предпросмотр" />
              </button>
            : <ProfileAvatar member={member} className="settings-avatar" role="mine" fallback="Я" onClick={() => onOpenProfile?.(member)} />}
        </span>
        <div className="settings-profile-copy">
          <b>{member?.display_name || user?.email?.split('@')[0] || 'Мой профиль'}</b>
          <small>{user?.email || 'Локальный предпросмотр'}</small>
        </div>
      </div>
    </div>
    {!isDemo && !avatarSchemaReady && <p className="settings-avatar-hint">Для аватаров сначала выполни supabase/migrate-v10.sql в SQL Editor Supabase.</p>}
    <div className="settings-avatar-actions settings-profile-media-actions">
      <div className="settings-media-control">
        <label className="button secondary"><UserRound size={15}/> Аватар
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={chooseAvatar} disabled={isDemo || !avatarSchemaReady || busy}/>
        </label>
        {avatarDraft && <button type="button" className="button primary compact settings-icon-action" onClick={saveAvatar}
          disabled={busy} title="Сохранить аватар" aria-label="Сохранить аватар">
          {busy ? <LoaderCircle size={15} className="spin"/> : <Check size={16}/>}
        </button>}
      </div>
      <div className="settings-media-control">
        <label className="button secondary"><ImagePlus size={15}/> Фон
          <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" onChange={chooseCover}
            disabled={isDemo || !coverSchemaReady || busy}/>
        </label>
        {coverDraft && <button type="button" className="button primary compact settings-icon-action" onClick={saveCover}
          disabled={busy} title="Сохранить фон" aria-label="Сохранить фон">
          {busy ? <LoaderCircle size={15} className="spin"/> : <Check size={16}/>}
        </button>}
      </div>
      {(member?.avatar_path || member?.cover_path) && <div className="settings-media-delete">
        <button type="button" className="button ghost compact settings-icon-action"
          onClick={() => setShowMediaDeleteMenu(open => !open)}
          disabled={busy || isDemo}
          title="Удалить изображение" aria-label="Удалить изображение"
          aria-haspopup="menu" aria-expanded={showMediaDeleteMenu}>
          <Trash2 size={15}/>
        </button>
        {showMediaDeleteMenu && <div className="settings-media-delete-menu" role="menu" aria-label="Выбрать изображение для удаления">
          {member?.avatar_path && <button type="button" role="menuitem" onClick={() => { setShowMediaDeleteMenu(false); removeAvatar(); }}>
            <UserRound size={14}/> Удалить аватар
          </button>}
          {member?.cover_path && <button type="button" role="menuitem" onClick={() => { setShowMediaDeleteMenu(false); removeCover(); }}>
            <ImagePlus size={14}/> Удалить фон
          </button>}
        </div>}
      </div>}
    </div>
    {!avatarSchemaReady && !isDemo && <p className="settings-avatar-hint">Для аватара сначала выполни supabase/migrate-v10.sql в SQL Editor Supabase.</p>}
    {!coverSchemaReady && !isDemo && <p className="settings-avatar-hint">Для фона выполни supabase/migrate-v25.sql в SQL Editor Supabase.</p>}

    <section className="settings-name-section">
      <label htmlFor="settings-display-name">Имя в группах</label>
      <div className="settings-name-input-row">
        <input id="settings-display-name" type="text" maxLength={24} value={nameDraft}
          onChange={event => setNameDraft(event.target.value)} placeholder="Как тебя называть" />
        <button type="button" className="button primary compact settings-icon-action" onClick={saveName}
          disabled={busy || !nameDraft.trim() || nameDraft.trim().replace(/\s+/g, ' ').slice(0, 24) === currentName}
          title="Сохранить имя" aria-label="Сохранить имя">
          {busy ? <LoaderCircle size={16} className="spin"/> : <Check size={17}/>}
        </button>
      </div>
    </section>

    <section className="settings-status-section">
      <div className="settings-section-heading">
        <div><b>Статус</b></div>
      </div>
      <div className="settings-status-editor">
        <div className="settings-status-input-row">
          <input type="text" maxLength={60} value={statusDraft}
            onChange={event => setStatusDraft(event.target.value)}
            placeholder="Твой статус"/>
          <button type="button" className="button primary compact settings-icon-action" onClick={saveStatus}
            disabled={busy || (!profileCustomizationSchemaReady && !isDemo)
              || statusDraft.trim().replace(/\s+/g, ' ').slice(0, 60) === currentStatus}
            title="Сохранить статус" aria-label="Сохранить статус">
            {busy ? <LoaderCircle size={15} className="spin"/> : <Check size={16}/>}
          </button>
        </div>
      </div>
      {!profileCustomizationSchemaReady && !isDemo && <p className="settings-avatar-hint">Для статуса выполни supabase/migrate-v24.sql в SQL Editor Supabase.</p>}
    </section>

    <section className="settings-color-section">
      <div className="settings-section-heading">
        <div><b>Цвет профиля</b></div>
        <span className="settings-color-preview" style={{ backgroundColor: colorDraft }} />
      </div>
      <div className="settings-color-palette" role="group" aria-label="Выбор цвета профиля">
        {MEMBER_COLORS.map(color => <button
          type="button" key={color}
          className={colorDraft === color ? 'active' : ''}
          style={{ '--swatch-color': color }}
          title={color}
          aria-label={'Выбрать цвет ' + color}
          aria-pressed={colorDraft === color}
          disabled={!colorSchemaReady || busy}
          onClick={() => setColorDraft(color)}
        >{colorDraft === color && <Check size={13}/>}</button>)}
      </div>
      {!colorSchemaReady && !isDemo && <p className="settings-avatar-hint">Для персональных цветов выполни supabase/migrate-v11.sql в SQL Editor Supabase.</p>}
      <div className="settings-color-actions settings-icon-actions">
        <button type="button" className="button secondary compact settings-icon-action"
          onClick={() => setColorDraft(currentColor)} disabled={busy || colorDraft === currentColor}
          title="Сбросить цвет" aria-label="Сбросить цвет"><RotateCcw size={15}/></button>
        <button type="button" className="button primary compact settings-icon-action" onClick={saveColor}
          disabled={busy || !colorSchemaReady || colorDraft === currentColor}
          title="Сохранить цвет" aria-label="Сохранить цвет">
          {busy ? <LoaderCircle size={15} className="spin"/> : <Check size={16}/>}
        </button>
      </div>
    </section>

    <section className="settings-notifications-section">
      <div className="settings-section-heading">
        <div><b>Уведомления</b></div>
        {notificationPermission === 'denied' || notificationPermission === 'unsupported'
          ? <span className="settings-notification-status muted"><Bell size={13}/> Недоступны</span>
          : notificationPermission === 'granted' && notificationPushReady
            ? <span className="settings-notification-status"><Bell size={13}/> Подключены</span>
            : <button type="button" className="button secondary compact" onClick={onEnableNotifications} disabled={isDemo}>
                <Bell size={13}/> {notificationPermission === 'granted' ? 'Подключить' : 'Включить'}
              </button>}
      </div>
      <label className="settings-notification-option">
        <span><b>Сообщения</b><small>Групповые и личные сообщения</small></span>
        <input type="checkbox" checked={notificationPreferences.messages}
          disabled={notificationPermission === 'denied' || notificationPermission === 'unsupported' || isDemo}
          onChange={event => onToggleNotification('messages', event.target.checked)}/>
      </label>
      <label className="settings-notification-option">
        <span><b>История активности</b><small>Новые маки, посещения, оценки и изменения в группах</small></span>
        <input type="checkbox" checked={notificationPreferences.activity}
          disabled={notificationPermission === 'denied' || notificationPermission === 'unsupported' || isDemo}
          onChange={event => onToggleNotification('activity', event.target.checked)}/>
      </label>
    </section>

    {isDemo && <div className="demo-note"><Info size={15}/> В демо-режиме изменения профиля сохраняются только в этом браузере. Войди через аккаунт Supabase для синхронизации между устройствами.</div>}
    {error && <div className="form-error">{error}</div>}
    <div className="settings-bottom">
      <button type="button" className="button ghost" onClick={onClose}>Закрыть</button>
      <button type="button" className="button danger" onClick={onSignOut}><LogOut size={14}/> Выйти из аккаунта</button>
    </div>
    {!isDemo && user?.id && <div className="settings-account-id-footer">ID аккаунта — <code>{user.id}</code></div>}
  </Modal>;
}

function ConfirmDelete({ place, onCancel, onConfirm, busy }) {
  return <Modal title="Убрать мак из твоей коллекции?" subtitle="Он останется на общей карте, если друг тоже его сохранил. Дата первого посещения, впечатления и оценка будут удалены." onClose={onCancel}>
    <div className="delete-summary"><div className="place-thumb not-visited"><Store size={18} /></div><div><b>{place.name}</b><small>{[place.city, place.address].filter(Boolean).join(', ')}</small></div></div>
    <div className="modal-actions"><button className="button ghost" onClick={onCancel}>Оставить</button><button className="button danger" onClick={onConfirm} disabled={busy}>{busy ? 'Убираю…' : 'Убрать у себя'} <Trash2 size={15} /></button></div>
  </Modal>;
}


function GroupChatModal({
  collection, currentUserId, messages, ready, busy, isDemo,
  notificationPermission, notificationPushReady, notificationPreferences, onSend, onEditMessage, onDeleteMessage,
  onSharePlace, onOpenPlace, onEnableNotifications, onClose,
  mode, onModeChange, groups, groupMembers, targetUserId, onSelectUser, onlineMemberIds, presenceReady,
  directUnreadCounts = {}, restaurants = [], visits = [], onOpenProfile
}) {
  const [draft, setDraft] = useState('');
  const [replyingTo, setReplyingTo] = useState(null);
  const [editingMessageId, setEditingMessageId] = useState(null);
  const [showPlacePicker, setShowPlacePicker] = useState(false);
  const [typingUserId, setTypingUserId] = useState(null);
  const [contextMenu, setContextMenu] = useState(null);
  const [replySwipe, setReplySwipe] = useState(null);
  const messageTouchRef = useRef(null);
  const longPressTimerRef = useRef(null);
  const messageListRef = useRef(null);
  const messageListStateRef = useRef({ conversationKey: null, knownMessageIds: new Set(), initialized: false });
  const wasNearBottomRef = useRef(true);
  const [animatedMessageId, setAnimatedMessageId] = useState(null);
  const [showNewMessagesButton, setShowNewMessagesButton] = useState(false);
  const typingChannelRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const people = [...new Map(groupMembers.filter(member => member.user_id !== currentUserId).map(member => [member.user_id, member])).values()]
    .map((person, index) => ({ person, index }))
    .sort((a, b) => {
      const unreadDifference = (Number(directUnreadCounts[b.person.user_id]) || 0)
        - (Number(directUnreadCounts[a.person.user_id]) || 0);
      return unreadDifference || a.index - b.index;
    })
    .map(({ person }) => person);
  const selectedPerson = people.find(member => member.user_id === targetUserId);
  const onlineSet = new Set(onlineMemberIds || []);
  const activeGroupUserIds = new Set(groupMembers
    .filter(member => !collection?.id || member.collection_id === collection.id)
    .map(member => member.user_id));
  const activeGroupOnlineCount = [...activeGroupUserIds].filter(id => onlineSet.has(id)).length;
  const canCompose = mode !== 'people' || Boolean(targetUserId);
  const personPresence = id => !presenceReady ? 'Статус не определён' : onlineSet.has(id) ? 'В сети' : 'Не в сети';
  const shareTarget = mode === 'people'
    ? groupMembers.find(member => member.user_id === targetUserId && member.collection_id === collection?.id)
    : groupMembers.find(member => member.user_id !== currentUserId && member.collection_id === collection?.id);
  const ownVisitedIds = new Set(visits.filter(visit => visit.user_id === currentUserId).map(visit => visit.restaurant_id));
  const targetVisitedIds = new Set(visits.filter(visit => visit.user_id === shareTarget?.user_id).map(visit => visit.restaurant_id));
  const shareablePlaces = restaurants.filter(place => ownVisitedIds.has(place.id) && !targetVisitedIds.has(place.id));
  const visibleMessages = messages.filter(message => !message.deleted_at);
  const conversationKey = mode === 'people'
    ? 'people:' + (targetUserId || '')
    : 'group:' + (collection?.id || '');
  const selectedReply = replyingTo
    ? (messages.find(message => message.id === replyingTo.id) || replyingTo)
    : null;

  const typingTopic = mode === 'people'
    ? (targetUserId ? 'dm-' + [currentUserId, targetUserId].sort().join('-') : '')
    : 'group-' + (collection?.id || '');

  // Grow the composer naturally for multiline drafts. Once it reaches the
  // limit, keep scrolling available but hide the browser's scrollbar chrome.
  useEffect(() => {
    const textarea = document.querySelector('.chat-composer textarea');
    if (!textarea) return;
    const maxHeight = 90;
    textarea.style.height = '42px';
    const nextHeight = Math.min(textarea.scrollHeight, maxHeight);
    textarea.style.height = Math.max(42, nextHeight) + 'px';
    textarea.style.overflowY = textarea.scrollHeight > maxHeight ? 'auto' : 'hidden';
  }, [draft, conversationKey]);

  useEffect(() => {
    const node = messageListRef.current;
    if (!node) return;

    const tracker = messageListStateRef.current;
    if (tracker.conversationKey !== conversationKey) {
      messageListStateRef.current = {
        conversationKey,
        knownMessageIds: ready ? new Set(visibleMessages.map(message => message.id)) : new Set(),
        initialized: Boolean(ready)
      };
      wasNearBottomRef.current = true;
      setAnimatedMessageId(null);
      setShowNewMessagesButton(false);
      if (ready) {
        requestAnimationFrame(() => {
          if (messageListRef.current === node) node.scrollTop = node.scrollHeight;
        });
      }
      return;
    }

    const state = messageListStateRef.current;
    if (!ready) {
      state.knownMessageIds = new Set();
      state.initialized = false;
      return;
    }

    // Initial history load and conversation switches should land at the end
    // without animating every historical message.
    if (!state.initialized) {
      state.knownMessageIds = new Set(visibleMessages.map(message => message.id));
      state.initialized = true;
      wasNearBottomRef.current = true;
      requestAnimationFrame(() => {
        if (messageListRef.current === node) node.scrollTop = node.scrollHeight;
      });
      return;
    }

    const newMessages = visibleMessages.filter(message => !state.knownMessageIds.has(message.id));
    state.knownMessageIds = new Set(visibleMessages.map(message => message.id));
    if (!newMessages.length) return;

    const newestMessage = newMessages[newMessages.length - 1];
    setAnimatedMessageId(newestMessage.id);
    if (wasNearBottomRef.current || newestMessage.sender_id === currentUserId) {
      wasNearBottomRef.current = true;
      setShowNewMessagesButton(false);
      requestAnimationFrame(() => {
        const list = messageListRef.current;
        if (list) list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
      });
    } else {
      setShowNewMessagesButton(true);
    }
  }, [messages, ready, conversationKey, currentUserId]);

  function handleMessageListScroll(event) {
    const node = event.currentTarget;
    const nearBottom = node.scrollHeight - node.clientHeight - node.scrollTop < 78;
    wasNearBottomRef.current = nearBottom;
    if (nearBottom) setShowNewMessagesButton(false);
  }

  function scrollToLatestMessage() {
    const node = messageListRef.current;
    if (!node) return;
    wasNearBottomRef.current = true;
    setShowNewMessagesButton(false);
    node.scrollTo({ top: node.scrollHeight, behavior: 'smooth' });
  }

  useEffect(() => {
    if (!ready || isDemo || !supabase || !currentUserId || !typingTopic) {
      setTypingUserId(null);
      return undefined;
    }
    let alive = true;
    const channel = supabase.channel('mzs-typing-' + typingTopic);
    typingChannelRef.current = channel;
    channel.on('broadcast', { event: 'typing' }, event => {
      const payload = event?.payload || {};
      if (!alive || !payload.userId || payload.userId === currentUserId) return;
      if (payload.typing) {
        setTypingUserId(payload.userId);
        if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = setTimeout(() => setTypingUserId(null), 2200);
      } else {
        setTypingUserId(null);
      }
    }).subscribe();
    return () => {
      alive = false;
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingChannelRef.current = null;
      supabase.removeChannel(channel);
    };
  }, [ready, isDemo, currentUserId, typingTopic]);

  function announceTyping(typing) {
    const channel = typingChannelRef.current;
    if (channel) channel.send({
      type: 'broadcast',
      event: 'typing',
      payload: { userId: currentUserId, typing: Boolean(typing) }
    });
  }

  function handleDraftChange(event) {
    const value = event.target.value;
    setDraft(value);
    if (value.trim() && !editingMessageId) {
      announceTyping(true);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => announceTyping(false), 1400);
    } else {
      announceTyping(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    const value = draft.trim();
    if (!value || busy || !ready || !canCompose) return;
    announceTyping(false);
    let sent = false;
    if (editingMessageId) {
      sent = await onEditMessage(editingMessageId, value);
    } else {
      sent = await onSend(value, replyingTo?.id || null);
    }
    if (sent) {
      setDraft('');
      setReplyingTo(null);
      setEditingMessageId(null);
    }
  }

  async function sharePlace(place) {
    const sent = await onSharePlace(place);
    if (sent) setShowPlacePicker(false);
  }

  function handleComposerKeyDown(event) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent?.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  function openMessageMenu(message, x, y) {
    if (!message || message.deleted_at) return;
    const menuWidth = 190;
    const menuHeight = message.sender_id === currentUserId ? 156 : 64;
    setContextMenu({
      message,
      x: Math.max(8, Math.min(Number(x) || 8, window.innerWidth - menuWidth - 8)),
      y: Math.max(8, Math.min(Number(y) || 8, window.innerHeight - menuHeight - 8))
    });
  }

  function startMessageTouch(event, message) {
    const touch = event.touches?.[0];
    if (!touch) return;
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    setReplySwipe(null);
    messageTouchRef.current = {
      message,
      x: touch.clientX,
      y: touch.clientY,
      longPressed: false,
      moved: false,
      swiping: false
    };
    longPressTimerRef.current = setTimeout(() => {
      const gesture = messageTouchRef.current;
      if (!gesture || gesture.moved) return;
      gesture.longPressed = true;
      openMessageMenu(message, gesture.x, gesture.y);
    }, 520);
  }

  function moveMessageTouch(event) {
    const gesture = messageTouchRef.current;
    const touch = event.touches?.[0];
    if (!gesture || !touch || gesture.longPressed) return;
    const dx = touch.clientX - gesture.x;
    const dy = touch.clientY - gesture.y;
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
      gesture.moved = true;
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    }

    // A deliberate horizontal swipe to the left tracks the finger. Vertical
    // movement remains native scrolling and never starts the reply gesture.
    if (dx < -8 && Math.abs(dx) > Math.abs(dy) * 1.15) {
      gesture.swiping = true;
      const distance = Math.min(66, Math.max(0, -dx));
      gesture.distance = distance;
      setReplySwipe({ messageId: gesture.message.id, distance });
    } else if (gesture.swiping) {
      gesture.swiping = false;
      gesture.distance = 0;
      setReplySwipe(null);
    }
  }

  function endMessageTouch(event, message) {
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    const gesture = messageTouchRef.current;
    messageTouchRef.current = null;
    const touch = event.changedTouches?.[0];
    const dx = touch && gesture ? touch.clientX - gesture.x : 0;
    const dy = touch && gesture ? touch.clientY - gesture.y : 0;
    const shouldReply = Boolean(gesture && !gesture.longPressed && gesture.swiping
      && dx <= -62 && Math.abs(dy) < 54 && !message.deleted_at);
    setReplySwipe(null);
    if (shouldReply) beginReply(message);
  }

  // Use the native capture phase for desktop context menus. This runs before
  // nested components or browser defaults can consume the right-click event.
  useEffect(() => {
    const handleNativeContextMenu = event => {
      const list = messageListRef.current;
      const target = event.target instanceof Element ? event.target : null;
      const row = target?.closest('[data-message-id]');
      if (!list || !row || !list.contains(row)) return;
      const message = messages.find(item => item.id === row.getAttribute('data-message-id'));
      if (!message || message.deleted_at) return;
      event.preventDefault();
      event.stopPropagation();
      openMessageMenu(message, event.clientX, event.clientY);
    };
    document.addEventListener('contextmenu', handleNativeContextMenu, true);
    return () => document.removeEventListener('contextmenu', handleNativeContextMenu, true);
  }, [messages]);

  useEffect(() => {
    if (!contextMenu) return undefined;
    const closeMenu = event => {
      if (event.target instanceof Element && event.target.closest('.chat-message-context-menu')) return;
      setContextMenu(null);
    };
    const closeOnEscape = event => {
      if (event.key === 'Escape') setContextMenu(null);
    };
    document.addEventListener('pointerdown', closeMenu);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeMenu);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [contextMenu]);

  useEffect(() => () => {
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
  }, []);

  function beginEdit(message) {
    setContextMenu(null);
    setEditingMessageId(message.id);
    setReplyingTo(null);
    setDraft(message.body || '');
    setShowPlacePicker(false);
  }

  function cancelComposerMode() {
    setContextMenu(null);
    setEditingMessageId(null);
    setReplyingTo(null);
    setDraft('');
    announceTyping(false);
  }

  function beginReply(message) {
    setContextMenu(null);
    setReplyingTo(message);
    setEditingMessageId(null);
    setShowPlacePicker(false);
    const input = document.querySelector('.chat-composer textarea');
    if (input) input.focus();
  }

  const typingName = typingUserId
    ? (groupMembers.find(member => member.user_id === typingUserId)?.display_name || 'Участник') + ' печатает…'
    : '';

  return <><Modal title="Сообщения"
    subtitle={mode === 'people' ? (selectedPerson?.display_name || 'Личные диалоги') : (collection?.name || 'Эта группа')}
    onClose={onClose} wide className="chat-modal">
    <div className="group-chat">
      <div className="chat-section-tabs" role="group" aria-label="Раздел сообщений">
        <button type="button" className={mode === 'group' ? 'active' : ''} onClick={() => { cancelComposerMode(); onModeChange('group'); }}>Эта группа</button>
        <button type="button" className={mode === 'people' ? 'active' : ''} onClick={() => { cancelComposerMode(); onModeChange('people'); }}>Личные диалоги</button>
      </div>

      {mode === 'people' && <div className="chat-target-list chat-people-list">
        {people.length ? people.map(person => {
          const sharedGroups = groups.filter(group =>
            groupMembers.some(row => row.collection_id === group.id && row.user_id === person.user_id)
          ).map(group => group.name).filter(Boolean).join(' · ');
          const online = onlineSet.has(person.user_id);
          const unreadCount = Number(directUnreadCounts[person.user_id]) || 0;
          return <div key={person.user_id}
            className={cx('chat-person-entry', targetUserId === person.user_id && 'active', unreadCount > 0 && 'has-unread')}>
            <button type="button" className="chat-person-open"
              onClick={() => { cancelComposerMode(); onSelectUser(person.user_id); }}>
              <ProfileAvatar member={person} className="chat-directory-avatar" fallback="?"/>
              <span className="chat-person-info">
                <b>{person.display_name || 'Участник'}</b>
                <small>{sharedGroups || 'Участник твоей сети'}</small>
              </span>
              {unreadCount > 0 && <span className="chat-person-unread" aria-label={unreadCount + ' непрочитанных сообщений'} title={unreadCount + ' непрочитанных сообщений'}>
                <i aria-hidden="true"/><b>{unreadCount > 99 ? '99+' : unreadCount}</b>
              </span>}
              <span className="chat-person-status">
                <i className={cx('chat-presence-dot', presenceReady && online && 'online')}/>
                {personPresence(person.user_id)}
              </span>
            </button>
          </div>;
        }) : <div className="chat-list-empty">В твоих группах пока нет других участников.</div>}
      </div>}

      {!canCompose ? <div className="chat-first-message chat-no-dialog">
        <div className="chat-empty-icon"><Users size={23}/></div>
        <b>Выбери собеседника</b>
        <span>Все участники твоих групп собраны здесь. Статусы онлайн обновляются автоматически.</span>
      </div> : <>
        {!ready ? <div className="chat-unavailable">
          <div className="chat-empty-icon"><MessageCircle size={25}/></div>
          <b>{isDemo ? 'Чат работает в аккаунте' : 'Нужно обновить структуру чата'}</b>
          <p>{isDemo ? 'Переписка синхронизируется через Supabase и доступна после входа в аккаунт.' : 'Чат пока недоступен. Попробуй открыть его позже или сообщи администратору.'}</p>
        </div> : <>
          <div className="chat-toolbar">
            <div className="chat-context">
              <span className={cx('chat-presence-dot', presenceReady && (mode === 'people' ? onlineSet.has(targetUserId) : activeGroupOnlineCount > 0) && 'online')}/>
              <span className="chat-context-copy">
                <b>{mode === 'people' ? (selectedPerson?.display_name || 'Личные сообщения') : (collection?.name || 'Эта группа')}</b>
                <small>{mode === 'people'
                  ? (targetUserId ? personPresence(targetUserId) : 'Выбери собеседника')
                  : presenceReady ? activeGroupOnlineCount + ' из ' + activeGroupUserIds.size + ' участников в сети' : 'Подключаем статусы участников…'}</small>
              </span>
            </div>
            {!notificationPreferences.messages
              ? <span className="chat-notification-muted">Уведомления выключены</span>
              : notificationPermission === 'denied' || notificationPermission === 'unsupported'
                ? <span className="chat-notification-muted">Push недоступен</span>
                : notificationPermission === 'granted' && notificationPushReady
                  ? <span className="chat-notification-enabled"><Bell size={13}/> Push подключён</span>
                  : <button type="button" className="chat-notification-button" onClick={onEnableNotifications}>
                      <Bell size={13}/> {notificationPermission === 'granted' ? 'Подключить' : 'Уведомления'}
                    </button>}
          </div>


          <div className="chat-message-viewport">
            <div className="chat-message-list" ref={messageListRef} onScroll={handleMessageListScroll}>
            {visibleMessages.length ? visibleMessages.map(message => {
              const own = message.sender_id === currentUserId;
              const sender = groupMembers.find(member => member.user_id === message.sender_id) || {
                user_id: message.sender_id, display_name: own ? 'Ты' : 'Участник'
              };
              const reply = message.reply_to_id ? messages.find(item => item.id === message.reply_to_id) : null;
              const replySender = reply ? groupMembers.find(member => member.user_id === reply.sender_id) : null;
              const createdAt = message.created_at ? new Date(message.created_at) : null;
              const timestamp = createdAt && !Number.isNaN(createdAt.getTime())
                ? createdAt.toLocaleDateString('ru-RU', { day:'2-digit', month:'2-digit', year:'numeric' })
                  + ' в ' + createdAt.toLocaleTimeString('ru-RU', { hour:'2-digit', minute:'2-digit' })
                : '';
              const swipeDistance = replySwipe?.messageId === message.id ? replySwipe.distance : 0;
              return <div className={'chat-message-row ' + (own ? 'own' : 'incoming')
                + (message.id === animatedMessageId ? ' message-enter' : '')
                + (swipeDistance > 0 ? ' reply-swipe-active' : '')} key={message.id}
                data-message-id={message.id}
                style={{ '--chat-reply-swipe-offset': String(-swipeDistance) + 'px' }}
                onTouchStart={event => startMessageTouch(event, message)}
                onTouchMove={moveMessageTouch}
                onTouchEnd={event => endMessageTouch(event, message)}
                onTouchCancel={() => {
                  if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
                  messageTouchRef.current = null;
                  setReplySwipe(null);
                }}>
                <button type="button" className="chat-message-avatar-button"
                  onClick={event => { event.stopPropagation(); onOpenProfile?.(sender); }}
                  onTouchStart={event => event.stopPropagation()}
                  onTouchMove={event => event.stopPropagation()}
                  onTouchEnd={event => event.stopPropagation()}
                  onTouchCancel={event => event.stopPropagation()}
                  aria-label={'Открыть профиль: ' + (sender.display_name || (own ? 'Ты' : 'Участник'))}>
                  <ProfileAvatar member={sender} className="chat-message-avatar" fallback={own ? 'Я' : '?'}/>
                </button>
                <div className="chat-message-stack">
                  <span className="chat-swipe-reply-indicator" aria-hidden="true"
                    style={{ opacity: Math.min(1, swipeDistance / 48), transform: 'translateY(-50%) scale(' + (0.72 + Math.min(1, swipeDistance / 48) * 0.28) + ')' }}>
                    <Reply size={15}/>
                  </span>
                  <div className="chat-message-bubble" style={{ '--chat-user-color': personColor(sender) }}>
                    <div className="chat-message-heading">
                      <b>{sender.display_name || (own ? 'Ты' : 'Участник')}</b>
                      {timestamp && <time dateTime={message.created_at}>{timestamp}</time>}
                      {message.edited_at && <small>изменено</small>}
                    </div>
                    {message.reply_to_id && (!reply || !reply.deleted_at) && <div className="chat-reply-quote">
                      <strong>{replySender?.display_name || (reply?.sender_id === currentUserId ? 'Ты' : 'Ответ на сообщение')}</strong>
                      <span>{reply ? (reply.message_type === 'place' ? 'Мак: ' + (reply.shared_place_name || 'Общее место') : reply.body) : 'Сообщение из переписки'}</span>
                    </div>}
                    {message.message_type === 'place'
                      ? <div className="chat-shared-place">
                          <span className="chat-shared-eyebrow"><MapPin size={11}/> МАК ДЛЯ ПОСЕЩЕНИЯ</span>
                          <strong>{message.shared_place_name || 'Мак'}</strong>
                          {message.shared_place_location && <small>{message.shared_place_location}</small>}
                          <button type="button" onClick={() => onOpenPlace?.(message.shared_place_id)}>Открыть место <ArrowRight size={13}/></button>
                        </div>
                      : <p>{message.body}</p>}
                  </div>
                </div>
              </div>;
            }) : <div className="chat-first-message">
              <div className="chat-empty-icon"><MessageCircle size={24}/></div>
              <b>Пока тихо</b>
              <span>Напиши первым. Возможно, именно здесь начнётся план следующей поездки за маком.</span>
            </div>}
            </div>
            {showNewMessagesButton && <button type="button" className="chat-new-messages-button" onClick={scrollToLatestMessage}>
              <ChevronDown size={15}/><span>Новое сообщение</span>
            </button>}
          </div>

          {contextMenu && typeof document !== 'undefined' && createPortal(
            <div className="chat-message-menu-portal">
              <div className="chat-message-context-menu" role="menu"
                style={{ left: contextMenu.x, top: contextMenu.y }}>
                <button type="button" role="menuitem" onClick={() => beginReply(contextMenu.message)}>
                  <Reply size={15}/><span>Ответить</span>
                </button>
                {contextMenu.message.sender_id === currentUserId && contextMenu.message.message_type !== 'place' && <>
                  <button type="button" role="menuitem" onClick={() => beginEdit(contextMenu.message)}>
                    <Pencil size={14}/><span>Редактировать</span>
                  </button>
                  <button type="button" role="menuitem" className="danger" onClick={() => {
                    const id = contextMenu.message.id;
                    setContextMenu(null);
                    if (window.confirm('Удалить это сообщение?')) onDeleteMessage(id);
                  }}>
                    <Trash2 size={14}/><span>Удалить</span>
                  </button>
                </>}
              </div>
            </div>,
            document.body
          )}

          {showPlacePicker && <div className="chat-place-picker">
            <div className="chat-place-picker-head"><b>Поделиться маком</b><button type="button" onClick={() => setShowPlacePicker(false)} aria-label="Закрыть"><X size={15}/></button></div>
            {shareablePlaces.length ? shareablePlaces.map(place => <button type="button" className="chat-place-option" key={place.id} onClick={() => sharePlace(place)}>
              <span><strong>{place.custom_name || place.name || 'Мак'}</strong><small>{formatLocationLine(place) || 'Адрес не указан'}</small></span><Share2 size={14}/>
            </button>) : <p className="chat-place-empty">Пока нет маков, которые ты уже посетил, а собеседник ещё нет.</p>}
          </div>}

          {(replyingTo || editingMessageId) && <div className="chat-composer-context">
            <div><b>{editingMessageId ? 'Редактирование сообщения' : 'Ответ на сообщение'}</b>
              {(editingMessageId || !selectedReply?.deleted_at) && <small>{editingMessageId ? 'Изменения увидит собеседник' : selectedReply?.body || selectedReply?.shared_place_name || 'Мак'}</small>}
            </div>
            <button type="button" onClick={cancelComposerMode} aria-label="Отменить"><X size={15}/></button>
          </div>}
          {typingName && <div className="chat-typing-line"><i/><span>{typingName}</span></div>}
          <form className="chat-composer" onSubmit={submit}>
            <textarea value={draft} onChange={handleDraftChange}
              onKeyDown={handleComposerKeyDown} rows={1} maxLength={2000}
              placeholder={editingMessageId ? 'Измени сообщение…' : 'Написать сообщение…'} aria-label="Текст сообщения"/>
            <div className="chat-composer-actions">
              <button type="button" className={'chat-share-place-button' + (showPlacePicker ? ' active' : '')} title="Поделиться маком"
                aria-label="Поделиться маком" disabled={!shareablePlaces.length}
                onClick={() => setShowPlacePicker(old => !old)}><MapPin size={18}/></button>
              <button type="submit" className="button primary"
                disabled={!draft.trim() || busy || !ready}
                title={editingMessageId ? 'Сохранить сообщение' : 'Отправить сообщение'}
                aria-label={busy ? 'Сохранение сообщения' : editingMessageId ? 'Сохранить сообщение' : 'Отправить сообщение'}>
                {busy ? <LoaderCircle size={17} className="spin"/> : editingMessageId ? <Check size={17}/> : <Send size={17}/>}
                <span>{busy ? 'Сохранение…' : editingMessageId ? 'Сохранить' : 'Отправить'}</span>
              </button>
            </div>
          </form>
        </>}
      </>}
    </div>
  </Modal>

  </>;
}

function KeyboardShortcutsModal({ onClose }) {
  const rows = [
    ['N', 'Добавить мак и выбрать точку на карте'],
    ['/','Перейти к поиску по адресам'],
    ['F','Включить или выключить полноэкранную карту'],
    ['?','Показать эту подсказку'],
    ['Esc','Закрыть активное окно или выйти из полноэкранного режима']
  ];
  return <Modal title="Горячие клавиши" subtitle="Работают, когда курсор не находится в поле ввода." onClose={onClose}>
    <div className="hotkey-list">
      {rows.map(([key, label]) => <div className="hotkey-row" key={key}><kbd>{key}</kbd><span>{label}</span></div>)}
    </div>
  </Modal>;
}

function PersonalStatsCharts({ totalPlaces = 0, visits = [], ratings = [] }) {
  const visitedCount = new Set(visits.map(visit => visit.restaurant_id).filter(Boolean)).size;
  const progress = totalPlaces ? Math.min(1, visitedCount / totalPlaces) : 0;
  const circumference = 2 * Math.PI * 37;
  const months = Array.from({ length: 6 }, (_, index) => {
    const date = new Date();
    date.setDate(1);
    date.setMonth(date.getMonth() - (5 - index));
    return {
      key: date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0'),
      label: date.toLocaleDateString('ru-RU', { month: 'short' }).replace('.', '')
    };
  });
  const monthlyCounts = months.map(month => visits.reduce((sum, visit) => {
    const raw = visit.visited_on || visit.created_at;
    return raw && String(raw).slice(0, 7) === month.key ? sum + getVisitCount(visit) : sum;
  }, 0));
  const maxMonth = Math.max(1, ...monthlyCounts);
  const ratingCounts = [1, 2, 3, 4, 5].map(score => ratings.filter(rating => {
    const average = getRatingAverage(rating);
    return average !== null && Math.round(average) === score;
  }).length);
  const totalRatedReviews = ratingCounts.reduce((sum, count) => sum + count, 0);

  return <section className="stats-personal-charts">
    <div className="stats-chart-card stats-progress-card">
      <div className="stats-chart-heading">
        <b>Прогресс по карте</b>
        <small>Доля посещённых маков</small>
      </div>
      <div className="stats-progress-layout">
        <svg className="stats-progress-ring" viewBox="0 0 100 100" role="img" aria-label={'Посещено ' + visitedCount + ' из ' + totalPlaces + ' маков в списке'}>
          <circle cx="50" cy="50" r="37" fill="none" stroke="rgba(255,255,255,.09)" strokeWidth="9"/>
          <circle cx="50" cy="50" r="37" fill="none" stroke="#e9786c" strokeWidth="9" strokeLinecap="round"
            strokeDasharray={String(circumference * progress) + ' ' + circumference} transform="rotate(-90 50 50)"/>
          <text x="50" y="47" textAnchor="middle" className="stats-ring-value">{Math.round(progress * 100)}%</text>
          <text x="50" y="60" textAnchor="middle" className="stats-ring-caption">посещено</text>
        </svg>
        <div className="stats-progress-copy">
          <span className="stats-progress-eyebrow">Посещено</span>
          <strong className="stats-progress-count"><AnimatedNumber value={visitedCount}/> <small>/ <AnimatedNumber value={totalPlaces}/></small></strong>
          <span className="stats-progress-caption">{totalPlaces ? 'маков из всей карты' : 'В этой карте пока нет маков'}</span>
        </div>
      </div>
    </div>
    <div className="stats-chart-card">
      <div className="stats-chart-heading"><b>Посещения по месяцам</b><small>Последние шесть месяцев</small></div>
      <div className="stats-month-bars">
        {months.map((month, index) => <div className="stats-month-column" key={month.key}>
          <span>{monthlyCounts[index] ? <AnimatedNumber value={monthlyCounts[index]}/> : ''}</span>
          <div className="stats-month-track"><i style={{ height: Math.max(4, monthlyCounts[index] / maxMonth * 100) + '%' }}/></div>
          <small>{month.label}</small>
        </div>)}
      </div>
    </div>
    <div className="stats-chart-card stats-rating-distribution-card">
      <div className="stats-chart-heading">
        <b>Оценки по звёздам</b>
        <small>Распределение оценок по пятибалльной шкале.</small>
      </div>
      {totalRatedReviews ? <div className="stats-rating-bars">
        {ratingCounts.map((count, index) => <div className="stats-rating-row" key={index}>
          <b>{index + 1}★</b>
          <div><i style={{ width: (count / totalRatedReviews * 100) + '%' }}/></div>
          <small><AnimatedNumber value={count}/> · <AnimatedNumber value={Math.round(count / totalRatedReviews * 100)}/> %</small>
        </div>)}
      </div> : <div className="stats-distribution-empty">Пока нет оценок.</div>}
      <div className="stats-chart-foot"><span>Всего оценок</span><strong className="stats-total-ratings-value"><AnimatedNumber value={totalRatedReviews}/></strong></div>
    </div>
  </section>;
}

function TasteHeatmap({ ratings = [], comparisonRatings = [], title = 'Карта вкусов', comparisonLabel = 'Другие участники' }) {
  const axes = [
    { key:'room', label:'Интерьер' },
    { key:'location', label:'Расположение' },
    { key:'food', label:'Еда' },
    { key:'vibe', label:'Атмосфера' }
  ];
  const averageFor = (rows,key) => {
    const values = rows.map(row => Number(row[key])).filter(value => Number.isFinite(value) && value >= 1 && value <= 5);
    return values.length ? values.reduce((sum,value)=>sum+value,0)/values.length : null;
  };
  const values = axes.map(axis=>averageFor(ratings,axis.key));
  const otherValues = axes.map(axis=>averageFor(comparisonRatings,axis.key));
  const hasValues = values.some(value=>value!==null);
  const hasOther = otherValues.some(value=>value!==null);
  return <section className="stats-taste-heatmap">
    <div className="stats-taste-heatmap-head">
      <div><b>{title}</b><small>Средняя оценка по четырём критериям</small></div>

    </div>
    {!hasValues ? <div className="stats-taste-empty">Пока недостаточно оценок для карты вкусов.</div> :
      <div className="stats-taste-tile-grid">
        {axes.map((axis,index)=>{
          const value=values[index], other=otherValues[index];
          return <div className="stats-taste-tile" key={axis.key} style={{'--taste-strength':value===null?0:value/5}}>
            <div className="stats-taste-tile-top"><span>{axis.label}</span><strong>{value===null?'—':<AnimatedNumber value={value} decimals={1}/>}<small>/5</small></strong></div>
            <div className="stats-taste-tile-track"><i style={{width:(value===null?0:value/5*100)+'%'}}/></div>
            {hasOther && <small className="stats-taste-compare">{other===null?'У других —':<>{comparisonLabel}: <AnimatedNumber value={other} decimals={1}/></>}</small>}
          </div>;
        })}
      </div>}
  </section>;
}

function StatsFavoritePlaces({ favorites = [], restaurants = [], members = [], personalUserId = null, title = 'Избранное', onOpenPlace }) {
  const personalMode = personalUserId !== null && personalUserId !== undefined;
  const [expanded, setExpanded] = useState(false);
  const scopedFavorites = personalMode ? favorites.filter(item => item.user_id === personalUserId) : favorites;
  const placeById = new Map(restaurants.map(place => [place.id, place]));
  const grouped = new Map();
  scopedFavorites.forEach(favorite => {
    if (!favorite.restaurant_id || !placeById.has(favorite.restaurant_id)) return;
    const item = grouped.get(favorite.restaurant_id) || { place: placeById.get(favorite.restaurant_id), users: new Map(), latest: '' };
    if (favorite.user_id) item.users.set(favorite.user_id, favorite);
    if (String(favorite.created_at || '') > item.latest) item.latest = String(favorite.created_at || '');
    grouped.set(favorite.restaurant_id, item);
  });
  const items = [...grouped.values()].sort((a, b) =>
    personalMode ? b.latest.localeCompare(a.latest) : b.users.size - a.users.size || b.latest.localeCompare(a.latest)
  );
  const visibleItems = expanded ? items : items.slice(0, 5);
  return <section className="stats-favorite-section">
    <div className="stats-favorite-heading">
      <div><b>{title}</b></div>
      <strong>{items.length}<small>мест</small></strong>
    </div>
    {!items.length
      ? <div className="stats-favorite-empty"><Heart size={17}/><span>{personalMode ? 'Пока нет сохранённых маков.' : 'Пока никто не добавил маки в избранное.'}</span></div>
      : <div className="stats-favorite-list">
        {visibleItems.map(item => {
          const itemMembers = [...item.users.keys()].map(userId =>
            members.find(member => member.user_id === userId) || { user_id: userId, display_name: 'Участник' }
          );
          const count = item.users.size;
          const countLabel = count === 1 ? 'участник' : count >= 2 && count <= 4 ? 'участника' : 'участников';
          const placeTitle = item.place.custom_name || item.place.name || 'Мак';
          return <div className={cx('stats-favorite-row', onOpenPlace && 'stats-favorite-row-action')}
            key={item.place.id}>
            <span className="stats-favorite-mark"><Heart size={15} fill="currentColor"/></span>
            {onOpenPlace
              ? <button type="button" className="stats-favorite-place stats-favorite-place-action"
                  onClick={() => onOpenPlace(item.place.id)} aria-label={'Открыть ' + placeTitle + ' на карте'}>
                  <b>{placeTitle}</b>
                  <small>{formatLocationLine(item.place) || 'Адрес не указан'}</small>
                </button>
              : <span className="stats-favorite-place">
                  <b>{placeTitle}</b>
                  <small>{formatLocationLine(item.place) || 'Адрес не указан'}</small>
                </span>}
            {!personalMode && <span className="stats-favorite-users">
              <span className="stats-favorite-avatars">
                {itemMembers.slice(0, 3).map(member => <ProfileAvatar key={member.user_id}
                  member={member} className="stats-favorite-avatar" fallback="?"/>)} 
              </span>
              <b>{count} {countLabel}</b>
            </span>}
            {onOpenPlace && <ChevronRight className="stats-favorite-open" size={15}/>}
          </div>;
        })}
        {items.length > 5 && <button type="button" className="stats-favorite-expand"
          onClick={() => setExpanded(value => !value)} aria-expanded={expanded}>
          <span>{expanded ? 'Свернуть' : `Показать ещё ${items.length - 5}`}</span>
          <ChevronDown size={14} className={expanded ? 'is-expanded' : ''}/>
        </button>}
      </div>}
  </section>;
}

function PersonalStatsPopup({ member, totalPlaces, restaurants, visits, ratings, favorites = [], comparisonRatings, showingAll, onOpenPlace, onClose }) {
  if (!member) return null;
  const ownVisits = visits.filter(row => row.user_id === member.user_id);
  const ownRatings = ratings.filter(row => row.user_id === member.user_id);
  const ownFavorites = favorites.filter(row => row.user_id === member.user_id);
  const visited = new Set(ownVisits.map(row => row.restaurant_id).filter(Boolean)).size;
  const rated = new Set(ownRatings.map(row => row.restaurant_id).filter(Boolean)).size;
  const average = getGroupRatingSummary(ownRatings).average;
  const best = ownRatings.map(rating => ({
    place: restaurants.find(place => place.id === rating.restaurant_id),
    score: getRatingAverage(rating)
  })).filter(item => item.place && item.score !== null).sort((a, b) => b.score - a.score)[0];
  const cityCounts = new Map();
  ownVisits.forEach(visit => {
    const place = restaurants.find(item => item.id === visit.restaurant_id);
    if (place?.city) cityCounts.set(place.city, (cityCounts.get(place.city) || 0) + getVisitCount(visit));
  });
  const topCity = [...cityCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '—';
  const groupCount = Array.isArray(member.groupIds) ? member.groupIds.length : 1;
  const score = value => value === null || value === undefined ? '—' : value.toFixed(1);
  useEffect(() => {
    const handleKeyDown = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose]);

  return createPortal(
    <div className="modal-backdrop stats-personal-backdrop"
      onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="modal-card wide stats-personal-popup" role="dialog" aria-modal="true"
      aria-label={'Личная статистика · ' + (member.user_id === member.currentUserId ? 'Ты' : (member.display_name || 'Участник'))}>
    <div className="modal-head">
      <div><h3>Личная статистика</h3></div>
      <button type="button" className="icon-button" onClick={onClose} aria-label="Закрыть личную статистику"><X size={19}/></button>
    </div>
    <div className="stats-popup-scroll">
      <section className="stats-profile-hero">
        {member.cover_url
          ? <img className="stats-profile-cover" src={member.cover_url} alt="" draggable="false"/>
          : <div className="stats-profile-cover-placeholder" style={{ '--profile-accent': personColor(member) }}/>}
        <div className="stats-profile-cover-shade"/>
        <div className="stats-profile-heading">
          <ProfileAvatar member={member} className="stats-profile-avatar" role={member.user_id === member.currentUserId ? 'mine' : 'friend'}/>
          <div className="stats-profile-identity">
            <b>{member.user_id === member.currentUserId ? 'Ты' : (member.display_name || 'Участник')}</b>
            {member.status_text
              ? <span className="stats-profile-status">{member.status_text}</span>
              : <span className="stats-profile-status muted">Статус не установлен</span>}
          </div>
          {showingAll && <span className="stats-profile-chip">{groupCount} {groupCount === 1 ? 'группа' : groupCount < 5 ? 'группы' : 'групп'}</span>}
        </div>
      </section>
      <div className="stats-personal-kpis">
        <div className="stats-kpi-primary">
          <small>Посещено</small>
          <strong className="stats-personal-kpi-value"><AnimatedNumber value={visited}/><em>/ <AnimatedNumber value={totalPlaces}/></em></strong>
        </div>
        <div className="stats-aggregate-kpi">
          <small>Оценено маков</small>
          <strong className="stats-personal-kpi-value"><AnimatedNumber value={rated}/></strong>
        </div>
        <div className="stats-aggregate-kpi">
          <small>Средняя оценка</small>
          <strong className="stats-personal-kpi-value">{average === null ? '—' : <AnimatedNumber value={average} decimals={1}/>}</strong>
        </div>
      </div>
      <PersonalStatsCharts totalPlaces={totalPlaces} visits={ownVisits} ratings={ownRatings}/>
      <TasteHeatmap ratings={ownRatings} comparisonRatings={comparisonRatings} title="Карта вкусов" comparisonLabel="Среднее других"/>
      <div className="stats-highlights">
        <div className="stats-highlight-card"><span><MapPin size={14}/> Чаще бываешь</span><b>{topCity}</b></div>
        {best?.place && onOpenPlace
          ? <button type="button" className="stats-highlight-card stats-highlight-card-action"
              onClick={() => onOpenPlace(best.place.id)}
              aria-label={'Открыть ' + (best.place.custom_name || best.place.name || 'мак') + ' на карте'}>
              <span><Star size={14}/> Самая высокая оценка</span>
              <div className="stats-highlight-place-row">
                <b>{best.place.custom_name || best.place.name || 'Мак'}</b>
                <strong className="stats-highlight-score"><Star size={12} fill="currentColor"/>{score(best.score)}</strong>
              </div>
            </button>
          : <div className="stats-highlight-card">
              <span><Star size={14}/> Самая высокая оценка</span>
              <b>{best?.place?.custom_name || best?.place?.name || 'Пока нет'}</b>
              {!best && <small>Появится после первой оценки</small>}
            </div>}
      </div>
      <StatsFavoritePlaces favorites={ownFavorites} restaurants={restaurants} members={[member]}
        personalUserId={member.user_id} title="Избранные маки" onOpenPlace={onOpenPlace}/>
    </div>
    </div>
    </div>,
    document.body
  );
}

function StatsAggregateDashboard({showingAll,collection,groupsCount,restaurants,visits,ratings,favorites=[],members=[],onOpenPlace,onOpenProfile}) {
  const visitedCount=new Set(visits.map(row=>row.restaurant_id).filter(Boolean)).size;
  const totalVisitCount=visits.reduce((sum,row)=>sum+getVisitCount(row),0);
  const average=getGroupRatingSummary(ratings).average;
  const months=Array.from({length:6},(_,index)=>{
    const date=new Date();date.setDate(1);date.setMonth(date.getMonth()-(5-index));
    return {key:date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0'),label:date.toLocaleDateString('ru-RU',{month:'short'}).replace('.','')};
  });
  const byMonth=months.map(month=>visits.reduce((sum,row)=>String(row.visited_on||row.created_at||'').slice(0,7)===month.key?sum+getVisitCount(row):sum,0));
  const maxMonth=Math.max(1,...byMonth);
  const distribution=[1,2,3,4,5].map(score=>ratings.filter(row=>{const value=getRatingAverage(row);return value!==null&&Math.round(value)===score;}).length);
  const totalRatedReviews=distribution.reduce((sum,count)=>sum+count,0);
  const ratedReviewWord = totalRatedReviews % 10 === 1 && totalRatedReviews % 100 !== 11 ? 'оценке' : 'оценкам';
  const byPlace=new Map();
  ratings.forEach(row=>{const value=getRatingAverage(row);if(!row.restaurant_id||value===null)return;if(!byPlace.has(row.restaurant_id))byPlace.set(row.restaurant_id,[]);byPlace.get(row.restaurant_id).push(value);});
  const topPlaces=[...byPlace.entries()].map(([id,values])=>({place:restaurants.find(row=>row.id===id),average:values.reduce((sum,x)=>sum+x,0)/values.length,votes:values.length}))
    .filter(row=>row.place).sort((a,b)=>b.average-a.average||b.votes-a.votes).slice(0,4);
  const score=value=>value===null||value===undefined?'—':value.toFixed(1);
  return <section className="stats-aggregate-dashboard">
    <div className="stats-aggregate-heading">
      <div><span>{showingAll?'СОВОКУПНАЯ СТАТИСТИКА':'СТАТИСТИКА ГРУППЫ'}</span>
        <h3>{showingAll?'Все твои группы':(collection?.name||'Эта группа')}</h3>
        <p>{showingAll?'Общие результаты по всем твоим картам':'Суммарные результаты всех участников группы'}</p></div>
      {showingAll&&<div className="stats-aggregate-groups"><Layers3 size={14}/>{groupsCount} {groupsCount===1?'группа':groupsCount<5?'группы':'групп'}</div>}
    </div>
    <div className="stats-aggregate-kpis">
      <div className="stats-aggregate-kpi featured">
        <small>Маков на карте</small>
        <strong><AnimatedNumber value={restaurants.length}/></strong>
        <span>в коллекции</span>
      </div>
      <div className="stats-aggregate-kpi">
        <small>Посещений</small>
        <strong><AnimatedNumber value={totalVisitCount}/></strong>
        <span>всего визитов</span>
      </div>
      <div className="stats-aggregate-kpi">
        <small>Уникальных мест</small>
        <strong><AnimatedNumber value={visitedCount}/></strong>
        <span>посещено</span>
      </div>
      <div className="stats-aggregate-kpi">
        <small>Средняя оценка</small>
        <strong>{average===null?'—':<AnimatedNumber value={average} decimals={1}/>}</strong>
        <span>{totalRatedReviews ? 'по ' + totalRatedReviews + ' ' + ratedReviewWord : 'пока нет оценок'}</span>
      </div>
    </div>
    <div className="stats-aggregate-chart-grid">
      <div className="stats-aggregate-card">
        <div className="stats-aggregate-card-head"><b>Посещения по месяцам</b><small>Последние шесть месяцев</small></div>
        <div className="stats-aggregate-months">
          {months.map((month,index)=><div className="stats-aggregate-month" key={month.key}>
            <span>{byMonth[index]?<AnimatedNumber value={byMonth[index]}/>:''}</span><div><i style={{height:Math.max(3,byMonth[index]/maxMonth*100)+'%'}}/></div><small>{month.label}</small>
          </div>)}
        </div>
      </div>
      <div className="stats-aggregate-card stats-aggregate-rating-card">
        <div className="stats-aggregate-card-head">
          <b>Оценки по звёздам</b><small>Распределение оценок по пятибалльной шкале</small>
        </div>
        {totalRatedReviews ? <div className="stats-aggregate-distribution">
          {distribution.map((count,index)=><div className="stats-aggregate-distribution-row" key={index}>
            <b>{index+1}★</b>
            <div><i style={{width:(count/totalRatedReviews*100)+'%'}}/></div>
            <small><AnimatedNumber value={count}/> · <AnimatedNumber value={Math.round(count / totalRatedReviews * 100)}/> %</small>
          </div>)}
        </div> : <div className="stats-aggregate-empty">Пока нет оценок.</div>}
        <div className="stats-distribution-total">Всего оценок <strong><AnimatedNumber value={totalRatedReviews}/></strong></div>
      </div>
    </div>
    <TasteHeatmap ratings={ratings} title="Карта вкусов" comparisonLabel=""/>
    <StatsFavoritePlaces favorites={favorites} restaurants={restaurants} members={members}
      title={showingAll ? 'Избранное во всех группах' : 'Избранное участников'} onOpenPlace={onOpenPlace}/>
    <div className="stats-aggregate-card stats-aggregate-top-places">
      <div className="stats-aggregate-card-head"><b>Лучшие маки</b><small>Средняя оценка участников</small></div>
      {topPlaces.length?topPlaces.map((item,index)=>{
        const voteLabel = item.votes % 10 === 1 && item.votes % 100 !== 11
          ? 'оценка'
          : item.votes % 10 >= 2 && item.votes % 10 <= 4 && (item.votes % 100 < 12 || item.votes % 100 > 14)
            ? 'оценки' : 'оценок';
        const placeTitle = item.place.custom_name || item.place.name || 'Мак';
        return <button type="button" className="stats-top-place-row stats-top-place-row-action"
          key={item.place.id} onClick={() => onOpenPlace?.(item.place.id)}
          aria-label={'Открыть ' + placeTitle + ' на карте'}>
          <span>{index+1}</span>
          <span className="stats-top-place-copy">
            <b>{placeTitle}</b><small>{formatLocationLine(item.place)||'Адрес не указан'}</small>
          </span>
          <strong><Star size={12} fill="currentColor"/>{item.average.toFixed(1)}
            {item.votes > 1 && <small>{item.votes} {voteLabel}</small>}
          </strong>
          <ChevronRight size={14} className="stats-top-place-open"/>
        </button>;
      }):<div className="stats-aggregate-empty">Пока нет оценок для сравнения.</div>}
    </div>
  </section>;
}

function StatsParticipants({members,visits,ratings,favorites=[],currentUserId,showingAll,onSelect}) {
  return <section className="stats-participants">
    <div className="stats-participants-heading">
      <div><h3>{showingAll?'Участники всех групп':'Участники группы'}</h3>
        <p>{showingAll?'Каждый человек показан один раз':'Нажми на участника, чтобы открыть его статистику'}</p></div>
      <span>{members.length}</span>
    </div>
    <div className="stats-participant-grid">
      {members.map(member=>{
        const ownVisits=visits.filter(row=>row.user_id===member.user_id);
        const ownRatings=ratings.filter(row=>row.user_id===member.user_id);
        const favoriteCount=new Set(favorites.filter(row=>row.user_id===member.user_id).map(row=>row.restaurant_id).filter(Boolean)).size;
        const visitCount=new Set(ownVisits.map(row=>row.restaurant_id).filter(Boolean)).size;
        const average=getGroupRatingSummary(ownRatings).average;
        const groupCount=Array.isArray(member.groupIds)?member.groupIds.length:1;
        const isMe=member.user_id===currentUserId;
        return <div className="stats-participant-card" key={member.user_id}>
          <button type="button" className="stats-participant-main" onClick={()=>onSelect(member.user_id)}
            aria-label={'Открыть статистику: ' + (isMe?'Ты':(member.display_name||'Участник'))}>
            <span className="stats-participant-avatar">
              <ProfileAvatar member={member} className="stats-avatar-image" role={isMe?'mine':'friend'} fallback="?"/>
            </span>
            <span className="stats-participant-info"><b>{isMe?'Ты':(member.display_name||'Участник')}</b>
              <small><AnimatedNumber value={visitCount}/> посещено · <AnimatedNumber value={ownRatings.length}/> оценок · <AnimatedNumber value={favoriteCount}/> в избранном</small>
              {showingAll&&<em>{groupCount} {groupCount===1?'группа':groupCount<5?'группы':'групп'}</em>}
            </span>
            <strong>{average===null?'—':<AnimatedNumber value={average} decimals={1}/>}</strong><ChevronRight size={15}/>
          </button>
        </div>;
      })}
      {!members.length&&<div className="stats-aggregate-empty">Участники ещё не добавлены.</div>}
    </div>
  </section>;
}

function InsightsModal({initialTab,initialScope='group',initialStatsUserId=null,collection,restaurants,visits,ratings,favorites=[],members,currentUserId,events,activityReady,allGroupInsights,allGroupInsightsLoading,groupsCount=1,onLoadAllGroupInsights,onOpenPlace,onOpenProfile,onClose}) {
  const tab=initialTab==='activity'?'activity':'stats';
  const [scope,setScope]=useState(initialScope==='all'?'all':'group');
  const [selectedStatsUserId,setSelectedStatsUserId]=useState(initialStatsUserId);
  const showingAll=scope==='all';
  const data=showingAll&&allGroupInsights?allGroupInsights:{restaurants,visits,ratings,favorites,members,events,collectionNames:{}};
  const viewRestaurants=data.restaurants||[];
  const viewVisits=data.visits||[];
  const viewRatings=data.ratings||[];
  const viewFavorites=data.favorites||[];
  const viewMembers=data.members||[];
  const viewEvents=data.events||[];
  const selectedMember=viewMembers.find(member=>member.user_id===selectedStatsUserId)||null;
  const changeScope=next=>{setScope(next);setSelectedStatsUserId(null);if(next==='all'&&!allGroupInsights&&!allGroupInsightsLoading)onLoadAllGroupInsights?.();};

  return <>
  <Modal title={tab==='stats'?'Статистика':'История'}
    subtitle={tab==='stats' ? undefined : (showingAll?'Все группы':(collection?.name||'Эта группа'))}
    onClose={onClose} wide className="insights-modal" fixedHeader>
    <div className="insights-scope-switch" role="group" aria-label="Область статистики и истории">
      <button type="button" className={!showingAll?'active':''} onClick={()=>changeScope('group')}>Эта группа</button>
      <button type="button" className={showingAll?'active':''} onClick={()=>changeScope('all')}>Все группы</button>
    </div>
    {tab==='stats'&&showingAll&&!allGroupInsights&&allGroupInsightsLoading
      ? <div className="insight-empty"><LoaderCircle size={20} className="spin"/><b>Собираю общую статистику…</b></div>
      : tab==='stats' ? <div className="insights-content stats-dashboard stats-rebuilt-dashboard">
        <StatsAggregateDashboard showingAll={showingAll} collection={collection} groupsCount={groupsCount}
          restaurants={viewRestaurants} visits={viewVisits} ratings={viewRatings}
          favorites={viewFavorites} members={viewMembers} onOpenPlace={onOpenPlace} onOpenProfile={onOpenProfile}/>
        <StatsParticipants members={viewMembers} visits={viewVisits} ratings={viewRatings}
          favorites={viewFavorites} currentUserId={currentUserId} showingAll={showingAll}
          onSelect={setSelectedStatsUserId}/>
      </div> : <div className="insights-content activity-content">
        {!activityReady?<div className="insight-empty"><Activity size={22}/><b>История пока не подключена</b>
          <p>Чтобы сохранять события, один раз выполни файл <code>supabase/migrate-v12.sql</code> в SQL Editor Supabase. Существующие посещения и оценки сохранятся.</p>
        </div>:viewEvents.length?<div className="activity-list">
          {viewEvents.map(event=>{
            const actor=viewMembers.find(member=>member.user_id===event.actor_id);
            const when=event.created_at?new Date(event.created_at).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';
            const groupLabel=showingAll?data.collectionNames?.[event.collection_id]:'';
            const actorName=actor?.display_name||(event.actor_id===currentUserId?'Ты':'Участник');
            const formatted=formatActivity(event,actorName,groupLabel||collection?.name||'Группа');
            return <div className="activity-event" key={event.id}>
              <ProfileAvatar member={actor} className="activity-event-avatar" role={event.actor_id===currentUserId?'mine':'friend'} fallback="?"
                onClick={() => onOpenProfile?.(actor || { user_id:event.actor_id, display_name:actorName })}/>
              <div className="activity-event-copy">
                <p><b>{actorName}</b></p>
                <div className="activity-event-message">{formatted.body}</div>
                {groupLabel&&<small className="activity-group-label">{groupLabel}</small>}
                <time>{when}</time>
              </div>
            </div>;
          })}
        </div>:<div className="insight-empty"><Activity size={22}/><b>Пока тихо</b><p>Здесь будут появляться новые маки, посещения, оценки и изменения.</p></div>}
      </div>}

  </Modal>
  {tab==='stats'&&selectedMember&&<PersonalStatsPopup member={{...selectedMember,currentUserId}}
    showingAll={showingAll} totalPlaces={viewRestaurants.length}
    restaurants={viewRestaurants} visits={viewVisits} ratings={viewRatings} favorites={viewFavorites}
    comparisonRatings={viewRatings.filter(rating=>rating.user_id!==selectedMember.user_id)}
    onOpenPlace={onOpenPlace} onClose={()=>setSelectedStatsUserId(null)}/>}
  </>;
}

function App() {
  const [booting, setBooting] = useState(true);
  const [holidayThemeEnabled, setHolidayThemeEnabled] = useState(false);
  const [winterGarlandVariant, setWinterGarlandVariant] = useState(1);
  const [session, setSession] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [isDemo, setIsDemo] = useState(!isSupabaseConfigured);
  const [demoState, setDemoState] = useState(() => readDemoState());
  const [demoActiveUser, setDemoActiveUser] = useState('demo-me');
  const [collection, setCollection] = useState(null);
  const [availableGroups, setAvailableGroups] = useState([]);
  const [groupColors, setGroupColors] = useState({});
  const [showGroupManager, setShowGroupManager] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [sidebarHoverOpen, setSidebarHoverOpen] = useState(false);
  const [sidebarPinned, setSidebarPinned] = useState(true);
  const [mapToolsSlot, setMapToolsSlot] = useState(null);
  const [isMobileLayout, setIsMobileLayout] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches);
  const [avatarSchemaReady, setAvatarSchemaReady] = useState(true);
  const [coverSchemaReady, setCoverSchemaReady] = useState(true);
  const [colorSchemaReady, setColorSchemaReady] = useState(true);
  const [profileCustomizationSchemaReady, setProfileCustomizationSchemaReady] = useState(true);
  const [members, setMembers] = useState([]);
  const [profileDirectoryMembers, setProfileDirectoryMembers] = useState([]);
  const [restaurants, setRestaurants] = useState([]);
  const [visits, setVisits] = useState([]);
  const [visitDays, setVisitDays] = useState([]);
  const [visitDaySchemaReady, setVisitDaySchemaReady] = useState(true);
  const [ratings, setRatings] = useState([]);
  const [placeFavorites, setPlaceFavorites] = useState([]);
  const [favoriteSchemaReady, setFavoriteSchemaReady] = useState(true);
  const [placeCardImages, setPlaceCardImages] = useState([]);
  const [placeCardImagesSchemaReady, setPlaceCardImagesSchemaReady] = useState(true);
  const [ratingSchemaReady, setRatingSchemaReady] = useState(true);
  const [saveSchemaReady, setSaveSchemaReady] = useState(true);
  const [activitySchemaReady, setActivitySchemaReady] = useState(true);
  const [activityEvents, setActivityEvents] = useState([]);
  const [allGroupInsights, setAllGroupInsights] = useState(null);
  const [allGroupInsightsLoading, setAllGroupInsightsLoading] = useState(false);
  const [chatMode, setChatMode] = useState('group');
  const [chatTargetUserId, setChatTargetUserId] = useState(null);
  const [chatMessages, setChatMessages] = useState([]);
  const [onlineMemberIds, setOnlineMemberIds] = useState([]);
  const [presenceReady, setPresenceReady] = useState(false);
  const [chatSchemaReady, setChatSchemaReady] = useState(false);
  const [chatReadSchemaReady, setChatReadSchemaReady] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatUnreadCount, setChatUnreadCount] = useState(0);
  const [directUnreadCounts, setDirectUnreadCounts] = useState({});
  const [showChat, setShowChat] = useState(false);
  const [notificationPermission, setNotificationPermission] = useState(() => typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
  const [notificationPushReady, setNotificationPushReady] = useState(false);
  const [notificationPreferences, setNotificationPreferences] = useState(() => readNotificationPreferences());
  const [showKeyboardHelp, setShowKeyboardHelp] = useState(false);
  const notificationViewRef = useRef({ open: false, mode: 'group', targetUserId: null });
  const notificationDeepLinkRef = useRef('');
  const [showInsights, setShowInsights] = useState(false);
  const [insightsTab, setInsightsTab] = useState('stats');
  const [profilePreviewMember, setProfilePreviewMember] = useState(null);
  const [directPersonalStatsUserId, setDirectPersonalStatsUserId] = useState(null);
  const [directStatsRetryNonce, setDirectStatsRetryNonce] = useState(0);
  const directStatsLoadRequestedRef = useRef(null);
  const [ratingFilter, setRatingFilter] = useState('all');
  const [needsGroup, setNeedsGroup] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [historyVisiblePlaceIds, setHistoryVisiblePlaceIds] = useState(null);
  const [selectedId, setSelectedId] = useState(null);

  const [showAdd, setShowAdd] = useState(false);
  const [showMobilePlaces, setShowMobilePlaces] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [deletePlace, setDeletePlace] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [isOnline, setIsOnline] = useState(() => typeof navigator === 'undefined' ? true : navigator.onLine);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [offlineSyncStatus, setOfflineSyncStatus] = useState('online');
  const syncRunningRef = useRef(false);
  const wasOfflineRef = useRef(false);
  const [pickMode, setPickMode] = useState(false);
  const [pickReturnToForm, setPickReturnToForm] = useState(false);
  const [pendingPlace, setPendingPlace] = useState(EMPTY_PLACE);
  const noticeTimer = useRef(null);
  const undoTimerRef = useRef(null);
  const pendingUndoRef = useRef(null);
  const [undoAvailable, setUndoAvailable] = useState(false);
  const detailOverlayRef = useRef(null);

  const selectPlace = useCallback(id => {
    setSelectedId(id);
    // On phones, selecting any place closes the expanded restaurant list in both themes.
    if (window.matchMedia('(max-width: 760px)').matches) setShowMobilePlaces(false);
  }, []);
  const handleHistoryVisiblePlacesChange = useCallback(ids => {
    setHistoryVisiblePlaceIds(ids ? new Set(ids) : null);
  }, []);

  const closeSelectedPlace = useCallback(() => {
    setSelectedId(null);
  }, []);
  const [detailPanelHeight, setDetailPanelHeight] = useState(0);
  const mobileSheetDragRef = useRef(null);

  const activeUser = isDemo ? { id: demoActiveUser } : currentUser;
  const activeMember = members.find(m => m.user_id === activeUser?.id);
  const openUserProfile = useCallback(member => {
    const userId = member?.user_id;
    if (!userId) return;
    const directoryMember = [
      ...(profileDirectoryMembers || []),
      ...(members || []),
      ...(allGroupInsights?.members || [])
    ].find(candidate => candidate.user_id === userId);
    setProfilePreviewMember({
      ...(directoryMember || {}),
      ...(member || {}),
      display_name: member?.display_name && member.display_name !== 'Участник'
        ? member.display_name : directoryMember?.display_name || member?.display_name || 'Участник',
      avatar_url: member?.avatar_url || directoryMember?.avatar_url || null,
      cover_url: member?.cover_url || directoryMember?.cover_url || null,
      status_text: member?.status_text ?? directoryMember?.status_text ?? '',
      color_hex: member?.color_hex || directoryMember?.color_hex
    });
  }, [profileDirectoryMembers, members, allGroupInsights?.members]);
  const openProfileStatistics = useCallback(member => {
    const userId = member?.user_id || profilePreviewMember?.user_id;
    if (!userId) return;
    setProfilePreviewMember(null);
    setDirectPersonalStatsUserId(userId);
    setDirectStatsRetryNonce(value => value + 1);
    setShowInsights(false);
    setShowChat(false);
    setShowShare(false);
    setShowSettings(false);
    setShowGroupManager(false);
    setShowAdminPanel(false);
  }, [profilePreviewMember?.user_id]);

  useEffect(() => {
    const handleOnline = () => { setIsOnline(true); setOfflineSyncStatus('pending'); };
    const handleOffline = () => { wasOfflineRef.current = true; setIsOnline(false); setOfflineSyncStatus('offline'); };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    if (!activeUser?.id || isDemo) {
      setPendingSyncCount(0);
      return undefined;
    }
    getPendingMapChangeCount(activeUser.id).then(count => {
      if (alive) setPendingSyncCount(count);
    }).catch(() => {});
    return () => { alive = false; };
  }, [activeUser?.id, isDemo]);

  useEffect(() => {
    if (isDemo || !currentUser?.id || !collection?.id) return;
    // Do not copy a previous account's in-memory map into another account's
    // offline snapshot while auth/group state is still switching.
    if (session?.user?.id !== currentUser.id
      || !members.some(member => member.user_id === currentUser.id)) return;
    const snapshot = {
      collection,
      availableGroups,
      members,
      restaurants,
      visits,
      visitDays,
      visitDaySchemaReady,
      ratings,
      placeFavorites,
      placeCardImages,
      activityEvents,
      favoriteSchemaReady,
      placeCardImagesSchemaReady,
      ratingSchemaReady,
      saveSchemaReady,
      activitySchemaReady,
      savedAt: Date.now()
    };
    void saveMapSnapshot(currentUser.id, collection.id, snapshot).catch(error => {
      console.warn('[МЗС offline] Не удалось сохранить снимок карты:', error);
    });
  }, [isDemo, currentUser?.id, session?.user?.id, collection?.id, availableGroups, members, restaurants, visits, visitDays, visitDaySchemaReady, ratings, placeFavorites, placeCardImages, activityEvents, favoriteSchemaReady, placeCardImagesSchemaReady, ratingSchemaReady, saveSchemaReady, activitySchemaReady]);

  const canSeeAdminPanel = isAdmin || (!isDemo && ADMIN_PANEL_UI_USER_IDS.has(currentUser?.id));

  // The holiday theme is a public global setting. Admin changes arrive through Realtime;
  // focus refresh also recovers cleanly after a tab has been suspended.
  useEffect(() => {
    let alive = true;
    const refreshHolidayTheme = async () => {
      try {
        const response = await fetch('/api/global-theme', { cache: 'no-store' });
        if (!response.ok) return;
        const payload = await response.json();
        if (alive && typeof payload?.holidayThemeEnabled === 'boolean') {
          setHolidayThemeEnabled(payload.holidayThemeEnabled);
        }
        if (alive && Number.isInteger(payload?.garlandVariant)
          && payload.garlandVariant >= 1 && payload.garlandVariant <= 10) {
          setWinterGarlandVariant(payload.garlandVariant);
        }
      } catch {
        // Keep the last known setting when temporarily offline.
      }
    };

    void refreshHolidayTheme();
    const onFocus = () => { void refreshHolidayTheme(); };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refreshHolidayTheme();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);

    let channel = null;
    if (!isDemo && supabase && currentUser?.id) {
      channel = supabase.channel('mzs-global-app-settings')
        .on('postgres_changes', {
          event: '*',
          schema: 'public',
          table: 'global_app_settings',
          filter: 'setting_key=eq.global'
        }, payload => {
          const row = payload?.new || payload?.old;
          if (alive && typeof row?.holiday_theme_enabled === 'boolean') {
            setHolidayThemeEnabled(row.holiday_theme_enabled);
          }
          if (alive && Number.isInteger(row?.garland_variant)
            && row.garland_variant >= 1 && row.garland_variant <= 10) {
            setWinterGarlandVariant(row.garland_variant);
          }
        })
        .subscribe();
    }

    return () => {
      alive = false;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (channel) supabase.removeChannel(channel);
    };
  }, [isDemo, currentUser?.id]);

  const presenceGroupIds = [...new Set([...(availableGroups || []).map(group => group.id), collection?.id].filter(Boolean))];
  const presenceGroupKey = presenceGroupIds.sort().join('|');

  useEffect(() => {
    if (isDemo || !supabase || !currentUser?.id || !presenceGroupKey) {
      setOnlineMemberIds([]);
      setPresenceReady(false);
      return undefined;
    }

    let alive = true;
    const channels = [];
    const syncPresence = () => {
      if (!alive) return;
      const online = new Set();
      channels.forEach(entry => {
        if (!entry.ready) return;
        const state = entry.channel.presenceState();
        Object.entries(state || {}).forEach(([userId, presences]) => {
          if (Array.isArray(presences) && presences.some(presence => presence?.online !== false)) online.add(userId);
        });
      });
      setOnlineMemberIds([...online]);
      setPresenceReady(channels.some(entry => entry.ready));
    };

    const groupIds = presenceGroupKey.split('|').filter(Boolean);
    groupIds.forEach(groupId => {
      const channel = supabase.channel('mzs-presence-' + groupId, {
        config: { presence: { key: currentUser.id } }
      });
      const entry = { channel, ready: false };
      channels.push(entry);
      channel
        .on('presence', { event: 'sync' }, syncPresence)
        .on('presence', { event: 'join' }, syncPresence)
        .on('presence', { event: 'leave' }, syncPresence)
        .subscribe(async status => {
          if (!alive) return;
          if (status === 'SUBSCRIBED') {
            entry.ready = true;
            try {
              await channel.track({ user_id: currentUser.id, online: document.visibilityState === 'visible' });
            } catch { /* Presence is best-effort; chat messages continue to work. */ }
            syncPresence();
          } else if (status === 'CLOSED' || status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            entry.ready = false;
            syncPresence();
          }
        });
    });

    const onVisibilityChange = () => {
      const visible = document.visibilityState === 'visible';
      Promise.all(channels.filter(entry => entry.ready).map(entry =>
        visible
          ? entry.channel.track({ user_id: currentUser.id, online: true })
          : entry.channel.untrack()
      )).then(syncPresence).catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      channels.forEach(entry => { entry.ready = false; supabase.removeChannel(entry.channel); });
      setOnlineMemberIds([]);
      setPresenceReady(false);
    };
  }, [isDemo, currentUser?.id, presenceGroupKey]);

  const notify = useCallback(message => {
    // Keep the undo affordance visible for its full grace period.
    if (pendingUndoRef.current) return;
    const text = readableError(message);
    setNotice(text || 'Произошла неизвестная ошибка');
    setUndoAvailable(false);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(''), 3200);
  }, []);

  const scheduleUndo = useCallback((message, commit) => {
    if (pendingUndoRef.current) {
      clearTimeout(undoTimerRef.current);
      const previousCommit = pendingUndoRef.current;
      pendingUndoRef.current = null;
      void Promise.resolve(previousCommit()).catch(error => notify(error?.message || 'Не удалось завершить предыдущее действие.'));
    }
    clearTimeout(noticeTimer.current);
    clearTimeout(undoTimerRef.current);
    pendingUndoRef.current = commit;
    setUndoAvailable(true);
    setNotice(message);
    undoTimerRef.current = setTimeout(async () => {
      const pending = pendingUndoRef.current;
      if (!pending) return;
      pendingUndoRef.current = null;
      setUndoAvailable(false);
      setNotice('');
      try {
        await pending();
      } catch (error) {
        notify(error?.message || 'Не удалось выполнить действие.');
      }
    }, 5500);
    return true;
  }, [notify]);

  const cancelUndo = useCallback(() => {
    if (!pendingUndoRef.current) return;
    clearTimeout(undoTimerRef.current);
    pendingUndoRef.current = null;
    setUndoAvailable(false);
    setNotice('Действие отменено');
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(''), 2200);
  }, []);

  useEffect(() => () => {
    clearTimeout(undoTimerRef.current);
    clearTimeout(noticeTimer.current);
    pendingUndoRef.current = null;
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const updateLayout = () => setIsMobileLayout(media.matches);
    updateLayout();
    if (media.addEventListener) media.addEventListener('change', updateLayout);
    else media.addListener(updateLayout);
    return () => {
      if (media.removeEventListener) media.removeEventListener('change', updateLayout);
      else media.removeListener(updateLayout);
    };
  }, []);

  const beginMobileSheetDrag = useCallback((event, sheet) => {
    mobileSheetDragRef.current = { sheet, pointerId: event.pointerId, startY: event.clientY };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }, []);

  const finishMobileSheetDrag = useCallback(event => {
    const drag = mobileSheetDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    mobileSheetDragRef.current = null;
    if (event.clientY - drag.startY < 44) return;
    if (drag.sheet === 'places') setShowMobilePlaces(false);
    if (drag.sheet === 'detail') closeSelectedPlace();
  }, [closeSelectedPlace]);

  const cancelMobileSheetDrag = useCallback(event => {
    if (mobileSheetDragRef.current?.pointerId === event.pointerId) mobileSheetDragRef.current = null;
  }, []);

  const toggleMapFullscreen = useCallback(async () => {
    const stage = document.querySelector('.workspace .map-shell');
    if (!stage) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (stage.requestFullscreen) await stage.requestFullscreen();
      else notify('Полноэкранный режим не поддерживается этим браузером');
    } catch { notify('Не удалось включить полноэкранный режим карты'); }
  }, [notify]);

  const persistPushSubscription = useCallback(async (subscription, preferences = notificationPreferences, previousEndpoint = '') => {
    let sessionData;
    try {
      const result = await supabase.auth.getSession();
      if (result.error) throw result.error;
      sessionData = result.data;
    } catch (error) {
      console.error('[МЗС push] Не удалось проверить сессию Supabase', {
        origin: window.location.origin, name: error?.name, message: error?.message
      });
      throw new Error('Не удалось проверить авторизацию через Supabase. Проверь подключение к интернету и войди в аккаунт заново.');
    }
    const accessToken = sessionData?.session?.access_token;
    if (!accessToken) throw new Error('Сессия аккаунта не найдена. Войди заново.');
    const sendSubscription = token => fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({
        subscription: subscription.toJSON(),
        previousEndpoint,
        active: document.visibilityState === 'visible' && document.hasFocus(),
        preferences: {
          messagesEnabled: Boolean(preferences.messages),
          activityEnabled: Boolean(preferences.activity)
        }
      })
    });

    let response;
    try {
      response = await sendSubscription(accessToken);
      if (response.status === 401) {
        // A page can keep an expired access token after being suspended.
        // Refresh once, then retry registration with the newly issued JWT.
        const refreshed = await supabase.auth.refreshSession();
        const refreshedToken = refreshed?.data?.session?.access_token;
        if (!refreshed.error && refreshedToken && refreshedToken !== accessToken) {
          response = await sendSubscription(refreshedToken);
        }
      }
    } catch (error) {
      console.error('[МЗС push] Сетевой сбой при сохранении подписки', {
        origin: window.location.origin, name: error?.name, message: error?.message
      });
      throw new Error('Не удалось связаться с сервером МЗС при сохранении push-подписки. Проверь адрес сайта и интернет-соединение.');
    }
    const responseText = await response.text().catch(() => '');
    let payload = {};
    try { payload = responseText ? JSON.parse(responseText) : {}; } catch {}
    if (!response.ok) {
      const serverError = readableError(payload?.error || payload?.message || responseText);
      const proxy = response.headers.get('x-mzs-api-proxy') || 'Cloudflare Worker';
      const upstreamStatus = response.headers.get('x-mzs-upstream-status');
      const authCheck = payload?.authCheck;
      const authDetails = authCheck
        ? ' Проверка авторизации: ' + String(authCheck.reason || 'unknown') +
          (authCheck.status ? ' (Supabase HTTP ' + authCheck.status + ')' : '') +
          (authCheck.code ? ', код ' + authCheck.code : '') + '.'
        : '';
      console.error('[МЗС push] Сервер отклонил сохранение подписки', {
        status: response.status, upstreamStatus, proxy,
        authCheck: authCheck || null,
        response: responseText.slice(0, 600)
      });
      throw new Error(
        'Не удалось сохранить подписку (HTTP ' + response.status + ').' +
        (upstreamStatus ? ' Ответ API: HTTP ' + upstreamStatus + '.' : '') +
        authDetails +
        (serverError ? ' ' + serverError : '')
      );
    }
    if (payload?.status !== 'subscribed') {
      console.error('[МЗС push] Неожиданный ответ при сохранении подписки', {
        status: response.status, proxy: response.headers.get('x-mzs-api-proxy'),
        response: responseText.slice(0, 600)
      });
      throw new Error('Сервер вернул неожиданный ответ при сохранении push-подписки. Проверь соединение с Cloudflare.');
    }
    return true;
  }, [notificationPreferences]);

  // Keep the push endpoint marked active while at least one MЗС tab is visible and focused.
  // Tabs coordinate through a tiny localStorage heartbeat; the server expires the
  // endpoint marker itself if the browser is closed or killed without a cleanup event.
  useEffect(() => {
    if (isDemo || notificationPermission !== 'granted' || !notificationPushReady ||
      !currentUser?.id || !('serviceWorker' in navigator)) return undefined;

    const storageKey = 'mzs-push-active-tabs-v1';
    const tabId = globalThis.crypto?.randomUUID?.() || `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const tabTtlMs = 50000;
    let alive = true;
    let sending = false;

    const readRegistry = () => {
      try {
        const value = JSON.parse(localStorage.getItem(storageKey) || '{}');
        return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
      } catch { return {}; }
    };

    const getAnyTabActive = () => {
      const now = Date.now();
      const registry = readRegistry();
      Object.entries(registry).forEach(([id, entry]) => {
        if (!entry || !Number.isFinite(Number(entry.updatedAt)) || now - Number(entry.updatedAt) > tabTtlMs) {
          delete registry[id];
        }
      });
      const localActive = document.visibilityState === 'visible' && document.hasFocus();
      registry[tabId] = { active: localActive, updatedAt: now };
      try { localStorage.setItem(storageKey, JSON.stringify(registry)); } catch {}
      return Object.values(registry).some(entry =>
        entry?.active === true && now - Number(entry.updatedAt) <= tabTtlMs
      );
    };

    const syncActivity = async () => {
      if (!alive || sending) return;
      sending = true;
      const active = getAnyTabActive();
      try {
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager?.getSubscription();
        if (!subscription) return;
        const { data: sessionData } = await supabase.auth.getSession();
        const accessToken = sessionData?.session?.access_token;
        if (!accessToken) return;
        await fetch('/api/push/activity', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
          body: JSON.stringify({ endpoint: subscription.endpoint, active }),
          keepalive: !active
        });
      } catch {
        // The heartbeat is opportunistic; push delivery uses its expiry as a fallback.
      } finally {
        sending = false;
      }
    };

    syncActivity();
    const interval = window.setInterval(syncActivity, 20000);
    const onFocusChange = () => syncActivity();
    document.addEventListener('visibilitychange', onFocusChange);
    window.addEventListener('focus', onFocusChange);
    window.addEventListener('blur', onFocusChange);
    return () => {
      alive = false;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onFocusChange);
      window.removeEventListener('focus', onFocusChange);
      window.removeEventListener('blur', onFocusChange);
      const registry = readRegistry();
      delete registry[tabId];
      try { localStorage.setItem(storageKey, JSON.stringify(registry)); } catch {}
      // If another focused tab exists, its own heartbeat will keep this endpoint active.
      // Otherwise the server-side activity marker expires automatically.
    };
  }, [isDemo, notificationPermission, notificationPushReady, currentUser?.id]);

  const updateNotificationPreference = useCallback(async (key, enabled) => {
    if (!['messages', 'activity'].includes(key)) return;
    const next = { ...notificationPreferences, [key]: Boolean(enabled) };
    setNotificationPreferences(next);
    try { localStorage.setItem('mzs-notification-preferences-v1', JSON.stringify(next)); } catch {}
    if (notificationPermission !== 'granted' || isDemo || !('serviceWorker' in navigator)) return;
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager?.getSubscription();
      if (!subscription) { setNotificationPushReady(false); return; }
      await persistPushSubscription(subscription, next);
      setNotificationPushReady(true);
    } catch (error) {
      setNotificationPushReady(false);
      notify(error.message || 'Не удалось сохранить настройки уведомлений');
    }
  }, [notificationPreferences, notificationPermission, isDemo, persistPushSubscription, notify]);

  const enableBrowserNotifications = useCallback(async () => {
    if (typeof Notification === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      setNotificationPermission('unsupported');
      notify('На этом устройстве или в этом режиме Web Push не поддерживается');
      return;
    }
    let step = 'получение разрешения браузера';
    try {
      const permission = Notification.permission === 'default'
        ? await Notification.requestPermission()
        : Notification.permission;
      setNotificationPermission(permission);
      if (permission !== 'granted') {
        setNotificationPushReady(false);
        notify('Разрешение на уведомления не выдано');
        return;
      }
      if (isDemo || !currentUser?.id) {
        setNotificationPushReady(false);
        notify('Подключи аккаунт, чтобы включить доставку сообщений');
        return;
      }

      step = 'регистрация фонового модуля сайта';
      let registration;
      try {
        await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
        registration = await navigator.serviceWorker.ready;
      } catch (error) {
        console.error('[МЗС push] Ошибка Service Worker', {
          origin: window.location.origin, name: error?.name, message: error?.message
        });
        throw new Error('Браузер не смог зарегистрировать фоновый модуль уведомлений (/sw.js). Обнови страницу и попробуй ещё раз.');
      }

      step = 'загрузка публичного ключа Web Push';
      let keyResponse;
      try {
        keyResponse = await fetch('/api/push/public-key', { cache: 'no-store' });
      } catch (error) {
        console.error('[МЗС push] Не удалось получить публичный VAPID-ключ', {
          origin: window.location.origin, name: error?.name, message: error?.message
        });
        throw new Error('Не удалось связаться с сервером МЗС за ключом уведомлений (/api/push/public-key). Проверь адрес сайта и соединение.');
      }
      const keyPayload = await keyResponse.json().catch(() => ({}));
      if (!keyResponse.ok || !keyPayload.publicKey) {
        throw new Error(keyPayload.error || ('Сервер не отдал ключ Web Push (HTTP ' + keyResponse.status + ').'));
      }

      step = 'создание push-подписки в браузере';
      let subscriptionResult;
      try {
        subscriptionResult = await ensurePushSubscription(registration, keyPayload.publicKey);
      } catch (error) {
        console.error('[МЗС push] Браузер не создал push-подписку', {
          origin: window.location.origin, name: error?.name, message: error?.message
        });
        if (error?.name === 'NotAllowedError') {
          throw new Error('Браузер запретил создание push-подписки. Проверь разрешение на уведомления для этого сайта.');
        }
        if (error?.name === 'InvalidAccessError') {
          throw new Error('Браузер отклонил VAPID-ключ Web Push. Нужно проверить ключи уведомлений на сервере.');
        }
        if (error?.message === 'Failed to fetch' || error?.name === 'TypeError') {
          throw new Error('Браузер не смог связаться со своей push-службой. Проверь соединение и попробуй ещё раз.');
        }
        throw error;
      }

      step = 'сохранение push-подписки на сервере МЗС';
      await persistPushSubscription(subscriptionResult.subscription, notificationPreferences, subscriptionResult.previousEndpoint);
      setNotificationPushReady(true);
      notify('Push-уведомления подключены на этом устройстве');
    } catch (error) {
      console.error('[МЗС push] Подключение остановилось на этапе: ' + step, {
        origin: window.location.origin, name: error?.name, message: error?.message
      });
      setNotificationPushReady(false);
      notify(error.message || ('Не удалось выполнить этап: ' + step + '.'));
    }
  }, [notify, isDemo, currentUser?.id, persistPushSubscription, notificationPreferences]);

  useEffect(() => {
    if (notificationPermission !== 'granted' || isDemo || !currentUser?.id ||
      !('serviceWorker' in navigator) || !('PushManager' in window)) {
      setNotificationPushReady(false);
      return undefined;
    }
    let alive = true;
    (async () => {
      const registration = await navigator.serviceWorker.ready;
      const keyResponse = await fetch('/api/push/public-key', { cache: 'no-store' });
      const keyPayload = await keyResponse.json().catch(() => ({}));
      if (!keyResponse.ok || !keyPayload.publicKey) {
        throw new Error(keyPayload.error || 'Не удалось получить публичный ключ Web Push.');
      }
      const subscriptionResult = await ensurePushSubscription(registration, keyPayload.publicKey);
      await persistPushSubscription(subscriptionResult.subscription, notificationPreferences, subscriptionResult.previousEndpoint);
      if (alive) setNotificationPushReady(true);
    })().catch(error => {
      console.error('[МЗС push] Не удалось синхронизировать подписку с текущим VAPID-ключом:', error);
      if (alive) setNotificationPushReady(false);
    });
    return () => { alive = false; };
  }, [notificationPermission, isDemo, currentUser?.id, persistPushSubscription, notificationPreferences]);

  const applyDemo = useCallback((next) => {
    setDemoState(next); saveDemoState(next);
    setRestaurants(next.restaurants || []); setVisits(next.visits || []); setRatings(next.ratings || []); setPlaceFavorites(next.placeFavorites || []); setActivityEvents(next.activityEvents || []); setRatingSchemaReady(true); setMembers((next.members || []).map(member => ({ ...member, color_hex: member.color_hex || getMemberColor(member.user_id) }))); setCollection(next.collection || null);
    setCurrentUser({ id: 'demo-me', email: 'demo@our-macs.local' }); setIsDemo(true); setNeedsGroup(false); setBooting(false);
  }, []);

  const loadGroupFromServer = useCallback(async (user, preferredCollectionId = null) => {
    if (!supabase || !user) return;
    const pendingRaw = localStorage.getItem(AVATAR_PENDING_KEY);
    if (pendingRaw) {
      try {
        const pending = JSON.parse(pendingRaw);
        if (pending?.email === String(user.email || '').toLowerCase() && pending?.data) {
          await persistAvatar(user.id, pending.data);
          localStorage.removeItem(AVATAR_PENDING_KEY);
        }
      } catch {
        // Keep the draft locally; it can be uploaded after the profile migration is installed.
      }
    }
    const { data: memberships, error: memberError } = await supabase
      .from('members').select('collection_id').eq('user_id', user.id);
    if (memberError) throw memberError;
    if (!memberships?.length) {
      setAvailableGroups([]); setGroupColors({});
      setCollection(null); setMembers([]); setProfileDirectoryMembers([]); setRestaurants([]); setVisits([]); setVisitDays([]); setVisitDaySchemaReady(true); setRatings([]);
      setPlaceFavorites([]); setFavoriteSchemaReady(true);
      setPlaceCardImages([]); setPlaceCardImagesSchemaReady(true);
      setActivityEvents([]); setSaveSchemaReady(true); setActivitySchemaReady(true);
      setNeedsGroup(true); setBooting(false);
      localStorage.removeItem('our-macs-current-collection');
      return;
    }
    const groupIds = [...new Set(memberships.map(item => item.collection_id))];
    const { data: groupRows, error: groupsError } = await supabase
      .from('collections').select('*').in('id', groupIds).order('created_at', { ascending: true });
    if (groupsError) throw groupsError;
    const groups = groupRows || [];
    setAvailableGroups(groups);

    const remembered = localStorage.getItem('our-macs-current-collection');
    const collectionId = preferredCollectionId && groupIds.includes(preferredCollectionId)
      ? preferredCollectionId
      : remembered && groupIds.includes(remembered) ? remembered : groupIds[0];

    const [{ data: group, error: groupError }, { data: memberRows, error: membersError }] = await Promise.all([
      supabase.from('collections').select('*').eq('id', collectionId).single(),
      supabase.from('members').select('*').eq('collection_id', collectionId).order('joined_at')
    ]);
    if (groupError) throw groupError;
    if (membersError) throw membersError;

    const memberRowsSafe = memberRows || [];
    const memberIdsForProfiles = memberRowsSafe.map(member => member.user_id);
    const { data: allGroupMemberRowsData, error: allGroupMembersError } = await supabase.from('members')
      .select('collection_id, user_id, display_name, role, joined_at').in('collection_id', groupIds);
    if (allGroupMembersError) throw allGroupMembersError;
    const allGroupMemberRows = allGroupMemberRowsData || [];
    const profileUserIds = [...new Set(allGroupMemberRows.map(member => member.user_id))];
    let profileRows = [];
    let hasProfileColors = true;
    let hasProfileCustomization = true;
    let hasProfileCover = true;
    let profileNameAvailable = true;
    if (profileUserIds.length) {
      let profileColumns = ['user_id', 'avatar_path', 'cover_path', 'updated_at', 'color_hex', 'display_name', 'status_text'];
      const readProfiles = () => supabase.from('user_profiles')
        .select(profileColumns.join(',')).in('user_id', profileUserIds);
      let profileResult = await readProfiles();
      if (profileResult.error && /cover_path/i.test(profileResult.error.message || '')) {
        hasProfileCover = false;
        profileColumns = profileColumns.filter(column => column !== 'cover_path');
        profileResult = await readProfiles();
      }
      if (profileResult.error && /status_text/i.test(profileResult.error.message || '')) {
        hasProfileCustomization = false;
        profileColumns = profileColumns.filter(column => column !== 'status_text');
        profileResult = await readProfiles();
      }
      if (profileResult.error && /display_name/i.test(profileResult.error.message || '')) {
        profileNameAvailable = false;
        profileColumns = profileColumns.filter(column => column !== 'display_name');
        profileResult = await readProfiles();
      }
      // Older installs can still load avatars/colors until the corresponding migrations are applied.
      if (profileResult.error && /color_hex/i.test(profileResult.error.message || '')) {
        hasProfileColors = false;
        profileColumns = profileColumns.filter(column => column !== 'color_hex');
        profileResult = await readProfiles();
      }
      if (profileResult.error) {
        if (isMissingAvatarSchema(profileResult.error)) {
          setAvatarSchemaReady(false);
          setCoverSchemaReady(false);
          setProfileCustomizationSchemaReady(false);
        }
        setColorSchemaReady(false);
        if (!isMissingAvatarSchema(profileResult.error)) throw profileResult.error;
      } else {
        profileRows = (profileResult.data || []).map(profile => ({
          ...profile,
          display_name: profileNameAvailable ? profile.display_name : null
        }));
        setAvatarSchemaReady(true);
        setCoverSchemaReady(hasProfileCover);
        setColorSchemaReady(hasProfileColors);
        setProfileCustomizationSchemaReady(hasProfileCustomization);
      }
    } else {
      setColorSchemaReady(true);
      setCoverSchemaReady(true);
      setProfileCustomizationSchemaReady(true);
    }
    const profileByUser = new Map(profileRows.map(profile => [profile.user_id, profile]));
    const nextGroupColors = Object.fromEntries(groups.map(group => [
      group.id,
      getGroupColor(group.id, allGroupMemberRows
        .filter(member => member.collection_id === group.id)
        .map(member => profileByUser.get(member.user_id)?.color_hex || getMemberColor(member.user_id)))
    ]));
    setGroupColors(nextGroupColors);
    const signedAvatarEntries = await Promise.all(profileRows.filter(profile =>
      profile.avatar_path
    ).map(async profile => {
      try {
        const { data, error } = await supabase.storage.from('avatars').createSignedUrl(profile.avatar_path, 604800);
        return [profile.user_id, error ? null : data?.signedUrl || null];
      } catch { return [profile.user_id, null]; }
    }));
    const signedAvatarByUser = new Map(signedAvatarEntries);
    const signedCoverEntries = await Promise.all(profileRows.filter(profile => profile.cover_path).map(async profile => {
      try {
        const { data, error } = await supabase.storage.from('avatars').createSignedUrl(profile.cover_path, 604800);
        return [profile.user_id, error ? null : data?.signedUrl || null];
      } catch { return [profile.user_id, null]; }
    }));
    const signedCoverByUser = new Map(signedCoverEntries);
    const enrichedDirectoryMembers = allGroupMemberRows.map(member => {
      const profile = profileByUser.get(member.user_id);
      return {
        ...member,
        display_name: profile?.display_name?.trim() || member.display_name,
        avatar_path: profile?.avatar_path || null,
        cover_path: profile?.cover_path || null,
        avatar_updated_at: profile?.updated_at || null,
        color_hex: profile?.color_hex || getMemberColor(member.user_id),
        status_text: profile?.status_text || '',
        avatar_url: signedAvatarByUser.get(member.user_id) || null,
        cover_url: signedCoverByUser.get(member.user_id) || null
      };
    });
    setProfileDirectoryMembers(enrichedDirectoryMembers);
    const enrichedMembers = memberRowsSafe.map(member => {
      const profile = profileByUser.get(member.user_id);
      return {
        ...member,
        display_name: profile?.display_name?.trim() || member.display_name,
        avatar_path: profile?.avatar_path || null,
        cover_path: profile?.cover_path || null,
        avatar_updated_at: profile?.updated_at || null,
        color_hex: profile?.color_hex || getMemberColor(member.user_id),
        status_text: profile?.status_text || '',
        avatar_url: signedAvatarByUser.get(member.user_id) || null,
        cover_url: signedCoverByUser.get(member.user_id) || null
      };
    });

    let { data: linkRows, error: linksError } = await supabase.from('collection_places')
      .select('restaurant_id, custom_name, restaurant_catalog(*)')
      .eq('collection_id', collectionId).order('created_at', { ascending: false });
    // Keep the map readable before the optional v5 naming migration is applied.
    if (linksError && /custom_name|schema cache/i.test(linksError.message || '')) {
      const fallback = await supabase.from('collection_places')
        .select('restaurant_id, restaurant_catalog(*)')
        .eq('collection_id', collectionId).order('created_at', { ascending: false });
      linkRows = fallback.data;
      linksError = fallback.error;
    }
    if (linksError) throw linksError;

    const placeRows = (linkRows || []).map(row => ({
      ...(row.restaurant_catalog || {}),
      custom_name: row.custom_name || 'Мак'
    })).filter(place => place.id);
    const placeIds = placeRows.map(place => place.id);
    let placeImageRows = [];
    let placeImagesAvailable = true;
    if (placeIds.length && memberRowsSafe.length) {
      const imageResult = await supabase.from('place_card_images')
        .select('restaurant_id,user_id,storage_path,byte_size,updated_at')
        .in('restaurant_id', placeIds).in('user_id', memberRowsSafe.map(member => member.user_id));
      if (imageResult.error) {
        if (/place_card_images|schema cache|does not exist|relation/i.test(imageResult.error.message || '')) placeImagesAvailable = false;
        else throw imageResult.error;
      } else {
        const imageRows = imageResult.data || [];
        if (imageRows.length) {
          const { data: signedRows, error: signedError } = await supabase.storage.from('place-card-images')
            .createSignedUrls(imageRows.map(image => image.storage_path), 604800);
          const signedByPath = new Map((signedRows || []).map(item => [item.path, item.signedUrl || null]));
          placeImageRows = imageRows.map(image => ({
            ...image, image_url: signedError ? null : signedByPath.get(image.storage_path) || null
          }));
        }
      }
    }
    let visitRows = [];
    let visitDayRows = [];
    let visitDaysAvailable = true;
    const visitDayProbe = await supabase.from('place_visit_days').select('id').limit(1);
    if (visitDayProbe.error) {
      if (visitDayProbe.error.code === 'PGRST205' ||
        /place_visit_days|schema cache|does not exist|relation/i.test(visitDayProbe.error.message || '')) {
        visitDaysAvailable = false;
      } else throw visitDayProbe.error;
    }
    let ratingRows = [];
    let favoriteRows = [];
    let ratingsAvailable = true;
    let favoritesAvailable = true;
    if (placeIds.length && memberRows?.length) {
      const memberIds = memberRows.map(member => member.user_id);
      const { data, error } = await supabase.from('place_visits').select('*')
        .in('restaurant_id', placeIds).in('user_id', memberIds);
      if (error) throw error;
      visitRows = data || [];

      if (visitDaysAvailable) {
        const visitDayResult = await supabase.from('place_visit_days').select('*')
          .in('restaurant_id', placeIds).in('user_id', memberIds);
        if (visitDayResult.error) {
          if (visitDayResult.error.code === 'PGRST205' ||
            /place_visit_days|schema cache|does not exist|relation/i.test(visitDayResult.error.message || '')) {
            visitDaysAvailable = false;
          } else throw visitDayResult.error;
        } else visitDayRows = visitDayResult.data || [];
      }

      const { data: ratingData, error: ratingError } = await supabase.from('place_ratings').select('*')
        .in('restaurant_id', placeIds).in('user_id', memberIds);
      if (ratingError) {
        const missingRatingsTable = ratingError.code === 'PGRST205' || /place_ratings|schema cache|does not exist/i.test(ratingError.message || '');
        if (missingRatingsTable) ratingsAvailable = false;
        else throw ratingError;
      } else ratingRows = ratingData || [];

      const favoriteResult = await supabase.from('place_favorites').select('*')
        .in('restaurant_id', placeIds).in('user_id', memberIds);
      if (favoriteResult.error) {
        const missingFavoritesTable = favoriteResult.error.code === 'PGRST205'
          || /place_favorites|schema cache|does not exist|relation/i.test(favoriteResult.error.message || '');
        if (missingFavoritesTable) favoritesAvailable = false;
        else throw favoriteResult.error;
      } else favoriteRows = favoriteResult.data || [];
    }

    const saveProbe = await supabase.from('collection_place_saves')
      .select('restaurant_id').eq('collection_id', collectionId).limit(1);
    const savesAvailable = !saveProbe.error || !/collection_place_saves|schema cache|does not exist/i.test(saveProbe.error.message || '');
    if (saveProbe.error && savesAvailable) throw saveProbe.error;

    const activityResult = await supabase.from('collection_activity').select('*')
      .eq('collection_id', collectionId).order('created_at', { ascending: false }).limit(60);
    const activityAvailable = !activityResult.error || !/collection_activity|schema cache|does not exist/i.test(activityResult.error.message || '');
    if (activityResult.error && activityAvailable) throw activityResult.error;

    setCollection(group);
    setMembers(enrichedMembers);
    setRestaurants(placeRows);
    setVisits(visitRows);
    setVisitDays(visitDayRows);
    setVisitDaySchemaReady(visitDaysAvailable);
    setRatings(ratingRows);
    setPlaceFavorites(favoriteRows);
    setFavoriteSchemaReady(favoritesAvailable);
    setPlaceCardImages(placeImageRows);
    setPlaceCardImagesSchemaReady(placeImagesAvailable);
    setRatingSchemaReady(ratingsAvailable);
    setSaveSchemaReady(savesAvailable);
    setActivitySchemaReady(activityAvailable);
    setActivityEvents(activityAvailable ? (activityResult.data || []) : []);
    setNeedsGroup(false);
    setCurrentUser(user);
    setSession(prev => prev?.user?.id === user.id ? prev : { user });
    setBooting(false);
    localStorage.setItem('our-macs-current-collection', collectionId);
  }, []);

  const loadGroup = useCallback(async (user, preferredCollectionId = null) => {
    if (!user?.id) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new Error('Сеть недоступна');
      }
      await loadGroupFromServer(user, preferredCollectionId);
      setIsOnline(true);
      setOfflineSyncStatus('online');
    } catch (loadError) {
      let snapshot = null;
      try {
        const requestedGroup = preferredCollectionId || localStorage.getItem('our-macs-current-collection');
        snapshot = await readMapSnapshot(user.id, requestedGroup);
        // The remembered group can belong to a different account on this device.
        // On initial login, fall back to this account's most recently saved group.
        if (!snapshot && !preferredCollectionId) {
          snapshot = await readMapSnapshot(user.id);
        }
      } catch {
        // IndexedDB may be unavailable or disabled; preserve the original network error below.
      }
      if (!snapshot?.data?.collection?.id) throw loadError;

      const pendingChanges = await getPendingMapChanges(user.id).catch(() => []);
      const cached = await applyPendingChangesToSnapshot(snapshot.data, pendingChanges, user.id);
      const cachedGroups = cached.availableGroups || [cached.collection];
      setAvailableGroups(cachedGroups);
      setCollection(cached.collection);
      setGroupColors(Object.fromEntries(cachedGroups.map(group => [
        group.id,
        getGroupColor(group.id, group.id === cached.collection.id
          ? (cached.members || []).map(member => member.color_hex || getMemberColor(member.user_id))
          : [])
      ])));
      setMembers(cached.members || []);
      setProfileDirectoryMembers(cached.members || []);
      setRestaurants(cached.restaurants || []);
      setVisits(cached.visits || []);
      setVisitDays(cached.visitDays || []);
      setVisitDaySchemaReady(cached.visitDaySchemaReady !== false);
      setRatings(cached.ratings || []);
      setPlaceFavorites(cached.placeFavorites || []);
      setPlaceCardImages(cached.placeCardImages || []);
      setActivityEvents(cached.activityEvents || []);
      setFavoriteSchemaReady(cached.favoriteSchemaReady !== false);
      setPlaceCardImagesSchemaReady(cached.placeCardImagesSchemaReady !== false);
      setRatingSchemaReady(cached.ratingSchemaReady !== false);
      setSaveSchemaReady(cached.saveSchemaReady !== false);
      setActivitySchemaReady(cached.activitySchemaReady !== false);
      setNeedsGroup(false);
      setCurrentUser(user);
      setSession(prev => prev?.user?.id === user.id ? prev : { user });
      setBooting(false);
      localStorage.setItem('our-macs-current-collection', cached.collection.id);
      wasOfflineRef.current = true;
      setIsOnline(false);
      setOfflineSyncStatus('offline');
      try { setPendingSyncCount(await getPendingMapChangeCount(user.id)); } catch {}
    }
  }, [loadGroupFromServer]);

  const refreshGroup = useCallback(async () => {
    if (isDemo) return;
    try { await loadGroup(currentUser, collection?.id); } catch (err) { notify(err.message || 'Ошибка синхронизации'); }
  }, [isDemo, currentUser, collection?.id, loadGroup, notify]);

  useEffect(() => {
    let alive = true;
    if (isDemo || !currentUser?.id) {
      setPendingSyncCount(0);
      setOfflineSyncStatus('online');
      return undefined;
    }
    const syncPendingChanges = async () => {
      try {
        const count = await getPendingMapChangeCount(currentUser.id);
        if (!alive) return;
        setPendingSyncCount(count);
        if (!isOnline) {
          setOfflineSyncStatus('offline');
          return;
        }
        if (syncRunningRef.current) return;
        const needsReconnectRefresh = wasOfflineRef.current;
        if (!count) {
          setOfflineSyncStatus('online');
          if (needsReconnectRefresh) {
            wasOfflineRef.current = false;
            syncRunningRef.current = true;
            try { await refreshGroup(); }
            finally { syncRunningRef.current = false; }
          }
          return;
        }
        syncRunningRef.current = true;
        setOfflineSyncStatus('syncing');
        const result = await flushPendingMapChanges(supabase, currentUser.id);
        if (!alive) return;
        setPendingSyncCount(result.remaining);
        setOfflineSyncStatus(result.remaining ? 'pending' : 'online');
        if (result.synced > 0 || needsReconnectRefresh) {
          const selectedOfflinePlace = restaurants.find(place => place.id === selectedId && place.offline_pending);
          if (!result.error) wasOfflineRef.current = false;
          await refreshGroup();
          if (result.synced > 0 && selectedOfflinePlace?.source && selectedOfflinePlace?.source_id) {
            const { data: resolvedPlace } = await supabase.from('restaurant_catalog').select('id')
              .eq('source', selectedOfflinePlace.source).eq('source_id', selectedOfflinePlace.source_id).maybeSingle();
            if (resolvedPlace?.id) setSelectedId(resolvedPlace.id);
          }
        }
      } catch {
        if (alive) setOfflineSyncStatus('pending');
      } finally {
        syncRunningRef.current = false;
      }
    };
    void syncPendingChanges();
    return () => { alive = false; };
  }, [isDemo, currentUser?.id, isOnline, refreshGroup, restaurants, selectedId]);

  useEffect(() => {
    if (isDemo || !supabase || !currentUser?.id || !collection?.id || !favoriteSchemaReady) return undefined;
    const channel = supabase.channel('mzs-place-favorites-' + collection.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'place_favorites' }, payload => {
        const row = payload.eventType === 'DELETE' ? payload.old : payload.new;
        if (!row?.restaurant_id || !row?.user_id) return;
        setPlaceFavorites(old => {
          const key = item => item.restaurant_id === row.restaurant_id && item.user_id === row.user_id;
          if (payload.eventType === 'DELETE') return old.filter(item => !key(item));
          return [...old.filter(item => !key(item)), row];
        });
        setAllGroupInsights(null);
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [isDemo, currentUser?.id, collection?.id, favoriteSchemaReady]);

  useEffect(() => {
    if (isDemo || !supabase || !currentUser?.id || !collection?.id) return undefined;
    const visibleIds = new Set((profileDirectoryMembers.length ? profileDirectoryMembers : members)
      .map(member => member.user_id).filter(Boolean));
    const channel = supabase.channel('mzs-profile-updates-' + currentUser.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'user_profiles' }, payload => {
        const changedUserId = payload.new?.user_id || payload.old?.user_id;
        if (!changedUserId || changedUserId === currentUser.id || !visibleIds.has(changedUserId)) return;
        setAllGroupInsights(null);
        void loadGroup(currentUser, collection.id).catch(error => notify(error.message || 'Не удалось обновить профиль участника'));
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [isDemo, currentUser?.id, collection?.id, profileDirectoryMembers, members, loadGroup, notify]);

  const loadAllGroupInsights = useCallback(async () => {
    if (isDemo) {
      setAllGroupInsights({ restaurants, visits, ratings, favorites: placeFavorites, members, events: activityEvents, collectionNames: {} });
      return;
    }
    const groupIds = [...new Set((availableGroups || []).map(group => group.id).filter(Boolean))];
    if (!groupIds.length) return;
    setAllGroupInsightsLoading(true);
    try {
      const [linkResult, memberResult, eventResult] = await Promise.all([
        supabase.from('collection_places').select('collection_id, restaurant_id, custom_name, restaurant_catalog(*)').in('collection_id', groupIds),
        supabase.from('members').select('*').in('collection_id', groupIds),
        supabase.from('collection_activity').select('*').in('collection_id', groupIds).order('created_at', { ascending: false }).limit(400)
      ]);
      if (linkResult.error) throw linkResult.error;
      if (memberResult.error) throw memberResult.error;
      const memberById = new Map();
      (memberResult.data || []).forEach(member => {
        if (!member.user_id) return;
        const existing = memberById.get(member.user_id);
        if (!existing) {
          memberById.set(member.user_id, { ...member, groupIds: member.collection_id ? [member.collection_id] : [] });
        } else if (member.collection_id && !existing.groupIds.includes(member.collection_id)) {
          existing.groupIds.push(member.collection_id);
        }
      });
      const directoryById = new Map();
      profileDirectoryMembers.forEach(member => { if (!directoryById.has(member.user_id)) directoryById.set(member.user_id, member); });
      const restaurantsById = new Map();
      (linkResult.data || []).forEach(link => {
        const place = link.restaurant_catalog;
        if (!place?.id) return;
        const existing = restaurantsById.get(place.id);
        if (!existing) {
          restaurantsById.set(place.id, {
            ...place,
            custom_name: link.custom_name || 'Мак',
            collectionIds: link.collection_id ? [link.collection_id] : []
          });
        } else if (link.collection_id && !existing.collectionIds.includes(link.collection_id)) {
          existing.collectionIds.push(link.collection_id);
        }
      });
      const placeIds = [...restaurantsById.keys()];
      const userIds = [...memberById.keys()];
      let allVisits = [];
      let allRatings = [];
      let allFavorites = [];
      if (placeIds.length && userIds.length) {
        const [visitResult, ratingResult, favoriteResult] = await Promise.all([
          supabase.from('place_visits').select('*').in('restaurant_id', placeIds).in('user_id', userIds),
          supabase.from('place_ratings').select('*').in('restaurant_id', placeIds).in('user_id', userIds),
          supabase.from('place_favorites').select('*').in('restaurant_id', placeIds).in('user_id', userIds)
        ]);
        if (visitResult.error) throw visitResult.error;
        if (ratingResult.error && !/place_ratings|schema cache|does not exist/i.test(ratingResult.error.message || '')) throw ratingResult.error;
        if (favoriteResult.error) {
          const missingFavoritesTable = favoriteResult.error.code === 'PGRST205'
            || /place_favorites|schema cache|does not exist|relation/i.test(favoriteResult.error.message || '');
          if (!missingFavoritesTable) throw favoriteResult.error;
        } else allFavorites = favoriteResult.data || [];
        allVisits = visitResult.data || [];
        allRatings = ratingResult.data || [];
      }
      setAllGroupInsights({
        restaurants: [...restaurantsById.values()], visits: allVisits, ratings: allRatings, favorites: allFavorites,
        members: [...memberById.values()].map(member => ({
          ...member,
          ...(directoryById.get(member.user_id) || {}),
          groupIds: member.groupIds || []
        })), events: eventResult.error ? [] : (eventResult.data || []),
        collectionNames: Object.fromEntries((availableGroups || []).map(group => [group.id, group.name || 'Группа']))
      });
    } catch (error) { notify(error.message || 'Не удалось собрать статистику всех групп'); }
    finally { setAllGroupInsightsLoading(false); }
  }, [isDemo, availableGroups, restaurants, visits, ratings, members, activityEvents, profileDirectoryMembers, placeFavorites, notify]);

  // Load all-group totals for a standalone personal-statistics window opened from a mini profile.
  useEffect(() => {
    if (!directPersonalStatsUserId) {
      directStatsLoadRequestedRef.current = null;
      return;
    }
    if (allGroupInsights || allGroupInsightsLoading) return;
    const requestKey = directPersonalStatsUserId + ':' + directStatsRetryNonce;
    if (directStatsLoadRequestedRef.current === requestKey) return;
    directStatsLoadRequestedRef.current = requestKey;
    void loadAllGroupInsights();
  }, [directPersonalStatsUserId, directStatsRetryNonce, allGroupInsights, allGroupInsightsLoading, loadAllGroupInsights]);

  // Preload aggregate data as soon as the statistics/history modal opens.
  // This keeps the "Все группы" switch responsive rather than starting its query on click.
  useEffect(() => {
    if (!showInsights || isDemo || allGroupInsights || allGroupInsightsLoading || !availableGroups.length) return;
    loadAllGroupInsights();
  }, [showInsights, isDemo, allGroupInsights, allGroupInsightsLoading, availableGroups.length, loadAllGroupInsights]);

  const readCursorRef = useRef({});
  const markConversationRead = useCallback(async (conversationKey, readThroughAt) => {
    if (!conversationKey || !readThroughAt || !currentUser?.id || isDemo || !chatReadSchemaReady) return;
    const timestamp = String(readThroughAt);
    const previous = readCursorRef.current[conversationKey];
    if (previous && previous >= timestamp) return;
    try {
      const { error } = await supabase.rpc('mark_chat_read_through', {
        p_conversation_key: conversationKey,
        p_read_through_at: timestamp
      });
      if (error) throw error;
      readCursorRef.current[conversationKey] = timestamp;
      if (conversationKey.startsWith('direct:')) {
        const senderId = conversationKey.slice(7);
        setDirectUnreadCounts(old => old[senderId] ? { ...old, [senderId]: 0 } : old);
      }
      const notificationTag = conversationKey.startsWith('group:')
        ? 'mzs-chat-group-' + conversationKey.slice(6)
        : 'mzs-chat-direct-' + [currentUser.id, conversationKey.slice(7)].sort().join('-');
      if ('serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.ready;
        const existing = await registration.getNotifications({ tag: notificationTag });
        existing.forEach(notification => notification.close());
      }
    } catch (error) {
      if (/mark_chat_read_through|chat_read_states|schema cache|does not exist/i.test(error?.message || '')) {
        setChatReadSchemaReady(false);
        readCursorRef.current[conversationKey] = '';
      }
    }
  }, [currentUser?.id, isDemo, chatReadSchemaReady]);

  const sendChatPush = useCallback(async (messageId, direct, action = 'new') => {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData?.session?.access_token;
      if (!accessToken) return;
      const response = await fetch('/api/push/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
        body: JSON.stringify({
          kind: direct ? 'direct' : 'group',
          messageId,
          collectionId: direct ? undefined : collection?.id,
          action
        })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || Number(result.failed || 0) > 0) {
        console.warn('[МЗС push] Результат отправки уведомлений', {
          status: response.status,
          error: readableError(result.error),
          sent: result.sent,
          failed: result.failed,
          skippedActive: result.skippedActive,
          reason: result.reason,
          failureReasons: result.failureReasons
        });
      } else if (Number(result.sent || 0) === 0) {
        console.info('[МЗС push] Уведомление не отправлялось', {
          reason: result.reason || 'no_delivery',
          skippedActive: result.skippedActive || 0
        });
      }
    } catch {
      // A push failure must not undo an already saved message.
    }
  }, [collection?.id]);

  const sendGroupMessage = useCallback(async (body, replyToId = null) => {
    const text = String(body || '').trim().slice(0, 2000);
    if (!text || !currentUser?.id || isDemo || !chatSchemaReady) return false;
    setChatBusy(true);
    try {
      const direct = chatMode === 'people' && chatTargetUserId;
      const payload = direct
        ? { sender_id: currentUser.id, recipient_id: chatTargetUserId, body: text }
        : { collection_id: collection?.id, sender_id: currentUser.id, body: text };
      if (replyToId) payload.reply_to_id = replyToId;
      const table = direct ? 'direct_messages' : 'group_messages';
      let result = await supabase.from(table).insert(payload).select('*').single();
      if (result.error && replyToId && ['42703','PGRST204'].includes(String(result.error.code || ''))) {
        // Keep plain messaging usable when an older database has no reply column yet.
        delete payload.reply_to_id;
        result = await supabase.from(table).insert(payload).select('*').single();
      }
      const { data, error } = result;
      if (error) throw error;
      setChatMessages(old => old.some(message => message.id === data.id) ? old : [...old, data]);
      void sendChatPush(data.id, Boolean(direct), 'new');
      return true;
    } catch (error) { notify(error.message || 'Не удалось отправить сообщение'); return false; }
    finally { setChatBusy(false); }
  }, [collection?.id, chatTargetUserId, chatMode, currentUser?.id, isDemo, chatSchemaReady, notify, sendChatPush]);

  const shareChatPlace = useCallback(async (place, forceGroup = false) => {
    if (!place?.id || !currentUser?.id || isDemo) return false;
    const recipient = !forceGroup && chatMode === 'people' ? chatTargetUserId : null;
    const direct = Boolean(recipient);
    const name = String(place.custom_name || place.name || 'Мак').trim().slice(0, 120);
    const location = formatLocationLine(place).slice(0, 240);
    setChatBusy(true);
    try {
      const payload = {
        body: name,
        message_type: 'place',
        shared_place_id: place.id,
        shared_place_name: name,
        shared_place_location: location,
        sender_id: currentUser.id
      };
      if (direct) payload.recipient_id = recipient;
      else payload.collection_id = collection?.id;
      const { data, error } = direct
        ? await supabase.from('direct_messages').insert(payload).select('*').single()
        : await supabase.from('group_messages').insert(payload).select('*').single();
      if (error) throw error;
      setChatMessages(old => old.some(message => message.id === data.id) ? old : [...old, data]);
      void sendChatPush(data.id, direct, 'new');
      return true;
    } catch (error) { notify(error.message || 'Не удалось поделиться маком'); return false; }
    finally { setChatBusy(false); }
  }, [collection?.id, chatMode, chatTargetUserId, currentUser?.id, isDemo, notify, sendChatPush]);

  const sharePlaceFromDetails = useCallback(async place => {
    const sent = await shareChatPlace(place, true);
    if (sent) {
      setChatMode('group');
      setChatTargetUserId(null);
      setShowChat(true);
      setChatUnreadCount(0);
      notify('Мак отправлен в сообщения группы');
    }
    return sent;
  }, [shareChatPlace, notify]);

  const editChatMessage = useCallback(async (messageId, body) => {
    const text = String(body || '').trim().slice(0, 2000);
    if (!text || !currentUser?.id || isDemo || !chatSchemaReady) return false;
    setChatBusy(true);
    try {
      const direct = chatMode === 'people' && chatTargetUserId;
      const table = direct ? 'direct_messages' : 'group_messages';
      let query = supabase.from(table).update({ body: text, edited_at: new Date().toISOString() })
        .eq('id', messageId).eq('sender_id', currentUser.id);
      if (!direct) query = query.eq('collection_id', collection?.id);
      const { data, error } = await query.select('*').single();
      if (error) throw error;
      setChatMessages(old => old.map(message => message.id === messageId ? data : message));
      void sendChatPush(messageId, Boolean(direct), 'edit');
      return true;
    } catch (error) { notify(error.message || 'Не удалось изменить сообщение'); return false; }
    finally { setChatBusy(false); }
  }, [collection?.id, chatTargetUserId, chatMode, currentUser?.id, isDemo, chatSchemaReady, notify, sendChatPush]);

  const deleteChatMessage = useCallback(async messageId => {
    if (!messageId || !currentUser?.id || isDemo || !chatSchemaReady) return false;
    setChatBusy(true);
    try {
      const direct = chatMode === 'people' && chatTargetUserId;
      const table = direct ? 'direct_messages' : 'group_messages';
      const deletedAt = new Date().toISOString();
      let query = supabase.from(table).update({
        // Keep the body constraint (1–2000 non-whitespace chars) valid while
        // replacing the original text and marking the message as deleted.
        body: 'Сообщение удалено',
        deleted_at: deletedAt,
        shared_place_id: null,
        shared_place_name: null,
        shared_place_location: null
      }).eq('id', messageId).eq('sender_id', currentUser.id);
      if (!direct) query = query.eq('collection_id', collection?.id);
      const { data, error } = await query.select('*').single();
      if (error) throw error;
      setChatMessages(old => old.map(message => message.id === messageId ? data : message));
      void sendChatPush(messageId, Boolean(direct), 'delete');
      return true;
    } catch (error) { notify(error.message || 'Не удалось удалить сообщение'); return false; }
    finally { setChatBusy(false); }
  }, [collection?.id, chatTargetUserId, chatMode, currentUser?.id, isDemo, chatSchemaReady, notify, sendChatPush]);

  const savePlaceCardImage = useCallback(async (place, blob) => {
    if (isDemo || !currentUser?.id || !place?.id || !blob) {
      notify('Для загрузки фото войди в аккаунт.');
      return false;
    }
    if (!placeCardImagesSchemaReady) {
      notify('Сначала выполни supabase/migrate-v23.sql в Supabase SQL Editor.');
      return false;
    }
    if (blob.type !== 'image/webp' || blob.size > PLACE_IMAGE_LIMIT) {
      notify('Фото должно быть WebP размером не больше 12 КБ.');
      return false;
    }
    const updatedAt = new Date().toISOString();
    if (!isOnline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      if (!collection?.id) {
        notify('Открой группу, пока есть интернет');
        return false;
      }
      try {
        await enqueueMapChange({
          userId: currentUser.id,
          collectionId: collection.id,
          type: 'photo-save',
          payload: {
            restaurantId: place.id,
            restaurantSource: place.source,
            restaurantSourceId: place.source_id,
            photoBlob: blob,
            updatedAt
          }
        });
        const imageUrl = await readBlobAsDataUrl(blob).catch(() => null);
        if (imageUrl) {
          setPlaceCardImages(old => [
            ...old.filter(image => !(image.restaurant_id === place.id && image.user_id === currentUser.id)),
            {
              restaurant_id: place.id, user_id: currentUser.id,
              storage_path: place.id + '/' + currentUser.id + '.webp',
              byte_size: blob.size, updated_at: updatedAt, image_url: imageUrl, offline_pending: true
            }
          ]);
        }
        setPendingSyncCount(await getPendingMapChangeCount(currentUser.id));
        setOfflineSyncStatus('pending');
        notify('Фото сохранено офлайн');
        return true;
      } catch (error) {
        notify(error?.message || 'Не удалось сохранить фото офлайн.');
        return false;
      }
    }

    const path = place.id + '/' + currentUser.id + '.webp';
    const previous = placeCardImages.find(image => image.restaurant_id === place.id && image.user_id === currentUser.id);
    const nextRow = { restaurant_id: place.id, user_id: currentUser.id, storage_path: path, byte_size: blob.size, updated_at: updatedAt };
    const { error: metadataError } = await supabase.from('place_card_images').upsert(nextRow, { onConflict: 'restaurant_id,user_id' });
    if (metadataError) {
      notify(metadataError.message || 'Не удалось сохранить запись фотографии.');
      return false;
    }
    const { error: uploadError } = await supabase.storage.from('place-card-images').upload(path, blob, {
      contentType: 'image/webp', cacheControl: '31536000', upsert: true
    });
    if (uploadError) {
      if (previous) {
        const { image_url, ...restoreRow } = previous;
        await supabase.from('place_card_images').upsert(restoreRow, { onConflict: 'restaurant_id,user_id' });
      } else {
        await supabase.from('place_card_images').delete().eq('restaurant_id', place.id).eq('user_id', currentUser.id);
      }
      notify(uploadError.message || 'Не удалось загрузить фото.');
      return false;
    }
    const { data: signed, error: signedError } = await supabase.storage.from('place-card-images').createSignedUrl(path, 604800);
    const savedRow = { ...nextRow, image_url: signedError ? null : signed?.signedUrl || null };
    setPlaceCardImages(old => [
      ...old.filter(image => !(image.restaurant_id === place.id && image.user_id === currentUser.id)),
      savedRow
    ]);
    notify('Фото сохранено · ' + (blob.size / 1024).toFixed(1).replace('.', ',') + ' КБ');
    return true;
  }, [currentUser?.id, isDemo, isOnline, collection?.id, placeCardImages, placeCardImagesSchemaReady, notify]);

  const deletePlaceCardImage = useCallback(async (place, { silent = false } = {}) => {
    if (isDemo || !currentUser?.id || !place?.id) return false;
    // Older projects without v23 cannot contain uploaded impression photos.
    if (!placeCardImagesSchemaReady) return true;

    if (!isOnline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      if (!collection?.id) return false;
      try {
        await enqueueMapChange({
          userId: currentUser.id,
          collectionId: collection.id,
          type: 'photo-delete',
          payload: { restaurantId: place.id, restaurantSource: place.source, restaurantSourceId: place.source_id }
        });
        setPlaceCardImages(old => old.filter(item => !(item.restaurant_id === place.id && item.user_id === currentUser.id)));
        setPendingSyncCount(await getPendingMapChangeCount(currentUser.id));
        setOfflineSyncStatus('pending');
        if (!silent) notify('Фото удалено офлайн');
        return true;
      } catch (error) {
        notify(error?.message || 'Не удалось удалить фото офлайн.');
        return false;
      }
    }

    // Read the path from the database instead of relying on possibly stale local state.
    const { data: image, error: lookupError } = await supabase.from('place_card_images')
      .select('storage_path')
      .eq('restaurant_id', place.id)
      .eq('user_id', currentUser.id)
      .maybeSingle();
    if (lookupError) {
      notify(lookupError.message || 'Не удалось проверить фотографию впечатления.');
      return false;
    }
    if (!image?.storage_path) {
      setPlaceCardImages(old => old.filter(item => !(item.restaurant_id === place.id && item.user_id === currentUser.id)));
      return true;
    }

    const { error: storageError } = await supabase.storage.from('place-card-images').remove([image.storage_path]);
    if (storageError) {
      notify(storageError.message || 'Не удалось удалить файл фотографии.');
      return false;
    }
    const { error: metadataError } = await supabase.from('place_card_images').delete()
      .eq('restaurant_id', place.id).eq('user_id', currentUser.id);
    if (metadataError) {
      notify(metadataError.message || 'Файл удалён, но запись фотографии не обновилась.');
      return false;
    }
    setPlaceCardImages(old => old.filter(item => !(item.restaurant_id === place.id && item.user_id === currentUser.id)));
    if (!silent) notify('Фото удалено');
    return true;
  }, [currentUser?.id, isDemo, isOnline, collection?.id, placeCardImagesSchemaReady, notify]);

  const logActivity = useCallback(async (groupIds, eventType, place, details = {}) => {
    const ids = [...new Set((groupIds || []).filter(Boolean))];
    const actorId = isDemo ? activeUser?.id : currentUser?.id;
    if (!ids.length || !actorId) return;
    const rows = ids.map(collectionId => ({
      collection_id: collectionId, actor_id: actorId, event_type: eventType,
      restaurant_id: place?.id || null,
      place_name: place?.custom_name || place?.name || 'Мак',
      location_snapshot: formatLocationLine(place || ''), details
    }));
    if (isDemo) {
      setActivityEvents(old => [...rows.map(row => ({
        ...row, id: crypto.randomUUID(), created_at: new Date().toISOString()
      })), ...old].slice(0, 60));
      return;
    }
    if (!activitySchemaReady) return;
    const { data, error } = await supabase.from('collection_activity').insert(rows).select('*');
    if (error) {
      if (/collection_activity|schema cache|does not exist/i.test(error.message || '')) setActivitySchemaReady(false);
      else notify('Не удалось записать событие в историю');
      return;
    }
    setActivityEvents(old => [...(data || rows), ...old].slice(0, 60));
    const activityIds = (data || []).map(row => row.id).filter(Boolean);
    if (activityIds.length && currentUser?.id) {
      void (async () => {
        try {
          const { data: sessionData } = await supabase.auth.getSession();
          const accessToken = sessionData?.session?.access_token;
          if (!accessToken) return;
          await fetch('/api/push/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
            body: JSON.stringify({ kind: 'activity', activityIds })
          });
        } catch {
          // History is already saved; notification delivery is best-effort.
        }
      })();
    }
  }, [isDemo, activeUser?.id, currentUser?.id, activitySchemaReady, notify]);

  const refreshChatUnreadCount = useCallback(async () => {
    if (isDemo || !currentUser?.id || !supabase) {
      setChatUnreadCount(0);
      setDirectUnreadCounts({});
      return;
    }
    const groupIds = [...new Set([...(availableGroups || []).map(group => group.id), collection?.id].filter(Boolean))];
    if (!groupIds.length) {
      setChatUnreadCount(0);
      setDirectUnreadCounts({});
      return;
    }

    try {
      const { data: readStates, error: readError } = await supabase.from('chat_read_states')
        .select('conversation_key,last_read_at').eq('user_id', currentUser.id);
      if (readError) {
        setChatReadSchemaReady(false);
        return;
      }
      setChatReadSchemaReady(true);
      const readAtByConversation = new Map((readStates || []).map(row => [row.conversation_key, row.last_read_at]));
      const activeView = notificationViewRef.current;
      const activeConversation = activeView.open
        ? activeView.mode === 'group'
          ? (collection?.id ? 'group:' + collection.id : '')
          : (activeView.targetUserId ? 'direct:' + activeView.targetUserId : '')
        : '';

      const countUnread = async buildQuery => {
        let result = await buildQuery().is('deleted_at', null);
        if (result.error && /deleted_at|schema cache|column/i.test(result.error.message || '')) {
          result = await buildQuery();
        }
        if (result.error) return null;
        return Number(result.count) || 0;
      };

      const groupCounts = await Promise.all(groupIds.map(async groupId => {
        const conversationKey = 'group:' + groupId;
        if (conversationKey === activeConversation) return 0;
        const membership = profileDirectoryMembers.find(member =>
          member.collection_id === groupId && member.user_id === currentUser.id
        );
        const cursor = readAtByConversation.get(conversationKey) || membership?.joined_at || new Date().toISOString();
        return countUnread(() => supabase.from('group_messages')
          .select('id', { count: 'exact', head: true })
          .eq('collection_id', groupId)
          .neq('sender_id', currentUser.id)
          .gt('created_at', cursor));
      }));

      const { data: directRows, error: directError } = await supabase.from('direct_messages')
        .select('sender_id')
        .eq('recipient_id', currentUser.id)
        .neq('sender_id', currentUser.id)
        .limit(1000);
      if (directError) return;
      const directSenders = new Set((directRows || []).map(row => row.sender_id).filter(Boolean));
      for (const conversationKey of readAtByConversation.keys()) {
        if (conversationKey.startsWith('direct:')) directSenders.add(conversationKey.slice(7));
      }

      const directCounts = await Promise.all([...directSenders].map(async senderId => {
        const conversationKey = 'direct:' + senderId;
        if (conversationKey === activeConversation) return { senderId, count: 0 };
        const cursor = readAtByConversation.get(conversationKey) || '1970-01-01T00:00:00.000Z';
        const count = await countUnread(() => supabase.from('direct_messages')
          .select('id', { count: 'exact', head: true })
          .eq('sender_id', senderId)
          .eq('recipient_id', currentUser.id)
          .gt('created_at', cursor));
        return { senderId, count };
      }));

      const allCounts = [...groupCounts, ...directCounts.map(row => row.count)];
      if (allCounts.some(count => count === null)) return;
      setDirectUnreadCounts(Object.fromEntries(directCounts.map(({ senderId, count }) => [senderId, count])));
      setChatUnreadCount(Math.min(99, allCounts.reduce((sum, count) => sum + count, 0)));
    } catch {
      // Keep the last known badge count if a temporary network request fails.
    }
  }, [isDemo, currentUser?.id, availableGroups, collection?.id, profileDirectoryMembers]);

  useEffect(() => {
    notificationViewRef.current = { open: showChat, mode: chatMode, targetUserId: chatTargetUserId };
    if (showChat) setChatUnreadCount(0);
    else void refreshChatUnreadCount();
  }, [showChat, chatMode, chatTargetUserId, collection?.id, refreshChatUnreadCount]);

  useEffect(() => {
    if (isDemo || !currentUser?.id) return undefined;
    const refreshWhenActive = () => {
      if (document.visibilityState === 'visible') void refreshChatUnreadCount();
    };
    void refreshChatUnreadCount();
    window.addEventListener('focus', refreshWhenActive);
    document.addEventListener('visibilitychange', refreshWhenActive);
    return () => {
      window.removeEventListener('focus', refreshWhenActive);
      document.removeEventListener('visibilitychange', refreshWhenActive);
    };
  }, [isDemo, currentUser?.id, refreshChatUnreadCount]);

  const activeConversationKey = chatMode === 'people'
    ? (chatTargetUserId ? 'direct:' + chatTargetUserId : '')
    : (collection?.id ? 'group:' + collection.id : '');

  const activeReadThroughAt = [...chatMessages].reverse().find(message =>
    message.sender_id !== currentUser?.id &&
    (chatMode !== 'people' || message.recipient_id === currentUser?.id)
  )?.created_at || '';

  useEffect(() => {
    if (!showChat || document.visibilityState !== 'visible' || !document.hasFocus() ||
      !chatSchemaReady || !chatReadSchemaReady || !activeConversationKey || !activeReadThroughAt) return;
    void markConversationRead(activeConversationKey, activeReadThroughAt);
  }, [showChat, chatSchemaReady, chatReadSchemaReady, activeConversationKey, activeReadThroughAt, markConversationRead]);

  useEffect(() => {
    if (!currentUser?.id || !availableGroups.length || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const groupId = params.get('mzsChat');
    const activityGroupId = params.get('mzsActivity');
    const directUserId = params.get('mzsDirect');
    if (!groupId && !activityGroupId && !directUserId) return;

    const marker = window.location.pathname + window.location.search;
    if (notificationDeepLinkRef.current === marker) return;
    notificationDeepLinkRef.current = marker;

    const finish = action => {
      action();
      window.history.replaceState({}, '', window.location.pathname + window.location.hash);
    };

    if (groupId && availableGroups.some(group => group.id === groupId)) {
      const openGroupChat = () => finish(() => {
        setChatMode('group');
        setChatTargetUserId(null);
        setShowChat(true);
      });
      if (collection?.id === groupId) openGroupChat();
      else loadGroup(currentUser, groupId).then(openGroupChat).catch(() => {
        notificationDeepLinkRef.current = '';
      });
      return;
    }

    if (activityGroupId && availableGroups.some(group => group.id === activityGroupId)) {
      const openActivity = () => finish(() => {
        setInsightsTab('activity');
        setShowInsights(true);
      });
      if (collection?.id === activityGroupId) openActivity();
      else loadGroup(currentUser, activityGroupId).then(openActivity).catch(() => {
        notificationDeepLinkRef.current = '';
      });
      return;
    }

    if (directUserId) {
      finish(() => {
        setChatMode('people');
        setChatTargetUserId(directUserId);
        setShowChat(true);
      });
    }
  }, [currentUser?.id, availableGroups, collection?.id, loadGroup]);

  useEffect(() => {
    if (!showChat || isDemo || !supabase || !currentUser?.id || !collection?.id) {
      if (!showChat || isDemo) {
        setChatMessages([]);
        setChatSchemaReady(false);
        setChatReadSchemaReady(false);
      }
      return undefined;
    }
    let alive = true;
    setChatMessages([]);
    setChatSchemaReady(false);
    setChatReadSchemaReady(false);
    const direct = chatMode === 'people' && Boolean(chatTargetUserId);
    if (chatMode === 'people' && !chatTargetUserId) { setChatSchemaReady(true); return undefined; }
    const loadMessages = async () => {
      const schemaTable = direct ? 'direct_messages' : 'group_messages';
      // Probe only the base table. Optional v20 columns (replies, shared places,
      // editing and soft deletion) must not disable ordinary text chat.
      const { error: schemaError } = await supabase.from(schemaTable).select('id').limit(1);
      if (!alive) return;
      if (schemaError) {
        const code = String(schemaError.code || '');
        const message = String(schemaError.message || '');
        if (['42P01','PGRST205'].includes(code)
          || /relation .* does not exist|could not find the table|table .* not found/i.test(message)) {
          setChatSchemaReady(false);
          console.warn('Base chat table is unavailable:', schemaError);
          return;
        }
        // Permission/network errors are not evidence of a missing migration.
        console.warn('Chat table probe failed:', schemaError);
      }
      const { error: readStateError } = await supabase.from('chat_read_states')
        .select('conversation_key,read_cursor_version').eq('user_id', currentUser.id).limit(1);
      if (!alive) return;
      setChatReadSchemaReady(!readStateError);
      const query = direct
        ? supabase.from('direct_messages').select('*')
            .or(`and(sender_id.eq.${currentUser.id},recipient_id.eq.${chatTargetUserId}),and(sender_id.eq.${chatTargetUserId},recipient_id.eq.${currentUser.id})`)
            .order('created_at', { ascending: true }).limit(150)
        : supabase.from('group_messages').select('*').eq('collection_id', collection.id)
            .order('created_at', { ascending: true }).limit(150);
      const { data, error } = await query;
      if (!alive) return;
      if (error) {
        setChatSchemaReady(true);
        notify('Не удалось загрузить сообщения. Проверь соединение и попробуй открыть чат ещё раз.');
        console.warn('Chat messages failed to load:', error);
        return;
      }
      setChatMessages(data || []); setChatSchemaReady(true);
    };
    loadMessages();
    const channel = supabase.channel(direct ? 'mzs-dm-' + [currentUser.id, chatTargetUserId].sort().join('-') : 'mzs-chat-' + collection.id);
    if (direct) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table: 'direct_messages' }, payload => {
        const message = payload?.new;
        if (!alive || !message || ![message.sender_id, message.recipient_id].includes(currentUser.id)
          || ![message.sender_id, message.recipient_id].includes(chatTargetUserId)) return;
        if (payload.eventType === 'UPDATE') {
          setChatMessages(old => old.map(item => item.id === message.id ? message : item));
        } else if (payload.eventType === 'INSERT') {
          setChatMessages(old => old.some(item => item.id === message.id) ? old : [...old, message].slice(-150));
        }
      });
    } else {
      channel.on('postgres_changes', { event: '*', schema: 'public', table: 'group_messages', filter: 'collection_id=eq.' + collection.id }, payload => {
        if (!alive || !payload?.new) return;
        const message = payload.new;
        if (payload.eventType === 'UPDATE') {
          setChatMessages(old => old.map(item => item.id === message.id ? message : item));
        } else if (payload.eventType === 'INSERT') {
          setChatMessages(old => old.some(item => item.id === message.id) ? old : [...old, message].slice(-150));
        }
      });
    }
    channel.subscribe();
    return () => { alive = false; supabase.removeChannel(channel); };
  }, [showChat, isDemo, currentUser?.id, collection?.id, chatMode, chatTargetUserId, notify]);

  // Keep the inbox connected even when the Messages modal is closed.
  useEffect(() => {
    if (isDemo || !supabase || !currentUser?.id) return undefined;
    const groupIds = [...new Set([...(availableGroups || []).map(group => group.id), collection?.id].filter(Boolean))];
    if (!groupIds.length) return undefined;
    let alive = true;
    const channel = supabase.channel('mzs-inbox-' + currentUser.id);

    const notifyIncoming = (message, kind, groupId = null, eventType = 'INSERT') => {
      if (!alive || !message || message.sender_id === currentUser.id) return;
      if (kind === 'direct' && message.recipient_id !== currentUser.id) return;

      const view = notificationViewRef.current;
      const isViewing = document.visibilityState === 'visible' && document.hasFocus() && view.open && (
        (kind === 'group' && view.mode === 'group' && groupId === collection?.id) ||
        (kind === 'direct' && view.mode === 'people' && view.targetUserId === message.sender_id)
      );
      if (isViewing) {
        if (kind === 'direct') {
          setDirectUnreadCounts(old => old[message.sender_id]
            ? { ...old, [message.sender_id]: 0 }
            : old);
        }
        void markConversationRead(kind === 'group' ? 'group:' + groupId : 'direct:' + message.sender_id, message.created_at);
        return;
      }

      if (eventType === 'INSERT') {
        setChatUnreadCount(old => Math.min(99, old + 1));
        if (kind === 'direct') {
          setDirectUnreadCounts(old => ({
            ...old,
            [message.sender_id]: (Number(old[message.sender_id]) || 0) + 1
          }));
        }
      } else if (eventType === 'UPDATE' && kind === 'direct') {
        void refreshChatUnreadCount();
      }
      if (!notificationPreferences.messages) return;
      if (document.visibilityState === 'visible' && document.hasFocus()) return;
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      const conversationKey = kind === 'group' ? 'group:' + groupId : 'direct:' + message.sender_id;
      const notificationTag = kind === 'group'
        ? 'mzs-chat-group-' + groupId
        : 'mzs-chat-direct-' + [message.sender_id, message.recipient_id].sort().join('-');
      const show = async () => {
        try {
          if (notificationPushReady) return; // Server-side Web Push creates the unread digest.
          let unreadRows = [];
          const { data: readState, error: readStateError } = await supabase.from('chat_read_states')
            .select('last_read_at,read_cursor_version').eq('user_id', currentUser.id)
            .eq('conversation_key', conversationKey).maybeSingle();
          if (readStateError || !readState?.last_read_at || readState.read_cursor_version !== 2) return;
          const query = kind === 'group'
            ? supabase.from('group_messages').select('*').eq('collection_id', groupId)
                .neq('sender_id', currentUser.id).gt('created_at', readState.last_read_at)
                .order('created_at', { ascending: true }).limit(1000)
            : supabase.from('direct_messages').select('*').eq('sender_id', message.sender_id)
                .eq('recipient_id', currentUser.id).gt('created_at', readState.last_read_at)
                .order('created_at', { ascending: true }).limit(1000);
          const { data: rows, error: messageError } = await query;
          if (messageError) throw messageError;
          unreadRows = (rows || []).filter(row => !row.deleted_at);
          if (!unreadRows.length) {
            if ('serviceWorker' in navigator) {
              const registration = await navigator.serviceWorker.ready;
              const existing = await registration.getNotifications({ tag: notificationTag });
              existing.forEach(notification => notification.close());
            }
            return;
          }

          const names = new Map((profileDirectoryMembers || members || []).map(member =>
            [member.user_id, member.display_name || 'Участник']));
          const lines = unreadRows.map(row => {
            const author = kind === 'direct' ? (names.get(message.sender_id) || 'Участник')
              : (names.get(row.sender_id) || 'Участник');
            const content = row.message_type === 'place'
              ? '📍 Мак: ' + (row.shared_place_name || row.body || 'Мак')
              : (row.body || '').replace(/\\s+/g, ' ').trim();
            return author + ': ' + content;
          });
          const visibleLines = lines.slice(-20);
          const titleBase = kind === 'direct'
            ? 'Диалог · ' + (names.get(message.sender_id) || 'Участник')
            : (collection?.id === groupId ? collection?.name : availableGroups.find(group => group.id === groupId)?.name) || 'Группа';
          const title = titleBase + ' · ' + unreadRows.length + ' непрочит.';
          const body = unreadRows.length + ' непрочитанных сообщений:\n' + visibleLines.join('\n');
          const latestMessageAt = [message, ...unreadRows].flatMap(row =>
            [row.created_at, row.edited_at, row.deleted_at].map(value => Date.parse(value || '')).filter(Number.isFinite)
          ).reduce((latest, value) => Math.max(latest, value), 0);
          const options = {
            body,
            icon: '/mzs-logo.png?v=2',
            badge: '/mzs-logo.png?v=2',
            tag: notificationTag,
            timestamp: latestMessageAt || Date.now(),
            data: {
              url: kind === 'group' ? '/?mzsChat=' + groupId : '/?mzsDirect=' + message.sender_id,
              latestMessageAt: latestMessageAt ? new Date(latestMessageAt).toISOString() : ''
            },
            renotify: true
          };
          if ('serviceWorker' in navigator) {
            const registration = await navigator.serviceWorker.ready;
            const existing = await registration.getNotifications({ tag: notificationTag });
            const newestExisting = existing.reduce((latest, notification) => Math.max(
              latest,
              Date.parse(notification.data?.latestMessageAt || '') || Number(notification.timestamp) || 0
            ), 0);
            if ((latestMessageAt || Date.now()) >= newestExisting) {
              await registration.showNotification(title, options);
            }
          } else {
            new Notification(title, options);
          }
        } catch {
          try { new Notification('Новое сообщение · МЗС', { body: String(message.body || '').slice(0, 140), tag: notificationTag }); } catch {}
        }
      };
      show();
    };

    groupIds.forEach(groupId => {
      channel.on('postgres_changes', {
        event: '*', schema: 'public', table: 'group_messages',
        filter: 'collection_id=eq.' + groupId
      }, payload => notifyIncoming(payload?.new, 'group', groupId, payload?.eventType));
    });
    channel.on('postgres_changes', {
      event: '*', schema: 'public', table: 'direct_messages'
    }, payload => notifyIncoming(payload?.new, 'direct', null, payload?.eventType));
    channel.subscribe();
    return () => { alive = false; supabase.removeChannel(channel); };
  }, [isDemo, currentUser?.id, collection?.id, availableGroups, notificationPushReady, notificationPreferences, profileDirectoryMembers, members, markConversationRead, refreshChatUnreadCount]);

  useEffect(() => {
    if (!isSupabaseConfigured) { applyDemo(readDemoState()); return; }
    let alive = true;
    supabase.auth.getSession().then(async ({ data, error }) => {
      if (!alive) return;
      if (error) { setBooting(false); return; }
      const user = data.session?.user || null;
      setSession(data.session);
      setCurrentUser(user);
      if (user) {
        try { await loadGroup(user); }
        catch (err) { notify(err.message || 'Не удалось загрузить коллекцию'); setBooting(false); }
      } else setBooting(false);
    });
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!alive) return;
      setSession(nextSession); setCurrentUser(nextSession?.user || null);
      if (!nextSession) { setCollection(null); setAvailableGroups([]); setGroupColors({}); setMembers([]); setRestaurants([]); setVisits([]); setVisitDays([]); setVisitDaySchemaReady(true); setRatings([]); setNeedsGroup(false); }
      else setTimeout(() => loadGroup(nextSession.user).catch(err => { notify(err.message); setBooting(false); }), 0);
    });
    return () => { alive = false; authListener.subscription.unsubscribe(); };
  }, [applyDemo, loadGroup, notify]);

  useEffect(() => {
    let alive = true;
    if (isDemo || !supabase || !currentUser?.id) {
      setIsAdmin(false);
      setShowAdminPanel(false);
      return () => { alive = false; };
    }
    const checkAdminAccess = async () => {
      try {
        const { data: authData } = await supabase.auth.getSession();
        const token = authData?.session?.access_token;
        if (!token) {
          if (alive) {
            setIsAdmin(false);
            if (!ADMIN_PANEL_UI_USER_IDS.has(currentUser?.id)) setShowAdminPanel(false);
          }
          return;
        }
        const response = await fetch('/api/admin/access', {
          headers: { Authorization: 'Bearer ' + token },
          cache: 'no-store'
        });
        const payload = await response.json().catch(() => ({}));
        if (alive) {
          const allowed = response.ok && payload.isAdmin === true;
          setIsAdmin(allowed);
          if (!allowed && !ADMIN_PANEL_UI_USER_IDS.has(currentUser?.id)) setShowAdminPanel(false);
        }
      } catch {
        if (alive) {
          setIsAdmin(false);
          if (!ADMIN_PANEL_UI_USER_IDS.has(currentUser?.id)) setShowAdminPanel(false);
        }
      }
    };
    const onReturnToTab = () => {
      if (document.visibilityState === 'visible') void checkAdminAccess();
    };
    void checkAdminAccess();
    window.addEventListener('focus', onReturnToTab);
    document.addEventListener('visibilitychange', onReturnToTab);
    return () => {
      alive = false;
      window.removeEventListener('focus', onReturnToTab);
      document.removeEventListener('visibilitychange', onReturnToTab);
    };
  }, [isDemo, currentUser?.id]);

  useEffect(() => {
    if (isDemo || !supabase || !currentUser?.id) return undefined;
    let trackingAvailable = true;
    let sessionKey = '';
    try {
      sessionKey = sessionStorage.getItem('mzs-usage-session-v1') || '';
      if (!sessionKey) {
        sessionKey = crypto.randomUUID();
        sessionStorage.setItem('mzs-usage-session-v1', sessionKey);
      }
    } catch {
      sessionKey = crypto.randomUUID();
    }
    const recordHeartbeat = async () => {
      if (!trackingAvailable || document.visibilityState === 'hidden' || !document.hasFocus()) return;
      try {
        const { error: heartbeatError } = await supabase.rpc('mzs_record_usage_heartbeat', {
          p_session_key: sessionKey
        });
        if (heartbeatError && /mzs_record_usage_heartbeat|PGRST202|42883|schema cache/i.test(heartbeatError.message || '')) {
          trackingAvailable = false;
        }
      } catch {
        // Usage analytics must never interfere with ordinary app use.
      }
    };
    void recordHeartbeat();
    const interval = window.setInterval(recordHeartbeat, 60000);
    document.addEventListener('visibilitychange', recordHeartbeat);
    window.addEventListener('focus', recordHeartbeat);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', recordHeartbeat);
      window.removeEventListener('focus', recordHeartbeat);
    };
  }, [isDemo, currentUser?.id]);

  useEffect(() => {
    if (!isDemo || !collection) return;
    saveDemoState({ ...demoState, restaurants, visits, ratings, members, collection, activityEvents });
    setDemoState(old => ({ ...old, restaurants, visits, ratings, members, collection, activityEvents }));
  }, [isDemo, restaurants, visits, ratings, members, collection, activityEvents]);

  useEffect(() => {
    if (isDemo || !collection?.id || !supabase) return;
    let channel = supabase.channel(`our-macs-${collection.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'collection_places', filter: `collection_id=eq.${collection.id}` }, refreshGroup)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'place_visits' }, refreshGroup)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'place_ratings' }, refreshGroup)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'restaurant_catalog' }, refreshGroup)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'members', filter: `collection_id=eq.${collection.id}` }, refreshGroup)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'user_profiles' }, refreshGroup);
    if (activitySchemaReady) {
      channel = channel.on('postgres_changes', { event: '*', schema: 'public', table: 'collection_activity', filter: `collection_id=eq.${collection.id}` }, refreshGroup);
    }
    if (saveSchemaReady) {
      channel = channel.on('postgres_changes', { event: '*', schema: 'public', table: 'collection_place_saves', filter: `collection_id=eq.${collection.id}` }, refreshGroup);
    }
    channel.subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [isDemo, collection?.id, refreshGroup, activitySchemaReady, saveSchemaReady]);

  const createGroup = useCallback(async (name, displayName) => {
    const { data, error } = await supabase.rpc('create_collection', { p_name: name, p_display_name: displayName });
    if (error) {
      if (/collection_id.*ambiguous|ambiguous.*collection_id/i.test(error.message || '')) {
        throw new Error('Чтобы исправить создание групп, выполни supabase/migrate-v7.sql в Supabase SQL Editor.');
      }
      throw error;
    }
    const created = Array.isArray(data) ? data[0] : data;
    await loadGroup(currentUser, created?.collection_id);
    if (created?.invite_code) notify(`Группа создана. Код приглашения: ${created.invite_code}`);
    return created?.collection_id;
  }, [currentUser, loadGroup, notify]);

  const joinGroup = useCallback(async (code, displayName) => {
    const { data, error } = await supabase.rpc('join_collection', { p_invite_code: code, p_display_name: displayName });
    if (error) throw error;
    await loadGroup(currentUser, data);
    notify('Ты присоединился к группе!');
    return data;
  }, [currentUser, loadGroup, notify]);

  useEffect(() => { setAllGroupInsights(null); }, [availableGroups]);

  const switchGroup = useCallback(async (groupId) => {
    if (!currentUser || groupId === collection?.id) return;
    setBooting(true);
    try {
      await loadGroup(currentUser, groupId);
      setSelectedId(null);
      setShowGroupManager(false);
      return true;
    } catch (error) {
      notify(error.message || 'Не удалось переключить группу');
      setBooting(false);
      return false;
    }
  }, [currentUser, collection?.id, loadGroup, notify]);

  const openInsightPlace = useCallback(async placeId => {
    if (!placeId) return;
    setShowInsights(false);
    if (restaurants.some(place => place.id === placeId)) {
      selectPlace(placeId);
      return;
    }
    const place = allGroupInsights?.restaurants?.find(item => item.id === placeId);
    const groupId = place?.collectionIds?.find(id => availableGroups.some(group => group.id === id));
    if (!groupId || groupId === collection?.id) return;
    const switched = await switchGroup(groupId);
    if (switched) selectPlace(placeId);
  }, [restaurants, allGroupInsights, availableGroups, collection?.id, switchGroup, selectPlace]);


  const leaveGroup = useCallback(async (groupId) => {
    if (!currentUser?.id) return;
    const leavingCurrent = collection?.id === groupId;
    if (leavingCurrent) setBooting(true);
    try {
      const { data, error } = await supabase.rpc('leave_collection', { p_collection_id: groupId });
      if (error) {
        if (/leave_collection|schema cache|could not find the function/i.test(error.message || '')) {
          throw new Error('Для выхода из группы выполни supabase/migrate-v9.sql в Supabase SQL Editor.');
        }
        throw error;
      }
      await loadGroup(currentUser, leavingCurrent ? null : collection?.id);
      if (leavingCurrent) setSelectedId(null);
      if (data === 'transferred') notify('Ты вышел из группы. Другой участник стал владельцем.');
      else if (data === 'deleted') notify('Группа удалена: больше в ней никого не осталось. Личные отметки сохранены.');
      else notify('Ты вышел из группы.');
      return data;
    } catch (error) {
      if (leavingCurrent) setBooting(false);
      throw error;
    }
  }, [currentUser, collection?.id, loadGroup, notify]);

  const saveProfileColor = useCallback(async value => {
    const color = String(value || '').toUpperCase();
    if (!/^#[0-9A-F]{6}$/.test(color)) throw new Error('Выбери цвет из палитры.');
    if (!activeUser?.id) throw new Error('Не удалось определить аккаунт.');
    if (isDemo) {
      setMembers(old => old.map(member => member.user_id === activeUser.id
        ? { ...member, color_hex: color }
        : member));
      notify('Цвет профиля обновлён в демо-режиме');
      return;
    }
    if (!colorSchemaReady) throw new Error('Сначала выполни supabase/migrate-v11.sql в SQL Editor Supabase.');
    const { error } = await supabase.from('user_profiles').upsert({
      user_id: currentUser.id, color_hex: color, updated_at: new Date().toISOString()
    }, { onConflict: 'user_id' });
    if (error) throw error;
    await loadGroup(currentUser, collection?.id);
    notify('Цвет профиля обновлён во всех группах');
  }, [activeUser?.id, isDemo, colorSchemaReady, currentUser, collection?.id, loadGroup, notify]);

  const saveProfileName = useCallback(async value => {
    const displayName = String(value || '').trim().replace(/\s+/g, ' ').slice(0, 24);
    if (!displayName) throw new Error('Имя не может быть пустым.');
    if (!activeUser?.id) throw new Error('Не удалось определить аккаунт.');
    if (isDemo) {
      const nextMembers = (members || []).map(member => member.user_id === activeUser.id
        ? { ...member, display_name: displayName }
        : member);
      const nextState = { ...demoState, members: nextMembers };
      setDemoState(nextState);
      saveDemoState(nextState);
      setMembers(nextMembers);
      notify('Имя обновлено в демо-режиме');
      return;
    }
    const { error } = await supabase.rpc('update_my_display_name', { p_display_name: displayName });
    if (error) {
      if (/update_my_display_name|schema cache|could not find the function/i.test(error.message || '')) {
        throw new Error('Для изменения имени выполни supabase/migrate-v17.sql в Supabase SQL Editor.');
      }
      throw error;
    }
    await loadGroup(currentUser, collection?.id);
    notify('Имя обновлено во всех группах');
  }, [activeUser?.id, isDemo, members, demoState, currentUser, loadGroup, collection?.id, notify]);

  const saveProfileStatus = useCallback(async statusValue => {
    const text = String(statusValue || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!activeUser?.id) throw new Error('Не удалось определить аккаунт.');
    if (isDemo) {
      const nextMembers = (members || []).map(member => member.user_id === activeUser.id
        ? { ...member, status_text: text }
        : member);
      const nextState = { ...demoState, members: nextMembers };
      setDemoState(nextState);
      saveDemoState(nextState);
      setMembers(nextMembers);
      notify('Статус обновлён в демо-режиме');
      return;
    }
    if (!profileCustomizationSchemaReady) throw new Error('Сначала выполни supabase/migrate-v24.sql в SQL Editor Supabase.');
    const { error } = await supabase.from('user_profiles').upsert({
      user_id: currentUser.id, status_text: text, updated_at: new Date().toISOString()
    }, { onConflict: 'user_id' });
    if (error) {
      if (/status_text|schema cache|does not exist/i.test(error.message || '')) {
        setProfileCustomizationSchemaReady(false);
        throw new Error('Для статуса выполни supabase/migrate-v24.sql в SQL Editor Supabase.');
      }
      throw error;
    }
    await loadGroup(currentUser, collection?.id);
    setAllGroupInsights(null);
    notify(text ? 'Статус обновлён' : 'Статус очищен');
  }, [activeUser?.id, isDemo, members, demoState, currentUser, profileCustomizationSchemaReady, loadGroup, collection?.id, notify]);

  const saveProfileCover = useCallback(async dataUrl => {
    if (!currentUser?.id || isDemo) throw new Error('Для сохранения фона нужен аккаунт.');
    if (!coverSchemaReady) throw new Error('Сначала выполни supabase/migrate-v25.sql в Supabase SQL Editor.');
    const result = await persistProfileCover(currentUser.id, dataUrl, activeMember?.cover_path || null);
    await loadGroup(currentUser, collection?.id);
    setAllGroupInsights(null);
    notify(result.cleanupWarning ? 'Фон обновлён, но прежнюю копию не удалось удалить' : 'Фон профиля обновлён');
  }, [currentUser, isDemo, coverSchemaReady, activeMember?.cover_path, loadGroup, collection?.id, notify]);

  const removeProfileCover = useCallback(async () => {
    if (!currentUser?.id || isDemo) throw new Error('Для изменения профиля нужен аккаунт.');
    if (!coverSchemaReady) throw new Error('Сначала выполни supabase/migrate-v25.sql в Supabase SQL Editor.');
    const previousPath = activeMember?.cover_path || null;
    const { error } = await supabase.from('user_profiles').upsert({
      user_id: currentUser.id, cover_path: null, updated_at: new Date().toISOString()
    }, { onConflict: 'user_id' });
    if (error) throw error;
    const { error: storageError } = previousPath
      ? await supabase.storage.from('avatars').remove([previousPath])
      : { error: null };
    await loadGroup(currentUser, collection?.id);
    setAllGroupInsights(null);
    if (storageError) throw new Error('Фон убран из профиля, но старый файл не удалось удалить: ' + storageError.message);
    notify('Фон профиля удалён');
  }, [currentUser, isDemo, coverSchemaReady, activeMember?.cover_path, loadGroup, collection?.id, notify]);

  const saveProfileAvatar = useCallback(async (dataUrl) => {
    if (!currentUser?.id || isDemo) throw new Error('Для сохранения фото нужен аккаунт.');
    if (!avatarSchemaReady) throw new Error('Сначала выполни supabase/migrate-v10.sql в Supabase SQL Editor.');
    const result = await persistAvatar(currentUser.id, dataUrl, activeMember?.avatar_path || null);
    await loadGroup(currentUser, collection?.id);
    notify(result.cleanupWarning ? 'Фото обновлено, но старую копию не удалось удалить' : 'Фото профиля обновлено');
  }, [currentUser, isDemo, avatarSchemaReady, activeMember?.avatar_path, loadGroup, collection?.id, notify]);

  const removeProfileAvatar = useCallback(async () => {
    if (!currentUser?.id || isDemo) throw new Error('Для изменения профиля нужен аккаунт.');
    if (!avatarSchemaReady) throw new Error('Сначала выполни supabase/migrate-v10.sql в Supabase SQL Editor.');
    const previousPath = activeMember?.avatar_path || null;
    const { error } = await supabase.from('user_profiles').upsert({
      user_id: currentUser.id, avatar_path: null, updated_at: new Date().toISOString()
    }, { onConflict: 'user_id' });
    if (error) throw error;
    const { error: storageError } = previousPath
      ? await supabase.storage.from('avatars').remove([previousPath])
      : { error: null };
    await loadGroup(currentUser, collection?.id);
    if (storageError) throw new Error('Фото убрано из профиля, но старый файл не удалось удалить: ' + storageError.message);
    notify('Фото профиля удалено');
  }, [currentUser, isDemo, avatarSchemaReady, activeMember?.avatar_path, loadGroup, collection?.id, notify]);

  const handleSignOut = useCallback(async () => {
    if (isDemo) { notify('Ты в демо-режиме. Данные останутся в этом браузере.'); return; }
    await supabase.auth.signOut();
  }, [isDemo, notify]);

  const handleAddPlace = useCallback(async (form) => {
    if (!form.name.trim()) { notify('Не указано название места'); return; }
    const markVisited = form.markVisited !== false;
    const visitCount = markVisited ? Math.max(1, Math.min(999, Math.floor(Number(form.visitCount) || 1))) : 0;
    const personalNote = markVisited ? String(form.note || '').trim() : '';
    const lat = form.lat === '' || form.lat == null ? null : Number(form.lat);
    const lng = form.lng === '' || form.lng == null ? null : Number(form.lng);
    if (lat == null || lng == null) { notify('Сначала найди адрес или выбери точку на карте'); return; }
    if ((lat == null) !== (lng == null) || (lat != null && (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng) || Math.abs(lng) > 180))) {
      notify('Проверь координаты: широта от −90 до 90, долгота от −180 до 180'); return;
    }
    if (!isDemo && markVisited && isOnline && !visitDaySchemaReady) {
      notify('Для записи дат каждого посещения выполни supabase/migrate-v30.sql в SQL Editor Supabase.');
      return;
    }
    setBusy(true);
    let photoSaved = true;
    let offlineQueued = false;
    try {
      const source = form.source || (form.osm_id ? 'osm' : 'manual');
      const sourceId = String(form.source_id || (form.osm_id ? `${form.osm_type || 'node'}:${form.osm_id}` : lat != null && lng != null ? `coord:${lat.toFixed(5)}:${lng.toFixed(5)}` : crypto.randomUUID()));
      const payload = {
        name: form.name.trim(), city: form.city.trim(), region: form.region.trim(),
        address: form.address.trim(), lat, lng, note: '',
        source, source_id: sourceId, osm_type: form.osm_type || null,
        osm_id: form.osm_id ? Number(form.osm_id) : null,
        metadata: form.metadata || {}
      };
      const impressionScores = {
        room: Number(form.ratingDraft?.room) || 0,
        location: Number(form.ratingDraft?.location) || 0,
        food: Number(form.ratingDraft?.food) || 0,
        vibe: Number(form.ratingDraft?.vibe) || 0
      };
      const scoreCount = Object.values(impressionScores).filter(score => score >= 1 && score <= 5).length;
      const hasCompleteRating = scoreCount === RATING_CATEGORIES.length;
      let firstVisitedOn = form.visitedOn || today();
      const addImpressionDetails = {
        rated: hasCompleteRating,
        rating_changed: hasCompleteRating,
        rating_before: null,
        rating_after: hasCompleteRating ? impressionScores : null,
        rating_cleared: false,
        note_changed: Boolean(personalNote),
        note: personalNote,
        visited_on_before: null,
        visited_on: markVisited ? firstVisitedOn : null,
        visit_count_before: 0,
        visit_count: visitCount
      };
      if (markVisited && scoreCount > 0 && !hasCompleteRating) {
        notify('Для оценки заполни все четыре критерия или оставь их пустыми');
        return;
      }
      if (!isDemo && markVisited && hasCompleteRating && !ratingSchemaReady) {
        notify('Сначала выполни supabase/migrate-v7.sql в Supabase SQL Editor');
        return;
      }

      if (!isDemo && (!isOnline || (typeof navigator !== 'undefined' && !navigator.onLine))) {
        if (!currentUser?.id || !collection?.id) throw new Error('Открой группу, пока есть интернет, чтобы включить офлайн-сохранение.');
        const groupIds = availableGroups.length ? availableGroups.map(group => group.id) : [collection.id];
        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        const customName = form.customName?.trim() || 'Мак';
        const localPlace = { id, ...payload, custom_name: customName, created_at: now, offline_pending: true };
        await enqueueMapChange({
          userId: currentUser.id,
          collectionId: collection.id,
          type: 'place-add',
          payload: {
            localId: id,
            restaurant: payload,
            customName,
            groupIds,
            markVisited,
            visitedOn: firstVisitedOn,
            visitCount,
            note: personalNote,
            scores: markVisited && hasCompleteRating ? impressionScores : null,
            updatedAt: now,
            addActivityDetails: {
              visited: markVisited, suggested: !markVisited, rated: markVisited && hasCompleteRating,
              visited_on: markVisited ? firstVisitedOn : null, visit_count: markVisited ? visitCount : 0
            },
            impressionActivityDetails: addImpressionDetails,
            placeName: customName,
            locationSnapshot: formatLocationLine(payload),
            photoBlob: form.photoBlob || null
          }
        });
        setRestaurants(old => [localPlace, ...old]);
        if (form.photoBlob) {
          const imageUrl = await readBlobAsDataUrl(form.photoBlob).catch(() => null);
          if (imageUrl) setPlaceCardImages(old => [
            ...old.filter(image => !(image.restaurant_id === id && image.user_id === currentUser.id)),
            {
              restaurant_id: id, user_id: currentUser.id,
              storage_path: null, byte_size: form.photoBlob.size, updated_at: now,
              image_url: imageUrl, offline_pending: true
            }
          ]);
        }
        if (markVisited) {
          setVisits(old => [{
            id: crypto.randomUUID(), restaurant_id: id, user_id: currentUser.id,
            visited_on: firstVisitedOn, visit_count: visitCount, note: personalNote, created_at: now
          }, ...old]);
        }
        if (markVisited && hasCompleteRating) {
          setRatings(old => [{
            id: crypto.randomUUID(), restaurant_id: id, user_id: currentUser.id,
            ...impressionScores, updated_at: now
          }, ...old]);
        }
        setSelectedId(id);
        setPendingSyncCount(await getPendingMapChangeCount(currentUser.id));
        setOfflineSyncStatus('pending');
        offlineQueued = true;
      } else if (isDemo) {
          const id = crypto.randomUUID();
          const place = { id, ...payload, custom_name: form.customName?.trim() || 'Мак', created_at: new Date().toISOString() };
          const nextRestaurants = [place, ...restaurants];
          const now = new Date().toISOString();
          const newVisit = { id: crypto.randomUUID(), restaurant_id: id, user_id: activeUser.id, visited_on: firstVisitedOn, visit_count: visitCount, note: personalNote, created_at: now };
          const nextVisits = markVisited
            ? [newVisit, ...visits.filter(visit => !(visit.restaurant_id === id && visit.user_id === activeUser.id))]
            : visits;
          const nextRatings = markVisited && hasCompleteRating
            ? [{ id: crypto.randomUUID(), restaurant_id: id, user_id: activeUser.id, ...impressionScores, updated_at: now }, ...ratings.filter(rating => !(rating.restaurant_id === id && rating.user_id === activeUser.id))]
            : ratings;
          setRestaurants(nextRestaurants); setVisits(nextVisits); setRatings(nextRatings); setSelectedId(id);
          await logActivity([collection?.id], 'place_added', place, { visited: markVisited, suggested: !markVisited, rated: markVisited && hasCompleteRating });
          if (markVisited && (personalNote || hasCompleteRating)) {
            await logActivity([collection?.id], 'impression_saved', place, addImpressionDetails);
          }
      } else {
        const place = await findOrCreateCatalogPlace(supabase, payload);

        // A place added by this user appears in every group they belong to.
        const { error: unhideError } = await supabase.from('place_exclusions').delete()
          .eq('user_id', currentUser.id)
          .eq('restaurant_id', place.id);
        if (unhideError) {
          if (/place_exclusions|schema cache|does not exist/i.test(unhideError.message || '')) {
            throw new Error('Для управления удалёнными маками выполни supabase/migrate-v8.sql в Supabase SQL Editor.');
          }
          throw unhideError;
        }
        const groupIds = availableGroups.length ? availableGroups.map(group => group.id) : [collection.id];
        const links = groupIds.map(collectionId => ({
          collection_id: collectionId, restaurant_id: place.id, added_by: currentUser.id,
          custom_name: collectionId === collection.id ? (form.customName?.trim() || 'Мак') : 'Мак'
        }));
        let { error: linkError } = await supabase.from('collection_places')
          .upsert(links, { onConflict: 'collection_id,restaurant_id', ignoreDuplicates: true });
        if (linkError && /custom_name|schema cache/i.test(linkError.message || '')) {
          const legacyLinks = links.map(({ custom_name, ...link }) => link);
          const fallback = await supabase.from('collection_places')
            .upsert(legacyLinks, { onConflict: 'collection_id,restaurant_id', ignoreDuplicates: true });
          linkError = fallback.error;
        }
        if (linkError) throw linkError;

        if (saveSchemaReady) {
          const saves = groupIds.map(collectionId => ({
            collection_id: collectionId, restaurant_id: place.id, user_id: currentUser.id
          }));
          const { error: saveError } = await supabase.from('collection_place_saves')
            .upsert(saves, { onConflict: 'collection_id,restaurant_id,user_id', ignoreDuplicates: true });
          if (saveError) throw saveError;
        }

        if (markVisited) {
          const { data: existingVisit, error: existingVisitError } = await supabase.from('place_visits')
            .select('visited_on').eq('restaurant_id', place.id).eq('user_id', currentUser.id).maybeSingle();
          if (existingVisitError) throw existingVisitError;
          firstVisitedOn = existingVisit?.visited_on || firstVisitedOn;
          addImpressionDetails.visited_on = firstVisitedOn;
          const { error: visitError } = await supabase.from('place_visits').upsert({
            restaurant_id: place.id, user_id: currentUser.id,
            visited_on: firstVisitedOn, visit_count: visitCount, note: personalNote
          }, { onConflict: 'restaurant_id,user_id' });
          if (visitError) throw visitError;
          const { error: visitDayError } = await supabase.rpc('mzs_record_place_visit_day', {
            p_operation_id: form.visitDayOperationId || crypto.randomUUID(),
            p_restaurant_id: place.id,
            p_visited_on: firstVisitedOn,
            p_visit_count_delta: visitCount
          });
          if (visitDayError) {
            setVisitDaySchemaReady(false);
            throw new Error('Чтобы записывать даты каждого посещения, выполни supabase/migrate-v30.sql в SQL Editor Supabase.');
          }
        }
        if (markVisited && hasCompleteRating) {
          const { error: ratingError } = await supabase.from('place_ratings').upsert({
            restaurant_id: place.id, user_id: currentUser.id, ...impressionScores,
            updated_at: new Date().toISOString()
          }, { onConflict: 'restaurant_id,user_id' });
          if (ratingError) {
            if (/place_ratings|schema cache|does not exist/i.test(ratingError.message || '')) {
              setRatingSchemaReady(false);
              throw new Error('Для оценок выполни supabase/migrate-v7.sql в Supabase SQL Editor.');
            }
            throw ratingError;
          }
        }
        await refreshGroup();
        setSelectedId(place.id);
        if (form.photoBlob) photoSaved = await savePlaceCardImage(place, form.photoBlob);
        await logActivity(groupIds, 'place_added', {
          ...place, custom_name: form.customName?.trim() || 'Мак'
        }, { visited: markVisited, suggested: !markVisited, rated: markVisited && hasCompleteRating });
        if (markVisited && (personalNote || hasCompleteRating)) {
          await logActivity(groupIds, 'impression_saved', {
            ...place, custom_name: form.customName?.trim() || 'Мак'
          }, addImpressionDetails);
        }
      }
      setShowAdd(false); setPendingPlace(EMPTY_PLACE);
      notify(offlineQueued
        ? 'Мак сохранён офлайн'
        : photoSaved ? (markVisited ? 'Место добавлено во все твои группы' : 'Мак добавлен в список во все твои группы')
          : 'Мак добавлен, но фото не сохранилось. Его можно добавить из карточки мака.');
    } catch (err) {
      const message = err.message || 'Не удалось сохранить место';
      notify(/visit_count|schema cache|column .* does not exist/i.test(message)
        ? 'Для счётчика посещений выполни supabase/migrate-v26.sql в SQL Editor Supabase.'
        : message);
    }
    finally { setBusy(false); }
  }, [isDemo, isOnline, restaurants, visits, ratings, activeUser, collection, currentUser, availableGroups, ratingSchemaReady, saveSchemaReady, visitDaySchemaReady, refreshGroup, savePlaceCardImage, logActivity, notify]);

  const commitUnvisitPlace = useCallback(async place => {
    if (!activeUser?.id || !place?.id) return false;
    const myVisit = visits.some(item => item.restaurant_id === place.id && item.user_id === activeUser.id);
    if (!myVisit) return true;
    if (!isDemo && (!isOnline || (typeof navigator !== 'undefined' && !navigator.onLine))) {
      if (!currentUser?.id || !collection?.id) {
        notify('Для офлайн-снятия посещения сначала открой группу при подключении к интернету.');
        return false;
      }
      try {
        await enqueueMapChange({
          userId: currentUser.id,
          collectionId: collection.id,
          type: 'impression-remove',
          payload: {
            restaurantId: place.id,
            restaurantSource: place.source,
            restaurantSourceId: place.source_id,
            groupIds: availableGroups.map(group => group.id),
            placeName: place.custom_name || place.name || 'Мак',
            locationSnapshot: formatLocationLine(place),
            activityDetails: {
              visited: false, visit_removed: true, rating_cleared: true,
              photo_cleared: true, note: '', visit_count: 0
            }
          }
        });
        setVisits(old => old.filter(item => !(item.restaurant_id === place.id && item.user_id === currentUser.id)));
        setVisitDays(old => old.filter(item => !(item.restaurant_id === place.id && item.user_id === currentUser.id)));
        setRatings(old => old.filter(item => !(item.restaurant_id === place.id && item.user_id === currentUser.id)));
        setPlaceCardImages(old => old.filter(item => !(item.restaurant_id === place.id && item.user_id === currentUser.id)));
        setPendingSyncCount(await getPendingMapChangeCount(currentUser.id));
        setOfflineSyncStatus('pending');
        notify('Посещение и личные впечатления будут удалены после восстановления сети. Мак останется в списке.');
        return true;
      } catch (error) {
        notify(error?.message || 'Не удалось сохранить удаление посещения офлайн.');
        return false;
      }
    }

    setBusy(true);
    try {
      if (isDemo) {
        setVisits(old => old.filter(item => !(item.restaurant_id === place.id && item.user_id === activeUser.id)));
        setRatings(old => old.filter(item => !(item.restaurant_id === place.id && item.user_id === activeUser.id)));
        setPlaceCardImages(old => old.filter(item => !(item.restaurant_id === place.id && item.user_id === activeUser.id)));
      } else {
        // Remove the user's own image while their personal place access is still intact.
        const photoRemoved = await deletePlaceCardImage(place, { silent: true });
        if (!photoRemoved) throw new Error('Не удалось удалить твоё фото. Посещение оставлено без изменений.');

        const { error: ratingError } = await supabase.from('place_ratings').delete()
          .eq('restaurant_id', place.id).eq('user_id', currentUser.id);
        if (ratingError && !/place_ratings|schema cache|does not exist/i.test(ratingError.message || '')) throw ratingError;
        if (ratingError) setRatingSchemaReady(false);

        const { error: visitError } = await supabase.from('place_visits').delete()
          .eq('restaurant_id', place.id).eq('user_id', currentUser.id);
        if (visitError) throw visitError;
        if (visitDaySchemaReady) {
          const { error: visitDayDeleteError } = await supabase.from('place_visit_days').delete()
            .eq('restaurant_id', place.id).eq('user_id', currentUser.id);
          if (visitDayDeleteError) throw visitDayDeleteError;
        }

        setRatings(old => old.filter(item => !(item.restaurant_id === place.id && item.user_id === currentUser.id)));
        setVisits(old => old.filter(item => !(item.restaurant_id === place.id && item.user_id === currentUser.id)));
        setVisitDays(old => old.filter(item => !(item.restaurant_id === place.id && item.user_id === currentUser.id)));
        setPlaceCardImages(old => old.filter(item => !(item.restaurant_id === place.id && item.user_id === currentUser.id)));
        await refreshGroup();
        await logActivity(availableGroups.map(group => group.id), 'impression_saved', place, {
          visited: false, visit_removed: true, rating_cleared: true, photo_cleared: true,
          note: '', visit_count: 0
        });
      }
      notify('Твоё посещение и впечатления удалены. Мак остался в списке.');
      return true;
    } catch (error) {
      notify(error.message || 'Не удалось снять отметку посещения.');
      return false;
    } finally {
      setBusy(false);
    }
  }, [activeUser?.id, isDemo, isOnline, visits, currentUser?.id, visitDaySchemaReady, deletePlaceCardImage, refreshGroup, logActivity, availableGroups, notify]);

  const unvisitPlace = useCallback(async place => {
    if (!activeUser?.id || !place?.id) return false;
    if (!visits.some(item => item.restaurant_id === place.id && item.user_id === activeUser.id)) return true;
    return scheduleUndo('Посещение будет удалено · можно отменить', () => commitUnvisitPlace(place));
  }, [activeUser?.id, visits, scheduleUndo, commitUnvisitPlace]);

  const saveImpression = useCallback(async (place, impression) => {
    if (!activeUser?.id) return false;
    const scores = {
      room: Number(impression?.ratings?.room) || 0,
      location: Number(impression?.ratings?.location) || 0,
      food: Number(impression?.ratings?.food) || 0,
      vibe: Number(impression?.ratings?.vibe) || 0
    };
    const scoreCount = Object.values(scores).filter(score => score >= 1 && score <= 5).length;
    const hasCompleteRating = scoreCount === RATING_CATEGORIES.length;
    if (scoreCount > 0 && !hasCompleteRating) {
      notify('Для оценки заполни все четыре критерия или оставь их пустыми');
      return false;
    }
    if (!isDemo && (hasCompleteRating || impression?.clearRating) && !ratingSchemaReady) {
      notify('Для сохранения оценок выполни supabase/migrate-v7.sql в Supabase SQL Editor');
      return false;
    }
    if (!impression?.visitedOn || impression.visitedOn > today()) {
      notify('Укажи корректную дату посещения');
      return false;
    }
    const visitCount = Number(impression?.visitCount);
    if (!Number.isInteger(visitCount) || visitCount < 1 || visitCount > 999) {
      notify('Количество посещений должно быть от 1 до 999');
      return false;
    }

    const note = String(impression.note || '').trim();
    const previousVisit = visits.find(item => item.restaurant_id === place.id && item.user_id === activeUser.id) || null;
    const firstVisitDateEdited = Boolean(previousVisit && impression.visitedOn !== previousVisit.visited_on);
    let firstVisitedOn = impression.visitedOn || previousVisit?.visited_on || today();
    const visitCountDelta = previousVisit
      ? Math.max(0, visitCount - getVisitCount(previousVisit))
      : visitCount;
    const visitEventDate = previousVisit ? today() : firstVisitedOn;
    const previousRating = ratings.find(item => item.restaurant_id === place.id && item.user_id === activeUser.id) || null;
    const ratingBefore = previousRating
      ? Object.fromEntries(['room','location','food','vibe'].map(key => [key, Number(previousRating[key]) || 0]))
      : null;
    const ratingAfter = hasCompleteRating ? scores : null;
    const ratingChanged = impression?.clearRating
      ? Boolean(previousRating)
      : hasCompleteRating
        ? JSON.stringify(ratingBefore) !== JSON.stringify(ratingAfter)
        : false;
    const activityDetails = {
      rated: hasCompleteRating,
      rating_changed: ratingChanged,
      rating_before: ratingBefore,
      rating_after: ratingAfter,
      rating_cleared: Boolean(impression?.clearRating && previousRating),
      note_changed: note !== String(previousVisit?.note || '').trim(),
      note,
      visited_on_before: previousVisit?.visited_on || null,
      visited_on: firstVisitedOn,
      visit_count_before: previousVisit ? getVisitCount(previousVisit) : 0,
      visit_count: visitCount,
      visit_day: visitCountDelta > 0 ? visitEventDate : null,
      visit_day_delta: visitCountDelta
    };

    if (!isDemo && isOnline && !visitDaySchemaReady
      && (visitCountDelta > 0 || firstVisitDateEdited)) {
      notify('Для календарной истории выполни supabase/migrate-v30.sql в SQL Editor Supabase.');
      return false;
    }
    setBusy(true);
    let queuedOffline = false;
    try {
      if (!isDemo && (!isOnline || (typeof navigator !== 'undefined' && !navigator.onLine))) {
        if (!currentUser?.id || !collection?.id) throw new Error('Для офлайн-сохранения сначала открой группу при подключении к интернету.');
        const groupIds = availableGroups.map(group => group.id);
        const updatedAt = new Date().toISOString();
        await enqueueMapChange({
          userId: currentUser.id,
          collectionId: collection.id,
          type: 'impression-save',
          payload: {
            restaurantId: place.id,
            restaurantSource: place.source,
            restaurantSourceId: place.source_id,
            groupIds,
            visitedOn: firstVisitedOn,
            firstVisitDateEdited,
            visitCount,
            visitCountDelta,
            visitEventDate,
            visitDayOperationId: visitCountDelta !== 0
              ? (impression.visitDayOperationId || crypto.randomUUID()) : null,
            previousFirstVisitDate: previousVisit?.visited_on || null,
            visitDateMoveOperationId: firstVisitDateEdited
              ? (impression.visitDateMoveOperationId || crypto.randomUUID()) : null,
            activityDetails,
            placeName: place.custom_name || place.name || 'Мак',
            locationSnapshot: formatLocationLine(place),
            note,
            scores: hasCompleteRating ? scores : null,
            clearRating: Boolean(impression.clearRating),
            updatedAt
          }
        });
        setVisits(oldVisits => {
          const existing = oldVisits.find(item => item.restaurant_id === place.id && item.user_id === currentUser.id);
          const next = {
            id: existing?.id || crypto.randomUUID(), restaurant_id: place.id, user_id: currentUser.id,
            visited_on: firstVisitedOn, visit_count: visitCount, note,
            created_at: existing?.created_at || updatedAt
          };
          return [next, ...oldVisits.filter(item => !(item.restaurant_id === place.id && item.user_id === currentUser.id))];
        });
        setVisitDays(old => {
          let next = [...old];
          if (firstVisitDateEdited && previousVisit?.visited_on) {
            const index = next.findIndex(item => item.restaurant_id === place.id
              && item.user_id === currentUser.id && item.visited_on === previousVisit.visited_on);
            if (index >= 0) {
              const current = next[index];
              if (Number(current.visit_count || 0) <= 1) next.splice(index, 1);
              else next[index] = { ...current, visit_count: Number(current.visit_count) - 1, offline_pending: true };
              const target = next.find(item => item.restaurant_id === place.id
                && item.user_id === currentUser.id && item.visited_on === firstVisitedOn);
              if (target) next = next.map(item => item === target
                ? { ...item, visit_count: Math.min(999, Number(item.visit_count || 0) + 1), offline_pending: true }
                : item);
              else next.unshift({
                id: 'offline-date-move-' + crypto.randomUUID(), restaurant_id: place.id, user_id: currentUser.id,
                visited_on: firstVisitedOn, visit_count: 1, created_at: updatedAt, updated_at: updatedAt, offline_pending: true
              });
            }
          }
          if (visitCountDelta > 0) {
            const existing = next.find(item => item.restaurant_id === place.id
              && item.user_id === currentUser.id && item.visited_on === visitEventDate);
            if (existing) next = next.map(item => item === existing
              ? { ...item, visit_count: Math.min(999, Number(item.visit_count || 0) + visitCountDelta), legacy_seed: false, offline_pending: true }
              : item);
            else next.unshift({
              id: 'offline-day-' + crypto.randomUUID(), restaurant_id: place.id, user_id: currentUser.id,
              visited_on: visitEventDate, visit_count: visitCountDelta, legacy_seed: false,
              created_at: updatedAt, updated_at: updatedAt, offline_pending: true
            });
          } else if (visitCountDelta < 0) {
            let remaining = Math.abs(visitCountDelta);
            const candidates = next.filter(item => item.restaurant_id === place.id
              && item.user_id === currentUser.id && !item.legacy_seed)
              .sort((a, b) => String(b.visited_on).localeCompare(String(a.visited_on)));
            for (const candidate of candidates) {
              if (remaining <= 0) break;
              const index = next.indexOf(candidate);
              if (index < 0) continue;
              const count = Math.max(1, Number(candidate.visit_count) || 1);
              const take = Math.min(remaining, count);
              if (take >= count) next.splice(index, 1);
              else next[index] = { ...candidate, visit_count: count - take, offline_pending: true };
              remaining -= take;
            }
          }
          return next;
        });
        if (hasCompleteRating) {
          setRatings(oldRatings => {
            const existing = oldRatings.find(item => item.restaurant_id === place.id && item.user_id === currentUser.id);
            return [{ id: existing?.id || crypto.randomUUID(), restaurant_id: place.id, user_id: currentUser.id, ...scores, updated_at: updatedAt },
              ...oldRatings.filter(item => !(item.restaurant_id === place.id && item.user_id === currentUser.id))];
          });
        } else if (impression.clearRating) {
          setRatings(oldRatings => oldRatings.filter(item => !(item.restaurant_id === place.id && item.user_id === currentUser.id)));
        }
        setPendingSyncCount(await getPendingMapChangeCount(currentUser.id));
        setOfflineSyncStatus('pending');
        queuedOffline = true;
      } else if (isDemo) {
        const updatedAt = new Date().toISOString();
        setVisits(old => {
          const existing = old.find(item => item.restaurant_id === place.id && item.user_id === activeUser.id);
          const next = { id: existing?.id || crypto.randomUUID(), restaurant_id: place.id, user_id: activeUser.id, visited_on: firstVisitedOn, visit_count: visitCount, note, created_at: existing?.created_at || updatedAt };
          return [next, ...old.filter(item => !(item.restaurant_id === place.id && item.user_id === activeUser.id))];
        });
        if (hasCompleteRating) {
          setRatings(old => {
            const existing = old.find(item => item.restaurant_id === place.id && item.user_id === activeUser.id);
            return [{ id: existing?.id || crypto.randomUUID(), restaurant_id: place.id, user_id: activeUser.id, ...scores, updated_at: updatedAt }, ...old.filter(item => !(item.restaurant_id === place.id && item.user_id === activeUser.id))];
          });
        } else if (impression.clearRating) {
          setRatings(old => old.filter(item => !(item.restaurant_id === place.id && item.user_id === activeUser.id)));
        }
        await logActivity([collection?.id], 'impression_saved', place, activityDetails);
      } else {
        const { data: existingVisit, error: existingVisitError } = await supabase.from('place_visits')
          .select('visited_on').eq('restaurant_id', place.id).eq('user_id', currentUser.id).maybeSingle();
        if (existingVisitError) throw existingVisitError;
        if (!firstVisitDateEdited) firstVisitedOn = existingVisit?.visited_on || firstVisitedOn;
        activityDetails.visited_on = firstVisitedOn;
        if (firstVisitDateEdited && previousVisit?.visited_on && visitDaySchemaReady) {
          const { error: moveError } = await supabase.rpc('mzs_move_place_visit_day', {
            p_operation_id: impression.visitDateMoveOperationId || crypto.randomUUID(),
            p_restaurant_id: place.id,
            p_from_date: previousVisit.visited_on,
            p_to_date: firstVisitedOn
          });
          if (moveError) {
            setVisitDaySchemaReady(false);
            throw new Error('Для переноса даты выполни supabase/migrate-v30.sql в SQL Editor Supabase.');
          }
        }
        const { error: visitError } = await supabase.from('place_visits').upsert({
          restaurant_id: place.id,
          user_id: currentUser.id,
          visited_on: firstVisitedOn,
          visit_count: visitCount,
          note
        }, { onConflict: 'restaurant_id,user_id' });
        if (visitError) throw visitError;
        if (visitCountDelta !== 0) {
          if (!visitDaySchemaReady) {
            throw new Error('Для календарной истории выполни supabase/migrate-v30.sql в SQL Editor Supabase.');
          }
          const rpc = visitCountDelta > 0
            ? await supabase.rpc('mzs_record_place_visit_day', {
                p_operation_id: impression.visitDayOperationId || crypto.randomUUID(),
                p_restaurant_id: place.id,
                p_visited_on: visitEventDate,
                p_visit_count_delta: visitCountDelta
              })
            : await supabase.rpc('mzs_remove_place_visit_days', {
                p_operation_id: impression.visitDayOperationId || crypto.randomUUID(),
                p_restaurant_id: place.id,
                p_count_delta: Math.abs(visitCountDelta)
              });
          if (rpc.error) {
            setVisitDaySchemaReady(false);
            throw new Error('Для календарной истории выполни supabase/migrate-v30.sql в SQL Editor Supabase.');
          }
        }

        if (hasCompleteRating) {
          const { error: ratingError } = await supabase.from('place_ratings').upsert({
            restaurant_id: place.id,
            user_id: currentUser.id,
            ...scores,
            updated_at: new Date().toISOString()
          }, { onConflict: 'restaurant_id,user_id' });
          if (ratingError) {
            if (/place_ratings|schema cache|does not exist/i.test(ratingError.message || '')) {
              setRatingSchemaReady(false);
              throw new Error('Для оценок выполни supabase/migrate-v7.sql в Supabase SQL Editor.');
            }
            throw ratingError;
          }
        } else if (impression.clearRating) {
          const { error: ratingError } = await supabase.from('place_ratings').delete()
            .eq('restaurant_id', place.id).eq('user_id', currentUser.id);
          if (ratingError) throw ratingError;
        }
        if (saveSchemaReady) {
          const saves = availableGroups.map(group => ({
            collection_id: group.id, restaurant_id: place.id, user_id: currentUser.id
          }));
          const { error: saveError } = await supabase.from('collection_place_saves')
            .upsert(saves, { onConflict: 'collection_id,restaurant_id,user_id', ignoreDuplicates: true });
          if (saveError) throw saveError;
        }
        await refreshGroup();
        await logActivity(availableGroups.map(group => group.id), 'impression_saved', place, activityDetails);
      }
      notify(queuedOffline ? 'Впечатления сохранены офлайн' : 'Впечатления сохранены');
      return true;
    } catch (error) {
      const message = error.message || 'Не удалось сохранить впечатления';
      notify(/visit_count|schema cache|column .* does not exist/i.test(message)
        ? 'Для счётчика посещений выполни supabase/migrate-v26.sql в SQL Editor Supabase.'
        : message);
      return false;
    } finally {
      setBusy(false);
    }
  }, [activeUser, isDemo, isOnline, currentUser, collection, visits, ratings, ratingSchemaReady, saveSchemaReady, visitDaySchemaReady, availableGroups, refreshGroup, logActivity, notify]);


  const renamePlace = useCallback(async (place, values) => {
    const nextValues = typeof values === 'string'
      ? { customName: values }
      : (values || {});
    const customName = String(nextValues.customName ?? place.custom_name ?? 'Мак').trim().slice(0, 40);
    const nameChanged = customName !== (place.custom_name || 'Мак');
    const location = parseLocationLine(nextValues.locationLine ?? formatLocationLine(place));
    const requestedLocationChange = location.address !== (place.address || '')
      || location.city !== (place.city || '')
      || location.region !== (place.region || '');

    if (!customName) {
      notify('Название не может быть пустым');
      return false;
    }
    if (!nameChanged) {
      if (requestedLocationChange) notify('Адрес и положение точки общие для групп и здесь не редактируются.');
      return true;
    }

    setBusy(true);
    let queuedOffline = false;
    try {
      if (!isDemo && (!isOnline || (typeof navigator !== 'undefined' && !navigator.onLine))) {
        const groupIds = [collection.id];
        await enqueueMapChange({
          userId: currentUser.id,
          collectionId: collection.id,
          type: 'place-rename',
          payload: {
            restaurantId: place.id, restaurantSource: place.source, restaurantSourceId: place.source_id,
            customName, oldCustomName: place.custom_name || 'Мак', groupIds,
            placeName: customName, locationSnapshot: formatLocationLine(place)
          }
        });
        queuedOffline = true;
        setRestaurants(old => old.map(item => item.id === place.id
          ? { ...item, custom_name: customName, offline_pending: true }
          : item));
        setPendingSyncCount(await getPendingMapChangeCount(currentUser.id));
        setOfflineSyncStatus('pending');
      } else if (isDemo) {
        setRestaurants(old => old.map(item => item.id === place.id
          ? { ...item, custom_name: customName }
          : item));
      } else {
        const { error: nameError } = await supabase.from('collection_places')
          .update({ custom_name: customName })
          .eq('collection_id', collection.id)
          .eq('restaurant_id', place.id);
        if (nameError) {
          if (/custom_name|schema cache/i.test(nameError.message || '')) {
            throw new Error('Чтобы включить редактирование названий, выполни supabase/migrate-v7.sql в Supabase SQL Editor.');
          }
          throw nameError;
        }
        await refreshGroup();
      }
      if (!queuedOffline) {
        await logActivity([collection?.id], 'place_updated',
          { ...place, custom_name: customName },
          {
            name_changed: true,
            old_name: place.custom_name || place.name || 'Мак',
            new_name: customName,
            location_changed: false
          });
      }
      notify(requestedLocationChange
        ? 'Название обновлено. Общий адрес и положение точки не менялись.'
        : !isOnline
          ? 'Название изменено офлайн'
          : 'Название мака обновлено');
      return true;
    } catch (error) {
      notify(error.message || 'Не удалось изменить мак');
      return false;
    } finally {
      setBusy(false);
    }
  }, [isDemo, isOnline, currentUser, collection, refreshGroup, logActivity, notify]);

  const commitDeleteRestaurant = useCallback(async target => {
    if (!target) return;
    setBusy(true);
    try {
      if (isDemo) {
        setVisits(old => old.filter(v => !(v.restaurant_id === target.id && v.user_id === activeUser.id)));
        setRatings(old => old.filter(rating => !(rating.restaurant_id === target.id && rating.user_id === activeUser.id)));
        setPlaceFavorites(old => old.filter(item => !(item.restaurant_id === target.id && item.user_id === activeUser.id)));
        const friendStillHasIt = visits.some(v => v.restaurant_id === target.id && v.user_id !== activeUser.id);
        const friendRatedIt = ratings.some(rating => rating.restaurant_id === target.id && rating.user_id !== activeUser.id);
        if (!friendStillHasIt && !friendRatedIt) setRestaurants(old => old.filter(r => r.id !== target.id));
        await logActivity([collection?.id], 'place_removed', target, {});
      } else {
        if (!saveSchemaReady) {
          throw new Error('Для личного удаления и совместного сохранения маков сначала выполни supabase/migrate-v12.sql в SQL Editor Supabase.');
        }
        const groupIds = availableGroups.length ? availableGroups.map(group => group.id) : [collection.id];

        if (!isOnline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
          await enqueueMapChange({
            userId: currentUser.id,
            collectionId: collection.id,
            type: 'place-unsave',
            payload: {
              restaurantId: target.id,
              restaurantSource: target.source,
              restaurantSourceId: target.source_id,
              groupIds,
              placeName: target.custom_name || target.name || 'Мак',
              locationSnapshot: formatLocationLine(target)
            }
          });
          setVisits(old => old.filter(item => !(item.restaurant_id === target.id && item.user_id === currentUser.id)));
          setVisitDays(old => old.filter(item => !(item.restaurant_id === target.id && item.user_id === currentUser.id)));
          setRatings(old => old.filter(item => !(item.restaurant_id === target.id && item.user_id === currentUser.id)));
          setPlaceFavorites(old => old.filter(item => !(item.restaurant_id === target.id && item.user_id === currentUser.id)));
          setPlaceCardImages(old => old.filter(item => !(item.restaurant_id === target.id && item.user_id === currentUser.id)));
          setRestaurants(old => old.filter(item => item.id !== target.id));
          if (selectedId === target.id) setSelectedId(null);
          setPendingSyncCount(await getPendingMapChangeCount(currentUser.id));
          setOfflineSyncStatus('pending');
          setDeletePlace(null);
          notify('Мак удалён офлайн');
          return;
        }

        // Remove this user's impression photo while their save still grants Storage RLS access.
        // A failure aborts the place removal so the photo is not left orphaned.
        const imageDeleted = await deletePlaceCardImage(target, { silent: true });
        if (!imageDeleted) return;

        // Remove personal data before the last save can remove the group link required by RLS.
        const { error: visitError } = await supabase.from('place_visits').delete()
          .eq('restaurant_id', target.id).eq('user_id', currentUser.id);
        if (visitError) throw visitError;
        const { error: ratingError } = await supabase.from('place_ratings').delete()
          .eq('restaurant_id', target.id).eq('user_id', currentUser.id);
        if (ratingError) throw ratingError;
        if (visitDaySchemaReady) {
          const { error: visitDayError } = await supabase.from('place_visit_days').delete()
            .eq('restaurant_id', target.id).eq('user_id', currentUser.id);
          if (visitDayError) throw visitDayError;
        }

        if (favoriteSchemaReady) {
          const { error: favoriteError } = await supabase.from('place_favorites').delete()
            .eq('restaurant_id', target.id).eq('user_id', currentUser.id);
          if (favoriteError && /place_favorites|schema cache|does not exist|relation/i.test(favoriteError.message || '')) {
            setFavoriteSchemaReady(false);
          } else if (favoriteError) throw favoriteError;
        }
        setPlaceFavorites(old => old.filter(item => !(item.restaurant_id === target.id && item.user_id === currentUser.id)));

        // A friend's save keeps the group link alive; the last unsave removes it.
        const { error: saveError } = await supabase.from('collection_place_saves').delete()
          .eq('restaurant_id', target.id).eq('user_id', currentUser.id);
        if (saveError) throw saveError;
        await logActivity(groupIds, 'place_removed', target, { personal: true });
        await refreshGroup();
      }
      if (selectedId === target.id) setSelectedId(null);
      setDeletePlace(null); notify('Мак убран из твоей коллекции');
    } catch (err) { notify(err.message || 'Не удалось удалить место'); }
    finally { setBusy(false); }
  }, [isDemo, isOnline, collection, currentUser, activeUser, availableGroups, visits, ratings, saveSchemaReady, favoriteSchemaReady, visitDaySchemaReady, deletePlaceCardImage, refreshGroup, logActivity, selectedId, notify]);

  const deleteRestaurant = useCallback(async () => {
    const target = deletePlace;
    if (!target) return false;
    setDeletePlace(null);
    return scheduleUndo('Мак будет убран из твоей коллекции · можно отменить', () => commitDeleteRestaurant(target));
  }, [deletePlace, scheduleUndo, commitDeleteRestaurant]);

  const handleSyncNow = useCallback(async () => {
    if (isDemo || !currentUser?.id) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      notify('Нет сети · повтори позже');
      return;
    }
    if (syncRunningRef.current) return;
    syncRunningRef.current = true;
    setOfflineSyncStatus('syncing');
    try {
      const queuedPlace = restaurants.find(place => place.id === selectedId && place.offline_pending);
      const result = await flushPendingMapChanges(supabase, currentUser.id);
      setPendingSyncCount(result.remaining);
      setOfflineSyncStatus(result.remaining ? 'pending' : 'online');
      if (result.synced > 0 || result.remaining === 0) {
        await refreshGroup();
        wasOfflineRef.current = false;
        if (result.synced > 0 && queuedPlace?.source && queuedPlace?.source_id) {
          const { data: resolvedPlace } = await supabase.from('restaurant_catalog').select('id')
            .eq('source', queuedPlace.source).eq('source_id', queuedPlace.source_id).maybeSingle();
          if (resolvedPlace?.id) setSelectedId(resolvedPlace.id);
        }
      }
      if (result.error) {
        notify('Часть изменений пока не синхронизирована: ' + (result.error.message || 'ошибка сервера'));
      } else {
        notify(result.synced
          ? 'Синхронизировано изменений: ' + result.synced
          : 'Все изменения уже синхронизированы');
      }
    } catch (error) {
      setOfflineSyncStatus('pending');
      notify(error?.message || 'Не удалось запустить синхронизацию');
    } finally {
      syncRunningRef.current = false;
    }
  }, [isDemo, currentUser?.id, restaurants, selectedId, refreshGroup, notify]);

  const togglePlaceFavorite = useCallback(async place => {
    const userId = activeUser?.id;
    if (!userId || !place?.id) return false;
    if (!isDemo && !favoriteSchemaReady) {
      notify('Чтобы использовать избранное, выполни supabase/migrate-v28.sql в SQL Editor Supabase.');
      return false;
    }

    const previousFavorite = placeFavorites.find(item =>
      item.restaurant_id === place.id && item.user_id === userId) || null;
    const wasFavorite = Boolean(previousFavorite);
    const nextFavorite = !wasFavorite;
    const favoriteRow = { restaurant_id: place.id, user_id: userId, created_at: new Date().toISOString() };
    const nextFavorites = nextFavorite
      ? [...placeFavorites.filter(item => !(item.restaurant_id === place.id && item.user_id === userId)), favoriteRow]
      : placeFavorites.filter(item => !(item.restaurant_id === place.id && item.user_id === userId));
    const groupIds = [...new Set([collection?.id, ...(availableGroups || []).map(group => group.id)].filter(Boolean))];

    setPlaceFavorites(nextFavorites);
    setAllGroupInsights(null);

    if (isDemo) {
      const nextDemoState = { ...demoState, placeFavorites: nextFavorites };
      setDemoState(nextDemoState);
      saveDemoState(nextDemoState);
      await logActivity(groupIds, nextFavorite ? 'favorite_added' : 'favorite_removed', place, { favorite: nextFavorite });
      return true;
    }

    try {
      if (!isOnline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        await enqueueMapChange({
          userId,
          collectionId: collection?.id,
          type: 'favorite-toggle',
          payload: {
            restaurantId: place.id,
            restaurantSource: place.source,
            restaurantSourceId: place.source_id,
            favorite: nextFavorite,
            groupIds,
            placeName: place.custom_name || place.name || 'Мак',
            locationSnapshot: formatLocationLine(place)
          }
        });
        setPendingSyncCount(await getPendingMapChangeCount(userId));
        setOfflineSyncStatus('pending');
        notify(nextFavorite ? 'Добавлено в избранное офлайн' : 'Убрано из избранного офлайн');
        return true;
      }
      if (nextFavorite) {
        const { error } = await supabase.from('place_favorites').upsert(favoriteRow,
          { onConflict: 'restaurant_id,user_id', ignoreDuplicates: true });
        if (error) throw error;
      } else {
        const { error } = await supabase.from('place_favorites').delete()
          .eq('restaurant_id', place.id).eq('user_id', userId);
        if (error) throw error;
      }
      await logActivity(groupIds, nextFavorite ? 'favorite_added' : 'favorite_removed', place, { favorite: nextFavorite });
      return true;
    } catch (error) {
      setPlaceFavorites(old => wasFavorite
        ? [...old.filter(item => !(item.restaurant_id === place.id && item.user_id === userId)), previousFavorite]
        : old.filter(item => !(item.restaurant_id === place.id && item.user_id === userId)));
      if (/place_favorites|schema cache|does not exist/i.test(error?.message || '')) {
        setFavoriteSchemaReady(false);
        notify('Для избранного нужно выполнить supabase/migrate-v28.sql.');
      } else notify(error?.message || 'Не удалось изменить избранное');
      return false;
    }
  }, [activeUser?.id, isDemo, favoriteSchemaReady, placeFavorites, isOnline, collection?.id,
    availableGroups, demoState, logActivity, notify]);

  const handleCopyInvite = useCallback(async () => {
    try { await navigator.clipboard.writeText(collection?.invite_code || ''); notify('Код приглашения скопирован'); }
    catch { notify(`Код: ${collection?.invite_code || '—'}`); }
  }, [collection, notify]);

  const filteredRestaurants = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('ru');
    const friendUserId = members.find(member => member.user_id !== activeUser?.id)?.user_id || null;
    const ratingMode = filter === 'unvisited' ? 'all' : filter;
    const getScore = place => getListRatingAverage(
      ratings.filter(rating => rating.restaurant_id === place.id),
      ratingMode,
      activeUser?.id,
      friendUserId
    );

    return restaurants.filter(place => {
      const placeVisits = visits.filter(v => v.restaurant_id === place.id);
      const mine = placeVisits.some(v => v.user_id === activeUser?.id);
      const friend = placeVisits.some(v => v.user_id !== activeUser?.id);
      if (filter === 'mine' && !mine) return false;
      if (filter === 'friend' && !friend) return false;
      if (filter === 'both' && !(mine && friend)) return false;
      if (filter === 'unvisited' && mine) return false;
      if (ratingFilter !== 'all') {
        const score = getScore(place);
        if (ratingFilter === 'unrated' && score !== null) return false;
        if (ratingFilter === 'rated' && score === null) return false;
        if (ratingFilter === '4plus' && (score === null || score < 4)) return false;
        if (ratingFilter === '3plus' && (score === null || score < 3)) return false;
      }
      return !q || [place.custom_name, place.name, place.city, place.region, place.address]
        .some(value => value?.toLocaleLowerCase('ru').includes(q));
    }).sort((a, b) => {
      if (ratingFilter === 'top') {
        const aRating = getScore(a) ?? -1;
        const bRating = getScore(b) ?? -1;
        if (aRating !== bRating) return bRating - aRating;
      }
      return (b.created_at || '').localeCompare(a.created_at || '');
    });
  }, [restaurants, visits, ratings, members, search, filter, ratingFilter, activeUser?.id]);

  const historyFilteredRestaurants = useMemo(() => historyVisiblePlaceIds
    ? filteredRestaurants.filter(place => historyVisiblePlaceIds.has(place.id))
    : filteredRestaurants,
  [filteredRestaurants, historyVisiblePlaceIds]);
  const selectedPlace = restaurants.find(place => place.id === selectedId) || null;

useEffect(() => {
    const node = detailOverlayRef.current;
    if (!selectedPlace || !node) {
      setDetailPanelHeight(0);
      return undefined;
    }
    const measure = () => setDetailPanelHeight(Math.ceil(node.getBoundingClientRect().height));
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [selectedPlace?.id]);

  const onMapPick = useCallback(place => {
    setPendingPlace(old => ({
      ...old,
      name: place.name || old.name,
      city: place.city || place.cityFallback || '',
      region: place.region || place.regionFallback || '',
      osm_type: place.osm_type || '',
      osm_id: place.osm_id || '',
      source: place.source || (place.osm_id ? 'osm' : 'manual'),
      source_id: place.source_id || (place.osm_id ? `${place.osm_type || 'node'}:${place.osm_id}` : ''),
      metadata: place.metadata || {},
      address: place.address || '',
      lat: String(place.lat),
      lng: String(place.lng)
    }));
    setPickReturnToForm(false);
    setPickMode(false);
    setShowAdd(true);
    notify(place.name ? 'Место выбрано — проверь данные и добавь его' : 'Точка выбрана — заполни карточку мака');
  }, [notify]);

  // From the plus button we start with a clean draft and open the editor only after a map click.
  // The PlaceForm's own "choose on map" action uses the default returnToForm=true behavior.
  const startMapPick = useCallback((form = EMPTY_PLACE, returnToForm = true) => {
    setPendingPlace(form || EMPTY_PLACE);
    setPickReturnToForm(returnToForm);
    setShowAdd(false);
    setShowMobilePlaces(false);
    setPickMode(true);
    notify('Выбери точку на карте');
  }, [notify]);

  const cancelMapPick = useCallback(() => {
    setPickMode(false);
    if (pickReturnToForm) setShowAdd(true);
    setPickReturnToForm(false);
  }, [pickReturnToForm]);

  useEffect(() => {
    const handleShortcuts = event => {
      const target = event.target;
      const editingText = target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
      if (editingText || event.altKey || event.ctrlKey || event.metaKey) return;
      if (document.querySelector('.modal-backdrop')) return;
      if (event.key === 'Escape') {
        if (pickMode) cancelMapPick();
        else if (showMobilePlaces) setShowMobilePlaces(false);
        else if (selectedId) closeSelectedPlace();
      } else if (event.key.toLowerCase() === 'n') {
        event.preventDefault();
        if (!pickMode && !showAdd) startMapPick(EMPTY_PLACE, false);
      } else if (event.key === '/') {
        event.preventDefault();
        if (window.matchMedia('(max-width: 760px)').matches) setShowMobilePlaces(true);
        window.requestAnimationFrame(() => document.querySelector('.search-box input')?.focus());
      } else if (event.key.toLowerCase() === 'f') {
        event.preventDefault(); toggleMapFullscreen();
      } else if (event.key === '?') {
        event.preventDefault(); setShowKeyboardHelp(true);
      }
    };
    window.addEventListener('keydown', handleShortcuts);
    return () => window.removeEventListener('keydown', handleShortcuts);
  }, [pickMode, showAdd, showMobilePlaces, selectedId, cancelMapPick, closeSelectedPlace, startMapPick, toggleMapFullscreen]);

  const passwordRecoveryRoute = typeof window !== 'undefined' && (
    new URLSearchParams(window.location.search).get('resetPassword') === '1' ||
    /type=recovery/i.test(window.location.hash)
  );
  if (booting) return <div className="loading-screen redesigned-app">
    <div className="loading-mark brand-mark"><img className="loading-text-logo" src="/text.webp?v=1" alt="" width="40" height="40" decoding="async" fetchPriority="high" /></div>
    <div className="loading-copy">
      <b>МАКА ЗА СТРОЧЕСТВО</b>
      <span>ЗАГРУЗКА КАРТЫ</span>
    </div>
    <div className="loading-progress" aria-label="Загрузка"><i/></div>
    <div className="loading-version" aria-label={`Версия ${APP_DISPLAY_VERSION}`}>{APP_DISPLAY_VERSION}</div>
  </div>;
  if (passwordRecoveryRoute) return <PasswordRecoveryScreen hasSession={Boolean(session?.user)} />;
  if (isSupabaseConfigured && !session?.user && !isDemo) return <AuthScreen />;
  if (isSupabaseConfigured && session?.user && needsGroup && !isDemo) return <GroupSetup user={session.user} onCreate={createGroup} onJoin={joinGroup} onSignOut={handleSignOut} />;

  const friendMember = members.find(member => member.user_id !== activeUser?.id);
  const mineCount = new Set(visits.filter(visit => visit.user_id === activeUser?.id).map(visit => visit.restaurant_id)).size;
  const friendCount = friendMember
    ? new Set(visits.filter(visit => visit.user_id === friendMember.user_id).map(visit => visit.restaurant_id)).size
    : 0;
  const bothCount = new Set(restaurants.filter(place => {
    const ids = new Set(visits.filter(visit => visit.restaurant_id === place.id).map(visit => visit.user_id));
    return ids.has(activeUser?.id) && friendMember && ids.has(friendMember.user_id);
  }).map(place => place.id)).size;
  const currentUserColor = personColor(activeMember || { user_id: activeUser?.id });
  const friendUserColor = personColor(friendMember || { user_id: 'friend:' + String(collection?.id || 'mzs') });
  const collectionColor = groupColors[collection?.id] || getGroupColor(collection?.id,
    [currentUserColor, ...(friendMember ? [friendUserColor] : [])]);
  const directPersonalStatsMember = directPersonalStatsUserId
    ? (allGroupInsights?.members || []).find(member => member.user_id === directPersonalStatsUserId)
      || [...(profileDirectoryMembers || []), ...(members || [])].find(member => member.user_id === directPersonalStatsUserId)
    : null;

  const winterGarland = getWinterGarlandShape(winterGarlandVariant);

  return <div className={cx('app-shell redesigned-app', pickMode && 'is-picking', showMobilePlaces && 'mobile-list-open', selectedPlace && !pickMode && 'place-card-open', holidayThemeEnabled && 'holiday-theme')}
    style={{ '--member-mine': currentUserColor, '--member-friend': friendUserColor, '--member-both': collectionColor, '--group-color': collectionColor }}>
    <header className="topbar brand-only" aria-label="Мака за строчество">
      {holidayThemeEnabled && <div className="winter-ice-cracks" aria-hidden="true">
        <svg className="winter-ice-cracks-desktop" viewBox="0 0 1440 54" preserveAspectRatio="none" focusable="false">
          <defs>
            <linearGradient id="mzs-ice-fracture" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#a8d6f5" stopOpacity=".12"/>
              <stop offset=".48" stopColor="#edf8ff" stopOpacity=".68"/>
              <stop offset="1" stopColor="#a8d6f5" stopOpacity=".16"/>
            </linearGradient>
          </defs>
          <g fill="none" stroke="url(#mzs-ice-fracture)" strokeWidth=".9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M334 0 350 7 370 7 384 16 405 16 421 28 441 28 454 38"/>
            <path d="m370 7 7-6m7 15-7 11 9 9m29-20 8-10 17-4m-17 4 5 13 16 8"/>
            <path d="M742 0 758 8 778 8 794 18 815 18 831 30 852 30"/>
            <path d="m778 8 7-7m9 17-8 11 8 12m21-23 8-9 17-4m-17 4 7 13 16 7"/>
            <path d="M1082 0 1098 7 1117 7 1133 17 1154 17 1170 28 1192 28 1205 39"/>
            <path d="m1117 7 8-6m8 16-7 12 9 10m19-22 8-9 18-3m-18 3 7 13 17 7"/>
            <path d="M1440 3 1415 5 1399 14 1379 14 1363 24 1342 24 1326 36 1308 36"/>
            <path d="m1399 14-7-9m-13 9-8 12 7 11m-36-13-8-9-18-4m18 4-6 13-16 8"/>
            <path d="M510 54 523 45 542 45 555 36 574 36"/>
            <path d="m542 45 5 8m8-17 8-10 15-3"/>
          </g>
          <g fill="none" stroke="#f0f8ff" strokeOpacity=".36" strokeWidth=".55" strokeLinecap="round" strokeLinejoin="round">
            <path d="M334 1 350 8 370 8 384 17 405 17 421 29 441 29"/>
            <path d="M742 1 758 9 778 9 794 19 815 19 831 31 852 31"/>
            <path d="M1082 1 1098 8 1117 8 1133 18 1154 18 1170 29 1192 29"/>
            <path d="M1440 4 1415 6 1399 15 1379 15 1363 25 1342 25 1326 37"/>
          </g>
        </svg>
        <svg className="winter-ice-cracks-mobile" viewBox="0 0 390 49" preserveAspectRatio="xMidYMid slice" focusable="false">
          <defs>
            <linearGradient id="mzs-ice-fracture-mobile" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#a8d6f5" stopOpacity=".12"/>
              <stop offset=".5" stopColor="#edf8ff" stopOpacity=".68"/>
              <stop offset="1" stopColor="#a8d6f5" stopOpacity=".16"/>
            </linearGradient>
          </defs>
          <g fill="none" stroke="url(#mzs-ice-fracture-mobile)" strokeWidth="1.05" strokeLinecap="round" strokeLinejoin="round">
            <path d="M0 3 14 8 27 8 38 16 53 16 65 25 81 25 93 34 109 34"/>
            <path d="m27 8 5-6m6 14-7 10 7 9m15-17 7-8 13-3m-13 3 5 10 12 5"/>
            <path d="M118 49 130 40 146 40 158 31 175 31 187 20 204 20 217 10"/>
            <path d="m146 40 6 8m6-17 7-9 14-3m-14 3 6 11 14 6m-27-16-5-8"/>
            <path d="M230 0 244 8 259 8 271 17 288 17 300 27 318 27 331 37 350 37 367 47 390 47"/>
            <path d="m259 8 6-7m6 16-7 10 7 10m17-20 8-9 15-3m-15 3 6 11 15 6"/>
            <path d="m318 27 7-8m6 18-8 10m25-10 8-9 9-2"/>
          </g>
          <g fill="none" stroke="#f2f9ff" strokeOpacity=".42" strokeWidth=".55" strokeLinecap="round" strokeLinejoin="round">
            <path d="M0 4 14 9 27 9 38 17 53 17 65 26 81 26"/>
            <path d="M118 48 130 39 146 39 158 30 175 30 187 19 204 19"/>
            <path d="M230 1 244 9 259 9 271 18 288 18 300 28 318 28 331 38"/>
          </g>
        </svg>
      </div>}
      {holidayThemeEnabled && <div className="winter-garland" aria-hidden="true">
        <svg viewBox="0 0 1440 54" preserveAspectRatio="none" focusable="false">
          <path d={winterGarland.path}
            fill="none" stroke="rgba(176,210,237,.54)" strokeWidth="1.15" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
          <path d={winterGarland.path} transform="translate(0 1)"
            fill="none" stroke="rgba(235,246,255,.22)" strokeWidth=".65" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
        </svg>
        {WINTER_GARLAND_LIGHTS.map((light, index) => <span key={index}
          className={`winter-garland-light ${light.tone}`}
          style={{ left: light.left, top: `${winterGarland.lightY[index]}px`, '--light-delay': light.delay }} />)}
      </div>}
      <div className="brand-wordmark"><b>Мака за строчество</b>{holidayThemeEnabled && <span className="winter-brand-snow" aria-hidden="true">❄</span>}</div>
      <button className={cx('avatar account-avatar topbar-account winter-swing-bauble', activeMember?.avatar_url ? 'has-avatar' : 'no-avatar')}
        type="button" title="Аккаунт" aria-label="Аккаунт" onClick={() => setShowSettings(true)}>
        {holidayThemeEnabled && <span className="winter-bauble-hardware" aria-hidden="true" />}
        {activeMember?.avatar_url ? <img src={activeMember.avatar_url} alt="" draggable="false"/> : <UserRound size={17}/>}
        <span className="account-label">Аккаунт</span>
      </button>
    </header>
    <div className="app-body">
    <aside className="nav-rail" aria-label="Навигация МЗС">
      <button className={cx('nav-rail-action', (isMobileLayout ? showMobilePlaces : (sidebarPinned || sidebarHoverOpen)) && 'active')} type="button"
        title={isMobileLayout && showMobilePlaces ? 'Скрыть список маков' : 'Показать или скрыть список маков'}
        aria-label={isMobileLayout && showMobilePlaces ? 'Скрыть список маков' : 'Показать или скрыть список маков'}
        aria-pressed={isMobileLayout ? showMobilePlaces : (sidebarPinned || sidebarHoverOpen)}
        onClick={() => {
          if (window.matchMedia('(max-width: 760px)').matches) setShowMobilePlaces(value => !value);
          else { setSidebarHoverOpen(false); setSidebarPinned(value => !value); }
        }}><PanelLeft size={18}/></button>
      <button className="nav-rail-action nav-rail-add" type="button" title="Добавить мак" aria-label="Добавить мак"
        onClick={() => startMapPick(EMPTY_PLACE, false)}><Plus size={20}/></button>
      <button className="nav-rail-action nav-rail-group" type="button"
        title={`Группа: ${collection?.name || 'МЗС'} · Переключить группу`}
        aria-label="Переключить группу"
        onClick={() => isDemo ? notify('Группы доступны после подключения аккаунта') : setShowGroupManager(true)}>
        <Layers3 size={19}/>
        <span className="nav-rail-group-dot" style={{ backgroundColor: collectionColor }}/>
      </button>
      {members.length < 2 && <button className="nav-rail-action nav-rail-invite" type="button" title="Пригласить друга" aria-label="Пригласить друга"
        onClick={() => setShowShare(true)}><Share2 size={18}/></button>}
      <div className="nav-rail-section-divider"/>
      <button className="nav-rail-action" type="button" title="Сообщения" aria-label="Сообщения"
        onClick={() => { setChatMode('group'); setChatTargetUserId(null); setShowChat(true); setChatUnreadCount(0); }}>
        <MessageCircle size={18}/>{chatUnreadCount > 0 && <span className="nav-rail-unread">{chatUnreadCount > 9 ? '9+' : chatUnreadCount}</span>}
      </button>
      <button className="nav-rail-action" type="button" title="История активности" aria-label="История активности"
        onClick={() => { setInsightsTab('activity'); setShowInsights(true); }}><Activity size={18}/></button>
      <button className="nav-rail-action" type="button" title="Статистика" aria-label="Статистика"
        onClick={() => { setInsightsTab('stats'); setShowInsights(true); }}><TrendingUp size={18}/></button>
      {canSeeAdminPanel && <button className="nav-rail-action nav-rail-admin" type="button" title="Админ-панель" aria-label="Админ-панель"
        onClick={() => setShowAdminPanel(true)}><ShieldCheck size={18}/></button>}
      <div className="nav-rail-spacer"/>
      <button className="nav-rail-action nav-rail-hotkeys" type="button" title="Горячие клавиши" aria-label="Горячие клавиши"
        onClick={() => setShowKeyboardHelp(true)}><CircleHelp size={18}/></button>
    </aside>

    <main className={cx('main-grid', !(sidebarPinned || sidebarHoverOpen) && 'sidebar-collapsed')}>
      <aside className="sidebar" onMouseEnter={() => setSidebarHoverOpen(true)} onMouseLeave={() => setSidebarHoverOpen(false)}>
        <button className="mobile-sheet-handle" type="button" aria-label="Скрыть список маков свайпом вниз"
          onPointerDown={event => beginMobileSheetDrag(event, 'places')} onPointerUp={finishMobileSheetDrag}
          onPointerCancel={cancelMobileSheetDrag} onClick={() => setShowMobilePlaces(false)}><span /></button>
        <div className="sidebar-head">
          <div><h1>Маки на карте <span>{restaurants.length}</span></h1></div>
          <div className="sidebar-head-actions">
            <button className="mobile-list-close" onClick={() => setShowMobilePlaces(false)} title="Закрыть список"><X size={18}/></button>
          </div>
        </div>

        <div className="pair-panel">
          <div className="pair-person you">
            <ProfileAvatar member={activeMember} className="pair-person-avatar" role="mine" fallback="Я"
              onClick={() => openUserProfile(activeMember || { user_id:activeUser?.id, display_name:'Ты' })}/>
            <span className="pair-person-copy"><b>{activeMember?.display_name || 'Ты'}</b><small><AnimatedNumber value={mineCount}/> {mineCount === 1 ? 'мак' : 'маков'}</small></span>
            <span className="pair-status-dot mine" style={{ backgroundColor: currentUserColor }} />
          </div>
          <span className="pair-panel-divider" />
          {friendMember ? <div className="pair-person">
            <ProfileAvatar member={friendMember} className="pair-person-avatar" role="friend" fallback="Друг"
              onClick={() => openUserProfile(friendMember)}/>
            <span className="pair-person-copy"><b>{friendMember.display_name || 'Друг'}</b><small><AnimatedNumber value={friendCount}/> {friendCount === 1 ? 'мак' : 'маков'}</small></span>
            <span className="pair-status-dot friend" style={{ backgroundColor: friendUserColor }} />
          </div> : <button className="pair-invite-empty" onClick={() => setShowShare(true)}>
            <span className="pair-person-avatar waiting">+</span><span><b>Пригласить друга</b><small>В группе пока только ты</small></span><ChevronRight size={16} />
          </button>}
        </div>
        <div className="map-tools-slot" ref={setMapToolsSlot} />
        <div className="map-filter-row">
          <button className={filter === 'all' ? 'active all-filter' : 'all-filter'} onClick={() => setFilter('all')}>Все</button>
          <button className={filter === 'mine' ? 'active mine-filter' : ''} onClick={() => setFilter(filter === 'mine' ? 'all' : 'mine')}><i className="filter-dot mine" style={{ backgroundColor: currentUserColor }} />Мои</button>
          <button className={filter === 'friend' ? 'active friend-filter' : ''} onClick={() => setFilter(filter === 'friend' ? 'all' : 'friend')}><i className="filter-dot friend" style={{ backgroundColor: friendUserColor }} />Друг</button>
          <button className={filter === 'both' ? 'active both-filter' : ''} onClick={() => setFilter(filter === 'both' ? 'all' : 'both')}><i className="filter-dot both" />Общие</button>
          <button className={filter === 'unvisited' ? 'active unvisited-filter' : 'unvisited-filter'} onClick={() => setFilter(filter === 'unvisited' ? 'all' : 'unvisited')} aria-label="Места, которые ты ещё не посещал" title="Места, которые ты ещё не посещал"><i className="filter-dot unvisited" />Не был</button>
        </div>
        <div className="rating-filter-row">
          <Star size={14}/>
          <span>{filter === 'mine' ? 'Моя оценка' : filter === 'friend' ? 'Оценка друга' : 'Оценка группы'}</span>
          <RatingFilterDropdown
            value={ratingFilter}
            onChange={setRatingFilter}
            disabled={!isDemo && !ratingSchemaReady}
            disabledLabel="Сначала включи оценки"
          />
        </div>

        <div className="search-box"><Search size={16} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Поиск по адресу…" /><button type="button" onClick={() => setSearch('')} aria-label="Очистить поиск" style={{display: search ? 'grid' : 'none'}}>×</button></div>

        <div className="list-label"><span>РЕСТОРАНЫ</span><span>{historyFilteredRestaurants.length}</span></div>
        <div className="restaurant-list">
          {historyFilteredRestaurants.length ? historyFilteredRestaurants.map(place =>
            <RestaurantRow key={place.id} place={place} visits={visits} ratings={ratings}
              currentUserId={activeUser?.id} friendUserId={friendMember?.user_id} ratingMode={filter === 'unvisited' ? 'all' : filter} active={place.id === selectedId}
              onClick={() => { selectPlace(place.id); setShowMobilePlaces(false); }} />
          ) : <div className="empty-list">
            <div className="empty-list-icon"><MapPin size={20} /></div>
            <b>{historyVisiblePlaceIds?.size === 0 ? 'На эту дату пока нет маков' : restaurants.length ? 'Ничего не найдено' : 'Здесь пока пусто'}</b>
            <p>{historyVisiblePlaceIds?.size === 0 ? 'Перемотай историю вперёд, чтобы увидеть следующие посещения.' : restaurants.length ? 'Попробуй другой фильтр или адрес.' : 'Добавь первый ресторан — и он появится на общей карте.'}</p>
            {!restaurants.length && <button className="button primary compact" onClick={() => startMapPick(EMPTY_PLACE, false)}><Plus size={14} /> Добавить мак</button>}
          </div>}
        </div>
      </aside>
      <section className="workspace">
        <div className={cx('map-view', selectedPlace && !pickMode && 'has-selected-place')} style={{ '--detail-ui-height': `${detailPanelHeight}px` }}>
          {!pickMode && <button className="mobile-list-toggle" onClick={() => setShowMobilePlaces(true)}><Layers3 size={15}/> Маки <span>{historyFilteredRestaurants.length}</span></button>}
          <MapView restaurants={restaurants} visibleRestaurants={filteredRestaurants} visits={visits} ratings={ratings}
            members={members} favorites={placeFavorites}
            currentUserId={activeUser?.id} collectionId={collection?.id} selectedId={selectedId} onSelect={selectPlace}
            pickMode={pickMode} onPick={onMapPick} onAddPlace={() => startMapPick(EMPTY_PLACE, false)}
            isOffline={!isOnline} pendingSyncCount={pendingSyncCount} offlineSyncStatus={offlineSyncStatus}
            onSyncNow={handleSyncNow}
            currentUserColor={currentUserColor} groupColor={collectionColor} toolsContainer={mapToolsSlot} activeFilter={filter}
            onHistoryVisiblePlacesChange={handleHistoryVisiblePlacesChange} winterThemeEnabled={holidayThemeEnabled} />
          {!pickMode && <div className="map-floating-actions">
            <button className="button primary" onClick={() => startMapPick(EMPTY_PLACE, false)}><Plus size={16} /><span>Добавить мак</span></button>
          </div>}
          {selectedPlace && !pickMode && <div key={selectedPlace.id} className="detail-overlay"
             ref={detailOverlayRef}>
            <button className="mobile-sheet-handle detail-sheet-handle" type="button" aria-label="Скрыть карточку мака свайпом вниз"
              onPointerDown={event => beginMobileSheetDrag(event, 'detail')} onPointerUp={finishMobileSheetDrag}
              onPointerCancel={cancelMobileSheetDrag} onClick={closeSelectedPlace}><span /></button>
            <PlaceDetails place={selectedPlace} visits={visits} ratings={ratings} favorites={placeFavorites}
              favoriteSchemaReady={favoriteSchemaReady} ratingSchemaReady={ratingSchemaReady}
              placeImages={placeCardImages} placeImagesSchemaReady={placeCardImagesSchemaReady} isDemo={isDemo}
              onSavePlaceImage={savePlaceCardImage} onDeletePlaceImage={deletePlaceCardImage}
              onToggleFavorite={togglePlaceFavorite} onUnvisit={unvisitPlace}
              members={members} currentUser={activeUser} onSaveImpression={saveImpression} onOpenProfile={openUserProfile}
              onClose={closeSelectedPlace} onDelete={setDeletePlace}
              onShareToGroup={sharePlaceFromDetails}
              busy={busy} onRename={renamePlace} />
          </div>}
          {pickMode && <div className="pick-cancel"><span>Выбор места на карте</span><button onClick={cancelMapPick}>Отмена <X size={14} /></button></div>}
        </div>
      </section>
    </main>
    </div>

    {showChat && <GroupChatModal collection={collection} currentUserId={activeUser?.id}
      messages={chatMessages} ready={chatSchemaReady} busy={chatBusy} isDemo={isDemo}
      notificationPermission={notificationPermission} notificationPushReady={notificationPushReady}
      notificationPreferences={notificationPreferences} onSend={sendGroupMessage}
      onEditMessage={editChatMessage} onDeleteMessage={deleteChatMessage}
      onSharePlace={shareChatPlace} onOpenPlace={placeId => { if (placeId) setSelectedId(placeId); setShowChat(false); }}
      restaurants={restaurants} visits={visits}
      onEnableNotifications={enableBrowserNotifications} onClose={() => setShowChat(false)}
      mode={chatMode} onModeChange={mode => { setChatMode(mode); setChatTargetUserId(null); }}
      groups={availableGroups} groupMembers={profileDirectoryMembers.length ? profileDirectoryMembers : members.map(member => ({ ...member, collection_id: collection?.id }))}
      targetUserId={chatTargetUserId} onSelectUser={id => setChatTargetUserId(id)}
      onlineMemberIds={onlineMemberIds} presenceReady={presenceReady}
      directUnreadCounts={directUnreadCounts} onOpenProfile={openUserProfile} />}
    {showKeyboardHelp && <KeyboardShortcutsModal onClose={() => setShowKeyboardHelp(false)} />}
    {showAdd && <PlaceForm initial={pendingPlace} busy={busy} isDemo={isDemo} placeImagesSchemaReady={placeCardImagesSchemaReady}
      onClose={() => setShowAdd(false)} onPick={startMapPick} onSave={handleAddPlace} />}
    {showGroupManager && <GroupManager groups={availableGroups} current={collection} groupColors={groupColors}
      displayName={activeMember?.display_name || currentUser?.email?.split('@')[0] || 'Участник'}
      onSwitch={switchGroup} onCreate={createGroup} onJoin={joinGroup} onLeave={leaveGroup} onClose={() => setShowGroupManager(false)} />}
    {showShare && <ShareModal collection={collection} members={members} isDemo={isDemo}
      onClose={() => setShowShare(false)} onCopy={handleCopyInvite} onOpenProfile={openUserProfile} />}
    {directPersonalStatsUserId && allGroupInsights && directPersonalStatsMember && <PersonalStatsPopup
      key={directPersonalStatsUserId} member={{...directPersonalStatsMember, currentUserId:activeUser?.id}}
      totalPlaces={allGroupInsights.restaurants?.length || 0}
      restaurants={allGroupInsights.restaurants || []} visits={allGroupInsights.visits || []}
      ratings={allGroupInsights.ratings || []} favorites={allGroupInsights.favorites || []}
      comparisonRatings={(allGroupInsights.ratings || []).filter(rating => rating.user_id !== directPersonalStatsUserId)}
      showingAll={true} onOpenPlace={placeId => { setDirectPersonalStatsUserId(null); openInsightPlace(placeId); }}
      onClose={() => setDirectPersonalStatsUserId(null)}/>}
    {directPersonalStatsUserId && (!allGroupInsights || !directPersonalStatsMember) && <Modal
      title="Личная статистика" subtitle={directPersonalStatsMember?.display_name || 'Участник'}
      onClose={() => setDirectPersonalStatsUserId(null)} className="direct-stats-loading-modal">
      <div className="insight-empty">
        {allGroupInsightsLoading || directStatsLoadRequestedRef.current !== (directPersonalStatsUserId + ':' + directStatsRetryNonce)
          ? <><LoaderCircle size={20} className="spin"/><b>Собираю личную статистику…</b></>
          : <><Info size={20}/><b>Не удалось загрузить статистику</b>
            <p>Проверь подключение и попробуй ещё раз.</p>
            <button type="button" className="button secondary compact"
              onClick={() => setDirectStatsRetryNonce(value => value + 1)}>Повторить</button>
          </>}
      </div>
    </Modal>}
    {showInsights && <InsightsModal initialTab={insightsTab} collection={collection} restaurants={restaurants}
      visits={visits} ratings={ratings} favorites={placeFavorites} members={members} currentUserId={activeUser?.id}
      events={activityEvents} activityReady={activitySchemaReady}
      allGroupInsights={allGroupInsights} allGroupInsightsLoading={allGroupInsightsLoading}
      groupsCount={availableGroups.length || 1}
      onLoadAllGroupInsights={loadAllGroupInsights} onOpenPlace={openInsightPlace} onOpenProfile={openUserProfile}
      onClose={() => setShowInsights(false)} />}
    {showAdminPanel && canSeeAdminPanel && <AdminPanel
      holidayThemeEnabled={holidayThemeEnabled}
      onHolidayThemeChange={setHolidayThemeEnabled}
      garlandVariant={winterGarlandVariant}
      onGarlandVariantChange={setWinterGarlandVariant}
      onClose={() => setShowAdminPanel(false)} />}
    {showSettings && <SettingsModal user={currentUser} member={activeMember}
      avatarSchemaReady={avatarSchemaReady} coverSchemaReady={coverSchemaReady} colorSchemaReady={colorSchemaReady}
      profileCustomizationSchemaReady={profileCustomizationSchemaReady} isDemo={isDemo}
      notificationPermission={notificationPermission} notificationPushReady={notificationPushReady}
      notificationPreferences={notificationPreferences} onToggleNotification={updateNotificationPreference}
      onEnableNotifications={enableBrowserNotifications}
      onSaveName={saveProfileName} onSaveColor={saveProfileColor} onSaveStatus={saveProfileStatus}
      onSaveAvatar={saveProfileAvatar} onRemoveAvatar={removeProfileAvatar}
      onSaveCover={saveProfileCover} onRemoveCover={removeProfileCover}
      onSignOut={() => { setShowSettings(false); handleSignOut(); }} onClose={() => setShowSettings(false)}
      onOpenProfile={openUserProfile} />}
    {deletePlace && <ConfirmDelete place={deletePlace} onCancel={() => setDeletePlace(null)} onConfirm={deleteRestaurant} busy={busy} />}
    {profilePreviewMember && <UserMiniProfileModal member={profilePreviewMember} currentUserId={activeUser?.id}
      onlineMemberIds={onlineMemberIds} presenceReady={presenceReady}
      onOpenStatistics={openProfileStatistics} onClose={() => setProfilePreviewMember(null)} />}
    {isDemo && <div className="demo-switcher"><span>Предпросмотр:</span><button className={demoActiveUser === 'demo-me' ? 'active' : ''} onClick={() => setDemoActiveUser('demo-me')}>Я</button><button className={demoActiveUser === 'demo-friend' ? 'active' : ''} onClick={() => setDemoActiveUser('demo-friend')}>Друг</button></div>}
    {notice && <div className={cx('toast', /офлайн|нет сети|подключения к интернету|онлайн/i.test(notice) && 'toast-offline')}>
      {/нет сети|подключения к интернету/i.test(notice)
        ? <CloudOff size={19} strokeWidth={2.25}/>
        : /офлайн|онлайн/i.test(notice)
          ? <CloudUpload size={19} strokeWidth={2.25}/>
          : <CheckCheck size={19} strokeWidth={2.25}/>}
      <span>{notice}</span>
      {undoAvailable && <button type="button" className="toast-undo" onClick={cancelUndo}>Отменить</button>}
    </div>}
  </div>;

}

export default App;
