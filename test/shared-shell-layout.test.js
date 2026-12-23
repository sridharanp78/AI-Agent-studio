import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const css = await readFile(new URL("../studio-page-consistency.css", import.meta.url), "utf8");

test("desktop shared shell aligns sidebar and main content at the viewport top", () => {
  assert.match(css, /@media\s*\(min-width:\s*761px\)/);
  assert.match(css, /body\s*>\s*\.app\s*\{[^}]*display:\s*flex\s*!important;[^}]*align-items:\s*stretch\s*!important;/s);
  assert.match(css, /body\s*>\s*\.app\s*>\s*\.main\s*\{[^}]*margin:\s*0\s*!important;[^}]*padding:\s*0\s*!important;[^}]*transform:\s*none\s*!important;/s);
  assert.match(css, /body\s*>\s*\.app\s*>\s*\.main\s*>\s*\.topbar\s*\{[^}]*margin:\s*0\s*!important;/s);
});

test("desktop sidebar retains expanded and compact widths", () => {
  assert.match(css, /body\s*>\s*\.app\s*>\s*\.sidebar\s*\{[^}]*width:\s*248px\s*!important;/s);
  assert.match(css, /body\s*>\s*\.app\.sidebar-collapsed\s*>\s*\.sidebar\s*\{[^}]*width:\s*76px\s*!important;/s);
});


test("wide desktop header uses the same dynamic centered-content gutter", () => {
  assert.match(css, /\.main>\.topbar\s*\{\s*padding-inline:calc\(max\(0px,\(100% - 1600px\)\/2\) \+ var\(--workspace-gutter\)\)!important;/s);
  assert.doesNotMatch(css, /@media\s*\(min-width:\s*1800px\)[\s\S]*?\.main[^{}]*\.topbar[^{}]*\{[^}]*padding-inline:[^}]*\+\s*(?:4|36)px/s);
  assert.match(css, /@media\s*\(min-width:\s*1800px\)[\s\S]*?body\.daylight-catalog \.main:has\(#view #canvas\) > \.topbar\s*\{[^}]*padding-inline:\s*28px/s);
});
