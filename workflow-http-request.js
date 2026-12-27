import https from "node:https";
import { lookup } from "node:dns/promises";
import net from "node:net";

const MAX_RESPONSE_BYTES = 1_000_000;
const MAX_REQUEST_BYTES = 256_000;
const TIMEOUT_MS = 10_000;
const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);
const BLOCKED_HEADERS = new Set(["host", "connection", "content-length", "transfer-encoding", "cookie", "set-cookie", "proxy-authorization", "proxy-connection", "upgrade"]);

function ipv4IsPublic(address) {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 0 || b === 168)) return false;
  if (a === 198 && (b === 18 || b === 19 || b === 51)) return false;
  if (a === 203 && b === 0) return false;
  return true;
}

function ipv6IsPublic(address) {
  const value = address.toLowerCase().split("%")[0];
  if (value.startsWith("::ffff:")) return false;
  if (value === "::" || value === "::1" || value.startsWith("fc") || value.startsWith("fd") || value.startsWith("fe8") || value.startsWith("fe9") || value.startsWith("fea") || value.startsWith("feb") || value.startsWith("ff")) return false;
  // Only globally-routable unicast space is accepted; documentation and transition ranges are excluded.
  if (!/^2[0-9a-f]{3}:/.test(value)) return false;
  if (value.startsWith("2001:0:") || value.startsWith("2001:db8:") || value.startsWith("2001:10:") || value.startsWith("2002:")) return false;
  return true;
}

export function isPublicHttpAddress(address) {
  const family = net.isIP(address);
  return family === 4 ? ipv4IsPublic(address) : family === 6 ? ipv6IsPublic(address) : false;
}

function parseParameters(parameters) {
  if (parameters && typeof parameters === "object" && !Array.isArray(parameters)) return parameters;
  try {
    const parsed = JSON.parse(String(parameters ?? "{}"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    throw new Error("HTTP Request parameters must be a valid JSON object.");
  }
}

function resolvePath(context, path) {
  if (typeof path !== "string" || !/^[\\w$]+(?:\\.(?:[\\w$]+)|\\[\\d+\\])*$/.test(path)) throw new Error("HTTP Request expressions must use a valid context path.");
  const segments = path.replace(/\\[(\\d+)\\]/g, ".$1").split(".");
  if (segments.some(segment => ["__proto__", "prototype", "constructor"].includes(segment))) throw new Error("HTTP Request expressions cannot access prototype properties.");
  let value = context;
  for (const segment of segments) {
    if (value === null || value === undefined || !Object.prototype.hasOwnProperty.call(Object(value), segment)) return undefined;
    value = value[segment];
  }
  return value;
}

export function resolveHttpRequestValue(value, context = {}, depth = 0) {
  if (depth > 10) throw new Error("HTTP Request parameters are nested too deeply.");
  if (typeof value === "string") {
    const exact = value.match(/^\\{\\{\\s*([\\w.$\\[\\]]+)\\s*\\}\\}$/);
    if (exact) return resolvePath(context, exact[1]) ?? null;
    return value.replace(/\\{\\{\\s*([\\w.$\\[\\]]+)\\s*\\}\\}/g, (_, path) => {
      const resolved = resolvePath(context, path);
      return resolved === undefined || resolved === null ? "" : typeof resolved === "object" ? JSON.stringify(resolved) : String(resolved);
    });
  }
  if (Array.isArray(value)) return value.map(item => resolveHttpRequestValue(item, context, depth + 1));
  if (value && typeof value === "object") {
    const result = {};
    for (const [key, child] of Object.entries(value)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) throw new Error("HTTP Request parameters contain a forbidden field.");
      result[key] = resolveHttpRequestValue(child, context, depth + 1);
    }
    return result;
  }
  return value;
}

function normalizeHeaders(value) {
  if (value == null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("HTTP Request headers must be a JSON object.");
  const headers = {};
  for (const [rawName, rawValue] of Object.entries(value).slice(0, 30)) {
    const name = String(rawName).trim().toLowerCase();
    if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(name) || BLOCKED_HEADERS.has(name)) throw new Error("HTTP Request contains a restricted header.");
    if (typeof rawValue !== "string" && typeof rawValue !== "number" && typeof rawValue !== "boolean") throw new Error("HTTP Request header values must be simple strings or numbers.");
    const text = String(rawValue);
    if (text.length > 4000 || /[\r
]/.test(text)) throw new Error("HTTP Request header value is invalid or too long.");
    headers[name] = text;
  }
  return headers;
}

async function resolvePublicHost(hostname) {
  const allowed = (process.env.HTTP_REQUEST_ALLOWED_HOSTS || "").split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
  if (!allowed.length) throw new Error("HTTP Request is disabled until HTTP_REQUEST_ALLOWED_HOSTS is configured with approved hostnames.");
  if (!allowed.includes(hostname.toLowerCase())) throw new Error("HTTP Request host is not in HTTP_REQUEST_ALLOWED_HOSTS.");
  if (net.isIP(hostname)) throw new Error("HTTP Request does not allow IP-literal destinations.");
  let records;
  try { records = await lookup(hostname, { all: true, verbatim: true }); }
  catch { throw new Error("HTTP Request host could not be resolved."); }
  if (!records.length || records.some(record => !isPublicHttpAddress(record.address))) throw new Error("HTTP Request host resolves to a non-public or unsupported IP address.");
  const selected = records.find(record => record.family === 4) || records[0];
  return selected;
}

function requestOnce(url, method, headers, body, address) {
  return new Promise((resolve, reject) => {
    const options = {
      protocol: "https:",
      hostname: url.hostname,
      port: 443,
      path: url.pathname + url.search,
      method,
      headers,
      servername: url.hostname,
      lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
      timeout: TIMEOUT_MS,
      maxHeaderSize: 16 * 1024,
    };
    const request = https.request(options, response => {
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
        if (response.statusCode >= 300 && response.statusCode < 400) {
          reject(new Error("HTTP Request redirects are not followed."));
          return;
        }
        const text = Buffer.concat(chunks).toString("utf8");
        let data = text;
        const contentType = String(response.headers["content-type"] || "");
        if (contentType.includes("json")) {
          try { data = JSON.parse(text); } catch { /* Preserve non-JSON response text. */ }
        }
        const safeHeaders = {};
        for (const name of ["content-type", "content-length", "cache-control", "etag", "last-modified"]) {
          if (response.headers[name] !== undefined) safeHeaders[name] = response.headers[name];
        }
        resolve({ statusCode: response.statusCode || 0, headers: safeHeaders, data });
      });
      response.on("error", reject);
    });
    request.on("timeout", () => request.destroy(new Error("HTTP Request timed out after 10 seconds.")));
    request.on("error", reject);
    if (body !== undefined) request.write(body);
    request.end();
  });
}

