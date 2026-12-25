const PAGE_SIZE = 1000;
const MAX_ROWS = 20000;

function getSupabaseUrl(env) {
  return String(env.SUPABASE_URL || "").replace(/\/$/, "");
}

function getPublishableKey(env) {
  return env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || "";
}

function getServiceKey(env) {
  return env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || "";
}

export async function authenticateRequestDetailed(request, env) {
  const authorization = request.headers.get("Authorization") || "";
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  const supabaseUrl = getSupabaseUrl(env);
  const publishableKey = getPublishableKey(env);

  if (!token) return { user: null, reason: "missing_bearer" };
  if (!supabaseUrl || !publishableKey) {
    return { user: null, reason: "worker_supabase_config_missing" };
  }

  let response;
  try {
    response = await fetch(supabaseUrl + "/auth/v1/user", {
      headers: {
        apikey: publishableKey,
        Authorization: "Bearer " + token
      },
      signal: AbortSignal.timeout(8000)
    });
  } catch (error) {
    return {
      user: null,
      reason: "supabase_auth_unreachable",
      detail: String(error?.name || "fetch_error").slice(0, 40)
    };
  }

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const rawCode = payload?.code || payload?.error_code || payload?.error;
    const code = typeof rawCode === "string" && /^[a-z0-9_-]{1,64}$/i.test(rawCode)
      ? rawCode
      : null;
    return {
      user: null,
      reason: "supabase_rejected_token",
      status: response.status,
      code
    };
  }

  const user = await response.json().catch(() => null);
  if (!user?.id) return { user: null, reason: "supabase_invalid_user_response" };
  return { user };
}

export async function getAuthenticatedUser(request, env) {
  return (await authenticateRequestDetailed(request, env)).user || null;
}

export async function authenticateRequest(request, env) {
  return (await getAuthenticatedUser(request, env))?.id || null;
}

export async function adminAuthRequest(env, path, options = {}) {
  const supabaseUrl = getSupabaseUrl(env);
  const serviceKey = getServiceKey(env);
  if (!supabaseUrl || !serviceKey) {
    throw new Error("Supabase server credentials are not configured.");
  }
  return fetch(supabaseUrl + path, {
    method: options.method || "GET",
    headers: {
      apikey: serviceKey,
      Authorization: "Bearer " + serviceKey,
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    body: options.body,
    signal: AbortSignal.timeout(10000)
  });
}

export async function adminRequest(env, path, options = {}) {
  const supabaseUrl = getSupabaseUrl(env);
  const serviceKey = getServiceKey(env);
  if (!supabaseUrl || !serviceKey) {
    throw new Error("Supabase server credentials are not configured.");
  }
  return fetch(supabaseUrl + "/rest/v1/" + path, {
    method: options.method || "GET",
    headers: {
      apikey: serviceKey,
      Authorization: "Bearer " + serviceKey,
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    body: options.body,
    signal: AbortSignal.timeout(10000)
  });
}

export function adminAccessConfigured(env) {
  return String(env.MZS_ADMIN_USER_IDS || "")
    .split(",").some(value => value.trim().length > 0);
}

export function isAdminUser(env, user) {
  if (!user?.id) return false;
  const ids = String(env.MZS_ADMIN_USER_IDS || "")
    .split(",").map(value => value.trim()).filter(Boolean);
  return ids.includes(user.id);
}

export async function requireAdminUser(request, env) {
  const user = await getAuthenticatedUser(request, env);
  if (!user) return { error: { status: 401, message: "Нужно войти в аккаунт." } };
  if (!adminAccessConfigured(env)) {
    return { error: { status: 503, message: "Админ-доступ ещё не настроен." } };
  }
  if (!isAdminUser(env, user)) {
    return { error: { status: 403, message: "Нет доступа к админ-панели." } };
  }
  if (!getServiceKey(env)) {
    return { error: { status: 503, message: "На сервере не настроен приватный ключ Supabase." } };
  }
  return { user };
}

function isMissingTableOrColumn(detail) {
  return /PGRST2\d\d|42P01|42703|does not exist|schema cache|could not find the/i.test(detail || "");
}

export async function readAdminRows(env, table, select, warnings, fallbackSelects = []) {
  const variants = [select, ...fallbackSelects].filter(Boolean);
  let lastDetail = "";
  for (const projection of variants) {
    const rows = [];
    let failed = false;
    for (let offset = 0; offset < MAX_ROWS; offset += PAGE_SIZE) {
      const response = await adminRequest(
        env,
        table + "?select=" + encodeURIComponent(projection) +
        "&limit=" + PAGE_SIZE + "&offset=" + offset
      );
      if (!response.ok) {
        lastDetail = await response.text().catch(() => "");
        failed = true;
        break;
      }
      const batch = await response.json();
      if (!Array.isArray(batch)) {
        lastDetail = "Supabase вернул неожиданный формат данных.";
        failed = true;
        break;
      }
      rows.push(...batch);
      if (batch.length < PAGE_SIZE) return rows;
      if (offset + PAGE_SIZE >= MAX_ROWS) {
        warnings.push("Таблица " + table + " ограничена первыми " + MAX_ROWS + " записями в одном запросе.");
        return rows;
      }
    }
    if (!failed) return rows;
    if (!isMissingTableOrColumn(lastDetail)) {
      throw new Error("Не удалось прочитать таблицу " + table + ": " + lastDetail.slice(0, 220));
    }
  }
  warnings.push("Таблица " + table + " недоступна или требует более свежую миграцию.");
  return [];
}

export async function readAuthUsers(env) {
  const users = [];
  for (let page = 1; page <= 100; page += 1) {
    const response = await adminAuthRequest(
      env,
      "/auth/v1/admin/users?page=" + page + "&per_page=100"
    );
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error("Не удалось получить список аккаунтов Supabase: " + detail.slice(0, 220));
    }
    const payload = await response.json();
    const batch = Array.isArray(payload.users) ? payload.users : [];
    users.push(...batch);
    if (batch.length < 100) break;
  }
  return users;
}

export function maskEmail(value) {
  const email = String(value || "");
  const separator = email.lastIndexOf("@");
  if (separator <= 0) return "";
  const name = email.slice(0, separator);
  return name.slice(0, 1) + (name.length > 1 ? "•••" : "••") + email.slice(separator);
}

export async function parseJsonBody(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}
