const MAX_AUTH_BODY_BYTES = 16 * 1024;

function responseJson(res, result) {
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...result.headers,
  };
  res.writeHead(result.status, headers);
  res.end(JSON.stringify(result.body));
}

async function readAuthBody(req, maxBytes = MAX_AUTH_BODY_BYTES) {
  const declaredLength = Number(req.headers?.["content-length"]);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    req.resume?.();
    const error = new Error("Authentication request body is too large.");
    error.status = 413;
    throw error;
  }

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) {
      const error = new Error("Authentication request body is too large.");
      error.status = 413;
      throw error;
    }
    chunks.push(buffer);
  }
  if (!size) return {};
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Authentication request body must be valid JSON.");
    error.status = 400;
    throw error;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    const error = new Error("Authentication request body must be a JSON object.");
    error.status = 400;
    throw error;
  }
  return parsed;
}

/**
 * Small Node HTTP adapter for session endpoints. The caller MUST enforce its
 * outer deployment access gate before dispatching to this router.
 */
export function createSessionAuthHttpRouter({ controller } = {}) {
  if (!controller ||
      typeof controller.handleLogin !== "function" ||
      typeof controller.handleSession !== "function" ||
      typeof controller.handleLogout !== "function" ||
      typeof controller.handleBootstrapStatus !== "function" ||
      typeof controller.handleBootstrap !== "function") {
    throw new TypeError("A session authentication controller is required");
  }

  return async function dispatchSessionAuth(req, res) {
    const pathname = (() => {
      try { return new URL(req.url, "http://localhost").pathname; }
      catch { return ""; }
    })();

    if (req.method === "POST" && pathname === "/api/auth/login") {
      let body;
      try {
        body = await readAuthBody(req);
      } catch (error) {
        responseJson(res, {
          status: error.status === 413 ? 413 : 400,
          headers: {},
          body: { error: error.status === 413
            ? "Authentication request body is too large."
            : "Authentication request body must be valid JSON." },
        });
        return true;
      }
      const result = await controller.handleLogin({
        body,
        origin: req.headers?.origin,
        secFetchSite: req.headers?.["sec-fetch-site"],
        address: req.socket?.remoteAddress,
      });
      responseJson(res, result);
      return true;
    }

    if (req.method === "GET" && pathname === "/api/auth/bootstrap/status") {
      const result = await controller.handleBootstrapStatus();
      responseJson(res, result);
      return true;
    }

    if (req.method === "POST" && pathname === "/api/auth/bootstrap") {
      let body;
      try {
        body = await readAuthBody(req);
      } catch (error) {
        responseJson(res, {
          status: error.status === 413 ? 413 : 400,
          headers: {},
          body: { error: error.status === 413
            ? "Authentication request body is too large."
            : "Authentication request body must be valid JSON." },
        });
        return true;
      }
      const result = await controller.handleBootstrap({
        body,
        origin: req.headers?.origin,
        secFetchSite: req.headers?.["sec-fetch-site"],
        address: req.socket?.remoteAddress,
      });
      responseJson(res, result);
      return true;
    }

    if (req.method === "GET" && pathname === "/api/auth/session") {
      const result = await controller.handleSession({
        cookieHeader: req.headers?.cookie,
      });
      responseJson(res, result);
      return true;
    }

    if (req.method === "POST" && pathname === "/api/auth/logout") {
      const result = await controller.handleLogout({
        cookieHeader: req.headers?.cookie,
        origin: req.headers?.origin,
        secFetchSite: req.headers?.["sec-fetch-site"],
      });
      responseJson(res, result);
      return true;
    }

    return false;
  };
}
