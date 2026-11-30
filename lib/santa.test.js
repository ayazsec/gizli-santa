import assert from "node:assert/strict";
import test from "node:test";

import {
  assign,
  decryptWith,
  derangement,
  encryptFor,
  generateKeyPair,
  importPublicJwk,
  randomInt,
  unwrapPrivateKey,
  verify,
  wrapPrivateKey,
} from "./santa.js";

function chiSquare(counts, expected) {
  let statistic = 0;
  for (const observed of counts) {
    statistic += (observed - expected) ** 2 / expected;
  }
  return statistic;
}

test("randomInt rejects the remainder and supports the full Uint32 range", (t) => {
  const words = [0xffff_ffff, 5, 0xffff_ffff, 4];
  const rng = t.mock.method(globalThis.crypto, "getRandomValues", (array) => {
    assert.ok(array instanceof Uint32Array);
    assert.equal(array.length, 1);
    assert.ok(words.length > 0);
    array[0] = words.shift();
    return array;
  });

  assert.equal(randomInt(3), 2);
  assert.equal(rng.mock.callCount(), 2);
  assert.equal(randomInt(2 ** 32), 0xffff_ffff);
  assert.equal(randomInt(1), 0);
  for (const k of [0, -1, 1.5, Infinity, NaN, "3", 2 ** 32 + 1]) {
    assert.throws(() => randomInt(k), RangeError);
  }
});

test("derangement rejects a whole shuffle containing fixed points", (t) => {
  const words = [2, 1, 0, 0];
  t.mock.method(globalThis.crypto, "getRandomValues", (array) => {
    assert.ok(words.length > 0);
    array[0] = words.shift();
    return array;
  });

  assert.deepEqual(derangement(3), [1, 2, 0]);
  assert.equal(words.length, 0);
  for (const n of [0, 1, -1, 2.5, NaN, 2 ** 32]) {
    assert.throws(() => derangement(n), RangeError);
  }
});

test("assign and verify handle duplicates, sparse arrays, and invalid assignments", () => {
  const ids = ["a", "b", "c"];
  const [a, b, c] = [
    { giver: "a", receiver: "b" },
    { giver: "b", receiver: "c" },
    { giver: "c", receiver: "a" },
  ];
  assert.equal(verify([c, b, a], ids), true);
  assert.throws(() => assign(["a", "a"]), TypeError);
  assert.throws(() => assign(new Array(2)), TypeError);
  assert.throws(() => assign(["a"]), TypeError);
  assert.equal(verify([a, b, c], ["a", "a", "c"]), false);
  assert.equal(verify([], []), false);
  assert.equal(verify([a, b], ids), false);
  assert.equal(verify([a, a, c], ids), false);
  assert.equal(verify([a, b, { giver: "c", receiver: "b" }], ids), false);
  assert.equal(verify([a, b, { giver: "c", receiver: "d" }], ids), false);
  assert.equal(verify([a, b, { giver: "c", receiver: "c" }], ids), false);
  assert.equal(verify([a, b, { giver: "c" }], ids), false);
  assert.equal(verify([a, b, null], ids), false);
  assert.equal(verify(new Array(3), ids), false);
  assert.equal(verify(assign([NaN, undefined]), [NaN, undefined]), true);
  assert.equal(verify([{ giver: NaN, receiver: NaN }, c], [NaN, "c"]), false);
});

test("assign creates valid pairings 2,000 times for every n from 2 to 30", () => {
  for (let n = 2; n <= 30; n++) {
    const ids = Array.from({ length: n }, (_, i) => `id-${i}`);
    for (let iteration = 0; iteration < 2_000; iteration++) {
      assert.equal(verify(assign(ids), ids), true);
    }
  }
});

