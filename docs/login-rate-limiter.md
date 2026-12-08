# Login rate limiter core

`login-rate-limiter.js` provides a bounded process-local limiter intended to run before password hashing.

## Enforcement model

- Every well-formed attempt consumes both a network-address bucket and a normalized-account bucket, even if one dimension already blocks it. This prevents address rotation from bypassing account limits and account rotation from bypassing network limits.
- Account addresses are normalized to lowercase; both identifiers are SHA-256 hashed before retention.
- Expired buckets are swept periodically and when capacity is reached.
- Capacity for both buckets is reserved before either is created; the map never exceeds its configured hard capacity.
- When capacity is exhausted, requests fail closed rather than evicting active counters.
- Invalid identifiers fail closed.
- Blocked attempts still consume both active buckets.

## Integration requirements

This module is deliberately not wired into public HTTP routes in this change. Before login is exposed:

1. Call `check({ address: req.socket.remoteAddress, email })` after bounded JSON parsing and strict input validation, but before `loginWithPassword` or any scrypt work.
2. Do not trust arbitrary `X-Forwarded-For` values. If a trusted proxy is configured, parse its forwarding headers only under an explicit trusted-proxy policy.
3. Return a generic authentication failure for account/password/workspace errors. A rate-limit response may use 429 and the returned retry delay.
4. Validate exact Origin and Fetch Metadata before credential work; never log passwords, request bodies, or raw session tokens.
5. This in-memory implementation is per-process and resets on restart. Before running multiple app replicas, replace it with an atomic shared limiter or enforce equivalent rate limits at a trusted edge.
6. Keep deployment-wide Basic Auth enabled until session HTTP integration, cross-workspace isolation tests, abuse controls, and verified database restore tests pass.

The module does not authenticate users, create sessions, or make registration safe by itself.
