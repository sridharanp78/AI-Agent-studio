import test from "node:test";
import assert from "node:assert/strict";
import {
  SESSION_COOKIE_NAME,
  parseSessionCookie,
  buildSessionCookie,
  clearSessionCookie,
  authorizeWorkspaceRequest,
} from "../workspace-request-guard.js";

const token = "a".repeat(43);
const identity = {
  session_id: "session-1",
  user_id: "user-1",
  email: "owner@example.test",
  workspace_id: "11111111-1111-4111-8111-111111111111",
  role: "owner",
};
function poolFor(result = identity) {
  return {
    async query(sql, params) {
      assert.match(sql, /sessions\.token_hash/);
      assert.equal(typeof params[0], "string");
      return { rows: result ? [result] : [], rowCount: result ? 1 : 0 };
    },
  };
}

test("session cookie parser accepts one valid opaque token and rejects ambiguous cookies", () => {
  assert.equal(parseSessionCookie(SESSION_COOKIE_NAME + "=" + token), token);
  assert.equal(parseSessionCookie("other=x; " + SESSION_COOKIE_NAME + "=" + token), token);
  assert.equal(parseSessionCookie(SESSION_COOKIE_NAME + "=" + token + "; " + SESSION_COOKIE_NAME + "=" + token), null);
  assert.equal(parseSessionCookie(SESSION_COOKIE_NAME + "=short"), null);
  assert.equal(parseSessionCookie(SESSION_COOKIE_NAME + "=%ZZ"), null);
  assert.equal(parseSessionCookie("x".repeat(8193)), null);
  assert.equal(parseSessionCookie(null), null);
});

test("session cookies are HttpOnly, strict same-site, host-only, and clearable", () => {
  const cookie = buildSessionCookie(token, { secure: true, maxAge: 3600 });
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /Path=\//);
  assert.match(cookie, /Max-Age=3600/);
  assert.doesNotMatch(cookie, /Domain=/);
  assert.match(clearSessionCookie(), /Max-Age=0/);
  assert.throws(() => buildSessionCookie("invalid"));
  assert.throws(() => buildSessionCookie(token, { maxAge: -1 }));
});

test("detailed health requires a session; unknown routes fail closed", async () => {
  const healthUnavailable = await authorizeWorkspaceRequest({ method: "GET", pathname: "/api/health" });
  assert.equal(healthUnavailable.status, 503);
  const healthUnauthenticated = await authorizeWorkspaceRequest({
    pool: poolFor(),
    method: "GET",
    pathname: "/api/health",
  });
  assert.equal(healthUnauthenticated.status, 401);
  const unknown = await authorizeWorkspaceRequest({ method: "GET", pathname: "/api/not-real" });
  assert.equal(unknown.status, 404);
});

test("private reads require a valid database session and derive workspace from it", async () => {
  const unavailable = await authorizeWorkspaceRequest({ method: "GET", pathname: "/api/agents" });
  assert.equal(unavailable.status, 503);
  const missing = await authorizeWorkspaceRequest({ pool: poolFor(), method: "GET", pathname: "/api/agents" });
  assert.equal(missing.status, 401);
  const allowed = await authorizeWorkspaceRequest({
    pool: poolFor(),
    method: "GET",
    pathname: "/api/agents",
    cookieHeader: SESSION_COOKIE_NAME + "=" + token,
  });
  assert.equal(allowed.ok, true);
  assert.equal(allowed.identity.workspace_id, identity.workspace_id);
  assert.equal(allowed.policy.action, "read");
});

test("mutations require an exact allowed Origin and same-origin fetch metadata", async () => {
  const base = {
    pool: poolFor(),
    method: "POST",
    pathname: "/api/agents",
    cookieHeader: SESSION_COOKIE_NAME + "=" + token,
    allowedOrigins: ["https://studio.example.com"],
  };
  assert.equal((await authorizeWorkspaceRequest({ ...base, originHeader: "https://evil.example" })).status, 403);
  assert.equal((await authorizeWorkspaceRequest({ ...base, originHeader: "https://studio.example.com/path" })).status, 403);
  assert.equal((await authorizeWorkspaceRequest({ ...base, originHeader: "https://studio.example.com", secFetchSite: "cross-site" })).status, 403);
  const allowed = await authorizeWorkspaceRequest({
    ...base,
    originHeader: "https://studio.example.com",
    secFetchSite: "same-origin",
  });
  assert.equal(allowed.ok, true);
});

test("permission policy rejects a viewer from managing MCP servers", async () => {
  const viewerPool = poolFor({ ...identity, role: "viewer" });
  const result = await authorizeWorkspaceRequest({
    pool: viewerPool,
    method: "GET",
    pathname: "/api/mcp/servers",
    cookieHeader: SESSION_COOKIE_NAME + "=" + token,
  });
  assert.equal(result.status, 403);
});
