import { authenticateSession } from "./identity-service.js";
import { assertWorkspacePermission } from "./workspace-authorization.js";
import { resolveWorkspaceRoutePolicy } from "./workspace-route-policy.js";

export const SESSION_COOKIE_NAME = "ai_agent_studio_session";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function unauthorized() {
  return { ok: false, status: 401, error: "Authentication required." };
}

function forbidden(error = "Request is not permitted.") {
  return { ok: false, status: 403, error };
}

/** Parse a single opaque session cookie. Duplicate names and malformed values fail closed. */
export function parseSessionCookie(cookieHeader, name = SESSION_COOKIE_NAME) {
  if (typeof cookieHeader !== "string" || cookieHeader.length > 8192) return null;
  const matches = [];
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    matches.push(part.slice(separator + 1).trim());
  }
  if (matches.length !== 1) return null;
  let token;
  try { token = decodeURIComponent(matches[0]); } catch { return null; }
  return SESSION_TOKEN_PATTERN.test(token) ? token : null;
}

/** Build an HttpOnly, host-only cookie for the opaque session token. */
export function buildSessionCookie(token, { secure = true, maxAge = 8 * 60 * 60 } = {}) {
  if (typeof token !== "string" || !SESSION_TOKEN_PATTERN.test(token)) {
    throw new TypeError("A valid session token is required");
  }
  if (!Number.isInteger(maxAge) || maxAge < 0 || maxAge > 30 * 24 * 60 * 60) {
    throw new TypeError("Session cookie max-age is invalid");
  }
  return [
    SESSION_COOKIE_NAME + "=" + token,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    "Max-Age=" + maxAge,
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

export function clearSessionCookie({ secure = true } = {}) {
  return [
    SESSION_COOKIE_NAME + "=",
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    "Max-Age=0",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

function isAllowedOrigin(originHeader, allowedOrigins) {
  if (typeof originHeader !== "string" || originHeader === "null") return false;
  let parsed;
  try { parsed = new URL(originHeader); } catch { return false; }
  // Origin headers contain only a serialized origin, never a path, query, or credentials.
  if (parsed.origin !== originHeader || parsed.username || parsed.password) return false;
  return Array.isArray(allowedOrigins) && allowedOrigins.some(value => {
    try {
      const configured = new URL(value);
      return !configured.username && !configured.password &&
        configured.origin === value && configured.origin === originHeader;
    } catch { return false; }
  });
}

/**
 * Resolve an API request to a verified identity and minimum-role decision.
 * The workspace ID is sourced only from the database-backed session.
 * This function is deliberately not wired into the production HTTP server yet.
 */
export async function authorizeWorkspaceRequest({
  pool,
  method,
  pathname,
  cookieHeader,
  originHeader,
  secFetchSite,
  allowedOrigins = [],
}) {
  const normalizedMethod = String(method || "GET").toUpperCase();
  const policy = resolveWorkspaceRoutePolicy(normalizedMethod, pathname);
  if (!policy) return { ok: false, status: 404, error: "API route not found." };
  if (policy.public) return { ok: true, public: true, identity: null, policy };

  if (!SAFE_METHODS.has(normalizedMethod)) {
    if (!isAllowedOrigin(originHeader, allowedOrigins)) {
      return forbidden("Cross-origin request validation failed.");
    }
    if (secFetchSite && secFetchSite !== "same-origin") {
      return forbidden("Cross-site requests are not permitted.");
    }
  }

  if (!pool || typeof pool.query !== "function") {
    return { ok: false, status: 503, error: "Workspace authentication storage is unavailable." };
  }
  const token = parseSessionCookie(cookieHeader);
  if (!token) return unauthorized();
  const identity = await authenticateSession(pool, token);
  if (!identity) return unauthorized();

  try {
    assertWorkspacePermission(identity, policy.action);
  } catch (error) {
    if (error.code === "AUTHENTICATION_REQUIRED") return unauthorized();
    if (error.code === "WORKSPACE_PERMISSION_DENIED") return forbidden(error.message);
    throw error;
  }
  return { ok: true, public: false, identity, policy };
}
