import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity, Beaker, CalendarDays, Database, HardDrive, Map as MapIcon, MessageCircle, Snowflake,
  RefreshCw, ShieldCheck, Star, Store, Users, X, Layers3, Clock3
} from 'lucide-react';
import MapView from './MapView.jsx';
import { supabase } from '../lib.js';
import { WINTER_GARLAND_SHAPES } from '../winter-garland.js';

const activityLabels = {
  place_added: 'добавил мак',
  place_removed: 'удалил мак',
  visit_added: 'отметил посещение',
  impression_saved: 'обновил впечатление',
  rating_saved: 'поставил оценку',
  place_updated: 'изменил данные мака'
};

const ratingLabels = [
  ['room', 'Интерьер'], ['location', 'Расположение'], ['food', 'Еда'], ['vibe', 'Атмосфера']
];

const PLACE_CELL_SIZE = 0.00035;

function normalizePlaceToken(value) {
  return String(value || '').normalize('NFKC').toLocaleLowerCase('ru')
    .replace(/ё/g, 'е')
    .replace(/[“”"'‘’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function placeOsmKey(place) {
  if (place?.osm_id != null && place.osm_id !== '') {
    return String(place.osm_type || 'node').toLowerCase() + ':' + String(place.osm_id);
  }
  if (String(place?.source || '').toLowerCase() === 'osm') {
    const sourceId = String(place.source_id || '');
    const match = sourceId.match(/^((?:node|way|relation):\d+)/i);
    if (match) return match[1].toLowerCase();
  }
  return '';
}

function hasPlaceCoordinates(place) {
  return place?.lat != null && place?.lng != null
    && Number.isFinite(Number(place.lat)) && Number.isFinite(Number(place.lng))
    && Math.abs(Number(place.lat)) <= 90 && Math.abs(Number(place.lng)) <= 180;
}

function distanceBetweenPlaces(a, b) {
  if (!hasPlaceCoordinates(a) || !hasPlaceCoordinates(b)) return Infinity;
  const radians = value => value * Math.PI / 180;
  const lat1 = radians(Number(a.lat));
  const lat2 = radians(Number(b.lat));
  const dLat = lat2 - lat1;
  const dLng = radians(Number(b.lng) - Number(a.lng));
  const haversine = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

function canMergePlaceRows(a, b) {
  const osmA = placeOsmKey(a);
  const osmB = placeOsmKey(b);
  if (osmA && osmB && osmA !== osmB) return false;

  const distance = distanceBetweenPlaces(a, b);
  if (!Number.isFinite(distance) || distance > 36) return false;
  if (distance <= 3) return true;

  const nameA = normalizePlaceToken(a.name);
  const nameB = normalizePlaceToken(b.name);
  if (nameA && nameA === nameB && distance <= 30) return true;

  const addressA = normalizePlaceToken(a.address);
  const addressB = normalizePlaceToken(b.address);
  const cityA = normalizePlaceToken(a.city);
  const cityB = normalizePlaceToken(b.city);
  const sameAddress = addressA && addressA === addressB
    && (!cityA || !cityB || cityA === cityB);
  return Boolean(sameAddress && distance <= 18);
}

function placeDetailScore(place) {
  return (normalizePlaceToken(place.name) ? 2 : 0)
    + (normalizePlaceToken(place.city) ? 1 : 0)
    + (normalizePlaceToken(place.region) ? 1 : 0)
    + (normalizePlaceToken(place.address) ? 2 : 0)
    + (hasPlaceCoordinates(place) ? 1 : 0)
    + (placeOsmKey(place) ? 1 : 0);
}

function canonicalizePlaces(places = []) {
  const groups = [];
  const groupByOsm = new Map();
  const spatialBuckets = new Map();
  const cellKey = (lat, lng) => Math.floor(lat / PLACE_CELL_SIZE) + ':' + Math.floor(lng / PLACE_CELL_SIZE);

  const ordered = [...places].sort((a, b) =>
    String(a.created_at || '').localeCompare(String(b.created_at || ''))
    || String(a.id || '').localeCompare(String(b.id || ''))
  );

  for (const place of ordered) {
    const osmKey = placeOsmKey(place);
    let group = osmKey ? groupByOsm.get(osmKey) : null;

    if (!group && hasPlaceCoordinates(place)) {
      const lat = Number(place.lat);
      const lng = Number(place.lng);
      const cellLat = Math.floor(lat / PLACE_CELL_SIZE);
      const cellLng = Math.floor(lng / PLACE_CELL_SIZE);
      const nearbyGroups = new Set();

      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const bucket = spatialBuckets.get((cellLat + dy) + ':' + (cellLng + dx)) || [];
          bucket.forEach(candidate => nearbyGroups.add(candidate));
        }
      }

      let bestDistance = Infinity;
      for (const candidate of nearbyGroups) {
        for (const existing of candidate.rows) {
          if (!canMergePlaceRows(place, existing)) continue;
          const distance = distanceBetweenPlaces(place, existing);
          if (distance < bestDistance) {
            group = candidate;
            bestDistance = distance;
          }
        }
      }
    }

    if (!group) {
      group = { rows: [] };
      groups.push(group);
    }
    group.rows.push(place);
    if (osmKey) groupByOsm.set(osmKey, group);

    if (hasPlaceCoordinates(place)) {
      const key = cellKey(Number(place.lat), Number(place.lng));
      const bucket = spatialBuckets.get(key) || [];
      if (!bucket.includes(group)) bucket.push(group);
      spatialBuckets.set(key, bucket);
    }
  }

  const idToCanonical = new Map();
  const canonicalPlaces = groups.map(group => {
    const rows = group.rows;
    const primary = [...rows].sort((a, b) =>
      placeDetailScore(b) - placeDetailScore(a)
      || String(a.created_at || '').localeCompare(String(b.created_at || ''))
      || String(a.id || '').localeCompare(String(b.id || ''))
    )[0];
    const stableId = [...rows].sort((a, b) =>
      String(a.created_at || '').localeCompare(String(b.created_at || ''))
      || String(a.id || '').localeCompare(String(b.id || ''))
    )[0]?.id || primary.id;
    const coordinates = rows.filter(hasPlaceCoordinates);
    const lat = coordinates.length
      ? coordinates.reduce((sum, row) => sum + Number(row.lat), 0) / coordinates.length
      : primary.lat;
    const lng = coordinates.length
      ? coordinates.reduce((sum, row) => sum + Number(row.lng), 0) / coordinates.length
      : primary.lng;
    rows.forEach(row => idToCanonical.set(row.id, stableId));
    return {
      ...primary,
      id: stableId,
      lat,
      lng,
      source_record_count: rows.length
    };
  });

  return { places: canonicalPlaces, idToCanonical };
}

function canonicalizeUserRows(rows = [], idToCanonical, kind = 'visit') {
  const byKey = new Map();
  for (const row of rows) {
    const restaurantId = idToCanonical.get(row.restaurant_id) || row.restaurant_id;
    const key = restaurantId + ':' + row.user_id;
    const current = byKey.get(key);
    const normalized = { ...row, restaurant_id: restaurantId };

    if (!current) {
      if (kind === 'visit') normalized.visit_count = Number(row.visit_count) || 1;
      byKey.set(key, normalized);
      continue;
    }

    if (kind === 'visit') {
      current.visit_count = Math.max(Number(current.visit_count) || 1, Number(row.visit_count) || 1);
      const oldDate = String(current.visited_on || '');
      const newDate = String(row.visited_on || '');
      if (newDate && (!oldDate || newDate < oldDate)) current.visited_on = row.visited_on;
      const oldNoteDate = String(current.created_at || current.visited_on || '');
      const newNoteDate = String(row.created_at || row.visited_on || '');
      if (String(row.note || '').trim() && (!String(current.note || '').trim() || newNoteDate > oldNoteDate)) {
        current.note = row.note;
        current.created_at = row.created_at || current.created_at;
      }
    } else {
      if (Date.parse(row.updated_at || '') > Date.parse(current.updated_at || '')) {
        byKey.set(key, normalized);
      }
    }
  }
  return [...byKey.values()];
}

function number(value) {
  return (Number(value) || 0).toLocaleString('ru-RU');
}

function date(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? '—'
    : new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: 'short', year: 'numeric' }).format(parsed);
}

