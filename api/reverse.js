const PHOTON_ENDPOINT = 'https://photon.komoot.io/reverse';
const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/reverse';
const NOMINATIM_USER_AGENT = 'MZS-MakaMap/1.0 (+https://tasty-point-stroch-corp.vercel.app)';

const reverseCache = new Map();
const pendingLookups = new Map();
let nominatimQueue = Promise.resolve();
let lastNominatimRequestAt = 0;

function textValue(...items) {
  const item = items.find(value => value !== undefined && value !== null && String(value).trim() !== '');
  return item == null ? '' : String(item).trim();
}

function normalizeOsmType(type) {
  return ({ N: 'node', W: 'way', R: 'relation' })[String(type || '').toUpperCase()]
    || ({ node: 'node', way: 'way', relation: 'relation' })[String(type || '').toLowerCase()] || '';
}

function normalizePart(value) {
  return String(value || '').toLocaleLowerCase('ru')
    .replace(/^г(?:ород)?\.?\s*/i, '').replace(/[.,\s]+$/g, '');
}

function getRegion(city, ...items) {
  const region = textValue(...items);
  return normalizePart(city) === normalizePart(region) ? '' : region;
}

function getCity(properties = {}) {
  // "district" is deliberately excluded: a city district is not a city name.
  return textValue(properties.city, properties.town, properties.village,
    properties.hamlet, properties.locality, properties.municipality);
}

function getPhotonAddress(features) {
  const properties = features.map(feature => feature?.properties || {});
  const addressProperties = properties.find(item => item.street && item.housenumber)
    || properties.find(item => item.street)
    || properties.find(item => item.housenumber)
    || properties.find(item => item.type === 'street' || item.osm_key === 'highway')
    || properties[0] || {};
  const cityProperties = properties.find(item => getCity(item)) || addressProperties;
  const street = textValue(addressProperties.street,
    addressProperties.type === 'street' || addressProperties.osm_key === 'highway' ? addressProperties.name : '');
  const city = getCity(cityProperties);
  return {
    address: street ? [street, textValue(addressProperties.housenumber)].filter(Boolean).join(', ') : '',
    city,
    region: getRegion(city, cityProperties.state, addressProperties.state, cityProperties.county, addressProperties.county),
    osm_type: normalizeOsmType(addressProperties.osm_type),
    osm_id: addressProperties.osm_id ? Number(addressProperties.osm_id) : null
  };
}

function getNominatimAddress(payload = {}) {
  const address = payload.address || {};
  const street = textValue(address.road, address.pedestrian, address.footway,
    address.residential, address.path, address.cycleway, address.street);
  const house = textValue(address.house_number);
  const city = textValue(address.city, address.town, address.village,
    address.hamlet, address.locality, address.municipality);
  return {
    address: street ? [street, house].filter(Boolean).join(', ') : '',
    city,
    region: getRegion(city, address.state, address.region, address.state_district, address.county),
    osm_type: normalizeOsmType(payload.osm_type),
    osm_id: payload.osm_id ? Number(payload.osm_id) : null
  };
}

function addressScore(value) {
  const address = String(value || '').trim();
  if (!address) return 0;
  const hasHouse = /(?:^|[,\s])(?:д\.?\s*)?\d+[а-яa-z]?(?:[-/]\d+[а-яa-z]?)?(?:\s*(?:к\.?|корп\.?|стр\.?|лит\.?)\s*\d+)?\s*$/i.test(address);
  const hasStreet = /(?:улица|ул\.?|проспект|пр-т|переулок|пер\.?|шоссе|набережная|бульвар|street|road|avenue|lane)/i.test(address);
  return (hasStreet ? 3 : 1) + (hasHouse ? 5 : 0) + Math.min(address.length / 100, 1);
}

function mergeResults(photon, nominatim) {
  const address = addressScore(nominatim.address) > addressScore(photon.address)
    ? nominatim.address : (photon.address || nominatim.address);
  const city = photon.city || nominatim.city;
  return {
    address, city,
    region: getRegion(city, photon.region, nominatim.region),
    osm_type: photon.osm_type || nominatim.osm_type || '',
    osm_id: photon.osm_id || nominatim.osm_id || null
  };
}

async function fetchNominatim(lat, lon, cacheKey, zoom = 18) {
  const key = cacheKey + ':n' + zoom;
  const cached = reverseCache.get(key);
  if (cached) return cached;
  const pending = pendingLookups.get(key);
  if (pending) return pending;

  const task = nominatimQueue.then(async () => {
    const waitMs = Math.max(0, 1100 - (Date.now() - lastNominatimRequestAt));
    if (waitMs) await new Promise(resolve => setTimeout(resolve, waitMs));
    lastNominatimRequestAt = Date.now();
    const params = new URLSearchParams({
      lat: String(lat), lon: String(lon), format: 'jsonv2',
      addressdetails: '1', zoom: String(zoom), layer: 'address',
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
    const result = getNominatimAddress(await response.json());
    if (result.address || result.city || result.region) reverseCache.set(key, result);
    return result;
  });

  pendingLookups.set(key, task);
  nominatimQueue = task.then(() => undefined, () => undefined);
  try { return await task; }
  finally { pendingLookups.delete(key); }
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

  // Versioned key invalidates previous partial geocoder answers.
  const cacheKey = `reverse-v2:${lat.toFixed(5)}:${lon.toFixed(5)}`;
  const cached = reverseCache.get(cacheKey);
  if (cached) {
    res.setHeader('Cache-Control', 's-maxage=21600, stale-while-revalidate=86400');
    return res.status(200).json(cached);
  }

  const params = new URLSearchParams({
    lat: String(lat), lon: String(lon), lang: 'default', radius: '1', limit: '8'
  });
  let photon = { address: '', city: '', region: '', osm_type: '', osm_id: null };
  try {
    const response = await fetch(`${PHOTON_ENDPOINT}?${params.toString()}`, {
      headers: { Accept: 'application/geo+json, application/json', 'User-Agent': NOMINATIM_USER_AGENT },
      signal: AbortSignal.timeout(10000)
    });
    if (response.ok) {
      const payload = await response.json();
      photon = getPhotonAddress(Array.isArray(payload?.features) ? payload.features : []);
    } else {
      console.error('[reverse] Photon HTTP error:', response.status);
    }
  } catch (error) {
    console.error('[reverse] Photon request failed:', error?.message || error);
  }

  let result = photon;
  // Do not treat a street-only answer as complete: try address/building-level detail.
  if (addressScore(photon.address) < 8 || !photon.city) {
    try {
      const buildingLevel = await fetchNominatim(lat, lon, cacheKey, 18);
      result = mergeResults(photon, buildingLevel);
      // If no usable street was returned, try the slightly broader street-level zoom once.
      if (addressScore(result.address) < 3.5) {
        const streetLevel = await fetchNominatim(lat, lon, cacheKey, 17);
        result = mergeResults(result, streetLevel);
      }
    } catch (error) {
      console.error('[reverse] Nominatim fallback failed:', error?.message || error);
    }
  }

  if (result.address || result.city || result.region) {
    reverseCache.set(cacheKey, result);
    res.setHeader('Cache-Control', 's-maxage=21600, stale-while-revalidate=86400');
  } else {
    res.setHeader('Cache-Control', 's-maxage=1800, stale-while-revalidate=3600');
  }
  return res.status(200).json(result);
}
