import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../app-main.js", import.meta.url), "utf8");

function extractJsonArray(marker) {
  const markerIndex = source.indexOf(marker);
  assert.notEqual(markerIndex, -1, marker + " must exist");
  const start = source.indexOf("[", markerIndex + marker.length);
  assert.notEqual(start, -1, marker + " must contain an array");
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < source.length; index++) {
    const char = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "[") depth++;
    else if (char === "]" && --depth === 0) {
      return JSON.parse(source.slice(start, index + 1));
    }
  }
  assert.fail(marker + " array is not closed");
}

const industries = extractJsonArray("const LINKEDIN_INDUSTRIES=");
const typeStart = source.indexOf("const INDUSTRY_TEMPLATE_TYPES=");
const typeEnd = source.indexOf("];", typeStart);
assert.ok(typeStart >= 0 && typeEnd > typeStart, "industry template archetypes must exist");
const templateTypes = [...source.slice(typeStart, typeEnd).matchAll(/\{key:'([^']+)'/g)].map(match => match[1]);

test("industry directory contains 434 unique, fully described classifications", () => {
  assert.equal(industries.length, 434);
  assert.equal(new Set(industries.map(item => String(item.id))).size, 434);
  for (const item of industries) {
    assert.ok(item.id && item.label && item.group && item.path && item.description, "industry entry must include its identifier, label, group, path and description");
    assert.ok(item.path.startsWith(item.group), "industry path must be rooted in its LinkedIn industry group");
  }
});

test("industry category distribution preserves the 20 supplied group counts", () => {
  const counts = new Map();
  for (const item of industries) counts.set(item.group, (counts.get(item.group) || 0) + 1);
  assert.equal(counts.size, 20);
  assert.deepEqual([...counts.values()].sort((a, b) => a - b), [1, 7, 8, 8, 9, 12, 12, 16, 17, 18, 19, 20, 21, 21, 22, 22, 27, 41, 42, 91]);
});

test("each industry receives six distinct agent blueprint archetypes for 2,604 total", () => {
  assert.deepEqual(templateTypes, ["operations", "insights", "client", "sales", "quality", "automation"]);
  assert.equal(new Set(templateTypes).size, 6);
  assert.equal(industries.length * templateTypes.length, 2604);
});

test("industry blueprint generation remains lazy and keyed by industry plus archetype", () => {
  assert.match(source, /function buildIndustryTemplateCatalog\(industryFilter\)/);
  assert.match(source, /const key='industry-'\+industry\.id\+'-'\+type\.key/);
  assert.match(source, /INDUSTRY_TEMPLATE_CATALOG\.push\(\.\.\.buildIndustryTemplateCatalog\(id\)\)/);
  assert.match(source, /function ensureIndustryTemplatesFor\(industryId\)/);
  assert.match(source, /return INDUSTRY_TEMPLATE_CATALOG\.filter\(item=>String\(item\.industryId\)===id\)/);
});

test("Agent Store renders category, industry and template navigation stages", () => {
  assert.match(source, /function storePage\(\)/);
  assert.match(source, /data-store-category=/);
  assert.match(source, /data-store-industry-select=/);
  assert.match(source, /data-store-template=/);
  assert.match(source, /20 categories · 434 industries · 2,604 agent blueprints/);
});

test("selecting a category and industry loads only that industry's six blueprints", () => {
  const updateStart = source.indexOf("function updateStoreGallery()");
  const updateEnd = source.indexOf("const backToIndustries=", updateStart);
  const update = source.slice(updateStart, updateEnd);
  assert.match(update, /ensureIndustryTemplatesFor\(selectedStoreIndustry\)/);
  assert.match(update, /matchingTemplates\.map\(storeAgentCardMarkup\)/);
  assert.match(update, /agentGrid\.dataset\.loadedIndustry!==String\(selectedStoreIndustry\)/);
  assert.match(update, /selectedStoreIndustry\?\(visible\+' agents shown'\)/);
  assert.match(update, /view\.querySelectorAll\('\[data-store-category\]'\)/);
  assert.match(update, /view\.querySelectorAll\('\[data-store-industry-select\]'\)/);
});

test("Agent Store actions open workflow blueprints and create agent drafts", () => {
  assert.match(source, /view\.querySelectorAll\('\[data-install-template\]'\)[\s\S]*?createAgentDraftFromTemplate/);
  assert.match(source, /view\.querySelectorAll\('\[data-store-open-n8n\]'\)[\s\S]*?openStoreTemplateN8nEditor/);
  assert.match(source, /view\.querySelectorAll\('\[data-oracle-open-workflow\]'\)[\s\S]*?openOracleFusionWorkflow/);
  assert.match(source, /view\.querySelectorAll\('\[data-oracle-create-agent\]'\)[\s\S]*?createOracleFusionAgentDraft/);
  assert.match(source, /activeStoreTemplateKey=card\.dataset\.storeTemplate;render\('store-agent-detail'\)/);
});

test("Agent Store search indexes blueprint text without constructing all 2,604 template objects", () => {
  const start = source.indexOf("function ensureStoreTemplateSearchIndexes()");
  const end = source.indexOf("function storeTemplateMatches", start);
  const indexBuilder = source.slice(start, end);
  assert.match(indexBuilder, /for\(const industry of LINKEDIN_INDUSTRIES\)/);
  assert.match(indexBuilder, /INDUSTRY_TEMPLATE_TYPES\.map\(type=>industryTemplateSearchText\(industry,type\)\)/);
  assert.doesNotMatch(indexBuilder, /ensureIndustryTemplateCatalog\(\)/);
  assert.match(source, /function industryTemplateSearchText\(industry,type\)/);
});

test("free-text template search materializes only the first matching industry's six templates", () => {
  const start = source.indexOf("function findIndustryTemplateForSearch(query)");
  const end = source.indexOf("function storeTemplateMatches", start);
  const finder = source.slice(start, end);
  assert.match(finder, /for\(const industry of LINKEDIN_INDUSTRIES\)/);
  assert.match(finder, /for\(const type of INDUSTRY_TEMPLATE_TYPES\)/);
  assert.match(finder, /return ensureIndustryTemplatesFor\(industry\.id\)\.find\(item=>item\.type===type\.key\)/);
  assert.doesNotMatch(source, /ensureIndustryTemplateCatalog\(\)\.find\(t=>storeTemplateMatches\(t,q\)\)/);
});
