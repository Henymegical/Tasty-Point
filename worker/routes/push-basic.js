import { adminRequest, authenticateRequest, authenticateRequestDetailed, parseJsonBody } from "../lib/supabase.js";
import { jsonResponse, methodNotAllowed } from "../lib/http.js";

export async function handlePushSubscribe(request, env) {
  if (request.method !== "POST") return methodNotAllowed("POST");
  try {
    const auth = await authenticateRequestDetailed(request, env);
    if (!auth.user) {
      const status = auth.reason === "worker_supabase_config_missing" ? 503
        : auth.reason === "supabase_auth_unreachable" ? 502
        : 401;
      console.warn("Push subscription authentication rejected:", {
        reason: auth.reason,
        upstreamStatus: auth.status || null,
        code: auth.code || null,
        detail: auth.detail || null
      });
      return jsonResponse(status, {
        error: status === 401
          ? "Supabase не принял сессию аккаунта. Попробуй обновить авторизацию."
          : status === 503
            ? "На Worker не настроены публичные параметры Supabase."
            : "Worker не смог связаться с Supabase Auth.",
        authCheck: {
          reason: auth.reason,
          status: auth.status || null,
          code: auth.code || null,
          detail: auth.detail || null
        }
      });
    }
    const userId = auth.user.id;
    const body = await parseJsonBody(request);
    const subscription = body.subscription;
    const preferences = body.preferences || {};
    const active = body.active === true;
    const endpoint = String(subscription?.endpoint || "");
    if (!endpoint.startsWith("https://") || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
      return jsonResponse(400, { error: "Некорректная push-подписка устройства." });
    }

    const previousEndpoint = String(body.previousEndpoint || "");
    if (previousEndpoint.startsWith("https://") && previousEndpoint.length <= 4096 && previousEndpoint !== endpoint) {
      try {
        const previousDelete = await adminRequest(
          env,
          "push_subscriptions?user_id=eq." + encodeURIComponent(userId) +
            "&endpoint=eq." + encodeURIComponent(previousEndpoint),
          { method: "DELETE", headers: { Prefer: "return=minimal" } }
        );
        if (!previousDelete.ok) {
          const detail = await previousDelete.text().catch(() => "");
          console.warn("Previous push subscription cleanup failed:", previousDelete.status, detail.slice(0, 180));
        }
      } catch (error) {
        console.warn("Previous push subscription cleanup request failed:", String(error?.message || error).slice(0, 180));
      }
    }

    const basePayload = {
      user_id: userId,
      endpoint,
      subscription: {
        ...subscription,
        _mzs_presence: { active, updatedAt: new Date().toISOString() }
      }
    };
    const preferencePayloads = [
      { ...basePayload, messages_enabled: preferences.messagesEnabled !== false, activity_enabled: preferences.activityEnabled === true },
      { ...basePayload, messages_enabled: preferences.messagesEnabled !== false },
      basePayload
    ];
    let lastFailure = null;
    for (let index = 0; index < preferencePayloads.length; index += 1) {
      const response = await adminRequest(env, "push_subscriptions?on_conflict=endpoint", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify(preferencePayloads[index])
      });
      if (response.ok) {
        return jsonResponse(200, {
          status: "subscribed",
          preferencesStored: index === 0 ? "all" : index === 1 ? "messages" : "default"
        });
      }
      const detail = await response.text().catch(() => "");
      lastFailure = { status: response.status, detail };
      const missingOptionalColumn = /PGRST204|42703|column .* does not exist|could not find the .* column|schema cache/i.test(detail);
      if (!missingOptionalColumn || index === preferencePayloads.length - 1) break;
    }
    console.error("Push subscription save failed:", lastFailure?.status, String(lastFailure?.detail || "").slice(0, 300));
    return jsonResponse(502, { error: "Не удалось сохранить push-подписку. Проверь supabase/migrate-v18.sql." });
  } catch (error) {
    console.error("Push subscription error:", error);
    return jsonResponse(500, { error: "Не удалось подключить уведомления." });
  }
}

export async function handlePushActivity(request, env) {
  if (request.method !== "POST") return methodNotAllowed("POST");
  try {
    const userId = await authenticateRequest(request, env);
    if (!userId) return jsonResponse(401, { error: "Нужно войти в аккаунт." });
    const body = await parseJsonBody(request);
    const endpoint = String(body.endpoint || "");
    if (!endpoint.startsWith("https://") || endpoint.length > 4096) {
      return jsonResponse(400, { error: "Некорректный адрес устройства." });
    }

    const filter = "user_id=eq." + encodeURIComponent(userId) +
      "&endpoint=eq." + encodeURIComponent(endpoint);
    const lookup = await adminRequest(env, "push_subscriptions?select=subscription&" + filter + "&limit=1");
    if (!lookup.ok) {
      const detail = await lookup.text().catch(() => "");
      throw new Error("Subscription lookup failed (" + lookup.status + "): " + detail.slice(0, 200));
    }
    const rows = await lookup.json();
    if (!rows.length) return jsonResponse(404, { error: "Подписка устройства не найдена." });

    const active = body.active === true;
    const subscription = rows[0].subscription || {};
    const updatedSubscription = {
      ...subscription,
      _mzs_presence: { active, updatedAt: new Date().toISOString() }
    };
    const update = await adminRequest(env, "push_subscriptions?" + filter, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ subscription: updatedSubscription })
    });
    if (!update.ok) {
      const detail = await update.text().catch(() => "");
      throw new Error("Subscription activity update failed (" + update.status + "): " + detail.slice(0, 200));
    }
    return jsonResponse(200, { active });
  } catch (error) {
    console.error("Push activity update failed:", error);
    return jsonResponse(502, { error: "Не удалось обновить состояние устройства." });
  }
}
