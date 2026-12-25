import { adminRequest, requireAdminUser } from "../lib/supabase.js";
import { jsonResponse, methodNotAllowed } from "../lib/http.js";

const SETTINGS_PATH = "global_app_settings";
const SELECT_PATH = SETTINGS_PATH + "?select=holiday_theme_enabled,updated_at&setting_key=eq.global&limit=1";
const MIGRATION_MESSAGE = "Глобальные настройки ещё не созданы. Выполни supabase/migrate-v31.sql в Supabase SQL Editor.";

function isMissingSettingsTable(detail) {
  return /PGRST20[245]|42P01|does not exist|schema cache|could not find the table/i.test(detail || "");
}

async function databaseError(response, fallback) {
  const detail = await response.text().catch(() => "");
  if (isMissingSettingsTable(detail)) {
    return jsonResponse(503, { error: MIGRATION_MESSAGE });
  }
  console.error("Global theme settings request failed:", {
    status: response.status,
    detail: String(detail).slice(0, 240)
  });
  return jsonResponse(503, { error: fallback });
}

export async function handleGlobalTheme(request, env) {
  if (request.method === "GET") {
    try {
      const response = await adminRequest(env, SELECT_PATH);
      if (!response.ok) return databaseError(response, "Не удалось загрузить глобальное оформление.");
      const rows = await response.json();
      const row = Array.isArray(rows) ? rows[0] : null;
      return jsonResponse(200, {
        holidayThemeEnabled: row?.holiday_theme_enabled === true,
        updatedAt: row?.updated_at || null
      });
    } catch (error) {
      console.error("Global theme read failed:", error?.message || error);
      return jsonResponse(503, { error: "Не удалось загрузить глобальное оформление." });
    }
  }

  if (request.method !== "PUT") return methodNotAllowed("GET, PUT");

  try {
    const access = await requireAdminUser(request, env);
    if (access.error) return jsonResponse(access.error.status, { error: access.error.message });

    let payload;
    try {
      payload = await request.json();
    } catch {
      return jsonResponse(400, { error: "Некорректное тело запроса." });
    }
    if (typeof payload?.holidayThemeEnabled !== "boolean") {
      return jsonResponse(400, { error: "Не передано новое состояние оформления." });
    }

    const response = await adminRequest(
      env,
      SETTINGS_PATH + "?setting_key=eq.global",
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          holiday_theme_enabled: payload.holidayThemeEnabled,
          updated_at: new Date().toISOString(),
          updated_by: access.user.id
        })
      }
    );
    if (!response.ok) return databaseError(response, "Не удалось сохранить глобальное оформление.");
    const rows = await response.json();
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return jsonResponse(503, { error: MIGRATION_MESSAGE });
    return jsonResponse(200, {
      holidayThemeEnabled: row.holiday_theme_enabled === true,
      updatedAt: row.updated_at || null
    });
  } catch (error) {
    console.error("Global theme update failed:", error?.message || error);
    return jsonResponse(503, { error: "Не удалось сохранить глобальное оформление." });
  }
}
