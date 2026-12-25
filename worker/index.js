const jsonHeaders = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-MZS-API-Proxy": "cloudflare-worker"
};

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: jsonHeaders
  });
}

export default {
  async fetch(request, env) {
    const requestUrl = new URL(request.url);
    const pathname = requestUrl.pathname;

    // Serve the public VAPID key directly from this Worker. It is deliberately
    // public client configuration, and avoiding an extra Worker -> Vercel hop
    // removes a network dependency from the first step of browser push setup.
    if (pathname === "/api/push/public-key") {
      if (request.method !== "GET") {
        return jsonResponse(405, { error: "Method not allowed" });
      }
      if (!env.VAPID_PUBLIC_KEY) {
        return jsonResponse(503, { error: "Web Push public key is not configured on Cloudflare." });
      }
      return jsonResponse(200, { publicKey: env.VAPID_PUBLIC_KEY });
    }

    // Non-API routes are served from the versioned static asset bundle.
    // The configuration invokes this Worker first for /api/*.
    if (!pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }

    let backendOrigin;
    try {
      backendOrigin = new URL(env.API_ORIGIN);
    } catch {
      return jsonResponse(503, { error: "API_ORIGIN is not configured." });
    }

    // Keep the upstream fixed to HTTPS; never accept an upstream URL from a
    // request parameter, which would turn this route into an open proxy.
    if (backendOrigin.protocol !== "https:" || backendOrigin.username || backendOrigin.password) {
      return jsonResponse(500, { error: "API_ORIGIN must be a valid HTTPS origin." });
    }

    const upstreamUrl = new URL(pathname + requestUrl.search, backendOrigin.origin);

    try {
      // Preserve method, body, query string and authorization headers for
      // the existing Vercel API handlers. Let fetch set the upstream Host.
      const headers = new Headers(request.headers);
      // Hop-by-hop headers and the original Host/length do not describe the
      // new request to Vercel and can make a streamed body fail upstream.
      for (const name of [
        "host", "content-length", "content-encoding", "transfer-encoding",
        "connection", "keep-alive", "proxy-connection", "upgrade"
      ]) headers.delete(name);

      const init = {
        method: request.method,
        headers,
        redirect: "manual"
      };
      if (request.method !== "GET" && request.method !== "HEAD") {
        // API payloads here are small JSON documents. Buffering avoids forwarding
        // a one-shot incoming stream with stale framing headers to the Vercel API.
        init.body = await request.arrayBuffer();
      }

      const upstreamResponse = await fetch(new Request(upstreamUrl, init));
      const responseHeaders = new Headers(upstreamResponse.headers);
      responseHeaders.set("X-MZS-API-Proxy", "cloudflare-worker");
      responseHeaders.set("X-MZS-Upstream-Status", String(upstreamResponse.status));
      if (!upstreamResponse.ok) {
        console.error("MZS Cloudflare API upstream returned an error", {
          path: pathname,
          method: request.method,
          status: upstreamResponse.status,
          vercelRequestId: upstreamResponse.headers.get("x-vercel-id") || ""
        });
      }
      return new Response(upstreamResponse.body, {
        status: upstreamResponse.status,
        statusText: upstreamResponse.statusText,
        headers: responseHeaders
      });
    } catch (error) {
      console.error("MZS Cloudflare API proxy failed", {
        path: pathname,
        method: request.method,
        name: error?.name || "Error",
        message: String(error?.message || error).slice(0, 240)
      });
      return jsonResponse(502, {
        error: "Сервер API временно недоступен. Попробуй ещё раз.",
        proxy: "cloudflare-worker"
      });
    }
  }
};
