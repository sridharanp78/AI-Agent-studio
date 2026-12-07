import { AsyncLocalStorage } from "node:async_hooks";

const requestStorage = new AsyncLocalStorage();

export function runWithRequestContext(context, callback) {
  if (!context || typeof context !== "object" || typeof callback !== "function") {
    throw new TypeError("Request context and callback are required");
  }
  const state = {
    db: context.db ?? null,
    identity: context.identity ?? null,
    workspaceId: context.workspaceId ?? null,
    workspaceStateVersion: context.workspaceStateVersion ?? null,
  };
  return requestStorage.run(state, callback);
}

export function getRequestContext() {
  return requestStorage.getStore() || null;
}

export function getRequestDb() {
  const context = getRequestContext();
  if (!context) throw new Error("No request state context is active");
  return context.db;
}

export function setRequestDb(db) {
  const context = getRequestContext();
  if (!context) throw new Error("No request state context is active");
  if (!db || typeof db !== "object" || Array.isArray(db)) {
    throw new TypeError("Request database state must be an object");
  }
  context.db = db;
  return db;
}

export function getRequestIdentity() {
  return getRequestContext()?.identity || null;
}

export function setRequestIdentity(identity) {
  const context = getRequestContext();
  if (!context) throw new Error("No request state context is active");
  context.identity = identity || null;
  context.workspaceId = identity?.workspace_id || null;
  return context.identity;
}

export function getRequestWorkspaceId() {
  return getRequestContext()?.workspaceId || null;
}

export function getRequestWorkspaceStateVersion() {
  return getRequestContext()?.workspaceStateVersion ?? null;
}

export function setRequestWorkspaceStateVersion(version) {
  const context = getRequestContext();
  if (!context) throw new Error("No request state context is active");
  if (!Number.isSafeInteger(version) || version < 0) {
    throw new TypeError("Workspace state version must be a non-negative safe integer");
  }
  context.workspaceStateVersion = version;
  return version;
}
