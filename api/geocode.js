const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const query = String(req.query.q || '').trim();
  if (query.length < 2 || query.length > 120) {
    return res.status(400).json({ error: 'Введи название города или адрес.' });
  }

  try {
    const url = new URL(NOMINATIM_ENDPOINT);
    url.search = new URLSearchParams({
      format: 'jsonv2',
      limit: '1',
      countrycodes: 'ru',
      q: query
    }).toString();

    const response = await fetch(url, {
      headers: {
        'Accept': 'application/json',
        'User-Agent': 'OurMakiMap/1.0 (user-triggered city search)',
        'Referer': 'https://vkusnoitochka.ru/'
      },
      signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) {
      return res.status(502).json({ error: 'Поиск города временно недоступен.' });
    }

    const results = await response.json();
    if (!results.length) {
      return res.status(404).json({ error: 'Не удалось найти город. Попробуй уточнить запрос.' });
    }

    const result = results[0];
    res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=86400');
    return res.status(200).json({
      lat: Number(result.lat),
      lon: Number(result.lon),
      displayName: result.display_name
    });
  } catch {
    return res.status(502).json({ error: 'Не удалось выполнить поиск города.' });
  }
}
