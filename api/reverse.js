const PHOTON_ENDPOINT = 'https://photon.komoot.io/reverse';

function textValue(...items) {
  const item = items.find(value => value !== undefined && value !== null && String(value).trim() !== '');
  return item == null ? '' : String(item).trim();
}

function normalizeOsmType(type) {
  return ({ N: 'node', W: 'way', R: 'relation' })[String(type || '').toUpperCase()] || '';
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

  const params = new URLSearchParams({
    lat: String(lat),
    lon: String(lon),
    lang: 'ru',
    radius: '500'
  });

  try {
    const response = await fetch(`${PHOTON_ENDPOINT}?${params.toString()}`, {
      headers: { Accept: 'application/geo+json, application/json' },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) {
      return res.status(502).json({ error: 'Не удалось определить адрес по карте.' });
    }

    const payload = await response.json();
    const properties = payload?.features?.[0]?.properties || {};
    const street = textValue(properties.street, properties.name);
    const house = textValue(properties.housenumber);
    const address = [street, house].filter(Boolean).join(', ');

    return res.status(200).json({
      address: address || textValue(properties.name),
      city: textValue(properties.city, properties.town, properties.village, properties.locality, properties.municipality),
      region: textValue(properties.state, properties.county),
      osm_type: normalizeOsmType(properties.osm_type),
      osm_id: properties.osm_id ? Number(properties.osm_id) : null
    });
  } catch {
    return res.status(502).json({ error: 'Не удалось определить адрес по карте.' });
  }
}
