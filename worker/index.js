const jsonHeaders = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store"
};

function errorResponse(status, error) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: jsonHeaders
  });
}

export default {
  async fetch(request, env) {
    const requestUrl = new URL(request.url);

    // Non-API routes are served from the versioned static asset bundle.
    // The configuration only invokes this Worker first for /api/*, but keep
    // this fallback so local development and future route changes stay safe.
    if (!requestUrl.pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }

    let backendOrigin;
    try {
      backendOrigin = new URL(env.API_ORIGIN);
    } catch {
      return errorResponse(503, "API_ORIGIN is not configured.");
    }

    // Keep the upstream fixed to HTTPS; never accept an upstream URL from a
    // request parameter, which would turn this route into an open proxy.
    if (backendOrigin.protocol !== "https:" || backendOrigin.username || backendOrigin.password) {
      return errorResponse(500, "API_ORIGIN must be a valid HTTPS origin.");
    }

    const upstreamUrl = new URL(
      requestUrl.pathname + requestUrl.search,
      backendOrigin.origin
    );

    try {
      // Preserve method, body, query string, authorization and response
      // headers so the existing Vercel API handlers keep their contract.
      return await fetch(new Request(upstreamUrl, request));
    } catch {
      return errorResponse(502, "Сервер API временно недоступен. Попробуй ещё раз.");
    }
  }
};
