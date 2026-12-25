import { jsonResponse, methodNotAllowed } from "../lib/http.js";
const PHOTON_ENDPOINT = "https://photon.komoot.io/api/";
function value(...items) { return items.find(item => item !== undefined && item !== null && String(item).trim() !== "") || ""; }
function osmType(type) { return ({ N: "node", W: "way", R: "relation" })[String(type || "").toUpperCase()] || ""; }
function normalize(feature, index) {
  const properties = feature?.properties || {};
  const coordinates = feature?.geometry?.coordinates;
  const lng = Number(coordinates?.[0]);
  const lat = Number(coordinates?.[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const street = String(value(properties.street, properties.name)).trim();
  const house = String(value(properties.housenumber)).trim();
  const address = [street, house].filter(Boolean).join(", ");
  const city = String(value(properties.city, properties.town, properties.village, properties.locality, properties.municipality)).trim();
  const region = String(value(properties.state, properties.county)).trim();
  const name = String(value(properties.name, address, city, "Найденный адрес")).trim();
  const label = [address, city, region, properties.country].filter((part, i, parts) => part && parts.indexOf(part) === i).join(", ");
  return { id: String(properties.osm_type || "place") + "-" + String(properties.osm_id || index), name, address: address || name, city, region, label: label || name, lat, lng, osm_type: osmType(properties.osm_type), osm_id: properties.osm_id ? Number(properties.osm_id) : null };
}
export async function handleGeocode(request) {
  if (request.method !== "GET") return methodNotAllowed("GET");
  const query = new URL(request.url).searchParams.get("q")?.trim() || "";
  if (query.length < 3 || query.length > 180) return jsonResponse(400, { error: "Введи адрес целиком: город, улица и дом." });
  const params = new URLSearchParams({ q: query, limit: "6", lang: "ru", countrycode: "RU" });
  try {
    const response = await fetch(PHOTON_ENDPOINT + "?" + params.toString(), { headers: { Accept: "application/geo+json, application/json" }, signal: AbortSignal.timeout(12000) });
    if (!response.ok) return jsonResponse(502, { error: "Сервис поиска адресов временно недоступен. Поставь точку на карте." });
    const payload = await response.json();
    const results = (Array.isArray(payload.features) ? payload.features : []).map(normalize).filter(Boolean);
    return jsonResponse(200, { results }, { "Cache-Control": "public, s-maxage=21600, stale-while-revalidate=86400" });
  } catch {
    return jsonResponse(502, { error: "Не удалось найти адрес. Можно выбрать точку на карте вручную." });
  }
}