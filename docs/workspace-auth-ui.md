# Individual workspace authentication UI

`workspace-auth-ui.js` loads before the main Studio application.

## Feature detection

- It requests `GET /api/auth/session` with same-origin credentials and no-store
  caching.
- A 404 means the opt-in server boundary is disabled; the overlay is removed
  and the existing Basic Auth-only application continues unchanged.
- A 401 displays the individual sign-in screen.
- A verified session removes the overlay and adds the signed-in account and
  sign-out action to the top bar.
- A 503 or network error keeps the app covered and offers a retry.

## Sign-in and workspace selection

The UI submits email/password to `POST /api/auth/login`. If the verified
account belongs to multiple active workspaces, the UI displays the returned
workspace choices and re-submits credentials with the selected membership.
The server creates the session only after verifying that selection.

## First owner setup

The sign-in screen queries `GET /api/auth/bootstrap/status` and shows the first-owner setup link only while the reserved workspace is unclaimed and the operator token is configured. The status response exposes only an availability boolean, not user or membership details.

The sign-in screen includes a first-owner setup form. It submits email,
password, and the one-time setup token to `POST /api/auth/bootstrap`. The
server requires `APP_OWNER_BOOTSTRAP_TOKEN`, exact Origin/Fetch Metadata,
Basic Auth, and the bounded login limiter. The form is not a public
registration flow. Remove or rotate the bootstrap token after the initial
owner is created.

## Browser data handling

- Passwords and bootstrap tokens remain in page memory only.
- No credential or session token is written to localStorage or sessionStorage.
- Session tokens are delivered only by the server's HttpOnly cookie.
- The app reloads after successful sign-in/bootstrap so the existing app
  initialization reads authenticated workspace data.
- Sign-out posts to the server to revoke the session before reloading.

## Release requirements

The UI is implemented and covered by a Playwright browser test. It is not a
reason to enable `WORKSPACE_AUTH_ENABLED` in production. Complete staging
rehearsal, owner bootstrap, migration, backup/restore, and full acceptance
before changing the production flag.
