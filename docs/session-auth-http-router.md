# Session authentication HTTP router

`session-auth-http-router.js` maps the session controller methods to Node HTTP
requests:

- `GET /api/auth/bootstrap/status` — returns only whether first-owner setup is currently available
- `POST /api/auth/bootstrap` — one-time, operator-token-gated legacy owner claim
- `POST /api/auth/login`
- `GET /api/auth/session`
- `POST /api/auth/logout`

Authentication request bodies are capped at 16 KiB before JSON parsing.
Invalid JSON and oversized bodies return generic 400/413 responses without
invoking the controller. The adapter forwards the socket peer address (not an
untrusted forwarded header), raw Origin, Fetch Metadata, and cookie header.

The adapter owns dispatch and response serialization. It does not authenticate
deployment access or authorize workspace APIs. The parent server MUST enforce
the existing deployment-wide Basic Auth gate before calling it. The server
dispatches this router only when `WORKSPACE_AUTH_ENABLED=true`.

All responses are non-cacheable JSON. Controller-provided `Set-Cookie`
headers are passed through unchanged.

The workspace route policy classifies these exact method/path pairs as public
to the *workspace-session* guard: bootstrap (POST), login (POST), session
inspection (GET), and logout (POST). This classification is not public internet
access: deployment Basic Auth remains mandatory, and bootstrap additionally
requires a high-entropy `APP_OWNER_BOOTSTRAP_TOKEN`.
