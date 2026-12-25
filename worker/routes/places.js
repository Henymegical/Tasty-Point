import { jsonResponse, methodNotAllowed } from "../lib/http.js";

const OVERPASS_ENDPOINT = "https://maps.mail.ru/osm/tools/overpass/api/interpreter";
function parseNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export async function handlePlaces(request) {
  if (request.method !== "GET") return methodNotAllowed("GET");
  const params = new URL(request.url).searchParams;
  const south = parseNumber(params.get("south"));
  const west = parseNumber(params.get("west"));
  const north = parseNumber(params.get("north"));
  const east = parseNumber(params.get("east"));
  if ([south, west, north, east].some(value => value === null) ||
      south < -90 || north > 90 || west < -180 || east > 180 ||
      south >= north || west >= east || north - south > 2.5 || east - west > 4) {
    return jsonResponse(400, { error: "Слишком большая или некорректная область. Приблизь карту до района или города." });
  }
  const bbox = [south, west, north, east].join(",");
  const query = "[out:json][timeout:20];\n(" +
    "nwr[\"name\"~\"вкусно.*точка|vkusno.*tochka\",i](" + bbox + ");" +
    "nwr[\"brand\"~\"вкусно.*точка|vkusno.*tochka\",i](" + bbox + ");" +
    "nwr[\"operator\"~\"вкусно.*точка|vkusno.*tochka\",i](" + bbox + ");" +
  ");out center tags 100;";
  try {
    const response = await fetch(OVERPASS_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", "User-Agent": "OurMakiMap/1.0 (community restaurant visit map)" },
      body: new URLSearchParams({ data: query }),
      signal: AbortSignal.timeout(25000)
    });
    if (!response.ok) return jsonResponse(502, { error: "Сервис OpenStreetMap временно не отвечает. Попробуй ещё раз чуть позже." });
    const payload = await response.json();
    const places = (payload.elements || []).map(element => {
      const tags = element.tags || {};
      const lat = element.type === "node" ? element.lat : element.center?.lat;
      const lon = element.type === "node" ? element.lon : element.center?.lon;
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      return {
        osm_type: element.type, osm_id: element.id,
        name: tags.name || tags["name:ru"] || tags.brand || "Вкусно — и точка",
        city: tags["addr:city"] || tags["addr:place"] || "",
        region: tags["addr:state"] || "",
        address: [tags["addr:street"] || "", tags["addr:housenumber"] || ""].filter(Boolean).join(", "),
        lat, lng: lon, source: "OpenStreetMap"
      };
    }).filter(Boolean);
    const unique = [];
    const seen = new Set();
    for (const place of places) {
      const key = place.osm_type + "-" + place.osm_id;
      if (seen.has(key)) continue;
      seen.add(key); unique.push(place);
    }
    return jsonResponse(200, { places: unique }, { "Cache-Control": "public, s-maxage=900, stale-while-revalidate=3600" });
  } catch (error) {
    console.error("OSM place search failed:", error?.message || error);
    return jsonResponse(502, { error: "Не удалось связаться с поиском OpenStreetMap. Попробуй ещё раз." });
  }
}