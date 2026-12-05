import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ENVELOPE_VERSION = 1;
const ALGORITHM = "aes-256-gcm";
const AAD_PREFIX = "ai-agent-studio:credential:v1:";
const MAX_CONTEXT_LENGTH = 256;

function validateContext(context) {
  if (typeof context !== "string" || !context.trim() || context.length > MAX_CONTEXT_LENGTH) {
    throw new TypeError("Credential context must be a non-empty string of at most 256 characters.");
  }
  return AAD_PREFIX + context;
}

export function parseCredentialEncryptionKey(encoded) {
  if (typeof encoded !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(encoded)) {
    throw new Error("APP_CREDENTIAL_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  }
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32 || key.toString("base64") !== encoded) {
    throw new Error("APP_CREDENTIAL_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  }
  return key;
}

export function encryptCredentialSecret(secret, key, context) {
  if (typeof secret !== "string" || !secret.length) {
    throw new TypeError("Credential secret must be a non-empty string.");
  }
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new TypeError("Credential encryption key must be exactly 32 bytes.");
  }
  const aad = validateContext(context);
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return {
    version: ENVELOPE_VERSION,
    algorithm: ALGORITHM,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64")
  };
}

export function decryptCredentialSecret(envelope, key, context) {
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new TypeError("Credential encryption key must be exactly 32 bytes.");
  }
  const aad = validateContext(context);
  if (!envelope || envelope.version !== ENVELOPE_VERSION || envelope.algorithm !== ALGORITHM) {
    throw new Error("Unsupported credential ciphertext format.");
  }
  const decode = (value, name) => {
    if (typeof value !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
      throw new Error("Invalid credential ciphertext " + name + ".");
    }
    return Buffer.from(value, "base64");
  };
  const iv = decode(envelope.iv, "IV");
  const tag = decode(envelope.tag, "authentication tag");
  const ciphertext = decode(envelope.ciphertext, "body");
  if (iv.length !== 12 || tag.length !== 16 || !ciphertext.length) {
    throw new Error("Invalid credential ciphertext dimensions.");
  }
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}
