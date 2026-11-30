import { rpc } from "./api.js";
import { DEMO_PASSWORD } from "./config.js";
import { generateKeyPair, wrapPrivateKey, unwrapPrivateKey, decryptWith } from "./lib/santa.js";

const view = document.getElementById("view");
const sub = document.getElementById("sub");
const ME = "gizli-santa.me";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get() { try { return localStorage.getItem(ME); } catch { return null; } },
  set(v) { try { localStorage.setItem(ME, v); } catch { /* yoxdursa olmasın */ } },
};

const REASONS = {
  qeydiyyat_bagli: "Qeydiyyat bağlanıb, püşk artıq atılıb.",
  ad_tutulub: "Bu adla artıq kimsə qoşulub. Sən idinsə, aşağıdan \"Qoşulmuşam\" ilə yoxla. Başqası idisə, təşkilatçıya yaz.",
  ad_format: "Adını yaz (2–40 hərf).",
  parol_format: "Parol ən azı 6 simvol olmalıdır.",
  acar: "Açar hazırlana bilmədi. Səhifəni yenilə və yenidən cəhd et.",
  dolu: "Siyahı doludur. Təşkilatçıya yaz.",
  yoxdur: "Bu adla qoşulan yoxdur. Adı qoşulanda necə yazmısansa, elə yaz.",
};

let state = null;

const AYLAR = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avqust", "sentyabr", "oktyabr", "noyabr", "dekabr"];
const hm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const fmtDate = (d) => `${d.getDate()} ${AYLAR[d.getMonth()]}, ${hm(d)}`;
const byName = (a, b) => a.name.localeCompare(b.name, "az");

async function load() {
  try {
    state = await rpc("santa_state");
    state.people.sort(byName);
  } catch (e) {
    sub.textContent = "Serverə qoşulmaq olmadı. İnterneti yoxla və səhifəni yenilə.";
    view.innerHTML = "";
    return;
  }
  home();
}

function joined(people) {
  if (!people.length) return `<p class="note" style="margin:0 0 2rem">Hələ heç kim qoşulmayıb. Birinci sən ol.</p>`;
  return `<div class="tally">
    <p><strong>${people.length}</strong> nəfər qoşulub</p>
    <ul class="joined">${people.map((p) => `<li>${esc(p.name)}</li>`).join("")}</ul>
  </div>`;
}

function field(id, label, type, auto, extra = "") {
  return `<label for="${id}">${label}</label>
    <input class="field" id="${id}" name="${id}" type="${type}" autocomplete="${auto}" ${extra} required>`;
}

function home() {
  const { phase, people, draw_count, drawn_at } = state;
  if (phase === "qeydiyyat") {
    sub.textContent = "Adını yaz, parol qoy. Püşkdən sonra eyni ad və parolla girib kimə hədiyyə alacağını görəcəksən.";
    view.innerHTML = `${joined(people)}<div id="form"></div>`;
    store.get() ? loginForm("check") : registerForm();
    return;
  }
  const when = drawn_at ? fmtDate(new Date(drawn_at)) : "";
  sub.textContent = `Püşk atıldı${when ? `: ${when}` : ""}${draw_count > 1 ? ` (${draw_count}-ci püşk)` : ""}. Adını və parolunu yaz, zərfi aç.`;
  view.innerHTML = `${DEMO_PASSWORD ? demoBox(people) : ""}<div id="form"></div>`;
  loginForm("open");
  if (DEMO_PASSWORD) {
    view.querySelectorAll(".demo-pick").forEach((b) => b.addEventListener("click", () => {
      const form = view.querySelector("#form form");
      form.username.value = b.dataset.name;
      form.password.value = DEMO_PASSWORD;
      form.querySelector("#go").focus();
    }));
  }
}

// Portfolio demosu: istənilən demo oyunçu kimi gir və zərfi aç.
function demoBox(people) {
  return `<div class="demo">
    <p><strong>Demo.</strong> Bir ada toxun, sonra "Zərfi gətir". Parol: <code>${esc(DEMO_PASSWORD)}</code></p>
    <p lang="en">Pick a name, then open the envelope. Password: <code>${esc(DEMO_PASSWORD)}</code></p>
    <ul class="joined">${people.map((p) => `<li><button type="button" class="demo-pick" data-name="${esc(p.name)}">${esc(p.name)}</button></li>`).join("")}</ul>
  </div>`;
}

