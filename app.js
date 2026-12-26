/* Cogitator phone app: game-day companion and everything from the PC. Works offline. */
"use strict";

const KEY_PKG = "cog.pkg", KEY_GAME = "cog.game", KEY_HIST = "cog.history", KEY_BOARD = "cog.boards";
const $ = (s, el = document) => el.querySelector(s);
const view = $("#view");

const MONTHS = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"];
// 2026-03-02 -> 02MAR2026 (dates inside any text too)
function showDate(t) {
  return String(t ?? "").replace(/(\d{4})-(\d{2})-(\d{2})(?!\d)/g, (m, y, mo, d) =>
    (+mo >= 1 && +mo <= 12) ? `${d}${MONTHS[+mo - 1]}${y}` : m);
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function load(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch (e) { toast("Phone storage is full - delete old games in History."); return false; }
}
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast._h); toast._h = setTimeout(() => t.classList.remove("show"), 2600);
}
function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }

let pkg = load(KEY_PKG, null);
let game = load(KEY_GAME, null);

function lists() { return (pkg && pkg.lists) || []; }
function listById(id) { return lists().find(l => String(l.id) === String(id)); }

/* ------------------------------------------------------------------ import */
$("#file").addEventListener("change", async ev => {
  const f = ev.target.files[0];
  ev.target.value = "";
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (data.format === "cogitator-mirror") return await importMirrorFile(data);
    if (data.format !== "cogitator-phone") throw new Error("That isn't a Cogitator phone file.");
    if (!Array.isArray(data.lists)) throw new Error("The file has no army lists.");
    pkg = data;
    if (save(KEY_PKG, pkg)) toast(`Imported ${data.lists.length} list${data.lists.length === 1 ? "" : "s"}.`);
    go("#/");
  } catch (e) { toast("Import failed: " + e.message); }
});
function pickFile() { $("#file").click(); }

