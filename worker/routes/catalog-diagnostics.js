import { requireAdminUser } from "../lib/supabase.js";
import { jsonResponse, methodNotAllowed } from "../lib/http.js";
import { diagnoseOfficialRestaurants } from "./places.js";

export async function handleCatalogDiagnostics(request, env) {
  if (request.method !== "GET") return methodNotAllowed("GET");
  try {
    const access = await requireAdminUser(request, env);
    if (access.error) return jsonResponse(access.error.status, { error: access.error.message });
    return jsonResponse(200, await diagnoseOfficialRestaurants());
  } catch (error) {
    console.error("Catalogue diagnostics failed:", error?.message || error);
    return jsonResponse(500, { error: "Не удалось выполнить проверку каталога." });
  }
}
