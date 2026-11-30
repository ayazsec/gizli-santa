// Gizli Santa püşkü. Açıq xəritə yalnız bu funksiyanın yaddaşında yaşayır:
// heç yerə yazılmır, log edilmir, cavabda qaytarılmır. Bazaya yalnız şifrəli mətn gedir.
// Dashboard redaktoru üçün tək fayl: aşağıdakı köməkçilər lib/santa.js-dən (Sleipnir) eyni kopyadır.

const UINT32_RANGE = 2 ** 32;
const randomWord = new Uint32Array(1);
const RSA_OAEP = { name: "RSA-OAEP", hash: "SHA-256" };
const encoder = new TextEncoder();

function randomInt(k: number) {
  if (!Number.isInteger(k) || k < 1 || k > UINT32_RANGE) throw new RangeError("k");
  const limit = UINT32_RANGE - (UINT32_RANGE % k);
  do { crypto.getRandomValues(randomWord); } while (randomWord[0] >= limit);
  return randomWord[0] % k;
}

function derangement(n: number) {
  if (!Number.isInteger(n) || n < 2) throw new RangeError("n");
  const p = new Array(n);
  do {
    for (let i = 0; i < n; i++) p[i] = i;
    for (let i = n - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [p[i], p[j]] = [p[j], p[i]];
    }
  } while (p.some((receiver, giver) => receiver === giver));
  return p;
}

function assign(ids: string[]) {
  if (new Set(ids).size !== ids.length || ids.length < 2) throw new TypeError("ids");
  return derangement(ids.length).map((r: number, g: number) => ({ giver: ids[g], receiver: ids[r] }));
}

function verify(pairs: { giver: string; receiver: string }[], ids: string[]) {
  if (pairs.length !== ids.length) return false;
  const all = new Set(ids), gv = new Set(), rc = new Set();
  for (const { giver, receiver } of pairs) {
    if (!all.has(giver) || !all.has(receiver) || giver === receiver || gv.has(giver) || rc.has(receiver)) return false;
    gv.add(giver); rc.add(receiver);
  }
  return true;
}

function toBase64(bytes: Uint8Array) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

const importPublicJwk = (jwk: JsonWebKey) => crypto.subtle.importKey("jwk", jwk, RSA_OAEP, false, ["encrypt"]);
const encryptFor = async (key: CryptoKey, text: string) =>
  toBase64(new Uint8Array(await crypto.subtle.encrypt(RSA_OAEP, key, encoder.encode(text))));

// ---------- server ----------
const URL_ = Deno.env.get("SUPABASE_URL")!;
// Yeni layihələrdə köhnə JWT açarları söndürülə bilər: əvvəl yeni sb_secret açarı.
function serviceKey(): string {
  const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
  return (keys.default ?? Object.values(keys)[0] ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")) as string;
}
const SERVICE = serviceKey();

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function rpc(fn: string, args: unknown) {
  const headers: Record<string, string> = { apikey: SERVICE, "Content-Type": "application/json" };
  if (SERVICE.startsWith("eyJ")) headers.Authorization = `Bearer ${SERVICE}`;
  const r = await fetch(`${URL_}/rest/v1/rpc/${fn}`, { method: "POST", headers, body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`rpc ${fn} ${r.status}`);
  return r.json();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ ok: false, reason: "method" }, 405);
  try {
    const { key } = await req.json();
    const keys = await rpc("santa_pubkeys", { p_key: key });
    if (!keys.ok) return reply(keys, 403);
    const people: { id: string; name: string; pubkey: JsonWebKey; claimed: boolean }[] = keys.people;
    if (people.length < 3 || people.some((p) => !p.claimed || !p.pubkey)) {
      return reply({ ok: false, reason: "hami_qosulmayib" });
    }
    const ids = people.map((p) => p.id);
    const byId = new Map(people.map((p) => [p.id, p]));
    const pairs = assign(ids);
    if (!verify(pairs, ids)) return reply({ ok: false, reason: "yoxlama" }, 500);

    const rows = [];
    for (const { giver, receiver } of pairs) {
      const pub = await importPublicJwk(byId.get(giver)!.pubkey);
      rows.push({ giver, ct: await encryptFor(pub, byId.get(receiver)!.name) });
    }
    pairs.length = 0; // xəritəni yaddaşdan at
    const res = await rpc("santa_store_draw", { p_key: key, p_rows: rows });
    return reply(res, res.ok ? 200 : 409);
  } catch (e) {
    // yalnız status ("rpc santa_pubkeys 401" kimi), xəritə və açar yox
    return reply({ ok: false, reason: "server", detail: String((e as Error)?.message ?? e).slice(0, 80) }, 500);
  }
});
