export async function resolveAgentCredentialSecret({
  pool,
  key,
  agentId,
  credentialId,
  provider,
  listCredentials,
  getSecret
}) {
  if (!credentialId) return null;
  if (!pool || typeof pool.connect !== "function") throw new Error("The selected agent credential is unavailable because PostgreSQL is not configured.");
  if (typeof listCredentials !== "function" || typeof getSecret !== "function") {
    throw new TypeError("Credential vault lookup functions are required.");
  }
  const normalizedProvider = String(provider || "").toLowerCase() === "gemini"
    ? "google"
    : String(provider || "").toLowerCase();
  let client;
  try {
    client = await pool.connect();
    await client.query("BEGIN");
    const state = await client.query("SELECT payload FROM app_state WHERE id = 1 FOR SHARE");
    if (state.rowCount !== 1) throw new Error("The selected agent credential is no longer active.");
    const activeAgent = (state.rows[0].payload?.agents || []).find(item => item.id === agentId);
    if (!activeAgent || activeAgent.credentialId !== credentialId) {
      throw new Error("The selected agent credential is no longer active.");
    }
    let credentials;
    try {
      credentials = await listCredentials({ pool: client, agentId });
    } catch {
      throw new Error("Could not load the selected agent credential.");
    }
    const selected = Array.isArray(credentials)
      ? credentials.find(item => item.id === credentialId)
      : null;
    if (!selected) throw new Error("The selected agent credential no longer exists. Choose another credential.");
    if (selected.provider !== normalizedProvider) {
      throw new Error("The selected credential provider does not match the connected AI model.");
    }
    let secret;
    try {
      secret = await getSecret({ pool: client, key, agentId, credentialId: selected.id });
    } catch {
      throw new Error("The selected agent credential could not be decrypted.");
    }
    if (typeof secret !== "string" || !secret.length) {
      throw new Error("The selected agent credential could not be decrypted.");
    }
    await client.query("COMMIT");
    return secret;
  } catch (error) {
    if (client) {
      try { await client.query("ROLLBACK"); } catch {}
    }
    const safeErrors = new Set([
      "The selected agent credential is no longer active.",
      "Could not load the selected agent credential.",
      "The selected agent credential no longer exists. Choose another credential.",
      "The selected credential provider does not match the connected AI model.",
      "The selected agent credential could not be decrypted."
    ]);
    if (safeErrors.has(error?.message)) throw error;
    throw new Error("Could not validate the selected agent credential.");
  } finally {
    client?.release();
  }
}
