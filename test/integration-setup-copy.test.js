import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../app-main.js", import.meta.url), "utf8");

test("integration setup instructions do not assume a specific hosting provider", () => {
  assert.match(app, /hostname must already be listed in MCP_ALLOWED_HOSTS on your backend/);
  assert.match(app, /Store any secret token value in your backend's environment settings/);
  assert.match(app, /Add OPENAI_API_KEY to your backend's environment settings/);
  assert.doesNotMatch(app, /Railway\s*→\s*ai-agent-studio-app\s*→\s*Variables/);
});
