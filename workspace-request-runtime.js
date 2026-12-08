/**
 * Small orchestration boundary for authenticated workspace API requests.
 *
 * This helper is intentionally not wired into server.js yet. It ensures the
 * workspace snapshot is loaded only after the request guard returns a verified
 * identity, and that loading happens inside the AsyncLocalStorage request scope.
 */
export function createWorkspaceRequestRuntime({
  authorize,
  loadWorkspaceDB,
  runWithRequestContext,
  setRequestDb,
}) {
  for (const [name, value] of Object.entries({
    authorize,
    loadWorkspaceDB,
    runWithRequestContext,
    setRequestDb,
  })) {
    if (typeof value !== "function") {
      throw new TypeError(name + " must be a function");
    }
  }

  return async function runWorkspaceRequest({ request, handler } = {}) {
    if (!request || typeof request !== "object") {
      throw new TypeError("request is required");
    }
    if (typeof handler !== "function") {
      throw new TypeError("handler must be a function");
    }

    const authorization = await authorize(request);
    if (!authorization || authorization.ok !== true) {
      return { authorization: authorization || { ok: false, status: 503 }, value: undefined };
    }

    if (authorization.public) {
      return {
        authorization,
        value: await handler({ identity: null, db: null, public: true }),
      };
    }

    const identity = authorization.identity;
    const workspaceId = identity?.workspace_id;
    if (typeof workspaceId !== "string" || !workspaceId) {
      return {
        authorization: { ok: false, status: 401, error: "Authenticated workspace identity is incomplete." },
        value: undefined,
      };
    }

    const value = await runWithRequestContext(
      { db: null, identity, workspaceId },
      async () => {
        // Never accept a workspace identifier from the incoming request.
        const workspaceDb = await loadWorkspaceDB(workspaceId);
        if (!workspaceDb || typeof workspaceDb !== "object" || Array.isArray(workspaceDb)) {
          throw new TypeError("Workspace loader must return a database state object");
        }
        setRequestDb(workspaceDb);
        return handler({ identity, db: workspaceDb, public: false });
      },
    );

    return { authorization, value };
  };
}
