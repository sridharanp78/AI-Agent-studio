import test from "node:test";
import assert from "node:assert/strict";
import {
  createSessionAuthController,
} from "../session-auth-controller.js";
import { SESSION_COOKIE_NAME } from "../workspace-request-guard.js";

const ORIGIN = "https://studio.example.test";
const token = "s".repeat(43);
const identity = {
  user_id: "11111111-1111-4111-8111-111111111111",
  email: "owner@example.test",
  workspace_id: "22222222-2222-4222-8222-222222222222",
  role: "owner",
};
const pool = { async query() { return { rows: [], rowCount: 0 }; } };
const request = {
  origin: ORIGIN,
  secFetchSite: "same-origin",
  address: "203.0.113.10",
};

function controller(overrides = {}) {
  const calls = { login: [], authenticate: [], revoke: [], limiter: [] };
  const auth = createSessionAuthController({
    pool,
    allowedOrigins: [ORIGIN],
    secureCookies: true,
    limiter: {
      check(input) {
        calls.limiter.push(input);
        return { allowed: true, retryAfterSeconds: 0 };
      },
    },
    login: async (...args) => { calls.login.push(args); return null; },
    authenticate: async (...args) => { calls.authenticate.push(args); return identity; },
    revoke: async (...args) => { calls.revoke.push(args); return true; },
    ...overrides,
  });
  return { auth, calls };
}

test("login rejects bad Origin and cross-site metadata before limiter or password work", async () => {
  const { auth, calls } = controller();
  const badOrigin = await auth.handleLogin({
    ...request,
    origin: "https://evil.example",
    body: { email: "owner@example.test", password: "long-password-123" },
  });
  assert.equal(badOrigin.status, 403);
  const crossSite = await auth.handleLogin({
    ...request,
    secFetchSite: "cross-site",
    body: { email: "owner@example.test", password: "long-password-123" },
  });
  assert.equal(crossSite.status, 403);
  assert.equal(calls.limiter.length, 0);
  assert.equal(calls.login.length, 0);
});

test("successful login sets an HttpOnly Secure SameSite Strict cookie without returning token", async () => {
  const { auth, calls } = controller({
    login: async (...args) => {
      calls.login.push(args);
      return {
        requiresWorkspaceSelection: false,
        user: { id: identity.user_id, email: identity.email },
        workspace: { workspace_id: identity.workspace_id, workspace_name: "Studio", role: "owner" },
        session: { token, expiresAt: "2030-01-01T00:00:00.000Z" },
      };
    },
  });
  const result = await auth.handleLogin({
    ...request,
    body: { email: "Owner@example.test", password: "a-long-password-value" },
  });
  assert.equal(result.status, 200);
  assert.match(result.headers["set-cookie"], new RegExp("^" + SESSION_COOKIE_NAME + "=" + token));
  assert.match(result.headers["set-cookie"], /HttpOnly/);
  assert.match(result.headers["set-cookie"], /Secure/);
  assert.match(result.headers["set-cookie"], /SameSite=Strict/);
  assert.doesNotMatch(JSON.stringify(result.body), new RegExp(token));
  assert.equal(calls.limiter.length, 1);
  assert.equal(calls.login[0][1].email, "Owner@example.test");
});

test("login throttles before invoking password verification", async () => {
  const calls = { login: 0 };
  const { auth } = controller({
    limiter: { check: () => ({ allowed: false, reason: "throttled", retryAfterSeconds: 42 }) },
    login: async () => { calls.login += 1; return null; },
  });
  const result = await auth.handleLogin({
    ...request,
    body: { email: "owner@example.test", password: "a-long-password-value" },
  });
  assert.equal(result.status, 429);
  assert.equal(result.headers["retry-after"], "42");
  assert.equal(calls.login, 0);
});

test("unknown credentials return a generic response and never expose submitted secrets", async () => {
  const { auth } = controller({ login: async () => null });
  const result = await auth.handleLogin({
    ...request,
    body: { email: "unknown@example.test", password: "secret-value-not-to-leak" },
  });
  assert.equal(result.status, 401);
  assert.equal(result.body.error, "Email or password is incorrect.");
  assert.doesNotMatch(JSON.stringify(result), /secret-value-not-to-leak|unknown@example.test/);
});

test("multi-workspace login returns verified choices without issuing a session", async () => {
  const { auth } = controller({
    login: async () => ({
      requiresWorkspaceSelection: true,
      user: { id: identity.user_id, email: identity.email },
      workspaces: [{ workspace_id: identity.workspace_id, workspace_name: "Studio", role: "owner" }],
    }),
  });
  const result = await auth.handleLogin({
    ...request,
    body: { email: "owner@example.test", password: "a-long-password-value" },
  });
  assert.equal(result.status, 200);
  assert.equal(result.body.requiresWorkspaceSelection, true);
  assert.equal(result.body.workspaces.length, 1);
  assert.equal(result.headers["set-cookie"], undefined);
});

test("session endpoint resolves the cookie to a minimal database-backed identity", async () => {
  const { auth, calls } = controller();
  const result = await auth.handleSession({
    cookieHeader: SESSION_COOKIE_NAME + "=" + token,
  });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, {
    authenticated: true,
    user: { id: identity.user_id, email: identity.email },
    workspace: { id: identity.workspace_id, role: "owner" },
  });
  assert.equal(calls.authenticate[0][1], token);
});

test("missing or invalid session cookie returns unauthenticated without database lookup", async () => {
  const { auth, calls } = controller();
  const missing = await auth.handleSession({ cookieHeader: "" });
  const malformed = await auth.handleSession({ cookieHeader: SESSION_COOKIE_NAME + "=short" });
  assert.equal(missing.status, 401);
  assert.equal(malformed.status, 401);
  assert.equal(calls.authenticate.length, 0);
});

test("logout validates Origin before revocation and clears the session cookie", async () => {
  const { auth, calls } = controller();
  const blocked = await auth.handleLogout({
    cookieHeader: SESSION_COOKIE_NAME + "=" + token,
    origin: "https://evil.example",
  });
  assert.equal(blocked.status, 403);
  assert.equal(calls.revoke.length, 0);

  const result = await auth.handleLogout({
    ...request,
    cookieHeader: SESSION_COOKIE_NAME + "=" + token,
  });
  assert.equal(result.status, 200);
  assert.match(result.headers["set-cookie"], /Max-Age=0/);
  assert.match(result.headers["set-cookie"], /HttpOnly/);
  assert.equal(calls.revoke[0][1], token);
});

test("database errors fail closed without exposing internal messages", async () => {
  const { auth } = controller({
    login: async () => { throw new Error("database password or SQL detail"); },
    authenticate: async () => { throw new Error("private database detail"); },
    revoke: async () => { throw new Error("private revoke detail"); },
  });
  const login = await auth.handleLogin({
    ...request,
    body: { email: "owner@example.test", password: "a-long-password-value" },
  });
  const session = await auth.handleSession({ cookieHeader: SESSION_COOKIE_NAME + "=" + token });
  const logout = await auth.handleLogout({
    ...request,
    cookieHeader: SESSION_COOKIE_NAME + "=" + token,
  });
  for (const result of [login, session, logout]) {
    assert.equal(result.status, 503);
    assert.doesNotMatch(JSON.stringify(result), /database password|SQL detail|private database|private revoke/);
  }
});

test("controller rejects missing storage and invalid allowed-origin configuration", () => {
  assert.throws(() => createSessionAuthController(), /PostgreSQL query pool/);
  assert.throws(() => createSessionAuthController({ pool, allowedOrigins: ["not-an-origin"] }), /allowedOrigins/);
});
