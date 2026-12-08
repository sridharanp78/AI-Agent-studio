/**
 * Parse APP_ALLOWED_ORIGINS as a strict comma-separated list of serialized
 * origins. Paths, credentials, queries, fragments, wildcard hosts, and
 * non-HTTP(S) schemes are rejected rather than normalized.
 */
export function parseAllowedOrigins(value = "") {
  if (typeof value !== "string") {
    throw new TypeError("APP_ALLOWED_ORIGINS must be a comma-separated string");
  }
  if (value.trim() === "") return [];

  const entries = value.split(",");
  const origins = [];
  const seen = new Set();

  for (const raw of entries) {
    const candidate = raw.trim();
    if (!candidate) {
      throw new TypeError("APP_ALLOWED_ORIGINS contains an empty origin");
    }

    let parsed;
    try {
      parsed = new URL(candidate);
    } catch {
      throw new TypeError("APP_ALLOWED_ORIGINS contains an invalid origin");
    }

    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      parsed.origin !== candidate ||
      candidate.includes("*") ||
      parsed.hostname.includes("*") ||
      parsed.username ||
      parsed.password ||
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash
    ) {
      throw new TypeError("APP_ALLOWED_ORIGINS entries must be canonical HTTP(S) origins without paths or credentials");
    }

    if (seen.has(parsed.origin)) {
      throw new TypeError("APP_ALLOWED_ORIGINS contains a duplicate origin");
    }
    seen.add(parsed.origin);
    origins.push(parsed.origin);
  }

  return Object.freeze(origins);
}