function registerForm() {
  const host = view.querySelector("#form");
  host.innerHTML = `
    <form class="sheet" novalidate>
      <h2>Qoşul</h2>
      <p class="hint">Adını qrupdakı kimi yaz ki, hamı tanısın. Parolu unutma: onu heç kim, təşkilatçı da, bərpa edə bilməz.</p>
      ${field("username", "Adın", "text", "username", 'maxlength="40" autocapitalize="words" spellcheck="false"')}
      ${field("password", "Parol", "password", "new-password", 'minlength="6" maxlength="64"')}
      ${field("password2", "Parolu təkrar yaz", "password", "new-password", 'minlength="6" maxlength="64"')}
      <p class="err" id="err" role="alert"></p>
      <div class="row"><button class="btn" type="submit" id="go">Qoşul</button></div>
      <p class="switch">Artıq qoşulmusan? <button type="button" class="linkish" id="sw">Yoxla</button></p>
    </form>`;
  const form = host.querySelector("form");
  const err = host.querySelector("#err");
  const go = host.querySelector("#go");
  host.querySelector("#sw").onclick = () => loginForm("check");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = form.username.value.trim().replace(/\s+/g, " ");
    const a = form.password.value, b = form.password2.value;
    if (name.length < 2) { err.textContent = REASONS.ad_format; form.username.focus(); return; }
    if (a.length < 6) { err.textContent = REASONS.parol_format; form.password.focus(); return; }
    if (a !== b) { err.textContent = "İki parol eyni deyil."; form.password2.focus(); return; }
    if (state.people.some((p) => p.name.toLocaleLowerCase("az") === name.toLocaleLowerCase("az"))) {
      err.textContent = REASONS.ad_tutulub; return;
    }
    go.disabled = true; err.textContent = "";
    go.innerHTML = `<span class="spin"></span>Açar hazırlanır`;
    try {
      const { publicKey, privateKey } = await generateKeyPair();
      const pub = await crypto.subtle.exportKey("jwk", publicKey);
      const wrapped = await wrapPrivateKey(privateKey, a);
      const res = await rpc("santa_register", { p_name: name, p_pass: a, p_pubkey: pub, p_wrapped: wrapped });
      if (!res.ok) throw new Error(REASONS[res.reason] || "Qoşulmaq olmadı.");
      store.set(res.name);
      sub.textContent = "Hazırsan.";
      view.innerHTML = `<div class="done-card">
        <h2>${esc(res.name)}, qoşuldun</h2>
        <p class="note">Telefonun parolu yadda saxlamağı təklif etsə, saxla. Püşk atılanda bu linki yenidən aç, adını və parolunu yaz, zərfi aç.</p>
        <div class="row" style="margin-top:1.25rem"><button class="btn light" id="ok">Kimlər qoşulub</button></div>
      </div>`;
      view.querySelector("#ok").onclick = load;
    } catch (ex) {
      err.textContent = ex.message;
      go.disabled = false; go.textContent = "Qoşul";
    }
  });
  form.username.focus();
}

// mode "check": püşkdən əvvəl qoşulduğunu yoxlamaq; "open": püşkdən sonra zərfi açmaq
function loginForm(mode) {
  const host = view.querySelector("#form");
  const open = mode === "open";
  const remembered = store.get() || "";
  host.innerHTML = `
    <form class="sheet" novalidate>
      <h2>${open ? "Giriş" : "Qoşulmuşam"}</h2>
      <p class="hint">${open ? "Qoşulanda yazdığın ad və parol." : "Ad və parolunu yaz, qeydiyyatın yerindədirmi yoxlayaq."}</p>
      ${field("username", "Adın", "text", "username", `maxlength="40" autocapitalize="words" spellcheck="false" value="${esc(remembered)}"`)}
      ${field("password", "Parol", "password", "current-password", 'maxlength="64"')}
      <p class="err" id="err" role="alert"></p>
      <div class="row"><button class="btn" type="submit" id="go">${open ? "Zərfi gətir" : "Yoxla"}</button></div>
      ${open ? "" : `<p class="switch">Hələ qoşulmamısan? <button type="button" class="linkish" id="sw">Qoşul</button></p>`}
    </form>`;
  const form = host.querySelector("form");
  const err = host.querySelector("#err");
  const go = host.querySelector("#go");
  const label = go.textContent;
  const sw = host.querySelector("#sw");
  if (sw) sw.onclick = () => { store.set(""); registerForm(); };
  (remembered ? form.password : form.username).focus();
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = form.username.value.trim();
    const pass = form.password.value;
    if (!name || !pass) { err.textContent = "Ad və parolu yaz."; return; }
    go.disabled = true; err.textContent = "";
    go.innerHTML = `<span class="spin"></span>Yoxlanır`;
    try {
      const res = await rpc("santa_login", { p_name: name, p_pass: pass });
      if (!res.ok) {
        if (res.reason === "pin") throw new Error(`Parol səhvdir. ${res.left} cəhdin qaldı.`);
        if (res.reason === "kilid") throw new Error(`Çox səhv cəhd oldu. Saat ${hm(new Date(res.until))}-dən sonra yenidən yoxla.`);
        throw new Error(REASONS[res.reason] || "Girmək olmadı.");
      }
      store.set(res.name);
      if (res.phase !== "bitdi" || !res.ciphertext) {
        sub.textContent = "Hər şey qaydasındadır.";
        view.innerHTML = `<div class="done-card">
          <h2>${esc(res.name)}, sən siyahıdasan</h2>
          <p class="note">Püşk hələ atılmayıb. Atılanda bu linki yenidən aç.</p>
          <div class="row" style="margin-top:1.25rem"><button class="btn light" id="ok">Kimlər qoşulub</button></div>
        </div>`;
        view.querySelector("#ok").onclick = load;
        return;
      }
      go.innerHTML = `<span class="spin"></span>Zərf açılır`;
      const key = await unwrapPrivateKey(res.wrapped, pass);
      const target = await decryptWith(key, res.ciphertext);
      envelope(res.name, target);
    } catch (ex) {
      err.textContent = ex.message;
      go.disabled = false; go.textContent = label;
    }
  });
}

