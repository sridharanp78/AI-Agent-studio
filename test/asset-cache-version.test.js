import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const server = await readFile(new URL("../server.js", import.meta.url), "utf8");

test("app-main bundle uses a content-versioned URL for immutable browser caching", () => {
  const script = html.match(/<script src="(\/app-main\.js\?v=[a-zA-Z0-9._-]+)"/i)?.[1];
  assert.ok(script, "app-main.js must use a commit-style cache-busting version");
  assert.doesNotMatch(script, /workflowfix19/);
});

test("server marks explicitly versioned JavaScript assets as immutable", () => {
  assert.ok(server.includes('const versionedAsset = /\\.(?:js|css)$/i.test(file) && /[?&]v=[a-zA-Z0-9._-]+/.test(req.url || "");'));
  assert.match(server, /versionedAsset \? "public, max-age=31536000, immutable"/);
});


test("all page-critical scripts and styles use the current release cache key", () => {
  for (const asset of ["/app-main.js", "/workflow-library.js", "/workflow-editor-polish.css", "/studio-page-consistency.css"]) {
    const cacheKey = asset === "/studio-page-consistency.css" ? "?v=agent-builder-rail-20261229" : asset === "/workflow-editor-polish.css" ? "?v=agent-inspector-grid-20261229" : asset === "/workflow-library.js" ? "?v=workflow-library-tablet-20261229" : "?v=193-agent-builder-responsive-12";
    assert.ok(html.includes(asset + cacheKey), asset + " must be refreshed with the release");
  }
});
