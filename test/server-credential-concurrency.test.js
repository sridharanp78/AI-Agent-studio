import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../server.js", import.meta.url), "utf8");
const collectionStart = source.indexOf("if (credentialCollectionMatch &&");
const activeStart = source.indexOf("if (activeCredentialMatch &&", collectionStart);
const deleteStart = source.indexOf("if (credentialItemMatch &&", activeStart);
const agentsStart = source.indexOf('if (req.method === "GET" && pathname === "/api/agents")', deleteStart);
const createRoute = source.slice(collectionStart, activeStart);
const createPostRoute = createRoute.slice(createRoute.indexOf('      let key;'));
const activeRoute = source.slice(activeStart, deleteStart);
const deleteRoute = source.slice(deleteStart, agentsStart);

test("credential creation shares the agent deletion lock and rechecks agent existence", () => {
  const lock = createPostRoute.indexOf('loadLockedDB(client)');
  const reread = createPostRoute.indexOf('db.agents.find(item => item.id === credentialCollectionMatch[1])', lock);
  const insert = createPostRoute.indexOf('createAgentCredential({ pool: client');
  assert.ok(lock >= 0 && reread > lock && insert > reread);
  assert.match(createPostRoute, /await client\.query\("BEGIN"\)/);
  assert.match(createPostRoute, /await client\.query\("COMMIT"\)/);
  assert.match(createPostRoute, /client\?\.release\(\)/);
});

test("credential activation uses the agent snapshot read after acquiring the lock", () => {
  const lock = activeRoute.indexOf('loadLockedDB(client)');
  const reread = activeRoute.indexOf('db.agents.find(item => item.id === activeCredentialMatch[1])', lock);
  const update = activeRoute.indexOf('agents: db.agents.map(item => item.id === currentAgent.id');
  assert.ok(lock >= 0 && reread > lock && update > reread);
});

test("credential deletion checks the current active credential after acquiring the lock", () => {
  const lock = deleteRoute.indexOf('loadLockedDB(client)');
  const reread = deleteRoute.indexOf('db.agents.find(item => item.id === credentialItemMatch[1])', lock);
  const deletion = deleteRoute.indexOf('deleteAgentCredential({ pool: client, agentId: currentAgent.id');
  const activeCheck = deleteRoute.indexOf('currentAgent.credentialId === credentialItemMatch[2]');
  assert.ok(lock >= 0 && reread > lock && deletion > reread && activeCheck > deletion);
});

test("credential listing reads agent existence and credential rows in one locked transaction", () => {
  const getStart = createRoute.indexOf('if (req.method === "GET") {');
  const postStart = createRoute.indexOf("      let key;", getStart);
  const getRoute = createRoute.slice(getStart, postStart);
  const lock = getRoute.indexOf("loadLockedDB(client)");
  const agentCheck = getRoute.indexOf("currentDB.agents.find", lock);
  const list = getRoute.indexOf("listAgentCredentials({ pool: client", agentCheck);
  const commit = getRoute.indexOf('client.query("COMMIT")', list);
  assert.ok(lock >= 0 && agentCheck > lock && list > agentCheck && commit > list);
  assert.match(getRoute, /client\?\.release\(\)/);
});
