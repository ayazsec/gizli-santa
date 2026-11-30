import { rpc, draw } from "./api.js";

const view = document.getElementById("view");
const K = "gizli-santa.admin";
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const keyStore = {
  get() { try { return sessionStorage.getItem(K) || ""; } catch { return ""; } },
  set(v) { try { sessionStorage.setItem(K, v); } catch { /* */ } },
  clear() { try { sessionStorage.removeItem(K); } catch { /* */ } },
};
const REASONS = {
  acar: "Admin açarı səhvdir.",
  qeydiyyat_bagli: "Püşk atılıb. Bunu etmək üçün əvvəl püşkü ləğv et.",
  hami_qosulmayib: "Hamı qoşulmayıb. Püşk yalnız hamı qoşulanda atılır.",
  artiq_atilib: "Püşk artıq atılıb.",
  server: "Server xətası. Bir az sonra yenidən yoxla.",
};

let key = keyStore.get();

function login(msg = "") {
  view.innerHTML = `
    <form class="sheet" id="f">
      <h2>Admin açarı</h2>
      <p class="hint">Açar yalnız bu tabda saxlanır, tabı bağlayanda silinir.</p>
      <label for="k">Açar</label>
      <input class="pin" id="k" type="password" autocomplete="off" style="letter-spacing:0.05em;font-size:1rem;padding-left:0">
      <p class="err" role="alert">${esc(msg)}</p>
      <div class="row"><button class="btn" type="submit">Daxil ol</button></div>
    </form>`;
  const f = view.querySelector("#f");
  f.k.focus();
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    key = f.k.value.trim();
    const r = await rpc("santa_admin", { p_key: key, p_action: "check" }).catch(() => ({ ok: false, reason: "server" }));
    if (!r.ok) return login(REASONS[r.reason] || "Alınmadı.");
    keyStore.set(key);
    load();
  });
}

async function act(action, arg = {}) {
  const r = await rpc("santa_admin", { p_key: key, p_action: action, p_arg: arg }).catch(() => ({ ok: false, reason: "server" }));
  if (!r.ok && r.reason === "acar") { keyStore.clear(); login("Açar artıq keçərli deyil."); throw new Error("acar"); }
  return r;
}

function confirmBox(host, text, yes, onYes) {
  host.innerHTML = `<div class="confirm-box"><p>${text}</p>
    <div class="row"><button class="btn ghost" style="color:var(--paper)" data-no>Ləğv et</button>
    <button class="btn danger" data-yes>${yes}</button></div></div>`;
  host.querySelector("[data-no]").onclick = () => { host.innerHTML = ""; };
  host.querySelector("[data-yes]").onclick = onYes;
}

async function load(flash = "") {
  let s;
  try { s = await act("status"); } catch { return; }
  if (!s.ok) { view.innerHTML = `<p class="err">${esc(REASONS[s.reason] || "Alınmadı.")}</p>`; return; }
  const pub = await rpc("santa_state").catch(() => null);
  const people = s.people.sort((a, b) => a.name.localeCompare(b.name, "az"));
  const claimed = people.filter((p) => p.claimed).length;
  const open = s.phase === "qeydiyyat";
  const ready = open && people.length >= 3;

  view.innerHTML = `
    ${flash ? `<p class="note" style="margin:0 0 1.25rem;color:var(--ok)">${esc(flash)}</p>` : ""}
    <div class="admin-block">
      <h2>${open ? `Qoşulub: ${claimed} nəfər` : `Püşk atılıb${pub ? ` (#${pub.draw_count})` : ""}`}</h2>
      <ul class="admin-list">${people.map((p) => `
        <li>
          <span class="who">${esc(p.name)}</span>
          ${p.locked ? `<span class="st">kilidli</span>` : ""}
          ${open ? `<button class="mini" data-act="remove" data-id="${p.id}">Sil</button>` : ""}
          ${p.locked ? `<button class="mini" data-act="unlock" data-id="${p.id}">Kilidi aç</button>` : ""}
        </li>`).join("") || `<li>Hələ ad yoxdur.</li>`}
      </ul>
      <div id="rowconfirm"></div>
    </div>

    ${open ? `
    <div class="admin-block">
      <h2>Püşk</h2>
      <p class="note" style="margin:0 0 1rem">${ready
        ? "Hamı qoşulubsa (siyahını say), püşkü at. Sonra qeydiyyat bağlanır, yeni adam qoşula bilmir."
        : "Ən azı 3 nəfər qoşulmalıdır."}</p>
      <div class="row"><button class="btn danger" id="draw" ${ready ? "" : "disabled"}>Püşkü at</button></div>
      <div id="drawconfirm"></div>
    </div>` : `
    <div class="admin-block">
      <h2>Püşkü ləğv et</h2>
      <p class="note" style="margin:0 0 1rem">Yalnız ciddi problem olanda (məs. biri PIN-ini unudub). Yeni püşk hamıya #${(pub?.draw_count || 0) + 1} kimi görünəcək və hər kəs zərfini yenidən açmalı olacaq.</p>
      <div class="row"><button class="btn ghost" style="color:var(--paper);box-shadow:inset 0 0 0 1.5px var(--night-3)" id="reset">Püşkü ləğv et</button></div>
      <div id="resetconfirm"></div>
    </div>`}
    <p class="note"><a href="./" style="color:var(--frost)">Oyunçu səhifəsi</a></p>`;

  view.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", () => {
    const p = people.find((x) => x.id === b.dataset.id);
    const host = view.querySelector("#rowconfirm");
    const run = async () => { const r = await act(b.dataset.act, { id: p.id }); load(r.ok ? "" : REASONS[r.reason]); };
    if (b.dataset.act === "unlock") return run();
    confirmBox(host,
      `<strong>${esc(p.name)}</strong> siyahıdan silinsin? O, istəsə yenidən qoşula bilər.`, "Sil", run);
  }));

  const d = view.querySelector("#draw");
  if (d) d.onclick = () => confirmBox(view.querySelector("#drawconfirm"),
    `${people.length} nəfər üçün püşk atılsın? Nəticəni heç kim, sən də, burada görməyəcəksən.`, "Bəli, püşkü at", async (e) => {
      e.target.disabled = true;
      e.target.innerHTML = `<span class="spin"></span>Atılır`;
      const r = await draw(key);
      load(r.ok ? "Püşk atıldı. Qrupa linki göndər." : (REASONS[r.reason] || "Püşk alınmadı."));
    });

  const rs = view.querySelector("#reset");
  if (rs) rs.onclick = () => confirmBox(view.querySelector("#resetconfirm"),
    "Püşk ləğv olunsun? Bütün zərflər silinir.", "Ləğv et", async () => {
      const r = await act("reset");
      load(r.ok ? "Püşk ləğv olundu. Problemi həll et, sonra yenidən at." : REASONS[r.reason]);
    });
}

key ? load() : login();
