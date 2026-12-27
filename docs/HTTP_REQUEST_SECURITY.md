# HTTP Request node security contract

The workflow HTTP Request adapter is intentionally restricted. It is not a general-purpose proxy.

## Required backend configuration

Set the backend-only environment variable:

```text
HTTP_REQUEST_ALLOWED_HOSTS=api.example.com,service.example.net
```

Values are exact hostnames, compared case-insensitively. Wildcards, IP-literal URLs, non-HTTPS URLs, non-default ports, URL-embedded credentials, and fragments are rejected. An empty allowlist disables the node.

## Network protections

- Resolve every hostname before connecting and reject the request if any returned address is private, reserved, loopback, link-local, multicast, documentation-only, or a blocked IPv6 transition/special-purpose range.
- Pin the HTTPS socket's DNS lookup callback to the validated address set to reduce DNS-rebinding/TOCTOU risk.
- Preserve TLS certificate validation and the hostname as TLS SNI.
- Do not follow redirects. A 3xx response is returned to the workflow as a response; it is never fetched automatically.
- Only one request is made per item, sequentially.

## Limits

- Methods: GET, POST, PUT, PATCH, DELETE, HEAD.
- Request body: 256 KB.
- Response body: 1 MB.
- Timeout: 1–10 seconds.
- Maximum requests per node execution: 10 (default 10), with a 60-second total execution deadline.
- Request headers: at most 40; only approved metadata headers are accepted. Authorization, proxy, cookie, host, hop-by-hop, API-key, and arbitrary custom headers are blocked.
- Response headers: at most 30, with cookie and authentication challenge headers omitted.

## Credential handling

Do not place secrets in workflow node parameters. This first adapter intentionally has no credential injection feature. Add a dedicated credential-store integration before supporting authenticated third-party APIs.

## Validation strategy

Unit tests inject DNS answers and a request transport so SSRF checks, limits, per-item interpolation, response parsing, and redirect behavior can be verified without contacting external hosts. The production transport uses Node's HTTPS client with a pinned DNS lookup.