export async function executeWorkflowHttpRequestNode({ context = {}, inputItems = [], parameters, requestUrl, operation } = {}) {
  const options = parseParameters(parameters);
  const resolvedOptions = resolveHttpRequestValue(options, context);
  const rawUrl = String(resolveHttpRequestValue(requestUrl || options.url || "", context) || "").trim();
  if (!rawUrl || rawUrl.length > 2048) throw new Error("HTTP Request requires a URL up to 2,048 characters.");
  let url;
  try { url = new URL(rawUrl); } catch { throw new Error("HTTP Request URL is invalid."); }
  if (url.protocol !== "https:" || url.username || url.password || url.port && url.port !== "443" || url.hash) throw new Error("HTTP Request only supports HTTPS URLs on the default port without embedded credentials or fragments.");
  if (resolvedOptions.query !== undefined) {
    if (!resolvedOptions.query || typeof resolvedOptions.query !== "object" || Array.isArray(resolvedOptions.query)) throw new Error("HTTP Request query parameters must be a JSON object.");
    const entries = Object.entries(resolvedOptions.query);
    if (entries.length > 50) throw new Error("HTTP Request supports at most 50 query parameters.");
    for (const [key, value] of entries) {
      if (!key || key.length > 100 || value === null || typeof value === "object") throw new Error("HTTP Request query parameters must have simple non-null values.");
      url.searchParams.set(key, String(value).slice(0, 1000));
    }
  }
  const method = String(operation || options.method || "GET").toUpperCase();
  if (!METHODS.has(method)) throw new Error("HTTP Request method must be GET, POST, PUT, PATCH, DELETE, or HEAD.");
  const headers = normalizeHeaders(resolvedOptions.headers);
  let body;
  if (resolvedOptions.body !== undefined && !["GET", "HEAD"].includes(method)) {
    body = typeof resolvedOptions.body === "string" ? resolvedOptions.body : JSON.stringify(resolvedOptions.body);
    if (Buffer.byteLength(body, "utf8") > MAX_REQUEST_BYTES) throw new Error("HTTP Request body exceeds the 256 KB limit.");
    if (!Object.keys(headers).some(name => name === "content-type")) headers["content-type"] = "application/json";
  }
  const address = await resolvePublicHost(url.hostname);
  const result = await requestOnce(url, method, headers, body, address);
  const httpRequest = { method, url: url.origin + url.pathname, statusCode: result.statusCode, headers: result.headers, data: result.data };
  const nextContext = { ...context, httpRequest };
  return {
    ...nextContext,
    httpRequest,
    items: [{ json: result.data, statusCode: result.statusCode }],
    context: nextContext,
    detail: "HTTP " + method + " completed with status " + result.statusCode + ".",
  };
}
