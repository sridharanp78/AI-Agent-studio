import test from "node:test";
import assert from "node:assert/strict";
import {
  assertSameOriginRequest,
  clearSessionCookie,
  parseCookieHeader,
  readSessionToken,
  resolveIdentityRequest,
  serializeSessionCookie,
  sessionCookieName,
} from "../identity-request-context.js";

const token = "A".repeat(43);

test("session cookies use host-only secure production attributes", () => {
  assert.equal(sessionCookieName({ production: true }), "__Host-ai_agent_studio_session");
  const cookie = serializeSessionCookie(token, { production: true });
  assert.match(cookie, /^__Host-ai_agent_studio_session=/);
  assert.match(cookie, /; Path=\//);
  assert.match(cookie, /; HttpOnly/);
  assert.match(cookie, /; SameSite=Lax/);
  assert.match(cookie, /; Secure/);
  assert.doesNotMatch(cookie, /Domain=/i);
  assert.match(clearSessionCookie({ production: true }), /Max-Age=0; Secure$/);
});

test("development cookie omits Secure only outside production", () => {
  const cookie = serializeSessionCookie(token, { production: false });
  assert.match(cookie, /^ai_agent_studio_session=/);
  assert.doesNotMatch(cookie, /; Secure/);
  assert.throws(() => serializeSessionCookie("bad", { production: true }), TypeError);
  assert.throws(() => serializeSessionCookie(token, { maxAge: -1 }), TypeError);
});

test("cookie parser rejects duplicate cookie names and malformed session tokens", () => {
  assert.equal(parseCookieHeader("a=1; b=2").get("a"), "1");
  assert.equal(parseCookieHeader("sid=one; sid=two").get("sid"), null);
  assert.equal(readSessionToken({ headers: { cookie: `ai_agent_studio_session=${token}` } }, { production: false }), token);
  assert.equal(readSessionToken({ headers: { cookie: "ai_agent_studio_session=short" } }, { production: false }), null);
  assert.equal(readSessionToken({ headers: { cookie: `ai_agent_studio_session=${token}; ai_agent_studio_session=${token}` } }, { production: false }), null);
});

test("unsafe requests require the exact configured origin and same-origin fetch metadata", () => {
  const expected = "https://studio.example.test";
  assert.equal(assertSameOriginRequest({ method: "POST", headers: { origin: expected, "sec-fetch-site": "same-origin" } }, expected), true);
  assert.equal(assertSameOriginRequest({ method: "GET", headers: {} }, expected), true);
  assert.throws(
    () => assertSameOriginRequest({ method: "POST", headers: {} }, expected),
    error => error.code === "CSRF_ORIGIN_REQUIRED",
  );
  assert.throws(
    () => assertSameOriginRequest({ method: "POST", headers: { origin: "https://attacker.test" } }, expected),
    error => error.code === "CSRF_ORIGIN_MISMATCH",
  );
  assert.throws(
    () => assertSameOriginRequest({ method: "POST", headers: { origin: expected, "sec-fetch-site": "cross-site" } }, expected),
    error => error.code === "CSRF_FETCH_SITE_MISMATCH",
  );
  assert.throws(
    () => assertSameOriginRequest({ method: "POST", headers: { origin: expected } }, "not a url"),
    error => error.code === "IDENTITY_ORIGIN_MISCONFIGURED",
  );
});

test("request identity is resolved from the database session, not request-supplied IDs", async () => {
  let calls = 0;
  const pool = {
    async query(sql, params) {
      calls++;
      assert.match(sql, /sessions\.token_hash = \$1/);
      assert.equal(params[0].length, 64);
      return {
        rowCount: 1,
        rows: [{ session_id: "session-1", user_id: "user-1", workspace_id: "workspace-1", role: "owner" }],
      };
    },
  };
  const req = { headers: { cookie: `ai_agent_studio_session=${token}`, "x-workspace-id": "forged-workspace" } };
  const identity = await resolveIdentityRequest(req, pool, { production: false });
  assert.equal(identity.workspace_id, "workspace-1");
  assert.equal(identity.role, "owner");
  assert.equal(calls, 1);

  const invalid = await resolveIdentityRequest({ headers: { cookie: "ai_agent_studio_session=invalid" } }, pool, { production: false });
  assert.equal(invalid, null);
  assert.equal(calls, 1);
});
