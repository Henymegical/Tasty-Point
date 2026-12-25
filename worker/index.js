import { jsonResponse, withWorkerHeaders } from "./lib/http.js";
import { handlePushSubscribe, handlePushActivity } from "./routes/push-basic.js";
import { handlePushSend } from "./routes/push-send.js";
import { handleAdminAccess } from "./routes/admin-access.js";
import { handleAdminOverview } from "./routes/admin.js";
import { handlePlaces, diagnoseOfficialRestaurants } from "./routes/places.js";
import { requireAdminUser } from "./lib/supabase.js";
import { handleGeocode } from "./routes/geocode.js";
import { ReverseGeocodeCoordinator } from "./durable/reverse-geocode.js";

async function runKeepalive(env) {
  const supabaseUrl = String(env.SUPABASE_URL || "").replace(/\/$/, "");
  const publishableKey = env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !publishableKey) {
    console.error("MZS keepalive skipped: Supabase URL or publishable key is missing.");
    return;
  }
  for (let index = 0; index < 3; index += 1) {
    const response = await fetch(supabaseUrl + "/rest/v1/rpc/mzs_keepalive", {
      method: "POST",
      headers: { apikey: publishableKey, Authorization: "Bearer " + publishableKey, "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error("Supabase keepalive failed (" + response.status + "): " + detail.slice(0, 300));
    }
    await response.text().catch(() => "");
    if (index < 2) await new Promise(resolve => setTimeout(resolve, 1200));
  }
  console.log("MZS keepalive completed: 3 database requests.");
}

// This Worker is the sole application runtime; no Vercel proxy is used.
// Push authorization diagnostics are handled in the dedicated route.
// Responses never include browser credentials, JWTs, or secret values.
async function dispatchApi(request, env) {
  const pathname = new URL(request.url).pathname;
  if (pathname === "/api/push/public-key") {
    if (request.method !== "GET") return jsonResponse(405, { error: "Method not allowed" }, { Allow: "GET" });
    if (!env.VAPID_PUBLIC_KEY) return jsonResponse(503, { error: "Web Push ещё не настроен в Cloudflare." });
    return jsonResponse(200, { publicKey: env.VAPID_PUBLIC_KEY }, { "Cache-Control": "public, max-age=3600" });
  }
  if (pathname === "/api/push/subscribe") return handlePushSubscribe(request, env);
  if (pathname === "/api/push/activity") return handlePushActivity(request, env);
  if (pathname === "/api/push/send") return handlePushSend(request, env);
  if (pathname === "/api/admin/access") return handleAdminAccess(request, env);
  if (pathname === "/api/admin/overview") return handleAdminOverview(request, env);
  if (pathname === "/api/catalog/diagnostics") {
    if (request.method !== "GET") return jsonResponse(405, { error: "Method not allowed" }, { Allow: "GET" });
    const access = await requireAdminUser(request, env);
    if (access.error) return jsonResponse(access.error.status, { error: access.error.message });
    return jsonResponse(200, await diagnoseOfficialRestaurants());
  }
  if (pathname === "/api/places") return handlePlaces(request);
  if (pathname === "/api/geocode") return handleGeocode(request);
  if (pathname === "/api/reverse") {
    const url = new URL(request.url);
    url.searchParams.set("origin", url.origin);
    const coordinator = env.REVERSE_COORDINATOR.get(env.REVERSE_COORDINATOR.idFromName("global-nominatim-rate-limit"));
    return coordinator.fetch(new Request("https://reverse.internal" + url.pathname + url.search, { method: request.method, headers: request.headers }));
  }
  return jsonResponse(404, { error: "API route not found." });
}

export { ReverseGeocodeCoordinator };

export default {
  async fetch(request, env) {
    const pathname = new URL(request.url).pathname;
    if (!pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      return withWorkerHeaders(await dispatchApi(request, env));
    } catch (error) {
      console.error("MZS API request failed:", { path: pathname, method: request.method, message: String(error?.message || error).slice(0, 240) });
      return withWorkerHeaders(jsonResponse(500, { error: "Внутренняя ошибка сервера. Попробуй ещё раз." }));
    }
  },
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runKeepalive(env).catch(error => {
      console.error("MZS scheduled keepalive failed:", error?.message || error);
    }));
  }
};