function envelope(me, target) {
  sub.textContent = `${me}, zərf sənindir.`;
  view.innerHTML = `
    <div class="env-wrap">
      <div class="envelope" id="env">
        <div class="env-back"></div>
        <div class="letter" aria-hidden="true">
          <small>Hədiyyəni bu adama alırsan</small>
          <strong id="target"></strong>
        </div>
        <div class="env-front"></div>
        <div class="env-flap"></div>
        <button class="seal" id="seal" aria-describedby="seal-label">
          <svg class="ring" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="46"/></svg>
          <span aria-hidden="true">GS</span>
          <span class="visually-hidden">Zərfi aç</span>
        </button>
      </div>
      <p class="seal-label" id="seal-label">Möhürü basılı saxla</p>
      <div class="after" id="after">
        <p id="countdown"></p>
        <div class="row"><button class="btn light" id="hide">Gizlət</button></div>
      </div>
      <p class="visually-hidden" id="sr" aria-live="assertive"></p>
    </div>`;
  const env = view.querySelector("#env");
  const seal = view.querySelector("#seal");
  const ring = seal.querySelector("circle");
  const label = view.querySelector("#seal-label");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const HOLD = reduced ? 1 : 1100;
  let start = 0, raf = 0, opened = false, timer = 0, holdTimer = 0;

  const setRing = (p) => { ring.style.strokeDashoffset = String(289 * (1 - p)); };

  function tick(t) {
    setRing(Math.min(1, (t - start) / HOLD));
    raf = requestAnimationFrame(tick);
  }
  function press(e) {
    if (opened || holdTimer) return;
    e.preventDefault();
    seal.classList.add("holding");
    label.textContent = "Saxla…";
    start = performance.now();
    raf = requestAnimationFrame(tick);
    holdTimer = setTimeout(open, HOLD);
  }
  function release() {
    if (opened) return;
    clearTimeout(holdTimer); holdTimer = 0;
    cancelAnimationFrame(raf);
    seal.classList.remove("holding");
    setRing(0);
    label.textContent = "Möhürü basılı saxla";
  }
  function open() {
    opened = true;
    cancelAnimationFrame(raf);
    setRing(1);
    view.querySelector("#target").textContent = target;
    view.querySelector("#sr").textContent = `Hədiyyəni ${target} üçün alırsan.`;
    env.classList.add("open");
    label.textContent = "";
    if (navigator.vibrate) navigator.vibrate(30);
    const after = view.querySelector("#after");
    after.classList.add("show");
    const hide = view.querySelector("#hide");
    setTimeout(() => hide.focus(), reduced ? 0 : 1200);
    let left = 30;
    const cd = view.querySelector("#countdown");
    cd.textContent = `${left} saniyəyə gizlənəcək`;
    timer = setInterval(() => {
      left -= 1;
      cd.textContent = `${left} saniyəyə gizlənəcək`;
      if (left <= 0) close();
    }, 1000);
    hide.onclick = close;
  }
  function close() {
    clearInterval(timer);
    view.innerHTML = "";
    load();
  }

  seal.addEventListener("pointerdown", press);
  ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => seal.addEventListener(ev, release));
  seal.addEventListener("contextmenu", (e) => e.preventDefault());
  seal.addEventListener("keydown", (e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) press(e); });
  seal.addEventListener("keyup", (e) => { if (e.key === " " || e.key === "Enter") release(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && opened) close(); }, { once: true });
  seal.focus();
}

load();
