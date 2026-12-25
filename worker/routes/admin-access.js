import { adminAccessConfigured, getAuthenticatedUser, isAdminUser } from "../lib/supabase.js";
import { jsonResponse, methodNotAllowed } from "../lib/http.js";

export async function handleAdminAccess(request, env) {
  if (request.method !== "GET") return methodNotAllowed("GET");
  try {
    const user = await getAuthenticatedUser(request, env);
    if (!user) return jsonResponse(401, { isAdmin: false, error: "Нужно войти в аккаунт." });
    return jsonResponse(200, { isAdmin: isAdminUser(env, user), configured: adminAccessConfigured(env) });
  } catch (error) {
    console.error("Admin access check failed:", error);
    return jsonResponse(500, { isAdmin: false, error: "Не удалось проверить права доступа." });
  }
}