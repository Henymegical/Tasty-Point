const OVERPASS_ENDPOINT = 'https://maps.mail.ru/osm/tools/overpass/api/interpreter';

function parseNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const south = parseNumber(req.query.south);
  const west = parseNumber(req.query.west);
  const north = parseNumber(req.query.north);
  const east = parseNumber(req.query.east);

  if ([south, west, north, east].some(value => value === null) ||
      south < -90 || north > 90 || west < -180 || east > 180 ||
      south >= north || west >= east ||
      north - south > 2.5 || east - west > 4) {
    return res.status(400).json({
      error: 'Слишком большая или некорректная область. Приблизь карту до района или города.'
    });
  }

  const bbox = `${south},${west},${north},${east}`;
  const query = `[out:json][timeout:20];
(
  nwr["name"~"вкусно.*точка|vkusno.*tochka",i](${bbox});
  nwr["brand"~"вкусно.*точка|vkusno.*tochka",i](${bbox});
  nwr["operator"~"вкусно.*точка|vkusno.*tochka",i](${bbox});
);
out center tags 100;`;

  try {
    const response = await fetch(OVERPASS_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': 'OurMakiMap/1.0 (community restaurant visit map)'
      },
      body: new URLSearchParams({ data: query }),
      signal: AbortSignal.timeout(25000)
    });

    if (!response.ok) {
      return res.status(502).json({
        error: 'Сервис OpenStreetMap временно не отвечает. Попробуй ещё раз чуть позже.'
      });
    }

    const payload = await response.json();
    const places = (payload.elements || []).map(element => {
      const tags = element.tags || {};
      const lat = element.type === 'node' ? element.lat : element.center?.lat;
      const lon = element.type === 'node' ? element.lon : element.center?.lon;
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

      const street = tags['addr:street'] || '';
      const house = tags['addr:housenumber'] || '';
      const address = [street, house].filter(Boolean).join(', ');
      return {
        osm_type: element.type,
        osm_id: element.id,
        name: tags.name || tags['name:ru'] || tags.brand || 'Вкусно — и точка',
        city: tags['addr:city'] || tags['addr:place'] || '',
        region: tags['addr:state'] || '',
        address,
        lat,
        lng: lon,
        source: 'OpenStreetMap'
      };
    }).filter(Boolean);

    const unique = [];
    const seen = new Set();
    for (const place of places) {
      const key = `${place.osm_type}-${place.osm_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(place);
    }

    res.setHeader('Cache-Control', 's-maxage=900, stale-while-revalidate=3600');
    return res.status(200).json({ places: unique });
  } catch {
    return res.status(502).json({
      error: 'Не удалось связаться с поиском OpenStreetMap. Попробуй ещё раз.'
    });
  }
}
