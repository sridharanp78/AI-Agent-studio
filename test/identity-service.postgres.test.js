import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { readFile } from "node:fs/promises";
const { Client, Pool } = pg;
import {
  authenticateSession,
  claimLegacyWorkspace,
  createOwnerAccount,
  createSession,
  hashPassword,
  loginWithPassword,
  revokeSession,
  verifyPassword,
} from "../identity-service.js";

const connectionString = process.env.TEST_DATABASE_URL;

test("identity service hashes passwords and enforces workspace-bound sessions in PostgreSQL", {
  skip: !connectionString && "TEST_DATABASE_URL is not configured",
}, async () => {
  const schema = "identity_it_" + randomUUID().replaceAll("-", "");
  const admin = new Client({ connectionString });
  await admin.connect();
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.end();

  const pool = new Pool({ connectionString, options: `-c search_path=${schema}` });
  try {
    const identitySql = await readFile(
      new URL("../migrations/001_identity_foundation.sql", import.meta.url), "utf8",
    );
    const backfillSql = await readFile(
      new URL("../migrations/002_legacy_workspace_backfill.sql", import.meta.url), "utf8",
    );
    await pool.query(identitySql);
    await pool.query(backfillSql);

    const password = "Correct horse battery staple 2026!";
    const legacyOwner = await claimLegacyWorkspace(pool, {
      email: "legacy-owner@example.test",
      password,
    });
    assert.equal(legacyOwner.workspaceId, "00000000-0000-4000-8000-000000000001");
    assert.equal(legacyOwner.workspaceName, "Default workspace");
    await assert.rejects(
      claimLegacyWorkspace(pool, { email: "second-legacy-owner@example.test", password }),
      error => error.code === "LEGACY_WORKSPACE_ALREADY_CLAIMED",
    );
    const legacySession = await createSession(pool, {
      userId: legacyOwner.userId,
      workspaceId: legacyOwner.workspaceId,
    });
    assert.equal((await authenticateSession(pool, legacySession.token)).role, "owner");
    assert.equal(await revokeSession(pool, legacySession.token), true);

    const ownerA = await createOwnerAccount(pool, {
      email: "OwnerA@Example.test",
      password,
      workspaceName: "Workspace A",
    });
    assert.equal(ownerA.email, "ownera@example.test");

    const stored = await pool.query("SELECT email, password_hash FROM users WHERE id = $1", [ownerA.userId]);
    assert.equal(stored.rows[0].email, "ownera@example.test");
    assert.notEqual(stored.rows[0].password_hash, password);
    assert.equal(await verifyPassword(password, stored.rows[0].password_hash), true);
    assert.equal(await verifyPassword("wrong password", stored.rows[0].password_hash), false);
    assert.equal(await verifyPassword(password, "plaintext-password"), false);

    const sessionA = await createSession(pool, {
      userId: ownerA.userId,
      workspaceId: ownerA.workspaceId,
    });
    assert.match(sessionA.token, /^[A-Za-z0-9_-]{43}$/);
    const savedSession = await pool.query("SELECT token_hash FROM sessions WHERE id = $1", [sessionA.sessionId]);
    assert.notEqual(savedSession.rows[0].token_hash.trim(), sessionA.token);
    assert.match(savedSession.rows[0].token_hash.trim(), /^[a-f0-9]{64}$/);

    const contextA = await authenticateSession(pool, sessionA.token);
    assert.equal(contextA.user_id, ownerA.userId);
    assert.equal(contextA.workspace_id, ownerA.workspaceId);
    assert.equal(contextA.role, "owner");

    const ownerB = await createOwnerAccount(pool, {
      email: "ownerb@example.test",
      password,
      workspaceName: "Workspace B",
    });
    await assert.rejects(
      createSession(pool, { userId: ownerA.userId, workspaceId: ownerB.workspaceId }),
      error => error.code === "WORKSPACE_MEMBERSHIP_REQUIRED",
    );
    // Credential failures and workspace-selection failures all return the same
    // null result so the HTTP controller can emit one indistinguishable response.
    assert.equal(await loginWithPassword(pool, { email: ownerA.email, password: "incorrect password" }), null);
    assert.equal(await loginWithPassword(pool, { email: "missing@example.test", password }), null);
    assert.equal(await loginWithPassword(pool, { email: "not-an-email", password }), null);
    assert.equal(await loginWithPassword(pool, {
      email: ownerA.email,
      password,
      workspaceId: ownerB.workspaceId,
    }), null, "a valid workspace outside the user's memberships is rejected");

    await pool.query("UPDATE users SET status = 'disabled' WHERE id = $1", [ownerA.userId]);
    assert.equal(await loginWithPassword(pool, { email: ownerA.email, password }), null,
      "disabled accounts use the same failed-login result");
    assert.equal(await authenticateSession(pool, sessionA.token), null,
      "disabling an account invalidates its existing sessions");
    await pool.query("UPDATE users SET status = 'active' WHERE id = $1", [ownerA.userId]);
    assert.equal((await authenticateSession(pool, sessionA.token)).user_id, ownerA.userId,
      "reactivating an account permits still-valid sessions again");

    await pool.query(
      "INSERT INTO workspace_memberships (workspace_id, user_id, role, status) VALUES ($1, $2, 'member', 'active')",
      [ownerB.workspaceId, ownerA.userId],
    );
    const workspaceChoice = await loginWithPassword(pool, { email: ownerA.email, password });
    assert.equal(workspaceChoice.requiresWorkspaceSelection, true);
    assert.equal(workspaceChoice.workspaces.length, 2);
    const selectedWorkspace = await loginWithPassword(pool, {
      email: ownerA.email,
      password,
      workspaceId: ownerB.workspaceId,
    });
    assert.equal(selectedWorkspace.requiresWorkspaceSelection, false);
    assert.equal(selectedWorkspace.workspace.role, "member");
    assert.equal((await authenticateSession(pool, selectedWorkspace.session.token)).workspace_id, ownerB.workspaceId);
    assert.equal(await revokeSession(pool, selectedWorkspace.session.token), true);

    await assert.rejects(
      createOwnerAccount(pool, { email: "invalid", password, workspaceName: "Bad" }),
      error => error.code === "INVALID_EMAIL",
    );
    await assert.rejects(
      createOwnerAccount(pool, { email: "short@example.test", password: "short", workspaceName: "Bad" }),
      error => error.code === "INVALID_PASSWORD",
    );
    await assert.rejects(
      createSession(pool, { userId: ownerA.userId, workspaceId: ownerA.workspaceId, ttlSeconds: 10 }),
      error => error.code === "INVALID_SESSION_TTL",
    );

    assert.equal(await revokeSession(pool, sessionA.token), true);
    assert.equal(await authenticateSession(pool, sessionA.token), null);
    assert.equal(await revokeSession(pool, sessionA.token), false);

    const sessionB = await createSession(pool, {
      userId: ownerB.userId,
      workspaceId: ownerB.workspaceId,
    });
    await pool.query(
      "UPDATE sessions SET created_at = now() - interval '2 minutes', expires_at = now() - interval '1 minute' WHERE id = $1",
      [sessionB.sessionId],
    );
    assert.equal(await authenticateSession(pool, sessionB.token), null,
      "expired sessions cannot authenticate");
    assert.equal(await revokeSession(pool, sessionB.token), true,
      "expired sessions can still be explicitly revoked");
    const activeSessionB = await createSession(pool, {
      userId: ownerB.userId,
      workspaceId: ownerB.workspaceId,
    });
    await pool.query("UPDATE workspaces SET status = 'suspended' WHERE id = $1", [ownerB.workspaceId]);
    assert.equal(await authenticateSession(pool, activeSessionB.token), null);
    await assert.rejects(
      createSession(pool, { userId: ownerB.userId, workspaceId: ownerB.workspaceId }),
      error => error.code === "WORKSPACE_MEMBERSHIP_REQUIRED",
    );

    await assert.rejects(
      createOwnerAccount(pool, { email: "OWNERA@example.test", password, workspaceName: "Duplicate" }),
      error => error.code === "23505",
    );

    const totals = await pool.query(
      "SELECT (SELECT count(*)::int FROM users) AS users, (SELECT count(*)::int FROM workspaces) AS workspaces, (SELECT count(*)::int FROM workspace_memberships) AS memberships",
    );
    assert.deepEqual(totals.rows[0], { users: 3, workspaces: 3, memberships: 4 });
  } finally {
    await pool.end();
    const cleanup = new Client({ connectionString });
    await cleanup.connect();
    await cleanup.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await cleanup.end();
  }
});

test("password hashing rejects weak inputs before doing expensive work", async () => {
  await assert.rejects(hashPassword("short"), error => error.code === "INVALID_PASSWORD");
  await assert.rejects(hashPassword(""), error => error.code === "INVALID_PASSWORD");
});
