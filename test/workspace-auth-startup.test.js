import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import pg from "pg";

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
