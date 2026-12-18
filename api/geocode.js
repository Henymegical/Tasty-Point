const PHOTON_ENDPOINT = 'https://photon.komoot.io/api/';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (query.length < 2 || query.length > 100) {
    return res.status(400).json({ error: 'Введи название города или района (от 2 до 100 символов).' });
  }

  const params = new URLSearchParams({
    q: query,
    limit: '6',
    lang: 'ru',
    countrycode: 'RU'
  });
  params.append('layer', 'city');
  params.append('layer', 'locality');
  params.append('layer', 'district');

  try {
    const response = await fetch(`${PHOTON_ENDPOINT}?${params.toString()}`, {
      headers: {
        Accept: 'application/geo+json, application/json',
        'User-Agent': 'OurMakiMap/1.0 (small private restaurant visit map)'
      },
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) {
      return res.status(502).json({ error: 'Сервис поиска городов временно недоступен. Попробуй ещё раз.' });
    }

    const payload = await response.json();
    const results = (Array.isArray(payload.features) ? payload.features : [])
      .map((feature, index) => {
        const coordinates = feature?.geometry?.coordinates;
        const properties = feature?.properties || {};
        const lng = Number(coordinates?.[0]);
        const lat = Number(coordinates?.[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
        const name = String(properties.name || properties.city || '').trim();
        if (!name) return null;
        const label = [properties.city, properties.state, properties.country]
          .filter((value, i, values) => value && values.indexOf(value) === i)
          .join(', ');
        return {
          id: String(properties.osm_id || index) + '-' + String(properties.osm_type || 'place'),
          name,
          label: label || name,
          lat,
          lng
        };
      })
      .filter(Boolean);

    res.setHeader('Cache-Control', 's-maxage=43200, stale-while-revalidate=86400');
    return res.status(200).json({ results });
  } catch {
    return res.status(502).json({ error: 'Не удалось связаться с поиском городов. Попробуй ещё раз.' });
  }
}
