import test from "node:test";
import assert from "node:assert/strict";
import {
  runWithRequestContext,
  getRequestContext,
  getRequestDb,
  setRequestDb,
  getRequestIdentity,
  setRequestIdentity,
  getRequestWorkspaceId,
  getRequestWorkspaceStateVersion,
  setRequestWorkspaceStateVersion,
} from "../request-state-context.js";

const workspaceA = "11111111-1111-4111-8111-111111111111";
const workspaceB = "22222222-2222-4222-8222-222222222222";

test("request contexts remain isolated across overlapping asynchronous requests", async () => {
  let releaseA;
  let releaseB;
  const gateA = new Promise(resolve => { releaseA = resolve; });
  const gateB = new Promise(resolve => { releaseB = resolve; });

  const requestA = runWithRequestContext({
    db: { agents: ["workspace-a"] },
    identity: { user_id: "user-a", workspace_id: workspaceA, role: "owner" },
    workspaceStateVersion: 3,
  }, async () => {
    await gateA;
    assert.deepEqual(getRequestDb().agents, ["workspace-a"]);
    assert.equal(getRequestWorkspaceId(), workspaceA);
    assert.equal(getRequestIdentity().user_id, "user-a");
    setRequestDb({ agents: ["workspace-a-updated"] });
    setRequestWorkspaceStateVersion(4);
    return { db: getRequestDb(), version: getRequestWorkspaceStateVersion() };
  });

  const requestB = runWithRequestContext({
    db: { agents: ["workspace-b"] },
    identity: { user_id: "user-b", workspace_id: workspaceB, role: "member" },
    workspaceStateVersion: 8,
  }, async () => {
    await gateB;
    assert.deepEqual(getRequestDb().agents, ["workspace-b"]);
    assert.equal(getRequestWorkspaceId(), workspaceB);
    assert.equal(getRequestIdentity().user_id, "user-b");
    setRequestDb({ agents: ["workspace-b-updated"] });
    setRequestWorkspaceStateVersion(9);
    return { db: getRequestDb(), version: getRequestWorkspaceStateVersion() };
  });

  releaseB();
  const resultB = await requestB;
  releaseA();
  const resultA = await requestA;

  assert.deepEqual(resultA, { db: { agents: ["workspace-a-updated"] }, version: 4 });
  assert.deepEqual(resultB, { db: { agents: ["workspace-b-updated"] }, version: 9 });
  assert.equal(getRequestContext(), null);
});

test("identity setters update only the active request context", async () => {
  const identity = { user_id: "user-a", workspace_id: workspaceA, role: "owner" };
  const result = await runWithRequestContext({ db: { agents: [] } }, async () => {
    setRequestIdentity(identity);
    assert.equal(getRequestIdentity(), identity);
    assert.equal(getRequestWorkspaceId(), workspaceA);
    return getRequestContext();
  });
  assert.equal(result.identity, identity);
  assert.equal(result.workspaceId, workspaceA);
  assert.equal(getRequestContext(), null);
});

test("request context rejects state mutation outside a request", () => {
  assert.equal(getRequestContext(), null);
  assert.throws(() => getRequestDb(), /No request state context/);
  assert.throws(() => setRequestDb({ agents: [] }), /No request state context/);
  assert.throws(() => setRequestIdentity(null), /No request state context/);
  assert.throws(() => setRequestWorkspaceStateVersion(1), /No request state context/);
});

test("request context validates database snapshots and optimistic state versions", async () => {
  await runWithRequestContext({ db: { agents: [] } }, async () => {
    assert.throws(() => setRequestDb(null), /must be an object/);
    assert.throws(() => setRequestDb([]), /must be an object/);
    assert.throws(() => setRequestWorkspaceStateVersion(-1), /non-negative/);
    assert.throws(() => setRequestWorkspaceStateVersion(1.5), /non-negative/);
    setRequestWorkspaceStateVersion(0);
    assert.equal(getRequestWorkspaceStateVersion(), 0);
  });
});
