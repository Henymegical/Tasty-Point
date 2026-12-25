export function jsonResponse(status, payload, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers
    }
  });
}

export function withWorkerHeaders(response) {
  const headers = new Headers(response.headers);
  headers.set("X-MZS-API-Proxy", "cloudflare-worker");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export function methodNotAllowed(allow) {
  return jsonResponse(405, { error: "Method not allowed" }, { Allow: allow });
}

export function queryOf(request, key) {
  return new URL(request.url).searchParams.get(key);
}
