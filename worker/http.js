export async function parseBody(request) {
  const contentType = request.headers.get("content-type") || "";

  if (contentType.includes("application/x-www-form-urlencoded")) {
    const raw = await request.text();
    const params = new URLSearchParams(raw);
    return {
      username: (params.get("username") || "").trim(),
      password: params.get("password") || "",
    };
  }

  const body = await request.json().catch(() => ({}));
  return {
    username: (body?.username || "").trim(),
    password: body?.password || "",
  };
}

const ALLOWED_ORIGINS = new Set([
  "https://northstar2.suleymannet.workers.dev",
]);

const LOCAL_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

export function isAllowedOrigin(origin, requestUrl = "") {
  if (!origin) return false;
  if (ALLOWED_ORIGINS.has(origin) || LOCAL_ORIGIN_RE.test(origin)) return true;
  if (requestUrl) {
    try {
      if (new URL(requestUrl).origin === origin) return true;
    } catch {}
  }
  return false;
}

export function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const headers = {
    Vary: "Origin",
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
  };
  if (isAllowedOrigin(origin, request.url)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

export function json(request, payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...corsHeaders(request),
    },
  });
}
