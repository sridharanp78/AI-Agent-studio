import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { createSessionAuthHttpRouter } from "../session-auth-http-router.js";

function makeRequest({ method = "GET", url, headers = {}, body = "", address = "203.0.113.8" }) {
  const request = Readable.from(body ? [Buffer.from(body)] : []);
  request.method = method;
  request.url = url;
  request.headers = headers;
  request.socket = { remoteAddress: address };
  return request;
}

function makeResponse() {
  return {
    status: null,
    headers: null,
    body: "",
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(body = "") { this.body = body; },
  };
}

function makeController() {
  const calls = [];
  return {
    calls,
    controller: {
      async handleLogin(input) {
        calls.push(["login", input]);
        return { status: 200, headers: { "set-cookie": "session=value; HttpOnly" }, body: { authenticated: true } };
      },
      async handleBootstrapStatus() {
        calls.push(["bootstrap-status", {}]);
        return { status: 200, headers: {}, body: { available: true } };
      },
      async handleBootstrap(input) {
        calls.push(["bootstrap", input]);
        return { status: 201, headers: { "set-cookie": "session=value; HttpOnly" }, body: { authenticated: true } };
      },
      async handleSession(input) {
        calls.push(["session", input]);
        return { status: 200, headers: {}, body: { authenticated: Boolean(input.cookieHeader) } };
      },
      async handleLogout(input) {
        calls.push(["logout", input]);
        return { status: 200, headers: { "set-cookie": "session=; Max-Age=0" }, body: { authenticated: false } };
      },
    },
  };
}

test("login dispatch passes parsed body, origin, fetch metadata, and socket peer address", async () => {
  const { controller, calls } = makeController();
  const dispatch = createSessionAuthHttpRouter({ controller });
  const req = makeRequest({
    method: "POST",
    url: "/api/auth/login?from=signin",
    headers: { origin: "https://studio.example.test", "sec-fetch-site": "same-origin", "content-length": "45" },
    body: JSON.stringify({ email: "owner@example.test", password: "correct-password" }),
  });
  const res = makeResponse();
  assert.equal(await dispatch(req, res), true);
  assert.equal(res.status, 200);
  assert.equal(res.headers["cache-control"], "no-store");
  assert.match(res.headers["set-cookie"], /HttpOnly/);
  assert.deepEqual(calls[0], ["login", {
    body: { email: "owner@example.test", password: "correct-password" },
    origin: "https://studio.example.test",
    secFetchSite: "same-origin",
    address: "203.0.113.8",
  }]);
});

test("bootstrap status dispatch returns only the availability boolean", async () => {
  const { controller, calls } = makeController();
  const dispatch = createSessionAuthHttpRouter({ controller });
  const res = makeResponse();
  assert.equal(await dispatch(makeRequest({ method: "GET", url: "/api/auth/bootstrap/status" }), res), true);
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.body), { available: true });
  assert.deepEqual(calls[0], ["bootstrap-status", {}]);
});

test("owner bootstrap dispatch passes the bounded body, origin, fetch metadata, and socket peer address", async () => {
  const { controller, calls } = makeController();
  const dispatch = createSessionAuthHttpRouter({ controller });
  const body = JSON.stringify({
    email: "owner@example.test",
    password: "a-long-password-value",
    bootstrapToken: "b".repeat(48),
  });
  const req = makeRequest({
    method: "POST",
    url: "/api/auth/bootstrap",
    headers: { origin: "https://studio.example.test", "sec-fetch-site": "same-origin" },
    body,
  });
  const res = makeResponse();
  assert.equal(await dispatch(req, res), true);
  assert.equal(res.status, 201);
  assert.match(res.headers["set-cookie"], /HttpOnly/);
  assert.deepEqual(calls[0], ["bootstrap", {
    body: JSON.parse(body),
    origin: "https://studio.example.test",
    secFetchSite: "same-origin",
    address: "203.0.113.8",
  }]);
});

test("session dispatch forwards only the cookie header", async () => {
  const { controller, calls } = makeController();
  const dispatch = createSessionAuthHttpRouter({ controller });
  const req = makeRequest({ method: "GET", url: "/api/auth/session", headers: { cookie: "ai_agent_studio_session=abc" } });
  const res = makeResponse();
  assert.equal(await dispatch(req, res), true);
  assert.deepEqual(calls[0], ["session", { cookieHeader: "ai_agent_studio_session=abc" }]);
  assert.deepEqual(JSON.parse(res.body), { authenticated: true });
});

test("logout dispatch forwards cookie, origin and fetch metadata", async () => {
  const { controller, calls } = makeController();
  const dispatch = createSessionAuthHttpRouter({ controller });
  const req = makeRequest({
    method: "POST",
    url: "/api/auth/logout",
    headers: { cookie: "ai_agent_studio_session=abc", origin: "https://studio.example.test", "sec-fetch-site": "same-origin" },
  });
  const res = makeResponse();
  assert.equal(await dispatch(req, res), true);
  assert.deepEqual(calls[0], ["logout", {
    cookieHeader: "ai_agent_studio_session=abc",
    origin: "https://studio.example.test",
    secFetchSite: "same-origin",
  }]);
  assert.match(res.headers["set-cookie"], /Max-Age=0/);
});

test("oversized and malformed login bodies fail before controller invocation", async () => {
  const { controller, calls } = makeController();
  const dispatch = createSessionAuthHttpRouter({ controller });
  const oversized = makeRequest({
    method: "POST",
    url: "/api/auth/login",
    headers: { "content-length": "17000" },
    body: "{}",
  });
  const oversizedResponse = makeResponse();
  assert.equal(await dispatch(oversized, oversizedResponse), true);
  assert.equal(oversizedResponse.status, 413);

  const malformed = makeRequest({ method: "POST", url: "/api/auth/login", body: "{bad json" });
  const malformedResponse = makeResponse();
  assert.equal(await dispatch(malformed, malformedResponse), true);
  assert.equal(malformedResponse.status, 400);
  assert.equal(calls.length, 0);
});

test("unknown route and wrong method are left to the parent server", async () => {
  const { controller, calls } = makeController();
  const dispatch = createSessionAuthHttpRouter({ controller });
  const unknown = makeResponse();
  assert.equal(await dispatch(makeRequest({ method: "GET", url: "/api/auth/other" }), unknown), false);
  const wrongMethod = makeResponse();
  assert.equal(await dispatch(makeRequest({ method: "DELETE", url: "/api/auth/logout" }), wrongMethod), false);
  assert.equal(calls.length, 0);
});

test("router requires all three controller handlers", () => {
  assert.throws(() => createSessionAuthHttpRouter(), /controller is required/);
  assert.throws(() => createSessionAuthHttpRouter({ controller: { handleLogin() {} } }), /controller is required/);
});

test("streamed login body size is capped even without Content-Length", async () => {
  const { controller, calls } = makeController();
  const dispatch = createSessionAuthHttpRouter({ controller });
  const req = makeRequest({
    method: "POST",
    url: "/api/auth/login",
    body: JSON.stringify({ email: "owner@example.test", password: "x".repeat(17 * 1024) }),
  });
  const res = makeResponse();
  assert.equal(await dispatch(req, res), true);
  assert.equal(res.status, 413);
  assert.equal(calls.length, 0);
});
