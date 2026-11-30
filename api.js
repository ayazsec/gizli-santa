import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

// Yeni sb_publishable_ açarı JWT deyil: yalnız apikey başlığında gedir.
const headers = () => ({
  apikey: SUPABASE_KEY,
  ...(SUPABASE_KEY.startsWith("eyJ") ? { Authorization: `Bearer ${SUPABASE_KEY}` } : {}),
  "Content-Type": "application/json",
});

export async function rpc(fn, args = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify(args),
  });
  if (!r.ok) throw new Error(`Server cavab vermədi (${r.status}).`);
  return r.json();
}

export async function draw(key) {
  const r = await fetch(`${SUPABASE_URL}/functions/v1/draw`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ key }),
  });
  return r.json().catch(() => ({ ok: false, reason: "server" }));
}
