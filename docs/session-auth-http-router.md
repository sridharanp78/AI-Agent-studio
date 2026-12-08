# Session authentication HTTP router

`session-auth-http-router.js` maps the three session controller methods to
Node HTTP requests:

- `POST /api/auth/login`
- `GET /api/auth/session`
- `POST /api/auth/logout`

The login body is capped at 16 KiB before JSON parsing. Invalid JSON and
oversized bodies return generic 400/413 responses without invoking the
controller. The adapter forwards the socket peer address (not an untrusted
forwarded header), raw Origin, Fetch Metadata, and cookie header.

The adapter owns only dispatch and response serialization. It does not
authenticate deployment access, register routes, or authorize workspace APIs.
The parent server MUST enforce the existing deployment-wide Basic Auth gate
before calling it. This router is not yet wired into `server.js`; production
behavior is unchanged.

All responses are non-cacheable JSON. Controller-provided `Set-Cookie`
headers are passed through unchanged.
