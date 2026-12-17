import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../app-main.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const consistency = await readFile(new URL("../studio-page-consistency.css", import.meta.url), "utf8");

test("every rendered Studio page keeps the daylight theme enabled", () => {
  assert.match(app, /document\.body\.classList\.add\('daylight-catalog'\)/);
  assert.doesNotMatch(app, /classList\.toggle\('daylight-catalog',\s*\[/);
});

test("global daylight theme covers the application shell and common panels", () => {
  assert.match(html, /<style id="global-daylight-workspace-theme">/);
  assert.match(html, /body\.daylight-catalog\s*\{[\s\S]*?color-scheme:light/);
  assert.match(html, /body\.daylight-catalog \.sidebar\{background:#fff/);
  assert.match(html, /body\.daylight-catalog \.panel,[\s\S]*?background:#fff/);
  assert.match(html, /body\.daylight-catalog \.topbar\{background:rgba\(255,255,255/);
});

test("workflow canvas, nodes, links and playground remain legible in light mode", () => {
  assert.match(html, /body\.daylight-catalog \.canvas\{[\s\S]*?background-color:#fbfcff/);
  assert.match(html, /body\.daylight-catalog \.canvas \.node\{[\s\S]*?background:#fff/);
  assert.match(html, /body\.daylight-catalog \.canvas \.workflow-links path/);
  assert.match(html, /body\.daylight-catalog \.bubble\.user\{background:#eeeaff/);
  assert.match(html, /body\.daylight-catalog \.command-palette\{background:#fff/);
});

test("brand mark remains on a transparent or white background", () => {
  const logo = html.match(/\.logo\{[^}]*\}/)?.[0] || "";
  assert.match(logo, /background:transparent/);
  assert.doesNotMatch(logo, /background:\s*(?:#(?:[0-9a-f]{3,8})|linear-gradient)/i);
});

test("the light workspace theme is active before the first paint", () => {
  assert.match(html, /<body class="daylight-catalog">/);
  assert.match(html, /<meta name="theme-color" content="#f7f8fc">/);
});

test("Agent Store and workflow controls use the shared violet light palette", () => {
  const finalTheme = html.match(/<style id="ui-visual-consistency-v1">([\s\S]*?)<\/style>/)?.[1] || "";
  assert.match(finalTheme, /\.nav button\.active[\s\S]*?background:#f0edff/);
  assert.match(finalTheme, /\.btn\.primary[\s\S]*?background:#765be8/);
  assert.match(finalTheme, /\.store-category-card\.selected[\s\S]*?background:#f8f6ff/);
  assert.match(finalTheme, /#canvas \.node-input-port[\s\S]*?background:#fff/);
  assert.match(finalTheme, /#n8nNodeLibrary\.workflow-node-library-dock[\s\S]*?background:#fff/);
  assert.match(finalTheme, /\.workflow-node-context-menu[\s\S]*?background:#fff/);
  assert.match(finalTheme, /\.workflow-node-context-menu button:hover[\s\S]*?background:#f0edff/);
  assert.match(finalTheme, /#nodeConfigPanel>\.panel-head[\s\S]*?background:#fff/);
  assert.match(finalTheme, /\.playground-main,[\s\S]*?background:#fff/);
  assert.match(finalTheme, /\.playground-nav-panel,[\s\S]*?background:#fff/);
  assert.match(finalTheme, /\.playground-mode\.active,[\s\S]*?background:#f0edff/);
  assert.match(finalTheme, /\.chat-welcome-icon[\s\S]*?background:#f2efff/);
  assert.match(finalTheme, /\.mode-switch button\.active[\s\S]*?background:#f0edff/);
  assert.match(finalTheme, /\.model-card,[\s\S]*?background:#fff/);
  assert.match(finalTheme, /\.crew-hero[\s\S]*?background:linear-gradient\(120deg,#fff/);
  assert.match(finalTheme, /\.logo\{[\s\S]*?background:#fff/);
  assert.match(finalTheme, /\.docs-code,[\s\S]*?background:#f8f9fd/);
  assert.match(finalTheme, /\.settings-nav a\.active,[\s\S]*?background:#f0edff/);
  assert.doesNotMatch(finalTheme, /linear-gradient\([^)]*#(?:ef8a62|dc6946)/i);
});


test("last-mile legacy surfaces stay light across Store, Playground, Agent Builder and crews", () => {
  assert.match(consistency, /\.store-hero[\s\S]*?background:linear-gradient\(115deg,#fff,#f4f1ff\)/);
  assert.match(consistency, /\.store-filter\.active[\s\S]*?background:#f0edff/);
  assert.match(consistency, /\.provider-runtime-note[\s\S]*?background:#f8f9fd/);
  assert.match(consistency, /\.chat-compose textarea[\s\S]*?color:#263247/);
  assert.match(consistency, /\.crew-flow span[\s\S]*?background:#f8f9fd/);
  assert.match(consistency, /\.timeline-event[\s\S]*?background:#fff/);
  assert.match(consistency, /#n8nNodeLibrary\.workflow-node-library-dock summary[\s\S]*?background:#fff/);
});


test("agent gallery identity, detail connectors and keyboard focus use the shared violet palette", () => {
  const start = app.indexOf("function agentCards()");
  const end = app.indexOf("function dashboard()", start);
  const gallery = app.slice(start, end);
  assert.match(gallery, /fill="#765be8"/);
  assert.match(gallery, /fill="#a99bea"/);
  assert.match(gallery, /fill="#d8d2f7"/);
  assert.doesNotMatch(gallery, /fill="#(?:e8794d|f4b08e|c94f35)"/i);
  assert.match(consistency, /\.agent-gallery-card:focus-visible\{outline-color:#765be8!important\}/);
  assert.match(consistency, /\.agent-detail-connector\{color:#8d80df!important\}/);
  assert.match(consistency, /\.dot\{background:#39956b!important/);
  assert.match(consistency, /button:focus-visible,a:focus-visible[\s\S]*outline-color:#765be8!important/);
});


test("Agent Store flow previews and detail timelines use violet interaction accents", () => {
  assert.match(consistency, /\.template-flow-node:hover,[\s\S]*?border-color:#b9aaf5!important/);
  assert.match(consistency, /\.template-flow-node:before,[\s\S]*?border-color:#9588d2!important;background:#fff!important/);
  assert.match(consistency, /\.template-flow-link\{[\s\S]*?background:#9588d2!important/);
  assert.match(consistency, /\.template-flow-link:after\{[\s\S]*?border-color:#9588d2!important/);
  assert.match(consistency, /\.template-explanation-step\.is-active\{[\s\S]*?background:#f5f3ff!important/);
  assert.match(consistency, /\.agent-detail-flow \.agent-detail-step\{[\s\S]*?border-left-color:#9588d2!important/);
  assert.match(consistency, /\.agent-detail-step-num,[\s\S]*?background:#f0edff!important;color:#6651cb!important/);
});
