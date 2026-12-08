import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
