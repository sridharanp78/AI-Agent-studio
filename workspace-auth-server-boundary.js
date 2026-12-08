import { createSessionAuthController } from "./session-auth-controller.js";
import { createSessionAuthHttpRouter } from "./session-auth-http-router.js";
import { createWorkspaceApiRuntime } from "./workspace-api-runtime.js";

/**
 * Compose the session endpoints and workspace API guard for the HTTP server.
 * The caller must enforce deployment-wide Basic Auth before calling dispatch.
 */
export function createWorkspaceAuthServerBoundary({
  enabled = false,
  pool,
  allowedOrigins = [],
  loadWorkspaceDB,
  secureCookies = true,
  bootstrapToken = "",
} = {}) {
  if (!enabled) return null;
  if (!pool || typeof pool.query !== "function") {
    throw new TypeError("WORKSPACE_AUTH_ENABLED requires PostgreSQL");
  }

  const sessionRouter = createSessionAuthHttpRouter({
    controller: createSessionAuthController({
      pool,
      allowedOrigins,
      secureCookies,
      bootstrapToken,
    }),
  });
  const workspaceRuntime = createWorkspaceApiRuntime({
    pool,
    allowedOrigins,
    loadWorkspaceDB,
  });

  return Object.freeze({
    async dispatch({ request, response, handler, sendJson } = {}) {
      if (!request || !response || typeof handler !== "function" || typeof sendJson !== "function") {
        throw new TypeError("request, response, handler, and sendJson are required");
      }

      // Session endpoints are dispatched only after the server's outer Basic Auth gate.
      if (await sessionRouter(request, response)) {
        return { handled: true, kind: "session" };
      }

      const result = await workspaceRuntime({ request, handler });
      if (!result.authorization?.ok) {
        sendJson(
          response,
          result.authorization?.status || 503,
          { error: result.authorization?.error || "Workspace authorization failed." },
        );
        return { handled: true, authorized: false };
      }
      return { handled: true, authorized: true, value: result.value };
    },
  });
}
