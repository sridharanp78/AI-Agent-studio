import {
  loginWithPassword,
  authenticateSession,
  revokeSession,
} from "./identity-service.js";
import {
  SESSION_COOKIE_NAME,
  parseSessionCookie,
  buildSessionCookie,
  clearSessionCookie,
} from "./workspace-request-guard.js";
import { createLoginRateLimiter } from "./login-rate-limiter.js";

const NO_STORE = "no-store";
const GENERIC_LOGIN_ERROR = "Email or password is incorrect.";

function json(status, body, headers = {}) {
  return { status, headers: { "cache-control": NO_STORE, ...headers }, body };
}

function originAllowed(origin, allowedOrigins) {
  if (typeof origin !== "string" || origin === "null") return false;
  let parsed;
  try { parsed = new URL(origin); } catch { return false; }
  if (parsed.origin !== origin || parsed.username || parsed.password) return false;
  return allowedOrigins.some(value => {
    try {
      const configured = new URL(value);
      return configured.origin === value && !configured.username && !configured.password && configured.origin === origin;
    } catch { return false; }
  });
}

function mutationOriginError({ origin, secFetchSite, allowedOrigins }) {
  if (!originAllowed(origin, allowedOrigins)) {
    return json(403, { error: "Cross-origin request validation failed." });
  }
  if (secFetchSite && secFetchSite !== "same-origin") {
    return json(403, { error: "Cross-site requests are not permitted." });
  }
  return null;
}

/**
 * Session endpoints deliberately remain separate from server.js routing.
 * Keep deployment-wide Basic Auth as the outer access gate until a reviewed
 * rollout explicitly changes that policy. There is no public registration.
 */
export function createSessionAuthController({
  pool,
  allowedOrigins = [],
  secureCookies = true,
  limiter = createLoginRateLimiter(),
  login = loginWithPassword,
  authenticate = authenticateSession,
  revoke = revokeSession,
} = {}) {
  if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL query pool is required");
  if (!Array.isArray(allowedOrigins) || allowedOrigins.some(value => typeof value !== "string" || !originAllowed(value, [value]))) {
    throw new TypeError("allowedOrigins must be an array of origin strings");
  }
  if (!limiter || typeof limiter.check !== "function") throw new TypeError("A login rate limiter is required");
  if (typeof login !== "function" || typeof authenticate !== "function" || typeof revoke !== "function") {
    throw new TypeError("Session authentication dependencies must be functions");
  }

  async function handleLogin({ body, origin, secFetchSite, address } = {}) {
    const blockedOrigin = mutationOriginError({ origin, secFetchSite, allowedOrigins });
    if (blockedOrigin) return blockedOrigin;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json(400, { error: "A valid login request is required." });
    }
    const email = typeof body.email === "string" ? body.email : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!email.trim() || email.length > 254 || !password || password.length > 1024) {
      return json(401, { error: GENERIC_LOGIN_ERROR });
    }

    const attempt = limiter.check({ address, email });
    if (!attempt.allowed) {
      if (attempt.reason === "invalid") return json(401, { error: GENERIC_LOGIN_ERROR });
      return json(429, { error: "Too many login attempts. Try again later." }, {
        "retry-after": String(Math.max(1, attempt.retryAfterSeconds || 1)),
      });
    }

    let result;
    try {
      result = await login(pool, {
        email,
        password,
        ...(body.workspaceId !== undefined ? { workspaceId: body.workspaceId } : {}),
      });
    } catch {
      return json(503, { error: "Sign-in is temporarily unavailable." });
    }
    if (!result) return json(401, { error: GENERIC_LOGIN_ERROR });

    if (result.requiresWorkspaceSelection) {
      return json(200, {
        requiresWorkspaceSelection: true,
        user: result.user,
        workspaces: result.workspaces,
      });
    }

    if (!result.session?.token || !result.workspace || !result.user) {
      return json(503, { error: "Sign-in is temporarily unavailable." });
    }
    let cookie;
    try {
      cookie = buildSessionCookie(result.session.token, { secure: secureCookies });
    } catch {
      return json(503, { error: "Sign-in is temporarily unavailable." });
    }
    return json(200, {
      requiresWorkspaceSelection: false,
      user: result.user,
      workspace: result.workspace,
      expiresAt: result.session.expiresAt,
    }, { "set-cookie": cookie });
  }

  async function handleSession({ cookieHeader } = {}) {
    const token = parseSessionCookie(cookieHeader);
    if (!token) return json(401, { authenticated: false });
    try {
      const identity = await authenticate(pool, token);
      if (!identity) return json(401, { authenticated: false });
      return json(200, {
        authenticated: true,
        user: { id: identity.user_id, email: identity.email },
        workspace: { id: identity.workspace_id, role: identity.role },
      });
    } catch {
      return json(503, { error: "Session validation is temporarily unavailable." });
    }
  }

  async function handleLogout({ cookieHeader, origin, secFetchSite } = {}) {
    const blockedOrigin = mutationOriginError({ origin, secFetchSite, allowedOrigins });
    if (blockedOrigin) return blockedOrigin;
    const token = parseSessionCookie(cookieHeader);
    if (token) {
      try { await revoke(pool, token); }
      catch { return json(503, { error: "Sign-out is temporarily unavailable." }); }
    }
    return json(200, { authenticated: false }, {
      "set-cookie": clearSessionCookie({ secure: secureCookies }),
    });
  }

  return Object.freeze({ handleLogin, handleSession, handleLogout });
}
