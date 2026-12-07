import { authenticateSession } from "./identity-service.js";

export const SESSION_COOKIE_BASE_NAME = "ai_agent_studio_session";
export const SESSION_TTL_SECONDS = 8 * 60 * 60;

export function sessionCookieName({ production = process.env.NODE_ENV === "production" } = {}) {
  return production ? "__Host-ai_agent_studio_session" : SESSION_COOKIE_BASE_NAME;
}

export function parseCookieHeader(header = "") {
  const cookies = new Map();
  if (typeof header !== "string") return cookies;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator <= 0) continue;
    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!name) continue;
    // Reject ambiguous duplicate cookie names instead of choosing attacker-
    // controlled first/last values.
    if (cookies.has(name)) cookies.set(name, null);
    else cookies.set(name, value);
  }
  return cookies;
}

export function readSessionToken(req, options = {}) {
  const name = sessionCookieName(options);
  const token = parseCookieHeader(req?.headers?.cookie || "").get(name);
  return typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export function serializeSessionCookie(token, {
  production = process.env.NODE_ENV === "production",
  maxAge = SESSION_TTL_SECONDS,
} = {}) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new TypeError("A valid session token is required");
  }
  if (!Number.isInteger(maxAge) || maxAge < 0 || maxAge > 30 * 24 * 60 * 60) {
    throw new TypeError("Invalid session cookie lifetime");
  }
  const name = sessionCookieName({ production });
  return `${name}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${production ? "; Secure" : ""}`;
}

export function clearSessionCookie({ production = process.env.NODE_ENV === "production" } = {}) {
  const name = sessionCookieName({ production });
  return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${production ? "; Secure" : ""}`;
}

export function assertSameOriginRequest(req, expectedOrigin) {
  let expected;
  try {
    expected = new URL(expectedOrigin).origin;
  } catch {
    const error = new Error("Application origin is not configured correctly");
    error.code = "IDENTITY_ORIGIN_MISCONFIGURED";
    throw error;
  }
  const method = String(req?.method || "GET").toUpperCase();
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return true;

  const originHeader = req?.headers?.origin;
  if (typeof originHeader !== "string") {
    const error = new Error("Origin header is required");
    error.code = "CSRF_ORIGIN_REQUIRED";
    throw error;
  }
  let supplied;
  try {
    supplied = new URL(originHeader).origin;
  } catch {
    const error = new Error("Invalid request origin");
    error.code = "CSRF_ORIGIN_INVALID";
    throw error;
  }
  if (supplied !== expected) {
    const error = new Error("Cross-origin request blocked");
    error.code = "CSRF_ORIGIN_MISMATCH";
    throw error;
  }
  const fetchSite = req?.headers?.["sec-fetch-site"];
  if (fetchSite && fetchSite !== "same-origin") {
    const error = new Error("Cross-site request blocked");
    error.code = "CSRF_FETCH_SITE_MISMATCH";
    throw error;
  }
  return true;
}

/**
 * Resolves an authenticated request context from the HttpOnly session cookie.
 * The returned workspace/role always comes from the database membership join.
 */
export async function resolveIdentityRequest(req, pool, options = {}) {
  const token = readSessionToken(req, options);
  if (!token) return null;
  const identity = await authenticateSession(pool, token);
  return identity ? Object.freeze(identity) : null;
}
