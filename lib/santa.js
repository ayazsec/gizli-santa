const UINT32_RANGE = 2 ** 32;
const randomWord = new Uint32Array(1);
const RSA_OAEP = { name: "RSA-OAEP", hash: "SHA-256" };
const PIN_ITERATIONS = 600_000;
const SALT_LENGTH = 16;
const IV_LENGTH = 12;
const GCM_TAG_LENGTH = 16;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function randomInt(k) {
  if (!Number.isInteger(k) || k < 1 || k > UINT32_RANGE) {
    throw new RangeError("k must be an integer between 1 and 2^32");
  }

  // Every residue occurs equally often below the largest multiple of k.
  const limit = UINT32_RANGE - (UINT32_RANGE % k);
  do {
    globalThis.crypto.getRandomValues(randomWord);
  } while (randomWord[0] >= limit);
  return randomWord[0] % k;
}

export function derangement(n) {
  if (!Number.isInteger(n) || n < 2 || n >= UINT32_RANGE) {
    throw new RangeError("n must be an integer between 2 and 2^32 - 1");
  }

  const p = new Array(n);
  do {
    for (let i = 0; i < n; i++) {
      p[i] = i;
    }
    for (let i = n - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [p[i], p[j]] = [p[j], p[i]];
    }
    // Conditioning uniform permutations on acceptance preserves uniformity.
  } while (p.some((receiver, giver) => receiver === giver));
  return p;
}

function indexIds(ids) {
  if (!Array.isArray(ids) || ids.length < 2) return null;

  const indices = new Map();
  for (let i = 0; i < ids.length; i++) {
    if (!Object.hasOwn(ids, i) || indices.has(ids[i])) return null;
    indices.set(ids[i], i);
  }
  return indices;
}

export function assign(ids) {
  if (!indexIds(ids)) {
    throw new TypeError("ids must be a dense array with at least two unique IDs");
  }
  return derangement(ids.length).map((receiver, giver) => ({
    giver: ids[giver],
    receiver: ids[receiver],
  }));
}

export function verify(pairs, ids) {
  const indices = indexIds(ids);
  if (!indices || !Array.isArray(pairs) || pairs.length !== indices.size) {
    return false;
  }

  const givers = new Set();
  const receivers = new Set();
  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i];
    if (!Object.hasOwn(pairs, i) || pair === null || typeof pair !== "object" ||
        !Object.hasOwn(pair, "giver") || !Object.hasOwn(pair, "receiver")) {
      return false;
    }
    const giver = indices.get(pair.giver);
    const receiver = indices.get(pair.receiver);
    if (giver === undefined || receiver === undefined || giver === receiver ||
        givers.has(giver) || receivers.has(receiver)) {
      return false;
    }
    givers.add(giver);
    receivers.add(receiver);
  }
  return true;
}

function toBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value) {
  if (typeof value !== "string") throw new TypeError("Expected a base64 string");
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

export async function importPublicJwk(jwk) {
  return globalThis.crypto.subtle.importKey("jwk", jwk, RSA_OAEP, false, ["encrypt"]);
}

export async function encryptFor(publicKey, text) {
  if (typeof text !== "string") throw new TypeError("text must be a string");
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    RSA_OAEP, publicKey, encoder.encode(text),
  );
  return toBase64(new Uint8Array(ciphertext));
}

export async function generateKeyPair() {
  return globalThis.crypto.subtle.generateKey({
    ...RSA_OAEP,
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
  }, true, ["encrypt", "decrypt"]);
}

export async function decryptWith(privateKey, b64) {
  const plaintext = await globalThis.crypto.subtle.decrypt(
    RSA_OAEP, privateKey, fromBase64(b64),
  );
  return decoder.decode(plaintext);
}

async function derivePinKey(pin, salt, usage) {
  if (typeof pin !== "string" || pin.length === 0) {
    throw new TypeError("pin must be a non-empty string");
  }
  const { subtle } = globalThis.crypto;
  const material = await subtle.importKey("raw", encoder.encode(pin), "PBKDF2", false, [
    "deriveKey",
  ]);
  return subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: PIN_ITERATIONS },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    [usage],
  );
}

// The return value is a JSON-serializable object. Persist it as JSON if needed.
export async function wrapPrivateKey(privateKey, pin) {
  const { crypto } = globalThis;
  const salt = crypto.getRandomValues(new Uint8Array(SALT_LENGTH));
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const key = await derivePinKey(pin, salt, "wrapKey");
  const ciphertext = await crypto.subtle.wrapKey("pkcs8", privateKey, key, {
    name: "AES-GCM", iv,
  });
  return { v: 1, salt: toBase64(salt), iv: toBase64(iv), ct: toBase64(new Uint8Array(ciphertext)) };
}

export async function unwrapPrivateKey(blob, pin) {
  if (!blob || typeof blob !== "object" || blob.v !== 1) {
    throw new TypeError("Expected a version 1 private key blob");
  }
  const salt = fromBase64(blob.salt);
  const iv = fromBase64(blob.iv);
  const ciphertext = fromBase64(blob.ct);
  if (salt.length !== SALT_LENGTH || iv.length !== IV_LENGTH || ciphertext.length <= GCM_TAG_LENGTH) {
    throw new TypeError("Invalid private key blob");
  }

  const key = await derivePinKey(pin, salt, "unwrapKey");
  return globalThis.crypto.subtle.unwrapKey(
    "pkcs8", ciphertext, key, { name: "AES-GCM", iv }, RSA_OAEP, false, ["decrypt"],
  );
}
