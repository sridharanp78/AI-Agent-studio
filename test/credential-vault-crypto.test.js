import test from "node:test";
import assert from "node:assert/strict";
import {
  parseCredentialEncryptionKey,
  encryptCredentialSecret,
  decryptCredentialSecret
} from "../credential-vault-crypto.js";

const key = Buffer.alloc(32, 7);

test("parses only canonical base64 32-byte encryption keys", () => {
  assert.deepEqual(parseCredentialEncryptionKey(key.toString("base64")), key);
  for (const invalid of ["", "not-a-key", Buffer.alloc(31).toString("base64"), Buffer.alloc(33).toString("base64")]) {
    assert.throws(() => parseCredentialEncryptionKey(invalid), /base64-encoded 32-byte key/);
  }
});

test("encrypts and decrypts a credential with its record context", () => {
  const encrypted = encryptCredentialSecret("provider-secret-value", key, "workspace-1:credential-2");
  assert.equal(encrypted.version, 1);
  assert.notEqual(encrypted.ciphertext, Buffer.from("provider-secret-value").toString("base64"));
  assert.equal(decryptCredentialSecret(encrypted, key, "workspace-1:credential-2"), "provider-secret-value");
});

test("uses a fresh nonce for each encryption", () => {
  const first = encryptCredentialSecret("same-secret", key, "credential-1");
  const second = encryptCredentialSecret("same-secret", key, "credential-1");
  assert.notEqual(first.iv, second.iv);
  assert.notEqual(first.ciphertext, second.ciphertext);
});

test("rejects tampering, wrong keys, and mismatched record contexts", () => {
  const encrypted = encryptCredentialSecret("secret", key, "workspace-a:credential-a");
  assert.throws(() => decryptCredentialSecret({ ...encrypted, ciphertext: Buffer.from("tampered").toString("base64") }, key, "workspace-a:credential-a"));
  assert.throws(() => decryptCredentialSecret(encrypted, Buffer.alloc(32, 8), "workspace-a:credential-a"));
  assert.throws(() => decryptCredentialSecret(encrypted, key, "workspace-b:credential-a"));
});

test("rejects malformed envelopes and invalid arguments", () => {
  assert.throws(() => encryptCredentialSecret("", key, "credential-1"), /non-empty string/);
  assert.throws(() => encryptCredentialSecret("secret", Buffer.alloc(16), "credential-1"), /exactly 32 bytes/);
  assert.throws(() => encryptCredentialSecret("secret", key, ""), /non-empty string/);
  assert.throws(() => decryptCredentialSecret({ ...encryptCredentialSecret("secret", key, "credential-1"), version: 2 }, key, "credential-1"), /Unsupported/);
  assert.throws(() => decryptCredentialSecret({ version: 1, algorithm: "aes-256-gcm", iv: "x", tag: "x", ciphertext: "x" }, key, "credential-1"));
});
