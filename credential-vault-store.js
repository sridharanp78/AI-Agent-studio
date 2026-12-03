import { randomUUID } from "node:crypto";
import { encryptCredentialSecret, decryptCredentialSecret } from "./credential-vault-crypto.js";

function requiredText(value, label, max = 160) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    throw new TypeError(label + " must be a non-empty string of at most " + max + " characters.");
  }
  return value.trim();
}

function validatePool(pool) {
  if (!pool || typeof pool.query !== "function") throw new TypeError("A PostgreSQL pool is required.");
}

function contextFor(agentId, credentialId) {
  return "agent:" + agentId + ":credential:" + credentialId;
}

function metadata(row) {
  return {
    id: row.id,
    agentId: row.agent_id,
    name: row.name,
    provider: row.provider,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export async function initializeCredentialVault(pool) {
  validatePool(pool);
  await pool.query(`CREATE TABLE IF NOT EXISTS agent_credentials (
    id uuid PRIMARY KEY,
    agent_id text NOT NULL,
    name text NOT NULL,
    provider text NOT NULL,
    encrypted_secret jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`);
  await pool.query("CREATE INDEX IF NOT EXISTS agent_credentials_agent_id_idx ON agent_credentials (agent_id, created_at DESC)");
}

export async function createAgentCredential({ pool, key, agentId, name, provider, secret }) {
  validatePool(pool);
  agentId = requiredText(agentId, "Agent ID");
  name = requiredText(name, "Credential name");
  provider = requiredText(provider, "Provider", 80).toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(provider)) throw new TypeError("Provider contains unsupported characters.");
  const id = randomUUID();
  const encrypted = encryptCredentialSecret(secret, key, contextFor(agentId, id));
  const result = await pool.query(
    "INSERT INTO agent_credentials (id, agent_id, name, provider, encrypted_secret) VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING id, agent_id, name, provider, created_at, updated_at",
    [id, agentId, name, provider, JSON.stringify(encrypted)]
  );
  return metadata(result.rows[0]);
}

export async function listAgentCredentials({ pool, agentId }) {
  validatePool(pool);
  agentId = requiredText(agentId, "Agent ID");
  const result = await pool.query(
    "SELECT id, agent_id, name, provider, created_at, updated_at FROM agent_credentials WHERE agent_id = $1 ORDER BY created_at DESC",
    [agentId]
  );
  return result.rows.map(metadata);
}

export async function getAgentCredentialSecret({ pool, key, agentId, credentialId }) {
  validatePool(pool);
  agentId = requiredText(agentId, "Agent ID");
  credentialId = requiredText(credentialId, "Credential ID");
  const result = await pool.query(
    "SELECT id, encrypted_secret FROM agent_credentials WHERE id = $1 AND agent_id = $2",
    [credentialId, agentId]
  );
  if (!result.rowCount) return null;
  return decryptCredentialSecret(result.rows[0].encrypted_secret, key, contextFor(agentId, result.rows[0].id));
}

export async function deleteAgentCredential({ pool, agentId, credentialId }) {
  validatePool(pool);
  agentId = requiredText(agentId, "Agent ID");
  credentialId = requiredText(credentialId, "Credential ID");
  const result = await pool.query(
    "DELETE FROM agent_credentials WHERE id = $1 AND agent_id = $2 RETURNING id",
    [credentialId, agentId]
  );
  return result.rowCount > 0;
}


export async function deleteAgentCredentials({ pool, agentId }) {
  validatePool(pool);
  agentId = requiredText(agentId, "Agent ID");
  const result = await pool.query(
    "DELETE FROM agent_credentials WHERE agent_id = $1 RETURNING id",
    [agentId]
  );
  return result.rowCount;
}
