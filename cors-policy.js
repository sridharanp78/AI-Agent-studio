const ALLOWED_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
const ALLOWED_HEADERS = "Authorization, Content-Type";

/**
 * Apply an exact-origin CORS policy to API requests.
 * Returns true only when the request was fully handled as a preflight.
 */
export function applyApiCors(request, response, allowedOrigins = []) {
  const url = new URL(request.url || "/", "http://localhost");
  if (!url.pathname.startsWith("/api/")) return false;

  const origin = typeof request.headers?.origin === "string" ? request.headers.origin : "";
  if (!origin) return false;

  if (!allowedOrigins.includes(origin)) {
    if (request.method === "OPTIONS") {
      response.writeHead(403, { "cache-control": "no-store" });
      response.end();
      return true;
    }
    return false;
  }

  response.setHeader("access-control-allow-origin", origin);
  response.setHeader("access-control-allow-credentials", "true");
  const existingVary = response.getHeader?.("Vary");
  const varyValues = String(existingVary || "")
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);
  if (!varyValues.some(value => value.toLowerCase() === "origin")) varyValues.push("Origin");
  response.setHeader("Vary", varyValues.join(", "));

  if (request.method !== "OPTIONS") return false;

  response.setHeader("access-control-allow-methods", ALLOWED_METHODS);
  response.setHeader("access-control-allow-headers", ALLOWED_HEADERS);
  response.setHeader("access-control-max-age", "600");
  response.writeHead(204);
  response.end();
  return true;
}