function dateTime(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? '—'
    : new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(parsed);
}

function bytes(value) {
  const size = Number(value);
  if (!Number.isFinite(size) || size < 0) return '—';
  if (size < 1024) return number(size) + ' Б';
  const units = ['КБ', 'МБ', 'ГБ', 'ТБ'];
  let next = size / 1024;
  let index = 0;
  while (next >= 1024 && index < units.length - 1) { next /= 1024; index += 1; }
  return next.toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' ' + units[index];
}

function duration(value) {
  const total = Math.max(0, Math.floor((Number(value) || 0) / 60));
  if (total < 60) return total + ' мин';
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return hours + ' ч' + (rest ? ' ' + rest + ' мин' : '');
}

function ratingAverage(rating) {
  if (!rating) return null;
  const values = ratingLabels.map(([key]) => Number(rating[key])).filter(value => value >= 1 && value <= 5);
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

export default function AdminPanel({
  onClose,
  holidayThemeEnabled = false,
  onHolidayThemeChange,
  garlandVariant = 1,
  onGarlandVariantChange
}) {
  const [tab, setTab] = useState('overview');
  const [holidayThemeSaving, setHolidayThemeSaving] = useState(false);
  const [holidayThemeError, setHolidayThemeError] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [selectedPlaceId, setSelectedPlaceId] = useState(null);
  const [userSearch, setUserSearch] = useState('');
  const [mapSearch, setMapSearch] = useState('');
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    else setRefreshing(true);
    setError('');
    try {
      const { data: authData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const token = authData?.session?.access_token;
      if (!token) throw new Error('Сессия закончилась. Войди в аккаунт заново.');
      const response = await fetch('/api/admin/overview', {
        headers: { Authorization: 'Bearer ' + token },
        cache: 'no-store'
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Нет доступа к статистике.');
      setData(payload);
      setLastUpdatedAt(new Date());
    } catch (loadError) {
      setError(loadError.message || 'Не удалось загрузить статистику.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const updateHolidayTheme = useCallback(async () => {
    const nextValue = !holidayThemeEnabled;
    setHolidayThemeSaving(true);
    setHolidayThemeError('');
    try {
      const { data: authData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const token = authData?.session?.access_token;
      if (!token) throw new Error('Сессия закончилась. Войди в аккаунт заново.');
      const response = await fetch('/api/global-theme', {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json'
        },
        cache: 'no-store',
        body: JSON.stringify({ holidayThemeEnabled: nextValue })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Не удалось изменить оформление.');
      onHolidayThemeChange?.(payload.holidayThemeEnabled === true);
    } catch (themeError) {
      setHolidayThemeError(themeError?.message || 'Не удалось изменить оформление.');
    } finally {
      setHolidayThemeSaving(false);
    }
  }, [holidayThemeEnabled, onHolidayThemeChange]);

  const updateGarlandVariant = useCallback(async nextValue => {
    const nextVariant = Number(nextValue);
    if (!Number.isInteger(nextVariant) || nextVariant < 1 || nextVariant > WINTER_GARLAND_SHAPES.length
      || nextVariant === garlandVariant) return;
    setHolidayThemeSaving(true);
    setHolidayThemeError('');
    try {
      const { data: authData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const token = authData?.session?.access_token;
      if (!token) throw new Error('Сессия закончилась. Войди в аккаунт заново.');
      const response = await fetch('/api/global-theme', {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json'
        },
        cache: 'no-store',
        body: JSON.stringify({ garlandVariant: nextVariant })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Не удалось сохранить форму гирлянды.');
      const savedVariant = Number(payload.garlandVariant);
      onGarlandVariantChange?.(Number.isInteger(savedVariant) && savedVariant >= 1 && savedVariant <= 10
        ? savedVariant : nextVariant);
    } catch (themeError) {
      setHolidayThemeError(themeError?.message || 'Не удалось сохранить форму гирлянды.');
    } finally {
      setHolidayThemeSaving(false);
    }
  }, [garlandVariant, onGarlandVariantChange]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const onKeyDown = event => {
      if (event.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const users = data?.users || [];
  const rawPlaces = data?.places || [];
  const rawVisits = data?.visits || [];
  const rawRatings = data?.ratings || [];
  const groups = data?.groups || [];
  const recentActivity = data?.recent_activity || [];
  const { places, idToCanonical } = useMemo(() => canonicalizePlaces(rawPlaces), [rawPlaces]);
  const visits = useMemo(() => canonicalizeUserRows(rawVisits, idToCanonical, 'visit'), [rawVisits, idToCanonical]);
  const ratings = useMemo(() => canonicalizeUserRows(rawRatings, idToCanonical, 'rating'), [rawRatings, idToCanonical]);
  const rawSummary = data?.summary || {};
  const summary = useMemo(() => ({
    ...rawSummary,
    places_count: places.length,
    visited_places_count: new Set(visits.map(visit => visit.restaurant_id)).size,
    visits_count: visits.length,
    total_visit_count: visits.reduce((sum, visit) => sum + (Number(visit.visit_count) || 1), 0),
    ratings_count: ratings.length,
    notes_count: visits.filter(visit => String(visit.note || '').trim()).length
  }), [rawSummary, places, visits, ratings]);
  const userById = useMemo(() => new Map(users.map(user => [user.user_id, user])), [users]);
  const placeById = useMemo(() => new Map(places.map(place => [place.id, place])), [places]);
  const selectedPlace = placeById.get(selectedPlaceId) || null;
  const selectedVisits = useMemo(() => visits
    .filter(visit => visit.restaurant_id === selectedPlaceId)
    .sort((a, b) => Date.parse(b.visited_on || b.created_at || 0) - Date.parse(a.visited_on || a.created_at || 0)),
  [visits, selectedPlaceId]);
  const selectedRatings = useMemo(() => new Map(
    ratings.filter(rating => rating.restaurant_id === selectedPlaceId).map(rating => [rating.user_id, rating])
  ), [ratings, selectedPlaceId]);

  const memberMarkers = useMemo(() => users.map(user => ({
    user_id: user.user_id,
    display_name: user.display_name,
    color_hex: user.color_hex
  })), [users]);

  const mapPlaces = useMemo(() => {
    const visitedIds = new Set(visits.map(visit => visit.restaurant_id));
    const query = mapSearch.trim().toLocaleLowerCase('ru');
    return places.filter(place => {
      if (!visitedIds.has(place.id) || place.lat == null || place.lng == null) return false;
      return !query || [place.name, place.city, place.region, place.address]
        .some(value => String(value || '').toLocaleLowerCase('ru').includes(query));
    });
  }, [places, visits, mapSearch]);

  const filteredUsers = useMemo(() => {
    const query = userSearch.trim().toLocaleLowerCase('ru');
    return users.filter(user =>
      [user.display_name, user.email_masked].some(value => String(value || '').toLocaleLowerCase('ru').includes(query))
    );
  }, [users, userSearch]);

  const popularPlaces = useMemo(() => {
    const aggregates = new Map();
    for (const visit of visits) {
      const current = aggregates.get(visit.restaurant_id) || { visitorIds: new Set(), totalVisits: 0 };
      current.visitorIds.add(visit.user_id);
      current.totalVisits += Number(visit.visit_count) || 1;
      aggregates.set(visit.restaurant_id, current);
    }
    return [...aggregates.entries()].map(([id, stats]) => ({
      ...placeById.get(id),
      id,
      visitor_count: stats.visitorIds.size,
      total_visits: stats.totalVisits
    })).filter(place => place.name || place.city || place.id)
      .sort((a, b) => b.visitor_count - a.visitor_count || b.total_visits - a.total_visits)
      .slice(0, 8);
  }, [placeById, visits]);

  const storage = data?.system_metrics || null;

  return <div className="mzs-admin-backdrop" role="presentation">
    <section className="mzs-admin-panel" role="dialog" aria-modal="true" aria-label="Админ-панель">
      <header className="mzs-admin-head">
        <div className="mzs-admin-brand">
          <span className="mzs-admin-brand-icon"><ShieldCheck size={19} /></span>
          <span><b>Админ-панель</b><small>Глобальная статистика МЗС</small></span>
        </div>
        <div className="mzs-admin-head-actions">
          <span className="mzs-admin-readonly">Только просмотр</span>
          <button type="button" className="mzs-admin-icon-button" onClick={() => load(true)} disabled={refreshing || loading}
            title={refreshing ? 'Обновляем статистику…' : 'Запросить свежую статистику'}>
            <RefreshCw size={16} className={refreshing ? 'mzs-admin-spinning' : ''} />
          </button>
          <button type="button" className="mzs-admin-icon-button" onClick={onClose} title="Закрыть админ-панель"><X size={18} /></button>
        </div>
      </header>

      <nav className="mzs-admin-tabs" aria-label="Разделы админ-панели">
        <button type="button" className={tab === 'overview' ? 'active' : ''} onClick={() => setTab('overview')}><Activity size={15} /> Обзор</button>
        <button type="button" className={tab === 'map' ? 'active' : ''} onClick={() => setTab('map')}><MapIcon size={15} /> Карта</button>
        <button type="button" className={tab === 'users' ? 'active' : ''} onClick={() => setTab('users')}><Users size={15} /> Люди <span>{number(users.length)}</span></button>
        <button type="button" className={tab === 'groups' ? 'active' : ''} onClick={() => setTab('groups')}><Layers3 size={15} /> Группы</button>
        <button type="button" className={tab === 'tests' ? 'active' : ''} onClick={() => setTab('tests')}><Beaker size={15} /> Тест-кнопка</button>
        <button type="button" className={tab === 'appearance' ? 'active' : ''} onClick={() => setTab('appearance')}><Snowflake size={15} /> Оформление</button>
      </nav>

      <div className="mzs-admin-content">
        {loading && tab !== 'tests' && <div className="mzs-admin-state"><RefreshCw size={20} className="mzs-admin-spinning" /><b>Собираем общую статистику</b><span>Запрашиваем данные пользователей, мест и хранилища.</span></div>}
        {!loading && error && tab !== 'tests' && <div className="mzs-admin-state mzs-admin-error"><b>Не удалось открыть админ-панель</b><span>{error}</span><button type="button" onClick={() => load()}>Повторить</button></div>}

        {tab === 'tests' && <div className="mzs-admin-tests-page">
          <div className="mzs-admin-section-title">
            <div><h2>Тест-кнопка</h2><p>Место для служебных проверок и экспериментов с приложением.</p></div>
          </div>
          <section className="mzs-admin-card mzs-admin-test-card">
            <div className="mzs-admin-test-empty">
              <Beaker size={21}/>
              <b>Пока нет активных проверок</b>
              <span>Раздел оставлен для следующих тестов МЗС.</span>
            </div>
          </section>
        </div>}

        {tab === 'appearance' && <div className="mzs-admin-appearance-page">
          <div className="mzs-admin-section-title">
            <div><h2>Оформление приложения</h2><p>Глобальные визуальные эффекты, которые одновременно увидят все пользователи.</p></div>
          </div>
          <section className="mzs-admin-card mzs-admin-holiday-card">
            <div className="mzs-admin-holiday-copy">
              <span className="mzs-admin-holiday-icon"><Snowflake size={19}/></span>
              <div>
                <b>Новогоднее оформление</b>
                <p>Зимний градиент на карте, морозная дымка в верхней панели и деликатные праздничные детали.</p>
                <small>{holidayThemeEnabled ? 'Сейчас включено для всех пользователей' : 'Сейчас выключено для всех пользователей'}</small>
              </div>
            </div>
            <button
              type="button"
              className={'mzs-admin-switch' + (holidayThemeEnabled ? ' is-on' : '')}
              role="switch"
              aria-checked={holidayThemeEnabled}
              aria-label="Новогоднее оформление для всех пользователей"
              onClick={updateHolidayTheme}
              disabled={holidayThemeSaving}
            >
              <span/>
            </button>
            {holidayThemeSaving && <div className="mzs-admin-holiday-saving">Сохраняем настройку…</div>}
            {holidayThemeError && <div className="mzs-admin-holiday-error">{holidayThemeError}</div>}
          </section>

          <section className="mzs-admin-card mzs-admin-garland-card">
            <div className="mzs-admin-garland-heading">
              <div>
                <b>Изгиб гирлянды</b>
                <p>Выбери одну из десяти форм. Она одновременно появится у всех пользователей.</p>
              </div>
              <span>Вариант {garlandVariant}</span>
            </div>
            <div className="mzs-admin-garland-grid" role="group" aria-label="Форма гирлянды">
              {WINTER_GARLAND_SHAPES.map((shape, index) => (
                <button
                  type="button"
                  key={shape.name}
                  className={'mzs-admin-garland-option' + (garlandVariant === index + 1 ? ' is-active' : '')}
                  aria-pressed={garlandVariant === index + 1}
                  aria-label={'Вариант ' + (index + 1) + ': ' + shape.name}
                  title={shape.name}
                  onClick={() => updateGarlandVariant(index + 1)}
                  disabled={holidayThemeSaving}
                >
                  <svg viewBox="0 0 1440 54" preserveAspectRatio="none" aria-hidden="true">
                    <path d={shape.path}/>
                    {shape.lightY.map((y, lightIndex) => (
                      <circle key={lightIndex} cx={lightIndex * 180} cy={y} r="5"/>
                    ))}
                  </svg>
                  <span className="mzs-admin-garland-option-label">
                    <i>{index + 1}</i><b>{shape.name}</b>
                  </span>
                  {garlandVariant === index + 1 && <small>Выбрано для всех</small>}
                </button>
              ))}
            </div>
            {holidayThemeSaving && <div className="mzs-admin-holiday-saving">Сохраняем оформление для всех…</div>}
            {holidayThemeError && <div className="mzs-admin-holiday-error">{holidayThemeError}</div>}
          </section>
          <p className="mzs-admin-test-note">Новогоднее оформление и форма гирлянды синхронизируются между всеми пользователями и сохраняются после перезагрузки. Для новых настроек один раз выполни <code>supabase/migrate-v32.sql</code> в SQL Editor.</p>
        </div>}

        {!loading && !error && data && tab === 'overview' && <>
          <div className="mzs-admin-section-title">
            <div><h2>Вся активность приложения</h2><p>Сводка по всем аккаунтам, группам и посещениям.</p></div>
            <small>Обновлено {dateTime(lastUpdatedAt || data.generated_at)}</small>
          </div>
          <div className="mzs-admin-metrics">
            <article><span><Users size={15} /> Аккаунты</span><b>{number(summary.users_count)}</b><small>{number(summary.active_users_24h)} активны за 24 часа · {number(summary.active_users_7d)} за неделю</small></article>
            <article><span><Store size={15} /> Уникальные маки</span><b>{number(summary.places_count)}</b><small>{number(summary.visited_places_count)} уже посещали</small></article>
            <article><span><MapIcon size={15} /> Посещения</span><b>{number(summary.total_visit_count)}</b><small>{number(summary.visits_count)} пользовательских отметок</small></article>
            <article><span><Star size={15} /> Оценки и отзывы</span><b>{number(summary.ratings_count + summary.notes_count)}</b><small>{number(summary.ratings_count)} оценок · {number(summary.notes_count)} заметок</small></article>
            <article><span><MessageCircle size={15} /> Сообщения</span><b>{number(summary.messages_count)}</b><small>{number(summary.group_messages_count)} групповых · {number(summary.direct_messages_count)} личных</small></article>
            <article><span><Clock3 size={15} /> Активное время</span><b>{duration(summary.active_seconds)}</b><small>{number(summary.sessions_count)} записанных сессий</small></article>
          </div>

          <div className="mzs-admin-two-columns">
            <section className="mzs-admin-card">
              <div className="mzs-admin-card-head"><h3>Хранилище и база данных</h3><HardDrive size={16} /></div>
              {storage ? <>
                <div className="mzs-admin-storage-line"><span>Supabase Storage</span><b>{bytes(storage.storage_size_bytes)}</b></div>
                <div className="mzs-admin-storage-line"><span>Файлов</span><b>{number(storage.storage_file_count)}</b></div>
                <div className="mzs-admin-storage-line"><span>База данных</span><b>{bytes(storage.database_size_bytes)}</b></div>
                <div className="mzs-admin-bucket-list">
                  {(storage.storage_by_bucket || []).map(bucket => <div key={bucket.bucket_id}><span>{bucket.bucket_id}</span><b>{bytes(bucket.size_bytes)} <small>· {number(bucket.file_count)} файлов</small></b></div>)}
                </div>
              </> : <div className="mzs-admin-muted">Для точного замера нужен SQL-шаг migrate-v27. Пока доступна статистика записей.</div>}
              <div className="mzs-admin-card-foot"><Database size={13} /> Файлы хранятся в Supabase Storage. Приватные ключи остаются только в Cloudflare Worker.</div>
            </section>
            <section className="mzs-admin-card">
              <div className="mzs-admin-card-head"><h3>Игровая статистика</h3><Activity size={16} /></div>
              <div className="mzs-admin-storage-line"><span>Мест сохранено пользователями</span><b>{number(summary.saved_places_count)}</b></div>
              <div className="mzs-admin-storage-line"><span>Событий активности</span><b>{number(summary.activity_events_count)}</b></div>
              <div className="mzs-admin-storage-line"><span>Фото впечатлений</span><b>{number(summary.place_images_count)}</b></div>
              <div className="mzs-admin-storage-line"><span>Групп</span><b>{number(summary.groups_count)}</b></div>
              <div className="mzs-admin-storage-line"><span>Пользователей с посещениями</span><b>{number(summary.users_who_visited_count)}</b></div>
              <div className="mzs-admin-card-foot">Учтённое время считается по активным вкладкам раз в минуту и является приблизительным.</div>
            </section>
          </div>

          <section className="mzs-admin-card">
            <div className="mzs-admin-card-head"><h3>Самые посещаемые места</h3><button type="button" onClick={() => setTab('map')}>Открыть карту →</button></div>
            {popularPlaces.length ? <div className="mzs-admin-popular-list">{popularPlaces.map((place, index) => <button type="button" key={place.id} onClick={() => { setSelectedPlaceId(place.id); setTab('map'); }}>
              <span className="mzs-admin-rank">{index + 1}</span>
              <span className="mzs-admin-popular-copy"><b>{place.name || 'Мак'}</b><small>{[place.city, place.region].filter(Boolean).join(', ') || 'Адрес не указан'}</small></span>
              <strong>{number(place.visitor_count)} чел.</strong>
            </button>)}</div> : <div className="mzs-admin-muted">Пока нет отметок о посещении.</div>}
          </section>

          <section className="mzs-admin-card">
            <div className="mzs-admin-card-head"><h3>Последняя активность</h3><span>{number(recentActivity.length)} последних · {number(summary.activity_events_count)} всего</span></div>
            {recentActivity.length ? <div className="mzs-admin-activity-list">{recentActivity.map((event, index) => <article key={event.id || index}>
              <span className="mzs-admin-activity-dot"><Activity size={12} /></span>
              <span className="mzs-admin-activity-copy"><b>{event.actor_name} {activityLabels[event.event_type] || 'совершил действие'}</b><small>{event.place_name || event.group_name || 'МЗС'}{event.group_name && event.place_name ? ' · ' + event.group_name : ''}</small></span>
              <time>{dateTime(event.created_at)}</time>
            </article>)}</div> : <div className="mzs-admin-muted">История активности пока пуста или миграция событий ещё не установлена.</div>}
          </section>
          {data.warnings?.length > 0 && <div className="mzs-admin-warnings"><b>Что ещё нужно настроить</b>{data.warnings.map((warning, index) => <p key={index}>{warning}</p>)}</div>}
        </>}

        {!loading && !error && data && tab === 'map' && <div className="mzs-admin-map-page">
          <div className="mzs-admin-section-title">
            <div><h2>Карта посещений всех пользователей</h2><p>Выбери мак, чтобы посмотреть, кто его посещал, даты, заметки и оценки.</p></div>
            <label><MapIcon size={14} /><input value={mapSearch} onChange={event => setMapSearch(event.target.value)} placeholder="Найти место..." /></label>
          </div>
          <div className="mzs-admin-map-layout">
            <div className="mzs-admin-map"><MapView restaurants={mapPlaces} visibleRestaurants={mapPlaces} visits={visits} ratings={ratings}
              members={memberMarkers} currentUserId={null} collectionId="mzs-admin-global-map" selectedId={selectedPlaceId}
              onSelect={setSelectedPlaceId} pickMode={false} onPick={() => {}} onAddPlace={() => {}}
              onExitAdminMap={() => setTab('overview')} adminMode /></div>
            <aside className="mzs-admin-place-inspector">
              {selectedPlace ? <>
                <div className="mzs-admin-place-title"><small>МАК НА КАРТЕ</small><h3>{selectedPlace.name || 'Мак'}</h3><p>{[selectedPlace.address, selectedPlace.city, selectedPlace.region].filter(Boolean).join(', ') || 'Адрес не указан'}</p></div>
                <div className="mzs-admin-place-summary">
                  <span>{number(new Set(selectedVisits.map(row => row.user_id)).size)} пользователей</span>
                  <span>{number(selectedVisits.reduce((sum, row) => sum + (Number(row.visit_count) || 1), 0))} посещений</span>
                  {selectedPlace.source_record_count > 1 && <span>Объединено {number(selectedPlace.source_record_count)} записей</span>}
                </div>
                <div className="mzs-admin-review-list">
                  {selectedVisits.map(visit => {
                    const user = userById.get(visit.user_id);
                    const rating = selectedRatings.get(visit.user_id);
                    return <article key={visit.id || visit.user_id} className="mzs-admin-review">
                      <div className="mzs-admin-review-head">
                        <span className="mzs-admin-user-dot" style={{ background: user?.color_hex || '#778398' }} />
                        <b>{user?.display_name || 'Удалённый аккаунт'}</b><small>{date(visit.visited_on)}</small>
                      </div>
                      <div className="mzs-admin-review-meta">{number(visit.visit_count || 1)} посещ. {rating && <span>· {(ratingAverage(rating) || 0).toFixed(1)} / 5</span>}</div>
                      {visit.note && <p>{visit.note}</p>}
                      {rating && <div className="mzs-admin-rating-grid">{ratingLabels.map(([key, label]) => <span key={key}>{label}<b>{rating[key]}/5</b></span>)}</div>}
                    </article>;
                  })}
                  {!selectedVisits.length && <div className="mzs-admin-muted">Посещений пока нет.</div>}
                </div>
              </> : <div className="mzs-admin-inspector-empty"><MapIcon size={24} /><b>Выбери точку на карте</b><span>Здесь появятся все пользователи, даты посещений, личные заметки и оценки по четырём критериям.</span></div>}
            </aside>
          </div>
          <div className="mzs-admin-map-foot">{number(mapPlaces.length)} мест с координатами и посещениями · {number(visits.length)} личных отметок</div>
        </div>}

        {!loading && !error && data && tab === 'users' && <>
          <div className="mzs-admin-section-title"><div><h2>Все пользователи</h2><p>Аккаунты, активность, посещения и личная игровая статистика.</p></div><label><Users size={14} /><input value={userSearch} onChange={event => setUserSearch(event.target.value)} placeholder="Найти пользователя..." /></label></div>
          <div className="mzs-admin-users-table">
            <div className="mzs-admin-users-table-head"><span>Пользователь</span><span>Посещения</span><span>Оценки</span><span>Группы</span><span>Сообщения</span><span>Активное время</span><span>Последняя активность</span></div>
            {filteredUsers.map(user => <article key={user.user_id}>
              <div className="mzs-admin-user-cell"><span className="mzs-admin-user-dot" style={{ background: user.color_hex || '#778398' }} /><span><b>{user.display_name}</b><small>{user.email_masked || user.user_id.slice(0, 8)}</small></span></div>
              <b>{number(user.total_visit_count)} <small>· {number(user.visits_count)} мест</small></b>
              <b>{number(user.ratings_count)}</b><b>{number(user.groups_count)}</b>
              <b>{number(user.messages_count)}</b><b>{duration(user.active_seconds)}</b><span>{dateTime(user.last_seen_at)}</span>
            </article>)}
            {!filteredUsers.length && <div className="mzs-admin-muted mzs-admin-empty-users">Пользователи не найдены.</div>}
          </div>
          <div className="mzs-admin-card-foot">Почта скрыта частично. Панель не позволяет изменять или удалять пользовательские записи.</div>
        </>}

        {!loading && !error && data && tab === 'groups' && <>
          <div className="mzs-admin-section-title"><div><h2>Все группы</h2><p>Размер и состав пользовательских коллекций.</p></div><small>{number(groups.length)} групп</small></div>
          <div className="mzs-admin-groups-list">
            {groups.map(group => <article key={group.id}>
              <span className="mzs-admin-group-icon"><Layers3 size={16} /></span>
              <span className="mzs-admin-group-copy"><b>{group.name || 'Маки'}</b><small>Создана {date(group.created_at)}</small></span>
              <span><b>{number(group.members_count)}</b><small>участников</small></span>
              <span><b>{number(group.places_count)}</b><small>маков</small></span>
            </article>)}
            {!groups.length && <div className="mzs-admin-muted">Групп пока нет.</div>}
          </div>
        </>}
      </div>
    </section>
  </div>;
}
