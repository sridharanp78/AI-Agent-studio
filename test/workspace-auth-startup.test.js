import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import pg from "pg";
import { IDENTITY_MIGRATION_VERSIONS } from "../identity-migration-runner.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("opt-in workspace authentication fails closed before listening when PostgreSQL is unavailable", async () => {
  const dataDir = await mkdtemp(path.join(tmpdir(), "ai-agent-studio-auth-startup-"));
  const env = {
    ...process.env,
    PORT: "0",
    HOST: "127.0.0.1",
    DATA_DIR: dataDir,
    APP_ACCESS_USER: "startup-test",
    APP_ACCESS_PASSWORD: "startup-test-password",
    WORKSPACE_AUTH_ENABLED: "true",
  };
  delete env.DATABASE_URL;

  const child = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let output = "";
  child.stdout.on("data", chunk => { output += chunk.toString(); });
  child.stderr.on("data", chunk => { output += chunk.toString(); });

  let timeout;
  try {
    const exit = await Promise.race([
      new Promise(resolve => child.once("exit", (code, signal) => resolve({ code, signal }))),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("Server did not fail closed within 5 seconds")), 5000); }),
    ]);
    assert.notEqual(exit.code, 0, "server must not start in legacy/global-state mode when workspace auth is explicitly enabled");
    assert.match(output, /WORKSPACE_AUTH_ENABLED requires PostgreSQL/);
  } finally {
    clearTimeout(timeout);
    if (child.exitCode === null) {
      child.kill("SIGKILL");
      await new Promise(resolve => child.once("exit", resolve));
    }
    await rm(dataDir, { recursive: true, force: true });
  }
});


const { Client } = pg;
const testDatabaseUrl = process.env.TEST_DATABASE_URL;

test("workspace auth refuses to start before legacy tables are touched when identity migrations are missing", {
  skip: !testDatabaseUrl && "TEST_DATABASE_URL is not configured",
}, async () => {
  const schema = "workspace_auth_unmigrated_" + randomUUID().replaceAll("-", "");
  const admin = new Client({ connectionString: testDatabaseUrl });
  await admin.connect();
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const databaseUrl = new URL(testDatabaseUrl);
  databaseUrl.searchParams.set("options", `-c search_path=${schema}`);
  const dataDir = await mkdtemp(path.join(tmpdir(), "ai-agent-studio-auth-unmigrated-"));
  const env = {
    ...process.env,
    PORT: "0",
    HOST: "127.0.0.1",
    DATA_DIR: dataDir,
    DATABASE_URL: databaseUrl.toString(),
    APP_ACCESS_USER: "startup-test",
    APP_ACCESS_PASSWORD: "startup-test-password",
    WORKSPACE_AUTH_ENABLED: "true",
  };
  const child = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", chunk => { output += chunk.toString(); });
  child.stderr.on("data", chunk => { output += chunk.toString(); });
  let timeout;
  try {
    const exit = await Promise.race([
      new Promise(resolve => child.once("exit", (code, signal) => resolve({ code, signal }))),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("Server did not reject the unmigrated schema within 10 seconds")), 10000); }),
    ]);
    assert.notEqual(exit.code, 0, "server must not start against an unmigrated PostgreSQL schema");
    assert.match(output, /requires identity migrations 001, 002, and 003 before startup/);
    const tables = await admin.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = $1",
      [schema],
    );
    assert.deepEqual(tables.rows, [], "schema readiness must run before legacy app_state or knowledge tables are created");
  } finally {
    clearTimeout(timeout);
    if (child.exitCode === null) {
      child.kill("SIGKILL");
      await new Promise(resolve => child.once("exit", resolve));
    }
    await rm(dataDir, { recursive: true, force: true });
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});