test("n=22: all 462 off-diagonal frequencies are within five sigma", (t) => {
  const n = 22;
  const draws = 200_000;
  const counts = Array.from({ length: n }, () => new Uint32Array(n));
  for (let draw = 0; draw < draws; draw++) {
    const p = derangement(n);
    for (let giver = 0; giver < n; giver++) {
      counts[giver][p[giver]]++;
    }
  }

  const probability = 1 / (n - 1);
  const expected = draws * probability;
  const sigma = Math.sqrt(expected * (1 - probability));
  let maxZ = 0;
  let totalChiSquare = 0;
  for (let giver = 0; giver < n; giver++) {
    const row = counts[giver];
    assert.equal(row[giver], 0);
    assert.equal(row.reduce((total, count) => total + count, 0), draws);
    const offDiagonal = row.filter((_, receiver) => receiver !== giver);
    totalChiSquare += chiSquare(offDiagonal, expected);
    for (const count of offDiagonal) {
      maxZ = Math.max(maxZ, Math.abs(count - expected) / sigma);
    }
  }
  // Assignments in different rows share the same permutations.
  t.diagnostic(`sum of row chi-square statistics = ${totalChiSquare.toFixed(4)}; max |z| = ${maxZ.toFixed(4)}`);
  assert.ok(maxZ <= 5, `maximum deviation was ${maxZ} sigma`);
});

test("n=4: all nine derangements have equal expected frequencies", (t) => {
  const draws = 90_000;
  const counts = new Map();
  for (let draw = 0; draw < draws; draw++) {
    const key = derangement(4).join("");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const expectedPermutations = [
    "1032", "1230", "1302", "2031", "2301", "2310", "3012", "3201", "3210",
  ];
  assert.deepEqual([...counts.keys()].sort(), expectedPermutations);
  const statistic = chiSquare(counts.values(), draws / 9);
  t.diagnostic(`chi-square = ${statistic.toFixed(4)} (8 df; limit 40)`);
  assert.ok(statistic <= 40, `chi-square was ${statistic}`);
});

test("randomInt(3): 300,000 draws fit a uniform distribution", (t) => {
  const draws = 300_000;
  const counts = new Uint32Array(3);
  for (let draw = 0; draw < draws; draw++) {
    counts[randomInt(3)]++;
  }
  assert.equal(counts.reduce((total, count) => total + count, 0), draws);
  const statistic = chiSquare(counts, draws / 3);
  t.diagnostic(`chi-square = ${statistic.toFixed(4)} (2 df; limit 24)`);
  assert.ok(statistic <= 24, `chi-square was ${statistic}`);
});

test("RSA-OAEP and PIN protection round-trip with the specified wire format", async () => {
  const { subtle } = globalThis.crypto;
  const { publicKey, privateKey } = await generateKeyPair();
  const text = "\uFEFFHədiyyə alacağın şəxs: Aysel 🎁";
  const pin = "004201";

  assert.equal(publicKey.algorithm.modulusLength, 2048);
  assert.equal(publicKey.algorithm.hash.name, "SHA-256");
  const imported = await importPublicJwk(await subtle.exportKey("jwk", publicKey));
  const ciphertext = await encryptFor(imported, text);
  assert.equal(atob(ciphertext).length, 256);
  assert.equal(await decryptWith(privateKey, ciphertext), text);

  const wrapped = JSON.parse(JSON.stringify(await wrapPrivateKey(privateKey, pin)));
  assert.deepEqual(Object.keys(wrapped).sort(), ["ct", "iv", "salt", "v"]);
  assert.equal(wrapped.v, 1);
  const salt = Uint8Array.from(atob(wrapped.salt), (char) => char.charCodeAt(0));
  const iv = Uint8Array.from(atob(wrapped.iv), (char) => char.charCodeAt(0));
  assert.equal(salt.length, 16);
  assert.equal(iv.length, 12);

  const pinMaterial = await subtle.importKey(
    "raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveKey"],
  );
  const aesKey = await subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", iterations: 600_000, salt },
    pinMaterial, { name: "AES-GCM", length: 256 }, false, ["decrypt"],
  );
  const wrappedBytes = Uint8Array.from(atob(wrapped.ct), (char) => char.charCodeAt(0));
  const pkcs8 = await subtle.decrypt({ name: "AES-GCM", iv, tagLength: 128 }, aesKey, wrappedBytes);
  assert.deepEqual(pkcs8, await subtle.exportKey("pkcs8", privateKey));

  const restored = await unwrapPrivateKey(wrapped, pin);
  assert.equal(restored.extractable, false);
  assert.equal(await decryptWith(restored, ciphertext), text);
  await assert.rejects(unwrapPrivateKey(wrapped, "004202"), { name: "OperationError" });
  await assert.rejects(unwrapPrivateKey({ ...wrapped, v: 2 }, pin), TypeError);
  await assert.rejects(unwrapPrivateKey({ ...wrapped, iv: "AA==" }, pin), TypeError);
});
