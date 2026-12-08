import test from "node:test";
import assert from "node:assert/strict";
import {
  validateWorkspaceAgentId,
  validateWorkspaceKnowledgeIds,
  validateWorkspaceMcpTools,
} from "../workspace-resource-validation.js";

const workspaceA = {
  agents: [{ id: "agent-a" }],
  knowledge: [{ id: "doc-a" }],
  mcpServers: [{ name: "server-a", allowedTools: ["lookup-a"] }],
};
const workspaceB = {
  agents: [{ id: "agent-b" }],
  knowledge: [{ id: "doc-b" }],
  mcpServers: [{ name: "server-b", allowedTools: ["lookup-b"] }],
};

test("agent references resolve only against the active workspace", () => {
  assert.equal(validateWorkspaceAgentId("agent-a", workspaceA.agents), "agent-a");
  assert.equal(validateWorkspaceAgentId("", workspaceA.agents), "");
  assert.throws(
    () => validateWorkspaceAgentId("agent-b", workspaceA.agents),
    error => error.code === "INVALID_WORKSPACE_REFERENCE" && /not available in this workspace/.test(error.message),
  );
  assert.throws(() => validateWorkspaceAgentId({ id: "agent-a" }, workspaceA.agents), {
    code: "INVALID_WORKSPACE_REFERENCE",
  });
});

test("knowledge assignments reject foreign, malformed, and over-limit IDs without dropping them", () => {
  assert.deepEqual(validateWorkspaceKnowledgeIds(["doc-a"], workspaceA.knowledge), ["doc-a"]);
  assert.throws(() => validateWorkspaceKnowledgeIds(["doc-b"], workspaceA.knowledge), {
    code: "INVALID_WORKSPACE_REFERENCE",
  });
  assert.throws(() => validateWorkspaceKnowledgeIds(["doc-a", 42], workspaceA.knowledge), {
    code: "INVALID_WORKSPACE_REFERENCE",
  });
  assert.throws(() => validateWorkspaceKnowledgeIds("doc-a", workspaceA.knowledge), {
    code: "INVALID_WORKSPACE_REFERENCE",
  });
  assert.throws(() => validateWorkspaceKnowledgeIds(Array(51).fill("doc-a"), workspaceA.knowledge), {
    code: "INVALID_WORKSPACE_REFERENCE",
  });
  assert.deepEqual(validateWorkspaceKnowledgeIds(["doc-a", "doc-a"], workspaceA.knowledge), ["doc-a"]);
});

test("MCP tool assignments must exist in the active workspace or explicit environment configuration", () => {
  assert.deepEqual(
    validateWorkspaceMcpTools([{ server: "server-a", tool: "lookup-a" }], workspaceA.mcpServers),
    [{ server: "server-a", tool: "lookup-a" }],
  );
  assert.throws(
    () => validateWorkspaceMcpTools([{ server: "server-b", tool: "lookup-b" }], workspaceA.mcpServers),
    error => error.code === "INVALID_WORKSPACE_REFERENCE" && /not available in this workspace/.test(error.message),
  );
  assert.throws(
    () => validateWorkspaceMcpTools([{ server: "server-a", tool: "lookup-b" }], workspaceA.mcpServers),
    { code: "INVALID_WORKSPACE_REFERENCE" },
  );
  assert.throws(() => validateWorkspaceMcpTools([{ server: "server-a" }], workspaceA.mcpServers), {
    code: "INVALID_WORKSPACE_REFERENCE",
  });
  assert.deepEqual(
    validateWorkspaceMcpTools(
      [{ server: "environment-server", tool: "shared-tool" }],
      [{ name: "environment-server", source: "environment", allowedTools: ["shared-tool"] }],
    ),
    [{ server: "environment-server", tool: "shared-tool" }],
  );
});

test("two workspace fixtures cannot resolve one another's resources", () => {
  assert.throws(() => validateWorkspaceAgentId(workspaceB.agents[0].id, workspaceA.agents));
  assert.throws(() => validateWorkspaceKnowledgeIds([workspaceB.knowledge[0].id], workspaceA.knowledge));
  assert.throws(() => validateWorkspaceMcpTools(
    [{ server: workspaceB.mcpServers[0].name, tool: workspaceB.mcpServers[0].allowedTools[0] }],
    workspaceA.mcpServers,
  ));
});
