import { authorizeWorkspaceRequest } from "./workspace-request-guard.js";
import { createWorkspaceRequestRuntime } from "./workspace-request-runtime.js";
import {
  runWithRequestContext,
  setRequestDb,
} from "./request-state-context.js";

function readHeader(headers, name) {
  if (!headers || typeof headers !== "object") return undefined;
  if (typeof headers.get === "function") {
    return headers.get(name) ?? headers.get(name.toLowerCase()) ?? undefined;
  }
  const direct = headers[name.toLowerCase()] ?? headers[name];
  return Array.isArray(direct) ? undefined : direct;
}

function requestPathname(request) {
  if (typeof request.pathname === "string") return request.pathname;
  if (typeof request.url !== "string") return "";
  try {
    return new URL(request.url, "http://localhost").pathname;
  } catch {
    return "";
  }
}

/**
 * Adapt a Node-style HTTP request to the existing session guard and
 * workspace request runtime. The caller still owns the HTTP response:
 * inspect result.authorization before sending result.value.
 *
 * server.js composes this adapter through createWorkspaceAuthServerBoundary
 * when WORKSPACE_AUTH_ENABLED=true; the boundary owns route dispatch while
 * this adapter keeps request authorization and workspace loading isolated.
 */
export function createWorkspaceApiRuntime({
  pool,
  allowedOrigins = [],
  loadWorkspaceDB,
}) {
  if (!pool || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL query pool is required");
  }
  if (!Array.isArray(allowedOrigins) || allowedOrigins.some(value => typeof value !== "string")) {
    throw new TypeError("allowedOrigins must be an array of origin strings");
  }
  if (typeof loadWorkspaceDB !== "function") {
    throw new TypeError("loadWorkspaceDB must be a function");
  }

  return createWorkspaceRequestRuntime({
    authorize(request) {
      const headers = request.headers;
      return authorizeWorkspaceRequest({
        pool,
        method: request.method,
        pathname: requestPathname(request),
        cookieHeader: readHeader(headers, "cookie"),
        originHeader: readHeader(headers, "origin"),
        secFetchSite: readHeader(headers, "sec-fetch-site"),
        allowedOrigins,
      });
    },
    loadWorkspaceDB,
    runWithRequestContext,
    setRequestDb,
  });
}
