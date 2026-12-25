import { jsonResponse, methodNotAllowed } from "../lib/http.js";

// Restaurant lookup is deliberately OpenStreetMap-only until official catalogue access is approved.
const OVERPASS_ENDPOINTS = [
  {
    name: "VK Maps",
    url: "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
  },
  {
    name: "Private.coffee",
    url: "https://overpass.private.coffee/api/interpreter"
  }
];

function parseNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

async function queryOverpass(query) {
  const failures = [];

  // Use the endpoints sequentially: do not duplicate every user's query on
  // multiple public servers when the primary is healthy.
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const response = await fetch(endpoint.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          "User-Agent": "MZS-MakaMap/1.0 (+https://mzs.strochcorp.workers.dev/)"
        },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(45000)
      });

      if (!response.ok) {
        failures.push(endpoint.name + " HTTP " + response.status);
        continue;
      }

      const payload = await response.json();
      if (typeof payload?.remark === "string" && payload.remark.trim()) {
        failures.push(endpoint.name + " returned an Overpass remark");
        continue;
      }
      if (!Array.isArray(payload?.elements)) {
        failures.push(endpoint.name + " returned an invalid response");
        continue;
      }

      return payload.elements;
    } catch (error) {
      const reason = error?.name === "TimeoutError" || error?.name === "AbortError"
        ? "timeout"
        : "request failed";
      failures.push(endpoint.name + " " + reason);
    }
  }

  throw new Error(failures.join("; ") || "No Overpass endpoint responded");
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

  try {
    const officialPlaces = await getOfficialRestaurants(request.url);
    const nearby = officialPlaces.filter(place => withinBounds(place, south, west, north, east));
    return jsonResponse(200, { places: nearby, catalogue: "official", catalogueSize: officialPlaces.length }, {
      "Cache-Control": "public, s-maxage=900, stale-while-revalidate=3600"
    });
  } catch (error) {
    console.warn("Official Vkusno i Tochka catalogue unavailable; falling back to Overpass:", error?.message || error);
  }

  const bbox = [south, west, north, east].join(",");
  const query = "[out:json][timeout:25];\n(" +
    "nwr[\"name\"~\"вкусно.*точка|vkusno.*tochka\",i](" + bbox + ");" +
    "nwr[\"brand\"~\"вкусно.*точка|vkusno.*tochka\",i](" + bbox + ");" +
    "nwr[\"operator\"~\"вкусно.*точка|vkusno.*tochka\",i](" + bbox + ");" +
  ");out center tags 100;";

  let elements;
  try {
    elements = await queryOverpass(query);
  } catch (error) {
    console.error("OSM place search failed on all Overpass endpoints:", error?.message || error);
    return jsonResponse(502, { error: "Сервисы поиска OpenStreetMap временно не отвечают. Попробуй ещё раз чуть позже." });
  }

  const places = elements.map(element => {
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
}
