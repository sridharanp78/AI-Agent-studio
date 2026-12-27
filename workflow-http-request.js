import https from "node:https";
import { lookup } from "node:dns/promises";
import net from "node:net";
import { transformWorkflowContext } from "./workflow-transform.js";

const MAX_REQUEST_BYTES = 256_000;
const MAX_RESPONSE_BYTES = 1_000_000;
const MAX_REQUESTS = 10;
const MAX_EXECUTION_MS = 60_000;
const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const ALLOWED_HEADERS = new Set(["accept", "content-type", "user-agent", "cache-control", "prefer", "if-match", "if-none-match", "if-modified-since", "if-unmodified-since", "range", "accept-language", "x-request-id", "x-correlation-id", "x-client-name", "x-client-version"]);
const BLOCKED_HEADERS = new Set(["accept-encoding",
  "authorization", "proxy-authorization", "cookie", "set-cookie", "host",
  "connection", "content-length", "transfer-encoding", "upgrade", "te",
  "trailer", "proxy-connection", "x-api-key",
]);

function parseOptions(raw) {
  if (raw === undefined || raw === null || raw === "") return {};
  if (typeof raw === "string") {
    if (raw.length > 300_000) throw new Error("HTTP Request parameters exceed 300 KB.");
    try { raw = JSON.parse(raw); } catch { throw new Error("HTTP Request parameters must be valid JSON."); }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || JSON.stringify(raw).length > 300_000) {
    throw new Error("HTTP Request parameters must be a JSON object no larger than 300 KB.");
  }
  return raw;
}

function isPublicIPv4(address) {
  const p = address.split(".").map(Number);
  if (p.length !== 4 || p.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return false;
  const [a, b, c] = p;
  return !(
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  );
}

function ipv6Value(address) {
  let value = String(address).toLowerCase().split("%")[0];
  if (value.includes(".")) {
    const lastColon = value.lastIndexOf(":");
    const ipv4 = value.slice(lastColon + 1);
    if (net.isIP(ipv4) !== 4) return null;
    const octets = ipv4.split(".").map(Number);
    value = value.slice(0, lastColon + 1) +
      (((octets[0] << 8) | octets[1]).toString(16)) + ":" +
      (((octets[2] << 8) | octets[3]).toString(16));
  }
  if (!value.includes(":")) return null;
  const halves = value.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null;
  const parts = [...left, ...Array(missing).fill("0"), ...right];
  if (parts.length !== 8 || parts.some(part => !/^[0-9a-f]{1,4}$/.test(part))) return null;
  return parts.reduce((result, part) => (result << 16n) | BigInt("0x" + part), 0n);
}

export function isPublicHttpRequestAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return isPublicIPv4(address);
  if (family !== 6) return false;
  const value = ipv6Value(address);
  if (value === null) return false;
  // Only globally-routable 2000::/3 addresses are eligible. Exclude documentation,
  // Teredo, and 6to4 transition ranges even though they fall inside that aggregate.
  if ((value >> 125n) !== 1n) return false;
  if ((value >> 105n) === 0x100080n) return false; // 2001:0000::/23 protocol assignments
  if ((value >> 96n) === 0x20010db8n) return false; // 2001:db8::/32
  if ((value >> 96n) === 0x20010000n) return false; // 2001:0000::/32 (Teredo)
  if ((value >> 96n) === 0x20010010n || (value >> 96n) === 0x20010020n) return false; // ORCHID ranges
  if ((value >> 80n) === 0x200100020000n) return false; // 2001:2::/48 benchmarking
  if ((value >> 108n) === 0x3fff0n) return false; // 3fff::/20 documentation
  if ((value >> 112n) === 0x2002n) return false; // 2002::/16 (6to4)
  return true;
}

function interpolate(value, context, depth = 0) {
  if (depth > 8) throw new Error("HTTP Request parameters are nested too deeply.");
  if (typeof value === "string") {
    if (!value.includes("{{")) return value;
    return transformWorkflowContext({ mapping: { value }, context }).value;
  }
  if (Array.isArray(value)) return value.map(item => interpolate(item, context, depth + 1));
  if (value && typeof value === "object") {
    const result = {};
    const entries = Object.entries(value);
    if (entries.length > 100) throw new Error("HTTP Request object parameters support at most 100 fields.");
    for (const [key, child] of entries) {
      if (FORBIDDEN_KEYS.has(key)) throw new Error("HTTP Request parameters contain a forbidden property name.");
      result[key] = interpolate(child, context, depth + 1);
    }
    return result;
  }
  return value;
}

