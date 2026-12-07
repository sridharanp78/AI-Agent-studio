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
