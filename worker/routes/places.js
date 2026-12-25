import { jsonResponse, methodNotAllowed } from "../lib/http.js";

// VK Maps Overpass is still listed by the OpenStreetMap Wiki at maps.mail.ru.
// Private.coffee is a second public instance that explicitly allows use in apps.
// Allow time for both the server queue and the query itself; public Overpass
// instances can be slow even when they eventually return a valid response.
const OFFICIAL_RESTAURANTS_URL = "https://mobile-api.vkusnoitochka.ru/api/v1/catalog/restaurants";

function asNumber(value) {
  if (typeof value === "string" && !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function nestedName(value) {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object") {
    return String(value.name || value.title || value.label || value.full_name || "").trim();
  }
  return "";
}

function coordinatePair(record) {
  const directLat = asNumber(record.latitude ?? record.lat ?? record.lat_wgs84);
  const directLng = asNumber(record.longitude ?? record.lon ?? record.lng ?? record.long ?? record.lng_wgs84);
  if (directLat !== null && directLng !== null) return [directLat, directLng];

  const candidates = [
    record.coordinates,
    record.coordinate,
    record.location,
    record.location?.coordinates,
    record.geo,
    record.geo?.coordinates,
    record.geo_point,
    record.point,
    record.point?.coordinates,
    record.position,
    record.address?.coordinates,
    record.address?.location,
    record.geometry?.coordinates
  ];
  for (const value of candidates) {
    if (Array.isArray(value) && value.length >= 2) {
      const first = asNumber(value[0]);
      const second = asNumber(value[1]);
      if (first !== null && second !== null) {
        // GeoJSON and most map SDKs use [longitude, latitude].
        return Math.abs(first) > 90 && Math.abs(second) <= 90
          ? [second, first]
          : [first, second];
      }
    }
    if (value && typeof value === "object") {
      const lat = asNumber(value.latitude ?? value.lat ?? value.y);
      const lng = asNumber(value.longitude ?? value.lon ?? value.lng ?? value.x);
      if (lat !== null && lng !== null) return [lat, lng];
    }
  }
  return null;
}

function findRestaurantRecords(payload, depth = 0) {
  if (!payload || depth > 5) return [];
  if (Array.isArray(payload)) {
    if (payload.some(item => item && typeof item === "object" && !Array.isArray(item))) return payload;
    return [];
  }
  if (typeof payload !== "object") return [];
  for (const key of ["items", "restaurants", "results", "result", "data", "features", "locations", "list", "records", "rows"]) {
    if (payload[key] !== undefined) {
      const found = findRestaurantRecords(payload[key], depth + 1);
      if (found.length) return found;
    }
  }
  return [];
}

function normalizeOfficialRestaurant(record) {
  if (!record || typeof record !== "object") return null;
  const pair = coordinatePair(record);
  if (!pair) return null;
  const [lat, lng] = pair;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;

  const addressValue = record.address ?? record.full_address ?? record.fullAddress ?? record.address_line ?? record.addressLine;
  const address = typeof addressValue === "string"
    ? addressValue.trim()
    : [
        addressValue?.street || addressValue?.streetName || addressValue?.street_name,
        addressValue?.house || addressValue?.houseNumber || addressValue?.house_number || addressValue?.building
      ].filter(Boolean).join(", ");
  const city = nestedName(record.city ?? record.city_name ?? record.cityName ?? record.locality
    ?? addressValue?.city ?? addressValue?.locality);
  const region = nestedName(record.region ?? record.region_name ?? record.regionName ?? record.area
    ?? addressValue?.region ?? addressValue?.regionName);
  const id = String(record.id ?? record._id ?? record.restaurant_id ?? record.restaurantId ?? record.object_id ?? "").trim();
  const sourceId = id || "coord:" + lat.toFixed(6) + ":" + lng.toFixed(6);

  return {
    source: "vkusnoitochka",
    source_id: sourceId,
    name: String(record.name || record.title || record.restaurantName || "Вкусно — и точка"),
    address,
    city,
    region,
    lat,
    lng,
    metadata: { official_catalog_id: id || null }
  };
}

async function queryOfficialRestaurants() {
  const deviceBytes = new Uint8Array(8);
  crypto.getRandomValues(deviceBytes);
  const deviceId = Array.from(deviceBytes, byte => byte.toString(16).padStart(2, "0")).join("");
  const response = await fetch(OFFICIAL_RESTAURANTS_URL + "?modified=0", {
    headers: {
      Accept: "application/json",
      "X-Device-ID": deviceId,
      "X-City-ID": ""
    },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error("Official catalogue HTTP " + response.status);
  const payload = await response.json();
  const records = findRestaurantRecords(payload);
  const places = records.map(normalizeOfficialRestaurant).filter(Boolean);
  if (!places.length) throw new Error("Official catalogue response contained no usable restaurant coordinates");

  const unique = new Map();
  for (const place of places) unique.set(place.source_id, place);
  return [...unique.values()];
}

export async function diagnoseOfficialRestaurants() {
  const startedAt = Date.now();
  const result = {
    ok: false,
    checkedAt: new Date().toISOString(),
    elapsedMs: 0,
    httpStatus: null,
    contentType: '',
    bodyBytes: 0,
    jsonParsed: false,
    rootType: '',
    topLevelKeys: [],
    recordsFound: 0,
    recordsWithCoordinates: 0,
    sampleRecordKeys: [],
    error: ''
  };

  try {
    const deviceBytes = new Uint8Array(8);
    crypto.getRandomValues(deviceBytes);
    const deviceId = Array.from(deviceBytes, byte => byte.toString(16).padStart(2, "0")).join("");
    const response = await fetch(OFFICIAL_RESTAURANTS_URL + "?modified=0", {
      headers: {
        Accept: "application/json",
        "X-Device-ID": deviceId,
        "X-City-ID": ""
      },
      signal: AbortSignal.timeout(12000),
      cache: "no-store"
    });

    result.httpStatus = response.status;
    result.contentType = response.headers.get("content-type") || "";
    const raw = await response.text();
    result.bodyBytes = new TextEncoder().encode(raw).byteLength;
    result.elapsedMs = Date.now() - startedAt;

    if (!response.ok) {
      result.error = "Каталог ответил HTTP " + response.status + ".";
      result.responsePreview = raw.replace(/<[^>]*>/g, " ").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 240);
      return result;
    }

    let payload;
    try {
      payload = JSON.parse(raw);
      result.jsonParsed = true;
    } catch {
      result.error = "Сервер ответил успешно, но тело ответа не является корректным JSON.";
      result.responsePreview = raw.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 240);
      return result;
    }

    result.rootType = Array.isArray(payload) ? "array" : payload === null ? "null" : typeof payload;
    result.topLevelKeys = payload && typeof payload === "object" && !Array.isArray(payload)
      ? Object.keys(payload).slice(0, 30)
      : [];
    const records = findRestaurantRecords(payload);
    result.recordsFound = records.length;
    result.sampleRecordKeys = records[0] && typeof records[0] === "object"
      ? Object.keys(records[0]).slice(0, 35)
      : [];
    result.recordsWithCoordinates = records.filter(record => Boolean(normalizeOfficialRestaurant(record))).length;
    result.ok = result.recordsWithCoordinates > 0;
    if (!result.recordsFound) {
      result.error = "JSON получен, но список ресторанов не распознан текущим парсером.";
    } else if (!result.recordsWithCoordinates) {
      result.error = "Записи получены, но парсер не нашёл в них пригодные координаты.";
    }
    return result;
  } catch (error) {
    result.elapsedMs = Date.now() - startedAt;
    result.error = (error?.name ? error.name + ": " : "") + String(error?.message || error || "Неизвестная ошибка").slice(0, 240);
    return result;
  }
}

async function getOfficialRestaurants(requestUrl) {
  // Cache API keys must use this Worker zone's hostname. Use a private same-origin
  // synthetic path so every viewport request shares one national catalogue entry.
  const cacheUrl = new URL("/__mzs_internal_cache__/official-restaurants-v1", requestUrl);
  const cacheKey = new Request(cacheUrl.toString(), { method: "GET" });
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) {
    try {
      const payload = await cached.json();
      if (Array.isArray(payload?.places) && payload.places.length) return payload.places;
    } catch {}
  }

  const places = await queryOfficialRestaurants();
  const cacheResponse = new Response(JSON.stringify({ places }), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=1800"
    }
  });
  await cache.put(cacheKey, cacheResponse);
  return places;
}

function withinBounds(place, south, west, north, east) {
  return place.lat >= south && place.lat <= north && place.lng >= west && place.lng <= east;
}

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
