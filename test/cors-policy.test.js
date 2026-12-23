import test from "node:test";
import assert from "node:assert/strict";
import { applyApiCors } from "../cors-policy.js";

function createResponse() {
  const headers = new Map();
  return {
    headers,
    statusCode: null,
    ended: false,
    setHeader(name, value) { headers.set(name.toLowerCase(), value); },
    getHeader(name) { return headers.get(name.toLowerCase()); },
    writeHead(status) { this.statusCode = status; },
    end() { this.ended = true; }
  };
}

const allowedOrigins = ["https://sridharanp78.github.io"];

test("allowed Pages origin receives credentialed CORS headers on API responses", () => {
  const response = createResponse();
  const handled = applyApiCors({
    url: "/api/agents",
    method: "GET",
    headers: { origin: allowedOrigins[0] }
  }, response, allowedOrigins);

  assert.equal(handled, false);
  assert.equal(response.headers.get("access-control-allow-origin"), allowedOrigins[0]);
  assert.equal(response.headers.get("access-control-allow-credentials"), "true");
  assert.equal(response.headers.get("vary"), "Origin");
});

test("allowed API preflight is answered before authentication", () => {
  const response = createResponse();
  const handled = applyApiCors({
    url: "/api/agents",
    method: "OPTIONS",
    headers: {
      origin: allowedOrigins[0],
      "access-control-request-method": "POST",
      "access-control-request-headers": "authorization,content-type"
    }
  }, response, allowedOrigins);

  assert.equal(handled, true);
  assert.equal(response.statusCode, 204);
  assert.equal(response.ended, true);
  assert.equal(response.headers.get("access-control-allow-methods"), "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  assert.equal(response.headers.get("access-control-allow-headers"), "Authorization, Content-Type");
  assert.equal(response.headers.get("access-control-max-age"), "600");
});

test("disallowed API preflight is rejected without reflecting its origin", () => {
  const response = createResponse();
  const handled = applyApiCors({
    url: "/api/agents",
    method: "OPTIONS",
    headers: { origin: "https://attacker.example" }
  }, response, allowedOrigins);

  assert.equal(handled, true);
  assert.equal(response.statusCode, 403);
  assert.equal(response.ended, true);
  assert.equal(response.headers.has("access-control-allow-origin"), false);
});

test("CORS policy does not affect same-origin or non-API requests", () => {
  const response = createResponse();
  const sameOrigin = applyApiCors({ url: "/api/health", method: "GET", headers: {} }, response, allowedOrigins);
  const staticFile = applyApiCors({ url: "/index.html", method: "OPTIONS", headers: { origin: allowedOrigins[0] } }, response, allowedOrigins);
  assert.equal(sameOrigin, false);
  assert.equal(staticFile, false);
  assert.equal(response.headers.size, 0);
});