function validateHeaders(raw, hasBody) {
  if (raw === undefined || raw === null) return {
    accept: "application/json",
    "accept-encoding": "identity",
    ...(hasBody ? { "content-type": "application/json" } : {}),
  };
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).length > 40) {
    throw new Error("HTTP Request headers must be a JSON object with at most 40 entries.");
  }
  const headers = { accept: "application/json", "accept-encoding": "identity" };
  if (hasBody) headers["content-type"] = "application/json";
  for (const [rawName, rawValue] of Object.entries(raw)) {
    const name = rawName.toLowerCase();
    if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(name) || !ALLOWED_HEADERS.has(name) || BLOCKED_HEADERS.has(name) || name.startsWith("proxy-")) {
      throw new Error("HTTP Request header is not permitted: " + rawName + ".");
    }
    const value = String(rawValue ?? "");
    if (value.length > 4_096 || /[\r\n]/.test(value)) throw new Error("HTTP Request header values must be single-line and no longer than 4 KB.");
    headers[name] = value;
  }
  return headers;
}

function resolveWithTimeout(lookupImpl, hostname, timeoutMs) {
  let timer;
  return Promise.race([
    lookupImpl(hostname, { all: true, verbatim: true }),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("HTTP Request DNS lookup timed out.")), timeoutMs);
      timer.unref?.();
    }),
  ]).finally(() => clearTimeout(timer));
}

function requestOverHttps({ url, method, headers, body, addresses, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const pinnedLookup = (_hostname, options, callback) => {
      if (options?.all) callback(null, addresses);
      else callback(null, addresses[0].address, addresses[0].family);
    };
    const request = https.request(url, {
      method,
      headers,
      lookup: pinnedLookup,
      servername: url.hostname,
      timeout: timeoutMs,
    }, response => {
      const chunks = [];
      let size = 0;
      response.on("data", chunk => {
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) {
          request.destroy(new Error("HTTP Request response exceeds the 1 MB limit."));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => {
        clearTimeout(deadline);
        resolve({
          statusCode: response.statusCode || 0,
          headers: response.headers,
          body: Buffer.concat(chunks),
        });
      });
      response.on("error", error => { clearTimeout(deadline); reject(error); });
      response.on("aborted", () => { clearTimeout(deadline); reject(new Error("HTTP Request response ended unexpectedly.")); });
    });
    const deadline = setTimeout(() => request.destroy(new Error("HTTP Request timed out.")), timeoutMs);
    deadline.unref?.();
    request.on("timeout", () => request.destroy(new Error("HTTP Request timed out.")));
    request.on("error", error => { clearTimeout(deadline); reject(error); });
    if (body) request.write(body);
    request.end();
  });
}

function safeResponseHeaders(headers = {}) {
  const result = {};
  for (const [name, value] of Object.entries(headers)) {
    if (["set-cookie", "www-authenticate", "proxy-authenticate"].includes(name.toLowerCase())) continue;
    if (Object.keys(result).length >= 30) break;
    result[name] = Array.isArray(value) ? value.slice(0, 5).map(String) : String(value ?? "").slice(0, 2_000);
  }
  return result;
}

