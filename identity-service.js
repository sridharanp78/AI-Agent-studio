import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);
const SCRYPT_N = 32768;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;
const DEFAULT_SESSION_TTL_SECONDS = 8 * 60 * 60;
const MAX_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function codedError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function normalizeEmail(email) {
  if (typeof email !== "string") throw codedError("A valid email address is required", "INVALID_EMAIL");
  const value = email.trim().toLowerCase();
  if (value.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    throw codedError("A valid email address is required", "INVALID_EMAIL");
  }
  return value;
}

function validatePassword(password) {
  if (typeof password !== "string" || password.length < 12 || password.length > 1024) {
    throw codedError("Password must be between 12 and 1024 characters", "INVALID_PASSWORD");
  }
}

function validateUuid(value, code = "INVALID_ID") {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) {
    throw codedError("A valid identifier is required", code);
  }
}

function hashToken(token) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function validateSessionToken(token) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw codedError("Invalid session token", "INVALID_SESSION_TOKEN");
  }
}

export async function hashPassword(password) {
  validatePassword(password);
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, SCRYPT_KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });
  return [
    "scrypt",
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString("base64url"),
    Buffer.from(derived).toString("base64url"),
  ].join("$");
}

export async function verifyPassword(password, encodedHash) {
  if (typeof password !== "string" || password.length > 1024 || typeof encodedHash !== "string") return false;
  const parts = encodedHash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [algorithm, nText, rText, pText, saltText, hashText] = parts;
  if (Number(nText) !== SCRYPT_N || Number(rText) !== SCRYPT_R || Number(pText) !== SCRYPT_P) return false;
  let salt;
  let expected;
  try {
    salt = Buffer.from(saltText, "base64url");
    expected = Buffer.from(hashText, "base64url");
  } catch {
    return false;
  }
  if (salt.length !== 16 || expected.length !== SCRYPT_KEY_LENGTH) return false;
  try {
    const actual = Buffer.from(await scrypt(password, salt, SCRYPT_KEY_LENGTH, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
      maxmem: SCRYPT_MAXMEM,
    }));
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/**
 * Creates an owner account and its initial workspace atomically.
 * Email is normalized before insert; passwords are stored only as scrypt hashes.
 */
export async function createOwnerAccount(pool, { email, password, workspaceName }) {
  if (!pool || typeof pool.connect !== "function") throw new TypeError("A PostgreSQL pool is required");
  const normalizedEmail = normalizeEmail(email);
  validatePassword(password);
  if (typeof workspaceName !== "string" || !workspaceName.trim() || workspaceName.trim().length > 120) {
    throw codedError("Workspace name must be between 1 and 120 characters", "INVALID_WORKSPACE_NAME");
  }
  const passwordHash = await hashPassword(password);
  const client = await pool.connect();
  let transactionStarted = false;
  try {
    await client.query("BEGIN");
    transactionStarted = true;
    const user = await client.query(
      "INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email",
      [normalizedEmail, passwordHash],
    );
    const workspace = await client.query(
      "INSERT INTO workspaces (name) VALUES ($1) RETURNING id, name",
      [workspaceName.trim()],
    );
    await client.query(
      "INSERT INTO workspace_memberships (workspace_id, user_id, role, status) VALUES ($1, $2, 'owner', 'active')",
      [workspace.rows[0].id, user.rows[0].id],
    );
    await client.query(
      "INSERT INTO workspace_state (workspace_id, payload) VALUES ($1, '{}'::jsonb)",
      [workspace.rows[0].id],
    );
    await client.query("COMMIT");
    transactionStarted = false;
    return {
      userId: user.rows[0].id,
      email: user.rows[0].email,
      workspaceId: workspace.rows[0].id,
      workspaceName: workspace.rows[0].name,
    };
  } catch (error) {
    if (transactionStarted) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * One-time owner claim for the reserved legacy workspace. The caller must
 * separately authenticate the operator (for example with the existing
 * deployment Basic Auth gate) before invoking this function.
 */
export const LEGACY_WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";

export async function claimLegacyWorkspace(pool, {
  email,
  password,
  workspaceId = LEGACY_WORKSPACE_ID,
}) {
  if (!pool || typeof pool.connect !== "function") throw new TypeError("A PostgreSQL pool is required");
  const normalizedEmail = normalizeEmail(email);
  validatePassword(password);
  validateUuid(workspaceId, "INVALID_WORKSPACE_ID");
  const passwordHash = await hashPassword(password);
  const client = await pool.connect();
  let transactionStarted = false;
  try {
    await client.query("BEGIN");
    transactionStarted = true;
    const workspace = await client.query(
      "SELECT id, name FROM workspaces WHERE id = $1 AND status = 'active' FOR UPDATE",
      [workspaceId],
    );
    if (!workspace.rowCount) throw codedError("Legacy workspace not found or inactive", "LEGACY_WORKSPACE_NOT_FOUND");

    const existingMembership = await client.query(
      "SELECT id FROM workspace_memberships WHERE workspace_id = $1 LIMIT 1",
      [workspaceId],
    );
    if (existingMembership.rowCount) {
      throw codedError("Legacy workspace has already been claimed", "LEGACY_WORKSPACE_ALREADY_CLAIMED");
    }

    const user = await client.query(
      "INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email",
      [normalizedEmail, passwordHash],
    );
    await client.query(
      "INSERT INTO workspace_memberships (workspace_id, user_id, role, status) VALUES ($1, $2, 'owner', 'active')",
      [workspaceId, user.rows[0].id],
    );
    await client.query(
      "INSERT INTO workspace_state (workspace_id, payload) VALUES ($1, '{}'::jsonb) ON CONFLICT (workspace_id) DO NOTHING",
      [workspaceId],
    );
    await client.query(
      "INSERT INTO audit_events (workspace_id, actor_user_id, action, resource_type, resource_id) VALUES ($1, $2, 'workspace.legacy_claimed', 'workspace', $3)",
      [workspaceId, user.rows[0].id, workspaceId],
    );
    await client.query("COMMIT");
    transactionStarted = false;
    return {
      userId: user.rows[0].id,
      email: user.rows[0].email,
      workspaceId,
      workspaceName: workspace.rows[0].name,
    };
  } catch (error) {
    if (transactionStarted) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Issues an opaque bearer token. Only its SHA-256 hash is persisted.
 * workspaceId must be selected from a verified membership, not request input.
 */
export async function createSession(pool, { userId, workspaceId, ttlSeconds = DEFAULT_SESSION_TTL_SECONDS }) {
  validateUuid(userId, "INVALID_USER_ID");
  validateUuid(workspaceId, "INVALID_WORKSPACE_ID");
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 60 || ttlSeconds > MAX_SESSION_TTL_SECONDS) {
    throw codedError("Session lifetime must be between 60 seconds and 30 days", "INVALID_SESSION_TTL");
  }
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashToken(token);
  const result = await pool.query(
    `INSERT INTO sessions (token_hash, user_id, active_workspace_id, expires_at)
     SELECT $1, membership.user_id, membership.workspace_id,
            now() + ($4::int * interval '1 second')
     FROM workspace_memberships AS membership
     JOIN users ON users.id = membership.user_id
     JOIN workspaces ON workspaces.id = membership.workspace_id
     WHERE membership.user_id = $2
       AND membership.workspace_id = $3
       AND membership.status = 'active'
       AND users.status = 'active'
       AND workspaces.status = 'active'
     RETURNING id, expires_at`,
    [tokenHash, userId, workspaceId, ttlSeconds],
  );
  if (!result.rowCount) throw codedError("Active workspace membership required", "WORKSPACE_MEMBERSHIP_REQUIRED");
  return { token, sessionId: result.rows[0].id, expiresAt: result.rows[0].expires_at };
}

/**
 * Authenticates credentials and issues a session only for an active membership.
 * When a user belongs to multiple workspaces, returns the permitted workspace
 * choices after password verification instead of trusting an arbitrary ID.
 */
export async function loginWithPassword(pool, { email, password, workspaceId }) {
  if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL query client is required");
  if (typeof password !== "string" || password.length > 1024) return null;

  let normalizedEmail;
  try {
    normalizedEmail = normalizeEmail(email);
  } catch {
    await scrypt(password, Buffer.alloc(16, 0x5a), SCRYPT_KEY_LENGTH, {
      N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM,
    });
    return null;
  }

  const userResult = await pool.query(
    "SELECT id, email, password_hash FROM users WHERE lower(email) = $1 AND status = 'active' LIMIT 1",
    [normalizedEmail],
  );
  const user = userResult.rows[0];
  if (!user) {
    await scrypt(password, Buffer.alloc(16, 0x5a), SCRYPT_KEY_LENGTH, {
      N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM,
    });
    return null;
  }
  if (!await verifyPassword(password, user.password_hash)) return null;

  const memberships = await pool.query(
    `SELECT workspaces.id AS workspace_id, workspaces.name AS workspace_name,
            workspace_memberships.role
     FROM workspace_memberships
     JOIN workspaces ON workspaces.id = workspace_memberships.workspace_id
     WHERE workspace_memberships.user_id = $1
       AND workspace_memberships.status = 'active'
       AND workspaces.status = 'active'
     ORDER BY workspaces.created_at ASC, workspaces.id ASC`,
    [user.id],
  );

  if (workspaceId !== undefined) {
    try { validateUuid(workspaceId, "INVALID_WORKSPACE_ID"); } catch { return null; }
    const selected = memberships.rows.find(item => item.workspace_id === workspaceId);
    if (!selected) return null;
    const session = await createSession(pool, { userId: user.id, workspaceId: selected.workspace_id });
    return {
      requiresWorkspaceSelection: false,
      user: { id: user.id, email: user.email },
      workspace: selected,
      session,
    };
  }

  if (!memberships.rowCount) return null;
  if (memberships.rowCount > 1) {
    return {
      requiresWorkspaceSelection: true,
      user: { id: user.id, email: user.email },
      workspaces: memberships.rows,
    };
  }

  const selected = memberships.rows[0];
  const session = await createSession(pool, { userId: user.id, workspaceId: selected.workspace_id });
  return {
    requiresWorkspaceSelection: false,
    user: { id: user.id, email: user.email },
    workspace: selected,
    session,
  };
}

/** Resolves a token to a server-side identity context, or null when invalid/revoked/expired. */
export async function authenticateSession(pool, token) {
  validateSessionToken(token);
  const result = await pool.query(
    `SELECT sessions.id AS session_id, users.id AS user_id, users.email,
            workspaces.id AS workspace_id, workspace_memberships.role
     FROM sessions
     JOIN users ON users.id = sessions.user_id
     JOIN workspaces ON workspaces.id = sessions.active_workspace_id
     JOIN workspace_memberships
       ON workspace_memberships.user_id = sessions.user_id
      AND workspace_memberships.workspace_id = sessions.active_workspace_id
     WHERE sessions.token_hash = $1
       AND sessions.revoked_at IS NULL
       AND sessions.expires_at > now()
       AND users.status = 'active'
       AND workspaces.status = 'active'
       AND workspace_memberships.status = 'active'`,
    [hashToken(token)],
  );
  return result.rows[0] || null;
}

/** Revokes a token without storing or logging the raw bearer token. */
export async function revokeSession(pool, token) {
  validateSessionToken(token);
  const result = await pool.query(
    "UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL RETURNING id",
    [hashToken(token)],
  );
  return result.rowCount > 0;
}
