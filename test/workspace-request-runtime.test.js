import test from "node:test";
import assert from "node:assert/strict";
import { createWorkspaceRequestRuntime } from "../workspace-request-runtime.js";
import {
  getRequestDb,
  getRequestIdentity,
  getRequestWorkspaceId,
  runWithRequestContext,
  setRequestDb,
} from "../request-state-context.js";

const workspaceA = "11111111-1111-4111-8111-111111111111";
const workspaceB = "22222222-2222-4222-8222-222222222222";

function runtimeFor(authorize, loadWorkspaceDB) {
  return createWorkspaceRequestRuntime({
    authorize,
    loadWorkspaceDB,
    runWithRequestContext,
    setRequestDb,
  });
}

test("does not load workspace state when authorization fails", async () => {
  let loads = 0;
  const run = runtimeFor(async () => ({ ok: false, status: 401 }), async () => {
    loads += 1;
    return {};
  });
  const result = await run({ request: { workspaceId: workspaceA }, handler: () => "should-not-run" });
  assert.equal(result.authorization.status, 401);
  assert.equal(result.value, undefined);
  assert.equal(loads, 0);
});

test("loads only the workspace from the verified identity, not request input", async () => {
  const loaded = [];
  const identity = { user_id: "user-a", workspace_id: workspaceA, role: "owner" };
  const run = runtimeFor(
    async () => ({ ok: true, identity, policy: { action: "read" } }),
    async id => {
      loaded.push(id);
      return { agents: ["workspace-a"] };
    },
  );
  const result = await run({
    request: { workspaceId: workspaceB, headers: { "x-workspace-id": workspaceB } },
    handler: ({ db }) => ({ agents: getRequestDb().agents, workspaceId: getRequestWorkspaceId(), sameDb: db === getRequestDb() }),
  });
  assert.deepEqual(loaded, [workspaceA]);
  assert.deepEqual(result.value, { agents: ["workspace-a"], workspaceId: workspaceA, sameDb: true });
});

test("overlapping workspace requests keep loaded state and identity isolated", async () => {
  const identities = {
    a: { user_id: "user-a", workspace_id: workspaceA, role: "owner" },
    b: { user_id: "user-b", workspace_id: workspaceB, role: "member" },
  };
  const run = runtimeFor(
    async request => ({ ok: true, identity: identities[request.key] }),
    async id => {
      await new Promise(resolve => setImmediate(resolve));
      return { agents: [id === workspaceA ? "agent-a" : "agent-b"] };
    },
  );
  const results = await Promise.all(["a", "b"].map(key => run({
    request: { key },
    handler: async () => {
      await new Promise(resolve => setImmediate(resolve));
      return {
        workspaceId: getRequestWorkspaceId(),
        userId: getRequestIdentity().user_id,
        agents: getRequestDb().agents,
      };
    },
  })));
  assert.deepEqual(results.map(result => result.value), [
    { workspaceId: workspaceA, userId: "user-a", agents: ["agent-a"] },
    { workspaceId: workspaceB, userId: "user-b", agents: ["agent-b"] },
  ]);
});

test("public health requests do not load workspace state", async () => {
  let loads = 0;
  const run = runtimeFor(
    async () => ({ ok: true, public: true, identity: null }),
    async () => { loads += 1; return {}; },
  );
  const result = await run({
    request: {},
    handler: ({ public: isPublic, db }) => ({ public: isPublic, db }),
  });
  assert.deepEqual(result.value, { public: true, db: null });
  assert.equal(loads, 0);
});

test("rejects missing verified workspace identity and invalid loader result", async () => {
  const missingIdentity = runtimeFor(async () => ({ ok: true, identity: null }), async () => ({}));
  const missing = await missingIdentity({ request: {}, handler: () => true });
  assert.equal(missing.authorization.status, 401);

  const invalidDb = runtimeFor(
    async () => ({ ok: true, identity: { user_id: "user-a", workspace_id: workspaceA } }),
    async () => [],
  );
  await assert.rejects(
    invalidDb({ request: {}, handler: () => true }),
    /database state object/,
  );
});