export async function executeWorkflowHttpRequestNode({
  context = {},
  parameters,
  allowedHosts = [],
  lookupImpl = lookup,
  requestImpl = requestOverHttps,
} = {}) {
  const options = parseOptions(parameters);
  const hostAllowlist = new Set(allowedHosts.map(value => String(value).trim().toLowerCase()).filter(Boolean));
  if (!hostAllowlist.size) throw new Error("HTTP Request is disabled until HTTP_REQUEST_ALLOWED_HOSTS contains one or more approved hostnames.");
  const method = String(options.method || "GET").toUpperCase();
  if (!["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].includes(method)) {
    throw new Error("HTTP Request method must be GET, POST, PUT, PATCH, DELETE, or HEAD.");
  }
  const responseFormat = String(options.responseFormat || "auto").toLowerCase();
  if (!["auto", "json", "text"].includes(responseFormat)) throw new Error("HTTP Request responseFormat must be auto, json, or text.");
  const timeoutMs = Number(options.timeoutMs ?? 10_000);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > 10_000) {
    throw new Error("HTTP Request timeoutMs must be a whole number between 1,000 and 10,000.");
  }
  const sourceItems = Array.isArray(context.items) ? context.items
    : Array.isArray(context.payload?.items) ? context.payload.items
    : Array.isArray(context.payload?.data) ? context.payload.data
    : Array.isArray(context.payload) ? context.payload
    : [context];
  const maxRequests = Number(options.maxRequests ?? 10);
  if (!Number.isInteger(maxRequests) || maxRequests < 1 || maxRequests > MAX_REQUESTS) {
    throw new Error("HTTP Request maxRequests must be a whole number between 1 and 10.");
  }
  if (sourceItems.length > maxRequests) throw new Error("HTTP Request input exceeds maxRequests.");
  const results = [];
  const executionDeadline = Date.now() + MAX_EXECUTION_MS;
  for (const source of sourceItems) {
    const remainingMs = executionDeadline - Date.now();
    if (remainingMs < 1_000) throw new Error("HTTP Request exceeded its 60-second execution limit.");
    const dnsTimeoutMs = Math.min(timeoutMs, remainingMs);
    const itemContext = source && typeof source === "object" && !Array.isArray(source) ? source : { value: source };
    const urlValue = interpolate(options.url, itemContext);
    let url;
    try { url = new URL(String(urlValue || "")); } catch { throw new Error("HTTP Request URL is invalid."); }
    const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (url.protocol !== "https:" || url.port && url.port !== "443" || url.username || url.password || url.hash) {
      throw new Error("HTTP Request only permits HTTPS URLs on port 443 without embedded credentials or fragments.");
    }
    if (net.isIP(hostname) || !hostAllowlist.has(hostname)) {
      throw new Error("HTTP Request hostname is not in HTTP_REQUEST_ALLOWED_HOSTS.");
    }
    const resolvedAddresses = await resolveWithTimeout(lookupImpl, hostname, dnsTimeoutMs);
    if (!Array.isArray(resolvedAddresses) || !resolvedAddresses.length || resolvedAddresses.some(entry => !entry || !isPublicHttpRequestAddress(entry.address))) {
      throw new Error("HTTP Request host resolved to a private, reserved, or invalid IP address.");
    }
    const addresses = resolvedAddresses.map(entry => ({ address: entry.address, family: net.isIP(entry.address) }));
    const requestTimeoutMs = Math.min(timeoutMs, executionDeadline - Date.now());
    if (requestTimeoutMs < 1_000) throw new Error("HTTP Request exceeded its 60-second execution limit.");
    const bodyValue = options.body === undefined ? undefined : interpolate(options.body, itemContext);
    if ((method === "GET" || method === "HEAD") && bodyValue !== undefined && bodyValue !== null && bodyValue !== "") {
      throw new Error("HTTP Request GET and HEAD methods cannot include a body.");
    }
    const bodyText = bodyValue === undefined || bodyValue === null ? "" :
      typeof bodyValue === "string" ? bodyValue : JSON.stringify(bodyValue);
    const body = bodyText ? Buffer.from(bodyText, "utf8") : null;
    if (body && body.byteLength > MAX_REQUEST_BYTES) throw new Error("HTTP Request body exceeds the 256 KB limit.");
    const headers = validateHeaders(interpolate(options.headers || {}, itemContext), Boolean(body));
    const response = await requestImpl({ url, method, headers, body, addresses, timeoutMs: requestTimeoutMs });
    const responseBytes = Buffer.isBuffer(response.body) ? response.body : Buffer.from(String(response.body ?? ""), "utf8");
    if (responseBytes.byteLength > MAX_RESPONSE_BYTES) throw new Error("HTTP Request response exceeds the 1 MB limit.");
    const responseText = responseBytes.toString("utf8");
    const contentType = String(response.headers?.["content-type"] || "").toLowerCase();
    let responseBody = responseText;
    if (responseFormat === "json" || (responseFormat === "auto" && contentType.includes("json"))) {
      try { responseBody = responseText ? JSON.parse(responseText) : null; }
      catch { throw new Error("HTTP Request response could not be parsed as JSON."); }
    }
    results.push({
      ...itemContext,
      httpResponse: {
        statusCode: Number(response.statusCode) || 0,
        headers: safeResponseHeaders(response.headers),
        body: responseBody,
        redirected: false,
      },
    });
  }
  return {
    ...context,
    items: results,
    context: { ...context, items: results },
    httpRequest: { requestCount: results.length, completed: true },
    detail: "Completed " + results.length + " HTTPS request(s) to explicitly allowlisted hostnames.",
  };
}