test("automatic identity migrations require explicit verified-backup confirmation and make no writes otherwise", {
  skip: !testDatabaseUrl && "TEST_DATABASE_URL is not configured",
}, async () => {
  const schema = "workspace_auth_unconfirmed_" + randomUUID().replaceAll("-", "");
  const admin = new Client({ connectionString: testDatabaseUrl });
  await admin.connect();
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const databaseUrl = new URL(testDatabaseUrl);
  databaseUrl.searchParams.set("options", `-c search_path=${schema}`);
  const dataDir = await mkdtemp(path.join(tmpdir(), "ai-agent-studio-auth-unconfirmed-"));
  const env = {
    ...process.env,
    PORT: "0",
    HOST: "127.0.0.1",
    DATA_DIR: dataDir,
    DATABASE_URL: databaseUrl.toString(),
    APP_ACCESS_USER: "startup-test",
    APP_ACCESS_PASSWORD: "startup-test-password",
    APP_AUTO_MIGRATE_IDENTITY: "true",
  };
  delete env.APP_IDENTITY_MIGRATION_BACKUP_VERIFIED;
  delete env.WORKSPACE_AUTH_ENABLED;
  const child = spawn(process.execPath, ["server.js"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", chunk => { output += chunk.toString(); });
  child.stderr.on("data", chunk => { output += chunk.toString(); });
  let timeout;
  try {
    const exit = await Promise.race([
      new Promise(resolve => child.once("exit", (code, signal) => resolve({ code, signal }))),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error("Unconfirmed migration process did not stop")), 10000); }),
    ]);
    assert.notEqual(exit.code, 0);
    assert.match(output, /requires APP_IDENTITY_MIGRATION_BACKUP_VERIFIED=true/);
    const tables = await admin.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = $1",
      [schema],
    );
    assert.deepEqual(tables.rows, [], "migration confirmation must be checked before connecting to and changing schema objects");
  } finally {
    clearTimeout(timeout);
    if (child.exitCode === null) {
      child.kill("SIGKILL");
      await new Promise(resolve => child.once("exit", resolve));
    }
    await rm(dataDir, { recursive: true, force: true });
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});

test("explicitly confirmed auto-migration runs before legacy app startup without enabling workspace auth", {
  skip: !testDatabaseUrl && "TEST_DATABASE_URL is not configured",
}, async () => {
  const schema = "workspace_auth_autorun_" + randomUUID().replaceAll("-", "");
  const admin = new Client({ connectionString: testDatabaseUrl });
  await admin.connect();
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const databaseUrl = new URL(testDatabaseUrl);
  databaseUrl.searchParams.set("options", `-c search_path=${schema}`);
  const dataDir = await mkdtemp(path.join(tmpdir(), "ai-agent-studio-auth-autorun-"));
  const probe = createServer();
  const port = await new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const selected = probe.address().port;
      probe.close(() => resolve(selected));
    });
  });
  const baseUrl = "http://127.0.0.1:" + port;
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: "127.0.0.1",
    DATA_DIR: dataDir,
    DATABASE_URL: databaseUrl.toString(),
    APP_ACCESS_USER: "startup-test",
    APP_ACCESS_PASSWORD: "startup-test-password",
    APP_AUTO_MIGRATE_IDENTITY: "true",
    APP_IDENTITY_MIGRATION_BACKUP_VERIFIED: "true",
  };
  delete env.WORKSPACE_AUTH_ENABLED;
  const child = spawn(process.execPath, ["server.js"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", chunk => { output += chunk.toString(); });
  child.stderr.on("data", chunk => { output += chunk.toString(); });
  try {
    let ready = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) throw new Error("Auto-migrated server exited: " + output);
      try {
        const response = await fetch(baseUrl + "/api/health");
        if (response.ok) { ready = true; break; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(ready, "legacy app should start after the explicitly confirmed additive migrations");
    const scoped = new Client({ connectionString: databaseUrl.toString() });
    await scoped.connect();
    try {
      const ledger = await scoped.query("SELECT version FROM schema_migrations ORDER BY version");
      assert.deepEqual(ledger.rows.map(row => row.version), [...IDENTITY_MIGRATION_VERSIONS].sort());
      const legacyState = await scoped.query("SELECT payload FROM app_state WHERE id = 1");
      assert.equal(legacyState.rowCount, 1);
      assert.equal(output.includes("Identity migrations applied:"), true);
    } finally {
      await scoped.end();
    }
  } finally {
    if (child.exitCode === null) {
      child.kill("SIGTERM");
      await Promise.race([
        new Promise(resolve => child.once("exit", resolve)),
        new Promise(resolve => setTimeout(resolve, 3000)),
      ]);
      if (child.exitCode === null) child.kill("SIGKILL");
    }
    await rm(dataDir, { recursive: true, force: true });
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await admin.end();
  }
});
