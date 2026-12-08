import { createHash, timingSafeEqual } from "node:crypto";
import {
  loginWithPassword,
  authenticateSession,
  revokeSession,
  claimLegacyWorkspace,
  createSession,
  LEGACY_WORKSPACE_ID,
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
const GENERIC_BOOTSTRAP_ERROR = "Owner setup could not be completed.";

function bootstrapTokenMatches(supplied, expected) {
  if (typeof supplied !== "string" || typeof expected !== "string") return false;
  const suppliedDigest = createHash("sha256").update(supplied, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(suppliedDigest, expectedDigest);
}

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
  bootstrapToken = "",
  claimLegacy = claimLegacyWorkspace,
  issueSession = createSession,
  bootstrapStatus = async queryPool => {
    const result = await queryPool.query(
      "SELECT EXISTS (SELECT 1 FROM workspaces WHERE id = $1 AND status = 'active') AS workspace_exists, EXISTS (SELECT 1 FROM workspace_memberships WHERE workspace_id = $1) AS claimed",
      [LEGACY_WORKSPACE_ID],
    );
    return {
      available: Boolean(result.rows[0]?.workspace_exists) && !Boolean(result.rows[0]?.claimed),
    };
  },
} = {}) {
  if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL query pool is required");
  if (!Array.isArray(allowedOrigins) || allowedOrigins.some(value => typeof value !== "string" || !originAllowed(value, [value]))) {
    throw new TypeError("allowedOrigins must be an array of origin strings");
  }
  if (!limiter || typeof limiter.check !== "function") throw new TypeError("A login rate limiter is required");
  if (typeof login !== "function" || typeof authenticate !== "function" || typeof revoke !== "function" ||
      typeof claimLegacy !== "function" || typeof issueSession !== "function" || typeof bootstrapStatus !== "function") {
    throw new TypeError("Session authentication dependencies must be functions");
  }
  if (typeof bootstrapToken !== "string" || (bootstrapToken && (bootstrapToken.length < 32 || bootstrapToken.length > 512))) {
    throw new TypeError("APP_OWNER_BOOTSTRAP_TOKEN must contain between 32 and 512 characters");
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

  async function handleBootstrapStatus() {
    if (!bootstrapToken) return json(200, { available: false });
    try {
      const status = await bootstrapStatus(pool);
      return json(200, { available: Boolean(status?.available) });
    } catch {
      return json(503, { available: false, error: "Owner setup status is temporarily unavailable." });
    }
  }

  async function handleBootstrap({ body, origin, secFetchSite, address } = {}) {
    if (!bootstrapToken) return json(404, { error: "Owner setup is not available." });

    const blockedOrigin = mutationOriginError({ origin, secFetchSite, allowedOrigins });
    if (blockedOrigin) return blockedOrigin;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json(400, { error: "A valid owner setup request is required." });
    }
    const email = typeof body.email === "string" ? body.email : "";
    const password = typeof body.password === "string" ? body.password : "";
    const suppliedToken = typeof body.bootstrapToken === "string" ? body.bootstrapToken : "";
    if (!email.trim() || email.length > 254 || !password || password.length > 1024 ||
        !suppliedToken || suppliedToken.length > 512) {
      return json(400, { error: "A valid owner setup request is required." });
    }

    const attempt = limiter.check({ address, email });
    if (!attempt.allowed) {
      if (attempt.reason === "invalid") return json(400, { error: "A valid owner setup request is required." });
      return json(429, { error: "Too many owner setup attempts. Try again later." }, {
        "retry-after": String(Math.max(1, attempt.retryAfterSeconds || 1)),
      });
    }
    if (!bootstrapTokenMatches(suppliedToken, bootstrapToken)) {
      return json(401, { error: "Owner setup token is invalid." });
    }

    let owner;
    try {
      owner = await claimLegacy(pool, { email, password });
    } catch (error) {
      if (error?.code === "LEGACY_WORKSPACE_ALREADY_CLAIMED") {
        return json(409, { error: "Initial owner setup has already been completed." });
      }
      if (error?.code === "INVALID_EMAIL" || error?.code === "INVALID_PASSWORD") {
        return json(400, { error: "Enter a valid email and a password of at least 12 characters." });
      }
      return json(503, { error: GENERIC_BOOTSTRAP_ERROR });
    }

    let session;
    try {
      session = await issueSession(pool, { userId: owner.userId, workspaceId: owner.workspaceId });
    } catch {
      // The owner claim is durable; the new owner can sign in normally if session issuance fails.
      return json(503, { error: "Owner was created, but sign-in is temporarily unavailable. Sign in with the new account." });
    }

    let cookie;
    try {
      cookie = buildSessionCookie(session.token, { secure: secureCookies });
    } catch {
      return json(503, { error: "Owner was created, but sign-in is temporarily unavailable. Sign in with the new account." });
    }
    return json(201, {
      authenticated: true,
      user: { id: owner.userId, email: owner.email },
      workspace: { id: owner.workspaceId, name: owner.workspaceName, role: "owner" },
      expiresAt: session.expiresAt,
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

  return Object.freeze({ handleLogin, handleBootstrapStatus, handleBootstrap, handleSession, handleLogout });
}
