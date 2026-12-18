import { randomBytes } from 'node:crypto';

const API_BASE = 'https://mobile-api.vkusnoitochka.ru/api/v1/catalog';

async function fetchCatalogPart(resource) {
  const response = await fetch(`${API_BASE}/${resource}?modified=0`, {
    headers: {
      'Accept': 'application/json',
      'X-Device-ID': randomBytes(8).toString('hex'),
      'X-City-ID': '',
      'User-Agent': 'VkusnoitochkaApp/1.0'
    },
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error(`Каталог сети вернул HTTP ${response.status}`);
  return response.json();
}

function findArray(payload, keys) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of keys) if (Array.isArray(payload[key])) return payload[key];
  for (const key of ['data', 'result', 'response', 'payload']) {
    const found = findArray(payload[key], keys);
    if (found.length) return found;
  }
  return [];
}

function firstValue(object, keys) {
  for (const key of keys) {
    const value = object?.[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

function numeric(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function findCoordinates(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 5) return null;
  if (Array.isArray(value)) {
    if (value.length >= 2 && value.slice(0, 2).every(part => numeric(part) !== null)) {
      const first = numeric(value[0]);
      const second = numeric(value[1]);
      if (Math.abs(second) <= 90 && Math.abs(first) <= 180) return { lat: second, lng: first };
      if (Math.abs(first) <= 90 && Math.abs(second) <= 180) return { lat: first, lng: second };
    }
    for (const child of value) {
      const point = findCoordinates(child, depth + 1);
      if (point) return point;
    }
    return null;
  }
  const lat = numeric(firstValue(value, ['lat', 'latitude', 'Lat', 'Latitude']));
  const lng = numeric(firstValue(value, ['lng', 'lon', 'longitude', 'Lng', 'Lon', 'Longitude']));
  if (lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
  for (const child of Object.values(value)) {
    const point = findCoordinates(child, depth + 1);
    if (point) return point;
  }
  return null;
}

function textValue(value) {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (value && typeof value === 'object') {
    return String(firstValue(value, ['formatted', 'full', 'full_address', 'address', 'name', 'title', 'value']) || '');
  }
  return '';
}

function normalizeCity(city) {
  const id = firstValue(city, ['id', 'city_id', 'cityId', '_id']);
  const name = textValue(firstValue(city, ['name', 'title', 'city_name', 'label']));
  return id == null || !name ? null : { id: String(id), name };
}

function normalizeRestaurant(item, cityMap) {
  const id = firstValue(item, ['id', 'restaurant_id', 'restaurantId', '_id', 'guid']);
  if (id == null) return null;
  const cityRaw = firstValue(item, ['city_id', 'cityId', 'city']);
  const cityObject = item.city && typeof item.city === 'object' ? item.city : null;
  const cityId = cityObject
    ? firstValue(cityObject, ['id', 'city_id', '_id'])
    : cityRaw && typeof cityRaw === 'object' ? firstValue(cityRaw, ['id', 'city_id', '_id']) : cityRaw;
  const city = cityObject
    ? textValue(firstValue(cityObject, ['name', 'title']))
    : typeof cityRaw === 'string' && !/^[a-f0-9]{24}$/i.test(cityRaw)
      ? cityRaw : cityMap.get(String(cityId || '')) || textValue(firstValue(item, ['city_name', 'cityName']));
  const point = findCoordinates(item);
  return {
    id: String(id), source: 'vkusno', source_id: String(id),
    name: textValue(firstValue(item, ['name', 'title', 'restaurant_name'])) || 'Вкусно — и точка',
    city, city_id: cityId == null ? '' : String(cityId),
    region: textValue(firstValue(item, ['region', 'region_name', 'regionName', 'federal_subject'])),
    address: textValue(firstValue(item, ['address', 'full_address', 'formatted_address', 'location_text'])),
    lat: point?.lat ?? null, lng: point?.lng ?? null, metadata: item
  };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const [citiesPayload, restaurantsPayload] = await Promise.all([
      fetchCatalogPart('cities'),
      fetchCatalogPart('restaurants')
    ]);
    const cities = findArray(citiesPayload, ['items', 'cities']).map(normalizeCity).filter(Boolean);
    const cityMap = new Map(cities.map(city => [city.id, city.name]));
    const restaurants = findArray(restaurantsPayload, ['items', 'restaurants'])
      .map(item => normalizeRestaurant(item, cityMap)).filter(Boolean);
    if (!restaurants.length) {
      return res.status(502).json({
        error: 'Ответ каталога сети получен, но формат списка ресторанов пока не распознан.',
        diagnostic: {
          citiesCount: cities.length,
          restaurantTopLevelKeys: Object.keys(restaurantsPayload || {}),
          restaurantItemsType: Array.isArray(restaurantsPayload?.items) ? 'array' : typeof restaurantsPayload?.items
        }
      });
    }
    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=21600');
    return res.status(200).json({ cities, restaurants, source: 'Vkusno — i Tochka mobile catalog' });
  } catch (error) {
    return res.status(502).json({ error: error.message || 'Официальный каталог сейчас недоступен. Попробуй резервный поиск OpenStreetMap.' });
  }
}
