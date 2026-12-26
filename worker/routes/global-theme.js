import { adminRequest, requireAdminUser } from "../lib/supabase.js";
import { jsonResponse, methodNotAllowed } from "../lib/http.js";

const SETTINGS_PATH = "global_app_settings";
const SELECT_PATH = SETTINGS_PATH + "?select=holiday_theme_enabled,garland_variant,updated_at&setting_key=eq.global&limit=1";
const LEGACY_SELECT_PATH = SETTINGS_PATH + "?select=holiday_theme_enabled,updated_at&setting_key=eq.global&limit=1";
const MIGRATION_MESSAGE = "Глобальные настройки ещё не созданы. Выполни supabase/migrate-v31.sql в Supabase SQL Editor.";
const GARLAND_MIGRATION_MESSAGE = "Для выбора формы гирлянды нужно один раз выполнить supabase/migrate-v32.sql в Supabase SQL Editor.";

function isMissingSettingsTable(detail) {
  return /PGRST20[245]|42P01|does not exist|schema cache|could not find the table/i.test(detail || "");
}

function isMissingGarlandColumn(detail) {
  return /garland_variant/i.test(detail || "")
    && /PGRST204|column|schema cache|does not exist/i.test(detail || "");
}

async function databaseError(response, fallback) {
  const detail = await response.text().catch(() => "");
  if (isMissingGarlandColumn(detail)) {
    return jsonResponse(503, { error: GARLAND_MIGRATION_MESSAGE });
  }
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
      let response = await adminRequest(env, SELECT_PATH);
      let garlandColumnAvailable = true;
      if (!response.ok && isMissingGarlandColumn(await response.clone().text().catch(() => ""))) {
        // Keep the existing winter-theme switch working until v32 is applied.
        response = await adminRequest(env, LEGACY_SELECT_PATH);
        garlandColumnAvailable = false;
      }
      if (!response.ok) return databaseError(response, "Не удалось загрузить глобальное оформление.");
      const rows = await response.json();
      const row = Array.isArray(rows) ? rows[0] : null;
      const storedVariant = Number(row?.garland_variant);
      return jsonResponse(200, {
        holidayThemeEnabled: row?.holiday_theme_enabled === true,
        garlandVariant: garlandColumnAvailable && Number.isInteger(storedVariant) && storedVariant >= 1 && storedVariant <= 10
          ? storedVariant : 1,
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
    const hasHolidayTheme = Object.prototype.hasOwnProperty.call(payload || {}, "holidayThemeEnabled");
    const hasGarlandVariant = Object.prototype.hasOwnProperty.call(payload || {}, "garlandVariant");
    if (!hasHolidayTheme && !hasGarlandVariant) {
      return jsonResponse(400, { error: "Не передано изменение оформления." });
    }
    if (hasHolidayTheme && typeof payload.holidayThemeEnabled !== "boolean") {
      return jsonResponse(400, { error: "Некорректное состояние новогоднего оформления." });
    }
    if (hasGarlandVariant && (!Number.isInteger(payload.garlandVariant) || payload.garlandVariant < 1 || payload.garlandVariant > 10)) {
      return jsonResponse(400, { error: "Форма гирлянды должна быть выбрана из вариантов 1–10." });
    }

    const updates = {
      updated_at: new Date().toISOString(),
      updated_by: access.user.id
    };
    if (hasHolidayTheme) updates.holiday_theme_enabled = payload.holidayThemeEnabled;
    if (hasGarlandVariant) updates.garland_variant = payload.garlandVariant;

    const response = await adminRequest(
      env,
      SETTINGS_PATH + "?setting_key=eq.global",
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(updates)
      }
    );
    if (!response.ok) return databaseError(response, "Не удалось сохранить глобальное оформление.");
    const rows = await response.json();
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return jsonResponse(503, { error: MIGRATION_MESSAGE });
    const storedVariant = Number(row.garland_variant);
    return jsonResponse(200, {
      holidayThemeEnabled: row.holiday_theme_enabled === true,
      garlandVariant: Number.isInteger(storedVariant) && storedVariant >= 1 && storedVariant <= 10 ? storedVariant : 1,
      updatedAt: row.updated_at || null
    });
  } catch (error) {
    console.error("Global theme update failed:", error?.message || error);
    return jsonResponse(503, { error: "Не удалось сохранить глобальное оформление." });
  }
}
