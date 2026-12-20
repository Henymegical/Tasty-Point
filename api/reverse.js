const PHOTON_ENDPOINT = 'https://photon.komoot.io/reverse';
const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/reverse';
const NOMINATIM_USER_AGENT = 'MZS-MakaMap/1.0 (+https://tasty-point-stroch-corp.vercel.app)';

// The edge response cache handles repeat requests across instances. This small
// in-memory cache and queue additionally coalesce concurrent requests within
// one warm function instance and keep Nominatim requests at least 1.1s apart.
const reverseCache = new Map();
const pendingLookups = new Map();
let nominatimQueue = Promise.resolve();
let lastNominatimRequestAt = 0;

function textValue(...items) {
  const item = items.find(value => value !== undefined && value !== null && String(value).trim() !== '');
  return item == null ? '' : String(item).trim();
}

function getRegion(city, ...items) {
  const region = textValue(...items);
  const normalize = value => String(value || '').toLocaleLowerCase('ru')
    .replace(/^г(?:ород)?\.?\s*/i, '').replace(/[.,\s]+$/g, '');
  return normalize(city) === normalize(region) ? '' : region;
}

function normalizeOsmType(type) {
  return ({ N: 'node', W: 'way', R: 'relation' })[String(type || '').toUpperCase()]
    || ({ node: 'node', way: 'way', relation: 'relation' })[String(type || '').toLowerCase()]
    || '';
}

function getCity(properties = {}) {
  return textValue(
    properties.city,
    properties.town,
    properties.village,
    properties.locality,
    properties.municipality,
    properties.district
  );
}

function getPhotonAddress(features) {
  const properties = features.map(feature => feature?.properties || {});
  const addressProperties = properties.find(item => item.street && item.housenumber)
    || properties.find(item => item.street)
    || properties.find(item => item.housenumber)
    || properties.find(item => item.type === 'street' || item.osm_key === 'highway')
    || properties[0]
    || {};
  const cityProperties = properties.find(item => getCity(item)) || addressProperties;
  const street = textValue(
    addressProperties.street,
    addressProperties.type === 'street' || addressProperties.osm_key === 'highway'
      ? addressProperties.name
      : ''
  );

  return {
    address: street ? [street, textValue(addressProperties.housenumber)].filter(Boolean).join(', ') : '',
    city: getCity(cityProperties),
    region: getRegion(
      getCity(cityProperties),
      cityProperties.state,
      cityProperties.county,
      addressProperties.state,
      addressProperties.county
    ),
    osm_type: normalizeOsmType(addressProperties.osm_type),
    osm_id: addressProperties.osm_id ? Number(addressProperties.osm_id) : null
  };
}

function getNominatimAddress(payload = {}) {
  const address = payload.address || {};
  const street = textValue(
    address.road,
    address.pedestrian,
    address.footway,
    address.residential,
    address.path,
    address.cycleway
  );
  const house = textValue(address.house_number);

  return {
    address: street ? [street, house].filter(Boolean).join(', ') : '',
    city: textValue(
      address.city,
      address.town,
      address.village,
      address.locality,
      address.municipality
    ),
    region: getRegion(
      textValue(address.city, address.town, address.village, address.locality, address.municipality),
      address.state,
      address.state_district,
      address.region,
      address.county
    ),
    osm_type: normalizeOsmType(payload.osm_type),
    osm_id: payload.osm_id ? Number(payload.osm_id) : null
  };
}

async function fetchNominatim(lat, lon, cacheKey) {
  const cached = reverseCache.get(cacheKey);
  if (cached) return cached;
  const pending = pendingLookups.get(cacheKey);
  if (pending) return pending;

  const task = nominatimQueue.then(async () => {
    const waitMs = Math.max(0, 1100 - (Date.now() - lastNominatimRequestAt));
    if (waitMs) await new Promise(resolve => setTimeout(resolve, waitMs));
    lastNominatimRequestAt = Date.now();

    const params = new URLSearchParams({
      lat: String(lat),
      lon: String(lon),
      format: 'jsonv2',
      addressdetails: '1',
      zoom: '17',
      layer: 'address',
      'accept-language': 'ru'
    });
    const response = await fetch(`${NOMINATIM_ENDPOINT}?${params.toString()}`, {
      headers: {
        Accept: 'application/json',
        'User-Agent': NOMINATIM_USER_AGENT,
        Referer: 'https://tasty-point-stroch-corp.vercel.app/'
      },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error(`Nominatim HTTP ${response.status}`);
    const payload = await response.json();
    const result = getNominatimAddress(payload);
    if (result.address || result.city || result.region) reverseCache.set(cacheKey, result);
    return result;
  });

  pendingLookups.set(cacheKey, task);
  nominatimQueue = task.then(() => undefined, () => undefined);
  try {
    return await task;
  } finally {
    pendingLookups.delete(cacheKey);
  }
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return res.status(400).json({ error: 'Некорректные координаты точки.' });
  }

  const cacheKey = `${lat.toFixed(5)}:${lon.toFixed(5)}`;
  const cached = reverseCache.get(cacheKey);
  if (cached) {
    res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=604800');
    return res.status(200).json(cached);
  }

  const params = new URLSearchParams({
    lat: String(lat),
    lon: String(lon),
    lang: 'ru',
    radius: '1',
    limit: '5'
  });

  let photonResult = { address: '', city: '', region: '', osm_type: '', osm_id: null };
  try {
    const response = await fetch(`${PHOTON_ENDPOINT}?${params.toString()}`, {
      headers: {
        Accept: 'application/geo+json, application/json',
        'User-Agent': NOMINATIM_USER_AGENT
      },
      signal: AbortSignal.timeout(10000)
    });
    if (response.ok) {
      const payload = await response.json();
      const features = Array.isArray(payload?.features) ? payload.features : [];
      photonResult = getPhotonAddress(features);
    } else {
      console.error('[reverse] Photon HTTP error:', response.status);
    }
  } catch (error) {
    console.error('[reverse] Photon request failed:', error?.message || error);
  }

  let result = photonResult;
  if (!result.address || !result.city) {
    try {
      const fallback = await fetchNominatim(lat, lon, cacheKey);
      result = {
        address: result.address || fallback.address,
        city: result.city || fallback.city,
        region: result.region || fallback.region,
        osm_type: result.osm_type || fallback.osm_type,
        osm_id: result.osm_id || fallback.osm_id
      };
    } catch (error) {
      console.error('[reverse] Nominatim fallback failed:', error?.message || error);
    }
  }

  if (result.address || result.city || result.region) {
    reverseCache.set(cacheKey, result);
    res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=604800');
  }
  return res.status(200).json(result);
}
