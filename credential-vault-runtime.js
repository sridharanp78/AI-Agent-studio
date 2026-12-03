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
  if (!pool) throw new Error("The selected agent credential is unavailable because PostgreSQL is not configured.");
  if (typeof listCredentials !== "function" || typeof getSecret !== "function") {
    throw new TypeError("Credential vault lookup functions are required.");
  }
  const normalizedProvider = String(provider || "").toLowerCase() === "gemini"
    ? "google"
    : String(provider || "").toLowerCase();
  let credentials;
  try {
    credentials = await listCredentials({ pool, agentId });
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
    secret = await getSecret({ pool, key, agentId, credentialId: selected.id });
  } catch {
    throw new Error("The selected agent credential could not be decrypted.");
  }
  if (typeof secret !== "string" || !secret.length) {
    throw new Error("The selected agent credential could not be decrypted.");
  }
  return secret;
}
