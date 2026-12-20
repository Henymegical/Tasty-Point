const PHOTON_ENDPOINT = 'https://photon.komoot.io/reverse';

function textValue(...items) {
  const item = items.find(value => value !== undefined && value !== null && String(value).trim() !== '');
  return item == null ? '' : String(item).trim();
}

function normalizeOsmType(type) {
  return ({ N: 'node', W: 'way', R: 'relation' })[String(type || '').toUpperCase()] || '';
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

function getAddressFeature(features) {
  const properties = features.map(feature => feature?.properties || {});
  return properties.find(item => item.street && item.housenumber)
    || properties.find(item => item.street)
    || properties.find(item => item.housenumber)
    || properties.find(item => item.type === 'street' || item.osm_key === 'highway')
    || properties[0]
    || {};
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

  // Photon radius is measured in kilometres. A 1 km search keeps the result
  // local to the selected restaurant instead of accepting an address hundreds
  // of kilometres away.
  const params = new URLSearchParams({
    lat: String(lat),
    lon: String(lon),
    lang: 'ru',
    radius: '1',
    limit: '5',
  });

  try {
    const response = await fetch(`${PHOTON_ENDPOINT}?${params.toString()}`, {
      headers: {
        Accept: 'application/geo+json, application/json',
        'User-Agent': 'MZS-MakaMap/1.0 (+https://tasty-point-stroch-corp.vercel.app)'
      },
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) {
      const details = (await response.text().catch(() => '')).slice(0, 400);
      console.error('[reverse] Photon HTTP error:', response.status, details);
      return res.status(502).json({ error: 'Не удалось определить адрес по карте.' });
    }

    const payload = await response.json();
    const features = Array.isArray(payload?.features) ? payload.features : [];
    const addressProperties = getAddressFeature(features);
    const cityProperties = features
      .map(feature => feature?.properties || {})
      .find(properties => getCity(properties)) || addressProperties;

    const street = textValue(
      addressProperties.street,
      addressProperties.type === 'street' || addressProperties.osm_key === 'highway'
        ? addressProperties.name
        : ''
    );
    const house = textValue(addressProperties.housenumber);
    const address = [street, house].filter(Boolean).join(', ');
    const city = getCity(cityProperties);
    const region = textValue(
      cityProperties.state,
      cityProperties.county,
      addressProperties.state,
      addressProperties.county
    );

    return res.status(200).json({
      address,
      city,
      region,
      osm_type: normalizeOsmType(addressProperties.osm_type),
      osm_id: addressProperties.osm_id ? Number(addressProperties.osm_id) : null
    });
  } catch (error) {
    console.error('[reverse] Photon request failed:', error?.message || error);
    return res.status(502).json({ error: 'Не удалось определить адрес по карте.' });
  }
}