/* ------------------------------------------------------------------ screen wake lock */
let wakeLock = null, wantWake = false;
async function setWake(on) {
  wantWake = on;
  try {
    if (on && "wakeLock" in navigator) { wakeLock = await navigator.wakeLock.request("screen"); }
    else if (wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) { if (on) toast("This phone can't keep the screen on from the app."); }
  $("#wake").classList.toggle("on", !!wakeLock);
}
$("#wake").addEventListener("click", () => { setWake(!wakeLock); toast(wakeLock ? "Screen stays on" : "Screen can sleep"); });
document.addEventListener("visibilitychange", () => { if (wantWake && document.visibilityState === "visible") setWake(true); });

/* ------------------------------------------------------------------ one-tap import from the PC's Wi-Fi page */
function b64urlBytes(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function importFromHash() {
  if (!location.hash.startsWith("#import=")) return false;
  const raw = location.hash.slice(8);
  history.replaceState(null, "", location.pathname + "#/");
  try {
    const stream = new Blob([b64urlBytes(raw)]).stream().pipeThrough(new DecompressionStream("gzip"));
    const data = JSON.parse(await new Response(stream).text());
    if (data.format !== "cogitator-phone" || !Array.isArray(data.lists)) throw new Error("not a Cogitator package");
    pkg = data;
    if (save(KEY_PKG, pkg)) toast(`Imported ${data.lists.length} list${data.lists.length === 1 ? "" : "s"} from your PC.`);
  } catch (e) { toast("Import failed: " + e.message + ". Use Download + Import instead."); }
  return true;
}

/* ------------------------------------------------------------------ routing */
window.addEventListener("hashchange", async () => { await importFromHash(); handleSyncHash(); render(); });
$("#back").addEventListener("click", () => history.length > 1 ? history.back() : go("#/"));

function header(title, back) {
  $("#title").textContent = title;
  $("#back").hidden = !back;
}

function render() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  document.querySelector(".counters")?.remove();
  window.scrollTo(0, 0);
  if (parts[0] === "list" && listById(parts[1])) return renderList(listById(parts[1]), parts[2] || "game");
  if (parts[0] === "history") return renderHistory();
  if (parts[0] === "data") return renderData(parts.slice(1));
  return renderHome();
}

/* ------------------------------------------------------------------ home */
function renderHome() {
  header("Cogitator", false);
  let h = "";
  if (!pkg) {
    h += `<div class="empty"><p><b>No army lists yet.</b></p><p>On your PC: Print &amp; Phone &rarr; Start Wi-Fi sync,
      scan the QR code with this phone and tap <b>Sync with Cogitator app</b>.</p></div>`;
  }
  if (game && listById(game.listId)) {
    h += `<div class="card"><b>Game in progress</b><div class="muted">${esc(game.listName)} vs ${esc(game.opponent || "opponent")}
      &middot; ${esc(stepLabel(listById(game.listId), game.step))}</div>
      <button class="btn primary" onclick="go('#/list/${game.listId}/game')">Continue game</button></div>`;
  }
  if (pkg) {
    h += `<h2>Army lists</h2>`;
    for (const l of lists()) {
      const pts = l.points_label ? ` &middot; ${l.points}/${l.limit} ${esc(l.points_label)}` : "";
      const probs = (l.problems || []).length ? ` <span class="tag warn">${l.problems.length} check${l.problems.length > 1 ? "s" : ""}</span>` : "";
      h += `<div class="card" onclick="go('#/list/${l.id}/game')" role="button">
        <b>${esc(l.name)}</b>${probs}<div class="muted">${esc(l.system)}${l.edition ? " (" + esc(l.edition) + ")" : ""}
        &middot; ${esc(l.faction)}${pts}</div></div>`;
    }
    h += `<p class="muted">Lists from ${esc((pkg.exported_at || "").replace("T", " "))}. Import again after changing them on the PC.</p>`;
  }
  h += `<button class="btn primary" onclick="go('#/data')">Everything: rules, books, events, catalogue, painting</button>
        <button class="btn" onclick="pickFile()">Import from PC (file)</button>
        <button class="btn" onclick="go('#/history')">Game history</button>`;
  view.innerHTML = h;
}

/* ------------------------------------------------------------------ list screens */
function renderList(l, tab) {
  header(l.name, true);
  const tabs = [["game", "Game"], ["board", "Board"], ["units", "Units"], ["checklist", "Checklist"], ["rules", "Rules"]];
  let h = `<div class="tabs">${tabs.map(([k, n]) =>
    `<button class="${k === tab ? "sel" : ""}" onclick="go('#/list/${l.id}/${k}')">${n}</button>`).join("")}</div>`;
  view.innerHTML = h + `<div id="pane"></div>`;
  const pane = $("#pane");
  if (tab === "units") pane.innerHTML = unitsHtml(l);
  else if (tab === "checklist") pane.innerHTML = checklistHtml(l);
  else if (tab === "rules") pane.innerHTML = rulesHtml(l);
  else if (tab === "board") renderBoard(l, pane);
  else renderGame(l, pane);
}

function freqTag(f) {
  return f ? `<span class="tag">once per ${esc(f)}</span>` : "";
}

function itemText(it) {
  const cost = it.cost ? ` <span class="tag">${esc(it.cost)}</span>` : "";
  return `<b>${esc(it.unit)}</b> &middot; <b>${esc(it.name)}</b>${cost}${freqTag(it.frequency)}
    <div class="x">${esc(it.text)}</div>`;
}

function unitsHtml(l) {
  let h = "";
  for (const u of l.units) {
    const lead = u.attached_to ? l.units.find(x => x.entry_id === u.attached_to) : null;
    const stats = l.unit_stats.filter(s => s in u.stats).concat(Object.keys(u.stats).filter(s => !l.unit_stats.includes(s)));
    h += `<div class="card"><b>${esc(u.name)}</b>${u.models > 1 ? ` (${u.models})` : ""}${u.warlord ? ' <span class="tag">Warlord</span>' : ""}${u.unchecked ? ' <span class="tag" style="background:#b22222;color:#fff">Stats not checked</span>' : ""}
      ${l.points_label ? `<span class="muted"> &middot; ${u.points} ${esc(l.points_label)}</span>` : ""}
      ${lead ? `<div class="muted">Leading ${esc(lead.name)}</div>` : ""}
      ${u.enhancement ? `<div class="muted">Enhancement: ${esc(u.enhancement)}</div>` : ""}
      ${(u.model_types || []).length ? `<details><summary class="muted">Models</summary>${u.model_types.map(m =>
        `<div>${m.count} ${esc(m.name)}${m.wargear ? ` <span class="muted">&middot; ${esc(m.wargear)}</span>` : ""}</div>`).join("")}</details>` : ""}`;
    const profs = (u.profiles || []).filter(p => p.stats && Object.keys(p.stats).length);
    if (profs.length > 1) {
      // a stat line for every kind of model (older editions, characters with bodyguards)
      const pn = l.unit_stats.filter(s => profs.some(p => s in p.stats));
      profs.forEach(p => Object.keys(p.stats).forEach(k => { if (!pn.includes(k)) pn.push(k); }));
      h += `<table class="stats w"><tr><th>Model</th>${pn.map(s => `<th>${esc(s)}</th>`).join("")}</tr>${profs.map(p =>
        `<tr><td>${esc(p.name)}</td>${pn.map(s => `<td>${esc(p.stats[s] ?? "-")}</td>`).join("")}</tr>`).join("")}</table>`;
    } else if (stats.length) {
      h += `<table class="stats"><tr>${stats.map(s => `<th>${esc(s)}</th>`).join("")}</tr>
        <tr>${stats.map(s => `<td>${esc(u.stats[s])}</td>`).join("")}</tr></table>`;
    }
    const wt = (u.wound_table || []).filter(r => r.stats && Object.keys(r.stats).length);
    if (wt.length) {
      const wn = [];
      wt.forEach(r => Object.keys(r.stats).forEach(k => { if (!wn.includes(k)) wn.push(k); }));
      h += `<table class="stats w"><tr><th>Wounds left</th>${wn.map(s => `<th>${esc(s)}</th>`).join("")}</tr>${wt.map(r =>
        `<tr><td>${esc(r.remaining)}</td>${wn.map(s => `<td>${esc(r.stats[s] ?? "")}</td>`).join("")}</tr>`).join("")}</table>`;
    }
    if (u.weapons.length) {
      const cols = [];
      u.weapons.forEach(w => Object.keys(w.profile).forEach(k => { if (!cols.includes(k)) cols.push(k); }));
      h += `<table class="stats w"><tr><th>Weapon</th>${cols.map(c => `<th>${esc(c)}</th>`).join("")}</tr>`;
      for (const w of u.weapons) {
        h += `<tr><td>${esc(w.name)}${w.count ? " x" + w.count : ""}${w.keywords.length ? `<div class="kw">${esc(w.keywords.join(", "))}</div>` : ""}</td>
          ${cols.map(c => `<td>${esc(w.profile[c] ?? "")}</td>`).join("")}</tr>`;
      }
      h += `</table>`;
    }
    for (const a of u.abilities) h += `<div style="margin:6px 0;white-space:pre-line"><b>${esc(a.name)}:</b> <span class="muted">${esc(a.text)}</span></div>`;
    for (const s of u.synergies) h += `<div class="syn ${s.kind === "warning" ? "warning" : ""}"><b>${esc(s.title)}</b> &ndash; ${esc(s.text)}</div>`;
    if (u.roles.length) h += `<div class="kw">Roles: ${esc(u.roles.join(", "))}</div>`;
    if (u.keywords.length) h += `<div class="kw">Keywords: ${esc(u.keywords.join(", "))}</div>`;
    h += `</div>`;
  }
  return h || `<div class="empty">No units in this list.</div>`;
}

function rulesHtml(l) {
  if (!l.rules.length) return `<div class="empty">No army rules, stratagems or enhancements entered for this faction.</div>`;
  let h = "";
  for (const kind of ["Army rule", "Detachment rule", "Stratagem", "Enhancement"]) {
    const rs = l.rules.filter(r => r.kind === kind);
    if (!rs.length) continue;
    h += `<h2>${esc(kind)}s</h2>`;
    for (const r of rs) h += `<div class="card"><b>${esc(r.name)}</b>${r.cost ? ` <span class="tag">${esc(r.cost)}</span>` : ""}
      ${r.detachment ? `<div class="muted">${esc(r.detachment)}</div>` : ""}<div class="x" style="margin-top:4px">${esc(r.text)}</div></div>`;
  }
  return h;
}

function checklistHtml(l) {
  const c = l.checklist;
  const block = items => items.map(it => `<div class="item"><div class="t">${itemText(it)}</div></div>`).join("");
  let h = "";
  if ((l.problems || []).length) h += `<div class="reminder"><b>List checks:</b><br>${l.problems.map(esc).join("<br>")}</div>`;
  if ((l.shortfalls || []).length) h += `<div class="reminder"><b>Shortfalls:</b> ${l.shortfalls.map(s => esc(`${s.role} ${s.have}/${s.need}`)).join(", ")}</div>`;
  h += `<h2>Before the battle</h2><div class="card">${block(c.pregame) || '<span class="muted">Nothing tagged.</span>'}</div>`;
  h += `<h2>Your turn</h2>`;
  for (const [ph, items] of Object.entries(c.own)) h += `<h3>${esc(ph)}</h3><div class="card">${block(items)}</div>`;
  h += `<h2>Opponent's turn</h2>`;
  for (const [ph, items] of Object.entries(c.opponent)) h += `<h3>${esc(ph)}</h3><div class="card">${block(items)}</div>`;
  if (c.passive.length) h += `<h2>Always on</h2><div class="card">${block(c.passive)}</div>`;
  if (c.synergies.length) h += `<h2>Synergies</h2><div class="card">${c.synergies.map(s => `<div class="syn ${s.kind === "warning" ? "warning" : ""}"><b>${esc(s.title)}</b> &ndash; ${esc(s.text)}</div>`).join("")}</div>`;
  return h;
}

/* ------------------------------------------------------------------ game */
function steps(l) {
  const c = l.checklist, out = [{ type: "pregame" }];
  const rounds = l.battle_rounds || 5;
  for (let r = 1; r <= rounds; r++) {
    if (l.alternating) {
      for (const p of c.phases) out.push({ type: "phase", round: r, side: "both", phase: p });
    } else {
      const order = game && game.firstPlayer === "opp" ? ["opp", "me"] : ["me", "opp"];
      for (const side of order) {
        const phases = side === "me" ? c.phases : c.opponent_phases;
        for (const p of phases) out.push({ type: "phase", round: r, side, phase: p });
      }
    }
  }
  out.push({ type: "end" });
  return out;
}

function stepLabel(l, i) {
  const s = steps(l)[i];
  if (!s) return "";
  if (s.type === "pregame") return "Before the battle";
  if (s.type === "end") return "Game over";
  const who = s.side === "me" ? "Your turn" : s.side === "opp" ? "Opponent's turn" : "";
  return `Round ${s.round} ${who ? "· " + who + " " : ""}· ${s.phase}`;
}

function saveGame() { save(KEY_GAME, game); }

function renderGame(l, pane) {
  if (!game || String(game.listId) !== String(l.id)) {
    const other = game && listById(game.listId);
    pane.innerHTML = `${other ? `<div class="reminder">A game with <b>${esc(game.listName)}</b> is in progress. Starting a new one replaces it.</div>` : ""}
      <div class="card"><h3>Start a game</h3>
      <label class="muted">Opponent</label><input id="opp" type="text" placeholder="Name">
      <label class="muted">Their army</label><input id="oppf" type="text" placeholder="Faction">
      ${l.alternating ? "" : `<label class="muted">Who goes first?</label>
      <select id="first"><option value="me">I go first</option><option value="opp">Opponent goes first</option></select>`}
      <button class="btn primary" id="startg">Start game</button></div>`;
    $("#startg").onclick = () => {
      game = { listId: l.id, listName: l.name, opponent: $("#opp").value.trim(), oppFaction: $("#oppf").value.trim(),
        firstPlayer: $("#first") ? $("#first").value : "me", started: new Date().toISOString(), step: 0, cp: 0,
        vp: {}, oppvp: {}, done: {}, used: {}, unitNotes: {}, notes: "" };
      saveGame(); render();
    };
    return;
  }
  const seq = steps(l);
  game.step = Math.max(0, Math.min(game.step, seq.length - 1));
  const s = seq[game.step];
  let h = `<div class="phasebar"><button id="prev" ${game.step === 0 ? "disabled" : ""}>&#8592;</button>
    <div class="mid"><div class="r">${s.type === "phase" ? `Round ${s.round}${s.side === "me" ? " · Your turn" : s.side === "opp" ? " · Opponent's turn" : ""}` : "&nbsp;"}</div>
    <div class="p">${esc(s.type === "pregame" ? "Before the battle" : s.type === "end" ? "Game over" : s.phase)}</div></div>
    <button id="next" ${game.step === seq.length - 1 ? "disabled" : ""}>&#8594;</button></div>`;
  if (s.type === "pregame") {
    h += l.checklist.pregame.length ? itemsHtml(l.checklist.pregame, "pre")
      : `<div class="empty">Nothing tagged for deployment.</div>`;
    h += `<p class="muted">Deploy, then tap &#8594; to start round 1.</p>`;
  } else if (s.type === "phase") {
    const firstOfRound = seq.findIndex(x => x.type === "phase" && x.round === s.round) === game.step;
    if (firstOfRound) h += remindersHtml(l, s.round);
    let items = [];
    if (s.side === "me" || s.side === "both") items = items.concat(l.checklist.own[s.phase] || []);
    if (s.side === "opp" || s.side === "both") items = items.concat((l.checklist.opponent[s.phase] || []).map(x => ({ ...x, _react: true })));
    const anyKey = s.side === "opp" ? "opponent" : "own";
    const any = (l.checklist[anyKey]["Any phase"] || []);
    h += itemsHtml(items, `${s.round}|${s.side}|${s.phase}`, s.round);
    if (any.length) h += `<h3 class="muted">Any phase</h3>` + itemsHtml(any, `${s.round}|${s.side}|any`, s.round);
    if (!items.length && !any.length) h += `<div class="empty">Nothing to remember in this phase.</div>`;
    const leaders = (l.checklist.synergies || []).filter(x => x.kind !== "warning");
    if (leaders.length && /shoot|fight|combat|assault|firefight/i.test(s.phase) && s.side !== "opp") {
      h += `<h3 class="muted">Buffs to apply</h3>` + leaders.map(x => `<div class="syn"><b>${esc(x.title)}</b> &ndash; ${esc(x.text)}</div>`).join("");
    }
  } else {
    h += endHtml(l);
  }
  h += `<button class="btn danger" id="quit" style="margin-top:28px">Abandon this game</button>`;
  pane.innerHTML = h;
  $("#prev").onclick = () => { game.step--; saveGame(); render(); };
  $("#next").onclick = () => { game.step++; saveGame(); render(); };
  $("#quit").onclick = () => { if (confirm("Abandon this game? Nothing will be saved.")) { game = null; localStorage.removeItem(KEY_GAME); go("#/"); } };
  pane.querySelectorAll("[data-k]").forEach(b => b.onclick = () => toggle(b.dataset.k, b.dataset.f));
  if (s.type === "end") wireEnd(l);
  else countersBar(l, s.type === "phase" ? s.round : 1);
}

function remindersHtml(l, round) {
  const r = l.checklist.round_reminders || {};
  const list = round === 0 ? [] : (r.every || []).concat(r[String(round)] || []);
  const once = (l.checklist.once_per_battle || []).filter(it => !game.used[`b|${it.unit}|${it.name}`]);
  let h = "";
  if (list.length) h += `<div class="reminder"><b>Round ${round}</b><br>${list.map(esc).join("<br>")}</div>`;
  if (once.length && round > 0) h += `<div class="reminder">Once-per-battle still available: ${once.map(it => esc(it.name)).join(", ")}</div>`;
  return h;
}

function itemsHtml(items, scope, round) {
  return `<div class="card">` + items.map(it => {
    const f = it.frequency;
    let key, used;
    if (f === "battle") { key = `b|${it.unit}|${it.name}`; used = game.used[key]; }
    else if (f === "round") { key = `r${round}|${it.unit}|${it.name}`; used = game.used[key]; }
    else { key = `${scope}|${it.unit}|${it.name}`; used = game.done[key]; }
    const cls = used ? (f === "battle" || f === "round" ? "check used" : "check on") : "check";
    const mark = used ? (f === "battle" || f === "round" ? "&#10007;" : "&#10003;") : "";
    const react = it._react ? ' <span class="tag warn">reaction</span>' : "";
    return `<div class="item"><button class="${cls}" data-k="${esc(key)}" data-f="${f === "battle" || f === "round" ? "used" : "done"}"
      aria-label="tick">${mark}</button><div class="t">${itemText(it)}${react}</div></div>`;
  }).join("") + `</div>`;
}

function toggle(key, field) {
  game[field][key] = !game[field][key];
  if (!game[field][key]) delete game[field][key];
  saveGame(); render();
}

function localDate() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function sum(o) { return Object.values(o || {}).reduce((a, b) => a + (Number(b) || 0), 0); }

function countersBar(l, round) {
  const bar = document.createElement("div");
  bar.className = "counters";
  const mk = (label, val, id) => `<div class="counter"><div class="lbl">${label}</div><div class="v">${val}</div>
    <div class="pm"><button data-c="${id}" data-d="-1">&minus;</button><button data-c="${id}" data-d="1">+</button></div></div>`;
  bar.innerHTML = (l.uses_cp ? mk(esc(l.cp_name || "CP"), game.cp, "cp") : "") +
    mk(`My VP (R${round}: ${game.vp[round] || 0})`, sum(game.vp), "vp") + mk("Opponent VP", sum(game.oppvp), "oppvp");
  bar.querySelectorAll("button").forEach(b => b.onclick = () => {
    const d = Number(b.dataset.d), c = b.dataset.c;
    if (c === "cp") game.cp = Math.max(0, game.cp + d);
    else game[c][round] = Math.max(0, (game[c][round] || 0) + d);
    saveGame(); render();
  });
  document.body.appendChild(bar);
}

function endHtml(l) {
  const me = sum(game.vp), them = sum(game.oppvp);
  const auto = me > them ? "Win" : me < them ? "Loss" : "Draw";
  let h = `<div class="card"><h3>Result</h3><div class="muted">You ${me} &ndash; ${them} opponent</div>
    <select id="res">${["Win", "Loss", "Draw"].map(r => `<option ${r === (game.result || auto) ? "selected" : ""}>${r}</option>`).join("")}</select>
    <label class="muted">Notes</label><textarea id="gnotes">${esc(game.notes || "")}</textarea></div>
    <h2>How did each unit do?</h2>`;
  for (const u of l.units) {
    const n = game.unitNotes[u.entry_id] || {};
    h += `<div class="card"><b>${esc(u.name)}</b><div class="stars" data-u="${u.entry_id}">${[1, 2, 3, 4, 5].map(i =>
      `<button class="${(n.rating || 0) >= i ? "on" : ""}" data-r="${i}">&#9733;</button>`).join("")}</div>
      <input type="text" data-note="${u.entry_id}" placeholder="Note (optional)" value="${esc(n.note || "")}"></div>`;
  }
  h += `<button class="btn primary" id="finish">Save game &amp; send to PC</button>
    <p class="muted">Saves the game log as a file. Send it with the Upload button on the PC's Wi-Fi sync page, or share it to Drive/email
    and use Games &rarr; Import game log file on the PC.</p>`;
  return h;
}

function wireEnd(l) {
  document.querySelectorAll(".stars").forEach(div => div.querySelectorAll("button").forEach(b => b.onclick = () => {
    const u = div.dataset.u; game.unitNotes[u] = game.unitNotes[u] || {};
    game.unitNotes[u].rating = Number(b.dataset.r); saveGame(); render();
  }));
  document.querySelectorAll("[data-note]").forEach(inp => inp.onchange = () => {
    const u = inp.dataset.note; game.unitNotes[u] = game.unitNotes[u] || {}; game.unitNotes[u].note = inp.value; saveGame();
  });
  $("#res").onchange = e => { game.result = e.target.value; saveGame(); };
  $("#gnotes").onchange = e => { game.notes = e.target.value; saveGame(); };
  $("#finish").onclick = () => finishGame(l);
}

function gameLog(l) {
  const rounds = [];
  for (let r = 1; r <= (l.battle_rounds || 5); r++) rounds.push({ round: r, vp: game.vp[r] || 0, opp_vp: game.oppvp[r] || 0 });
  return {
    format: "cogitator-game", version: 1, list_id: l.id, list_name: l.name, date: localDate(),
    started: game.started, opponent: game.opponent, opponent_faction: game.oppFaction,
    result: $("#res") ? $("#res").value : game.result, my_score: sum(game.vp), their_score: sum(game.oppvp),
    cp_left: game.cp, rounds, used: Object.keys(game.used),
    unit_notes: l.units.map(u => ({ entry_id: u.entry_id, name: u.name, rating: (game.unitNotes[u.entry_id] || {}).rating || 0,
      note: (game.unitNotes[u.entry_id] || {}).note || "" })),
    notes: $("#gnotes") ? $("#gnotes").value : game.notes,
    boards: (l.boards || []).filter(x => boards[String(x.game_id)]).map(x => ({ game_id: x.game_id, tokens: boards[String(x.game_id)].tokens })),
  };
}

async function shareOrDownload(log) {
  const name = `cogitator-game-${log.date}-${Date.now() % 100000}.json`;
  const blob = new Blob([JSON.stringify(log, null, 1)], { type: "application/json" });
  const file = new File([blob], name, { type: "application/json" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: "Cogitator game log" }); return true; }
    catch (e) { if (e.name === "AbortError") return false; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}

async function finishGame(l) {
  const log = gameLog(l);
  const hist = load(KEY_HIST, []);
  hist.unshift(log);
  save(KEY_HIST, hist.slice(0, 100));
  game = null; localStorage.removeItem(KEY_GAME);
  await shareOrDownload(log);
  toast("Game saved. It's also kept in Game history.");
  go("#/history");
}

/* ------------------------------------------------------------------ history */
function renderHistory() {
  header("Game history", true);
  const hist = load(KEY_HIST, []);
  if (!hist.length) { view.innerHTML = `<div class="empty">No finished games yet.</div>`; return; }
  view.innerHTML = hist.map((g, i) => `<div class="card"><b>${esc(showDate(g.date))} &middot; ${esc(g.list_name)}</b>
    <div class="muted">vs ${esc(g.opponent || "?")} (${esc(g.opponent_faction || "?")}) &middot; ${esc(g.result)} ${g.my_score}-${g.their_score}</div>
    <div class="row"><button class="btn" data-send="${i}">Send again</button><button class="btn danger" data-del="${i}">Delete</button></div></div>`).join("");
  view.querySelectorAll("[data-send]").forEach(b => b.onclick = () => shareOrDownload(hist[Number(b.dataset.send)]));
  view.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
    if (!confirm("Delete this game from the phone?")) return;
    hist.splice(Number(b.dataset.del), 1); save(KEY_HIST, hist); renderHistory();
  });
}

/* ------------------------------------------------------------------ board (layout, tokens, clock, AI) */
let boards = load(KEY_BOARD, {});
let boardSel = null, measuring = false, measureA = null, curBoardId = null;
function saveBoards() { save(KEY_BOARD, boards); }

function corners(p) {
  if (p.points && p.points.length) return p.points;
  const a = (p.rot || 0) * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), w = p.w / 2, h = p.h / 2;
  return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([dx, dy]) => [p.x + dx * ca - dy * sa, p.y + dx * sa + dy * ca]);
}

function boardState(b) {
  const k = String(b.game_id);
  if (!boards[k] || boards[k].updated !== b.updated) {
    // first time (or the PC sent a newer board): start from the PC's positions, keep the phone's clock
    const old = boards[k] || {};
    boards[k] = { updated: b.updated, tokens: JSON.parse(JSON.stringify(b.tokens || [])), clockUsed: old.clockUsed || 0,
      clockStart: old.clockStart || null };
    saveBoards();
  }
  return boards[k];
}

function clockMinutes(st) { return st.clockUsed + (st.clockStart ? (Date.now() - st.clockStart) / 60000 : 0); }
function hm(m) { m = Math.max(0, m); return `${Math.floor(m / 60)}:${String(Math.floor(m % 60)).padStart(2, "0")}`; }
function toMin(t) { const [h, m] = String(t).split(":").map(Number); return h * 60 + m; }

function clockText(b, st) {
  const used = clockMinutes(st);
  if (!b.clock || !b.clock.length) return used ? `${hm(used)} played` : "Clock not started";
  const total = toMin(b.clock[0].remaining), rem = total - used;
  const next = b.clock.find(r => toMin(r.remaining) < rem);
  return `<b>${hm(rem)}</b> left` + (next ? ` &middot; by ${esc(next.remaining)}: ${esc(next.label)}` : "");
}

function renderBoard(l, pane) {
  const list = l.boards || [];
  if (!list.length) {
    pane.innerHTML = `<div class="empty"><p><b>No board for this list yet.</b></p><p>On the PC: Events &rarr; Games on the board
      &rarr; New game, then sync again. The layout, both armies and the event clock come across.</p></div>`;
    return;
  }
  if (!list.find(b => String(b.game_id) === String(curBoardId))) curBoardId = list[0].game_id;
  const b = list.find(x => String(x.game_id) === String(curBoardId));
  const st = boardState(b);
  const W = b.board.board_w || 44, H = b.board.board_h || 60;
  let h = "";
  if (list.length > 1) h += `<select id="bsel">${list.map(x => `<option value="${x.game_id}" ${x === b ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>`;
  h += `<div class="card"><div class="muted">${esc(b.layout_name)} &middot; you are the ${esc(b.my_side)}${b.mission ? " &middot; " + esc(b.mission) : ""}</div>
    <div id="clock">${clockText(b, st)}</div>
    <div class="row"><button class="btn" id="clk">${st.clockStart ? "Pause clock" : "Start clock"}</button>
    <button class="btn" id="meas">${measuring ? "Measuring: tap 2 points" : "Measure"}</button></div></div>`;
  h += `<svg id="board" viewBox="-0.5 -0.5 ${W + 1} ${H + 1}" style="width:100%;max-height:72vh;touch-action:none;background:#efe8d6;border-radius:6px">`;
  h += `<rect x="0" y="0" width="${W}" height="${H}" fill="#efe8d6" stroke="#333" stroke-width="0.2"/>`;
  for (const [side, col] of [["attacker", "#c62828"], ["defender", "#1565c0"]])
    for (const r of (b.board.zones || {})[side] || []) h += `<rect x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}" fill="${col}" fill-opacity="0.35"/>`;
  for (const p of b.board.terrain || []) {
    const pts = corners(p).map(q => q.join(",")).join(" ");
    h += `<polygon points="${pts}" fill="#cfc8b8" stroke="${p.density === "light" ? "#f9a825" : "#2e7d32"}" stroke-width="0.25"/>`;
  }
  for (const o of b.board.objectives || []) {
    const col = o.side === "attacker" ? "#c62828" : o.side === "defender" ? "#1565c0" : "#00897b";
    h += o.kind === "expansion"
      ? `<polygon points="${o.x},${o.y - 0.8} ${o.x + 0.8},${o.y} ${o.x},${o.y + 0.8} ${o.x - 0.8},${o.y}" fill="${col}" stroke="#fff" stroke-width="0.15"/>`
      : `<circle cx="${o.x}" cy="${o.y}" r="0.8" fill="${col}" stroke="#fff" stroke-width="0.15"/>`;
  }
  for (const t of st.tokens) {
    if (t.x == null || t.reserve || t.destroyed || t.attached_to) continue;
    const col = t.side === "me" ? "#2e7d32" : "#8e24aa", sel = boardSel === t.id;
    h += `<g data-t="${esc(t.id)}"><circle cx="${t.x}" cy="${t.y}" r="${Math.max(0.7, t.r)}" fill="#fff" fill-opacity="0.7" stroke="${col}" stroke-width="${sel ? 0.45 : 0.25}"/>
      <text x="${t.x}" y="${t.y + 0.4}" font-size="1.1" text-anchor="middle" fill="${col}" font-weight="bold">${esc(t.name.slice(0, 12))}</text></g>`;
  }
  h += `<g id="mlayer"></g></svg>`;
  const s = st.tokens.find(t => t.id === boardSel);
  if (s) {
    h += `<div class="card"><b>${esc(s.name)}</b> <span class="muted">${s.side === "me" ? "yours" : "theirs"}</span>
      <div class="row"><button class="btn" data-m="-1">&minus; model</button><span class="v">${s.models_left ?? s.models}/${s.models}</span>
      <button class="btn" data-m="1">+ model</button></div>
      <div class="row"><button class="btn" id="dest">${s.destroyed ? "Back on table" : "Destroyed"}</button>
      <button class="btn" id="resv">${s.reserve ? "Arrives (tap board)" : "To reserves"}</button></div>
      ${s.why ? `<div class="muted">${esc(s.why)}</div>` : ""}</div>`;
  }
  const off = st.tokens.filter(t => (t.reserve || t.x == null) && !t.destroyed && !t.attached_to);
  if (off.length) h += `<h3 class="muted">In reserves / not placed (tap one, then tap the board)</h3>` +
    off.map(t => `<button class="btn ${boardSel === t.id ? "primary" : ""}" data-pick="${esc(t.id)}">${esc(t.name)}</button>`).join("");
  h += `<button class="btn" id="addopp">Add an opponent unit</button>`;
  if (b.plan) h += `<details class="card"><summary><b>Game plan</b></summary><div style="white-space:pre-wrap">${esc(b.plan)}</div></details>`;
  if (pkg.ai && l.brief) {
    h += `<div class="card"><b>Ask for advice</b><textarea id="aiq" rows="2" placeholder="Optional question, e.g. what should my Intercessors do?"></textarea>
      <button class="btn primary" id="aibtn">What should I do now?</button><div id="aiout" style="white-space:pre-wrap"></div></div>`;
  }
  pane.innerHTML = h;
  wireBoard(l, b, st);
}

function svgPoint(svg, ev) {
  const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
  return pt.matrixTransform(svg.getScreenCTM().inverse());
}

function wireBoard(l, b, st) {
  const svg = $("#board"), rerender = () => { saveBoards(); renderBoard(l, $("#pane")); };
  if ($("#bsel")) $("#bsel").onchange = e => { curBoardId = e.target.value; boardSel = null; rerender(); };
  $("#clk").onclick = () => {
    if (st.clockStart) { st.clockUsed = clockMinutes(st); st.clockStart = null; } else st.clockStart = Date.now();
    rerender();
  };
  $("#meas").onclick = () => { measuring = !measuring; measureA = null; rerender(); };
  let drag = null;
  svg.addEventListener("pointerdown", ev => {
    const p = svgPoint(svg, ev);
    if (measuring) {
      const m = $("#mlayer");
      if (!measureA) { measureA = p; m.innerHTML = `<circle cx="${p.x}" cy="${p.y}" r="0.3" fill="#d84315"/>`; }
      else {
        const d = Math.hypot(p.x - measureA.x, p.y - measureA.y);
        m.innerHTML = `<line x1="${measureA.x}" y1="${measureA.y}" x2="${p.x}" y2="${p.y}" stroke="#d84315" stroke-width="0.25" stroke-dasharray="0.6 0.4"/>
          <text x="${(p.x + measureA.x) / 2}" y="${(p.y + measureA.y) / 2 - 0.6}" font-size="1.6" fill="#d84315" font-weight="bold" text-anchor="middle">${d.toFixed(1)}"</text>`;
        measureA = null;
      }
      return;
    }
    const g = ev.target.closest("[data-t]");
    if (g) {
      boardSel = g.dataset.t;
      const t = st.tokens.find(x => x.id === boardSel);
      drag = { t, dx: p.x - t.x, dy: p.y - t.y, moved: false };
      svg.setPointerCapture(ev.pointerId);
    } else {
      const t = st.tokens.find(x => x.id === boardSel);
      if (t && (t.x == null || t.reserve)) { t.x = +p.x.toFixed(1); t.y = +p.y.toFixed(1); t.reserve = false; rerender(); }
      else if (boardSel) { boardSel = null; rerender(); }
    }
  });
  svg.addEventListener("pointermove", ev => {
    if (!drag) return;
    const p = svgPoint(svg, ev);
    drag.t.x = +(p.x - drag.dx).toFixed(1); drag.t.y = +(p.y - drag.dy).toFixed(1); drag.moved = true;
    const g = svg.querySelector(`[data-t="${CSS.escape(drag.t.id)}"]`);
    if (g) { const c = g.querySelector("circle"), tx = g.querySelector("text");
      c.setAttribute("cx", drag.t.x); c.setAttribute("cy", drag.t.y); tx.setAttribute("x", drag.t.x); tx.setAttribute("y", drag.t.y + 0.4); }
  });
  svg.addEventListener("pointerup", () => {
    if (!drag) return;
    for (const q of st.tokens) if (q.attached_to === drag.t.id) { q.x = drag.t.x; q.y = drag.t.y; }
    drag = null; rerender();
  });
  $("#pane").querySelectorAll("[data-m]").forEach(btn => btn.onclick = () => {
    const t = st.tokens.find(x => x.id === boardSel);
    t.models_left = Math.max(0, Math.min(t.models, (t.models_left ?? t.models) + Number(btn.dataset.m)));
    if (t.models_left === 0) t.destroyed = true;
    rerender();
  });
  if ($("#dest")) $("#dest").onclick = () => { const t = st.tokens.find(x => x.id === boardSel); t.destroyed = !t.destroyed; rerender(); };
  if ($("#resv")) $("#resv").onclick = () => { const t = st.tokens.find(x => x.id === boardSel); t.reserve = !t.reserve; rerender(); };
  $("#pane").querySelectorAll("[data-pick]").forEach(btn => btn.onclick = () => {
    boardSel = btn.dataset.pick; rerender(); $("#board").scrollIntoView({ block: "start" }); toast("Tap the board where it goes.");
  });
  $("#addopp").onclick = () => {
    const name = prompt("Opponent unit name"); if (!name) return;
    const n = Math.max(1, parseInt(prompt("How many models?", "1") || "1", 10) || 1);
    const br = 32 / 25.4 / 2;
    const tok = { id: "o" + Date.now(), side: "opp", name: name.trim(), models: n, models_left: n, base_r: br,
      r: +(br + 0.9 * br * Math.sqrt(Math.max(0, n - 1)) + (n > 1 ? 0.3 : 0)).toFixed(2), x: null, y: null };
    st.tokens.push(tok); boardSel = tok.id; rerender(); $("#board").scrollIntoView({ block: "start" });
    toast("Now tap the board where it is.");
  };
  if ($("#aibtn")) $("#aibtn").onclick = () => askAI(l, b, st);
  clearInterval(window._clk);
  window._clk = setInterval(() => { const c = $("#clock"); if (c) c.innerHTML = clockText(b, st); else clearInterval(window._clk); }, 1000);
}

function boardText(b, st) {
  const line = t => `- ${t.name}: ${t.models_left ?? t.models}/${t.models} models ` +
    (t.destroyed ? "destroyed" : t.reserve ? "in reserve" : t.x == null ? "not placed" : `at (${t.x}, ${t.y})`);
  const objs = (b.board.objectives || []).map(o => `- ${o.kind} objective${o.side ? " (" + o.side + ")" : ""} at (${o.x}, ${o.y})`);
  return `Board ${b.board.board_w}" wide x ${b.board.board_h}" deep; x across, y from the Attacker's edge. I am the ${b.my_side}.\n` +
    `MY UNITS:\n${st.tokens.filter(t => t.side === "me").map(line).join("\n")}\nOPPONENT:\n${st.tokens.filter(t => t.side === "opp").map(line).join("\n") || "- none entered"}\n` +
    `OBJECTIVES:\n${objs.join("\n")}`;
}

/* AI advice must cite rules by name in [[double brackets]]; each name is checked against this list's rules and
   becomes a link to the full text. Suggestions citing a rule the list doesn't have are dropped. */
const normRule = s => String(s || "").replace(/^(stratagem|enhancement|ability|core rule|core|rule)\s*[:\-]\s*/i, "")
  .replace(/\s*\([^)]*\)\s*$/, "").toLowerCase().replace(/[^a-z0-9]/g, "");
function ruleIndex(l) {
  const idx = {};
  const add = (name, kind, text, unit) => { const n = normRule(name); if (!n) return;
    idx[n] = idx[n] || { name, kind, text: text || "", units: [] }; if (unit && !idx[n].units.includes(unit)) idx[n].units.push(unit);
    if (!idx[n].text && text) idx[n].text = text; };
  for (const u of l.units) {
    for (const a of u.abilities) { add(a.name, "Ability", a.text, u.name); add(a.name.replace(/\s+(\d+\+?|D\d+|\d+")$/, ""), "Ability", a.text, u.name); }
    for (const w of u.weapons) add(w.name, "Weapon", Object.entries(w.profile).map(([k, v]) => `${k} ${v}`).join(", "), u.name);
    add(u.name, "Unit", "", u.name);
  }
  for (const r of l.rules || []) add(r.name, r.kind, (r.cost ? r.cost + " " : "") + (r.text || ""), "");
  return idx;
}
function adviceHtml(text, idx) {
  const blocks = text.trim().split(/\n(?=\s*(?:\d+[.)]|[-\u2022*])\s)/);
  const kept = [], removed = [];
  for (const b of blocks) {
    if (!b.trim()) continue;
    const cites = [...b.matchAll(/\[\[([^\[\]]{1,80})\]\]/g)].map(m => m[1].trim()).filter(c => !/^no rules?$|^none$/i.test(c));
    const unknown = cites.filter(c => !idx[normRule(c)] && !idx[normRule(c.split(":").pop())]);
    if (unknown.length) { removed.push(`Removed a suggestion that relied on ${unknown.join(", ")} - not in your rules data.`); continue; }
    const body = esc(b.replace(/\[\[[^\[\]]*\]\]/g, "").trim());
    const links = cites.map(c => { const r = idx[normRule(c)] || idx[normRule(c.split(":").pop())];
      return `<span class="rulelink" data-rule="${esc(normRule(r.name))}">${esc(r.name)}</span>`; });
    kept.push(`<div style="margin:6px 0">${body}${links.length ? `<div class="muted">Uses: ${links.join(", ")}</div>` : `<div class="muted">No rule cited</div>`}</div>`);
  }
  return kept.join("") + removed.map(r => `<div class="removed">${esc(r)}</div>`).join("");
}
function showRule(r) {
  const pop = document.createElement("div"); pop.className = "rulepop";
  pop.innerHTML = `<div><b>${esc(r.name)}</b> <span class="muted">(${esc(r.kind)})</span>${r.units.length ? `<div class="muted">Used by: ${esc(r.units.join(", "))}</div>` : ""}
    <p>${esc(r.text || "No text stored for this rule yet.")}</p><button class="btn">Close</button></div>`;
  pop.onclick = e => { if (e.target === pop || e.target.tagName === "BUTTON") pop.remove(); };
  document.body.appendChild(pop);
}

async function askAI(l, b, st) {
  const out = $("#aiout");
  out.textContent = "Thinking...";
  let where = "";
  if (game && String(game.listId) === String(l.id)) { const s = steps(l)[game.step]; where = `Battle round ${s.round || 0}, ${s.side === "opp" ? "opponent's" : "my"} turn, ${s.phase || "pre-game"} phase. CP ${game.cp}.`; }
  const body = { model: pkg.ai.model, temperature: 0.3, max_completion_tokens: 5000,
    messages: [{ role: "system", content: "You are an expert Warhammer player giving short, concrete advice mid-game. Use only the rules and unit details given. Give 3-6 numbered suggestions: which unit does what and why, naming any ability or stratagem and its CP cost. Plain text. End EVERY suggestion with the rules it relies on in double square brackets using the exact names in the data, e.g. [[Rituale Nullificatus]]; use [[no rule]] if none is needed. Never cite a rule that is not in the data." },
      { role: "user", content: `${l.brief}\n\nMission: ${b.mission || "-"}\n${where}\n${boardText(b, st)}\n\nQUESTION: ${$("#aiq").value.trim() || "What should I do now?"}` }] };
  if (/gpt-oss/.test(pkg.ai.model)) { body.reasoning_effort = "low"; body.include_reasoning = false; }
  try {
    const r = await fetch(pkg.ai.endpoint, { method: "POST", headers: { "Authorization": `Bearer ${pkg.ai.key}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error((j.error && j.error.message) || r.status);
    const idx = ruleIndex(l);
    out.innerHTML = adviceHtml(j.choices[0].message.content, idx);
    out.querySelectorAll(".rulelink").forEach(a => a.onclick = () => showRule(idx[a.dataset.rule]));
  } catch (e) { out.textContent = "Couldn't reach the AI (" + e.message + "). It needs internet; the PC board can also give advice."; }
}

/* ------------------------------------------------------------------ start */
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
// data.js loads after this file, so start once every script has run
window.addEventListener("DOMContentLoaded", () => importFromHash().then(() => { handleSyncHash(); render(); }));
