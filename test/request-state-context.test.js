import test from "node:test";
import assert from "node:assert/strict";
import {
  getRequestContext,
  getRequestDb,
  getRequestIdentity,
  getRequestWorkspaceId,
  getRequestWorkspaceStateVersion,
  runWithRequestContext,
  setRequestDb,
  setRequestIdentity,
  setRequestWorkspaceStateVersion,
} from "../request-state-context.js";

const workspaceA = "11111111-1111-4111-8111-111111111111";
const workspaceB = "22222222-2222-4222-8222-222222222222";

test("request state and identity are unavailable outside a request context", () => {
  assert.equal(getRequestContext(), null);
  assert.equal(getRequestIdentity(), null);
  assert.equal(getRequestWorkspaceId(), null);
  assert.throws(() => getRequestDb(), /No request state context is active/);
  assert.throws(() => setRequestDb({}), /No request state context is active/);
});

test("request state is isolated across concurrent asynchronous requests", async () => {
  const [a, b] = await Promise.all([
    runWithRequestContext({ db: { agents: ["agent-a"] } }, async () => {
      await new Promise(resolve => setImmediate(resolve));
      getRequestDb().agents.push("agent-a2");
      return getRequestDb().agents.slice();
    }),
    runWithRequestContext({ db: { agents: ["agent-b"] } }, async () => {
      await new Promise(resolve => setImmediate(resolve));
      getRequestDb().agents.push("agent-b2");
      return getRequestDb().agents.slice();
    }),
  ]);
  assert.deepEqual(a, ["agent-a", "agent-a2"]);
  assert.deepEqual(b, ["agent-b", "agent-b2"]);
});

test("setting verified identity updates the request workspace context", async () => {
  await runWithRequestContext({ db: { workflows: [] } }, async () => {
    const identity = { user_id: "user-1", workspace_id: "workspace-1", role: "owner" };
    assert.equal(setRequestIdentity(identity), identity);
    assert.equal(getRequestIdentity(), identity);
    assert.equal(getRequestWorkspaceId(), "workspace-1");
    const replacement = { workflows: ["flow-1"] };
    assert.equal(setRequestDb(replacement), replacement);
    assert.equal(getRequestDb(), replacement);
  });
});

test("request context validates its inputs", () => {
  assert.throws(() => runWithRequestContext(null, () => {}), TypeError);
  assert.throws(() => runWithRequestContext({}, null), TypeError);
  assert.throws(() => runWithRequestContext({}, () => setRequestDb([])), TypeError);
});

test("workspace state version is tracked per request and validates values", async () => {
  await runWithRequestContext({ workspaceStateVersion: 0 }, async () => {
    assert.equal(getRequestWorkspaceStateVersion(), 0);
    assert.equal(setRequestWorkspaceStateVersion(3), 3);
    assert.equal(getRequestWorkspaceStateVersion(), 3);
    assert.throws(() => setRequestWorkspaceStateVersion(-1), TypeError);
    assert.throws(() => setRequestWorkspaceStateVersion(1.5), TypeError);
  });
  assert.equal(getRequestWorkspaceStateVersion(), null);
});

test("request contexts remain isolated across overlapping asynchronous workspaces", async () => {
  let releaseA;
  let releaseB;
  const gateA = new Promise(resolve => { releaseA = resolve; });
  const gateB = new Promise(resolve => { releaseB = resolve; });

  const requestA = runWithRequestContext({
    db: { agents: ["workspace-a"] },
    identity: { user_id: "user-a", workspace_id: workspaceA, role: "owner" },
    workspaceId: workspaceA,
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
    workspaceId: workspaceB,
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
