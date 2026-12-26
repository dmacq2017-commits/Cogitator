/* Cogitator phone app: everything from the PC (rules, library, events, games, catalogue, painting, paints, lists),
   kept on this phone so it works with no Wi-Fi. Change anything here; "Sync with PC" sends your changes back. */
"use strict";

/* ------------------------------------------------------------------ storage (IndexedDB: big enough for books) */
const IDB_NAME = "cogitator-data";
function idb() {
  if (!idb.p) idb.p = new Promise((ok, bad) => {
    const r = indexedDB.open(IDB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => bad(r.error);
  });
  return idb.p;
}
async function idbDo(mode, fn) {
  const d = await idb();
  return new Promise((ok, bad) => {
    const tx = d.transaction("kv", mode), st = tx.objectStore("kv");
    const req = fn(st);
    tx.oncomplete = () => ok(req && req.result);
    tx.onerror = () => bad(tx.error);
    tx.onabort = () => bad(tx.error || new Error("phone storage is full"));
  });
}
const idbGet = k => idbDo("readonly", st => st.get(k));
const idbSet = (k, v) => idbDo("readwrite", st => st.put(v, k));
const idbKeys = () => idbDo("readonly", st => st.getAllKeys());

/* M.tables[t] = {id: row}; M.outbox = [ops]; M.meta = {db, rev, synced_at, made_at}; M.pc = {url, token} */
const M = { ready: null, meta: null, tables: {}, schema: {}, readOnly: ["systems"], outbox: [], pc: null };

function loadMirror() {
  if (!M.ready) M.ready = (async () => {
    M.meta = await idbGet("meta") || null;
    M.outbox = await idbGet("outbox") || [];
    M.pc = M.pc || await idbGet("pc") || null;
    M.schema = await idbGet("schema") || {};
    M.readOnly = await idbGet("read_only") || ["systems"];
    for (const k of await idbKeys()) if (String(k).startsWith("t:")) M.tables[k.slice(2)] = await idbGet(k) || {};
  })().catch(e => { M.ready = null; throw e; });
  return M.ready;
}
async function saveTables(names) {
  for (const t of names) await idbSet("t:" + t, M.tables[t] || {});
}
const saveOutbox = () => idbSet("outbox", M.outbox);

/* ------------------------------------------------------------------ what each kind of thing is called */
const SECTIONS = [
  { key: "rules", title: "Rules", t: "systems", desc: "Game systems, factions, datasheets, weapons, abilities, faction rules" },
  { key: "library", title: "Rules Library", t: "documents", desc: "Every book's text, page by page, with search" },
  { key: "events", title: "Events", t: "events", desc: "Tournaments and game days" },
  { key: "games", title: "Games played", t: "games", desc: "Results and notes" },
  { key: "lists", title: "Army lists", t: "army_lists", desc: "Lists and their units (points update on the PC)" },
  { key: "catalogue", title: "Catalogue", t: "units", desc: "Your models: owned, built, painted" },
  { key: "painting", title: "Painting", t: "projects", desc: "Painting projects, steps and time" },
  { key: "paints", title: "Paints", t: "paints", desc: "Your paint collection" },
  { key: "schemes", title: "Colour schemes", t: "schemes", desc: "Recipes for your armies" },
  { key: "layouts", title: "Battlefield layouts", t: "layouts", desc: "Tournament table layouts" },
  { key: "bases", title: "Base sizes", t: "base_sizes", desc: "Base sizes from the books" },
];
const NOUN = {
  systems: "Game system", factions: "Faction", datasheets: "Datasheet", weapons: "Weapon", abilities: "Ability",
  faction_rules: "Faction rule", units: "Unit", model_groups: "Models", paints: "Paint", schemes: "Colour scheme",
  projects: "Painting project", time_log: "Time spent", events: "Event", army_lists: "Army list",
  list_entries: "Unit in list", games: "Game", documents: "Book", doc_pages: "Page", base_sizes: "Base size",
  layouts: "Layout", live_games: "Game on the board",
};
const CHILDREN = {
  systems: [["factions", "system_id", "Factions"], ["documents", "system_id", "Books"], ["layouts", "system_id", "Layouts"]],
  factions: [["datasheets", "faction_id", "Datasheets"], ["faction_rules", "faction_id", "Faction rules, detachments, stratagems"],
             ["factions", "parent_id", "Sub-factions"], ["units", "faction_id", "Your models"],
             ["army_lists", "faction_id", "Army lists"]],
  datasheets: [["weapons", "datasheet_id", "Weapons"], ["abilities", "datasheet_id", "Abilities"]],
  faction_rules: [["abilities", "faction_rule_id", "Abilities"]],
  units: [["model_groups", "unit_id", "Models (owned / built / painted)"], ["projects", "unit_id", "Painting projects"]],
  projects: [["time_log", "project_id", "Time spent"]],
  army_lists: [["list_entries", "list_id", "Units"], ["events", "list_id", "Events"], ["games", "list_id", "Games"]],
  documents: [["doc_pages", "doc_id", "Pages"]],
  schemes: [["units", "scheme_id", "Units painted this way"], ["projects", "scheme_id", "Projects"]],
  events: [], games: [],
};
const CASCADE = {   // what the PC deletes along with a row (matches its database)
  systems: [["factions", "system_id"], ["datasheets", "system_id"], ["base_sizes", "system_id"]],
  factions: [["faction_rules", "faction_id"]],
  datasheets: [["weapons", "datasheet_id"], ["abilities", "datasheet_id"], ["list_entries", "datasheet_id"]],
  faction_rules: [["abilities", "faction_rule_id"]],
  units: [["model_groups", "unit_id"], ["projects", "unit_id"]],
  projects: [["time_log", "project_id"]],
  army_lists: [["list_entries", "list_id"]],
  documents: [["doc_pages", "doc_id"]],
};
const HIDDEN = new Set(["id", "_rev", "created_at", "updated_at", "lineage_id", "sha", "added_at", "file_path",
  "check_info", "image_path", "source_file", "sort_order", "manual_tags", "definition"]);
const READONLY_FIELDS = new Set(["check_state", "data_source"]);
const DATE_FIELDS = new Set(["data_date", "event_date", "played_on", "log_date", "deadline", "info_date", "rules_date",
  "started_at", "finished_at"]);
const BOOL_FIELDS = new Set(["magnetized", "battle_ready", "is_warlord"]);
const LABELS = {
  stage_counts: "How many are at each stage", quantity: "How many models", loadout: "Model type / loadout",
  points_options: "Points", stats: "Characteristics", can_lead: "Can lead", max_per_list: "Most in a list",
  size_class: "Size", data_date: "Information dated", event_date: "Date", played_on: "Played on", log_date: "Date",
  info_date: "Information dated", colour_hex: "Colour", page_no: "Page", my_score: "My score", their_score: "Their score",
  model_count: "Models", extra_points: "Extra points", is_warlord: "Warlord", attached_to: "Attached to",
  storage_location: "Where it's stored", release_month: "Release month", release_year: "Release year",
  also_usable_in: "Also usable in", points_limit: "Points limit", rules_cutoff_days: "Rules cut-off (days before)",
  battle_ready: "Battle ready", round_plan: "Round plan", wound_table: "Wound table", power_rating: "Power Rating",
};
function label(f) {
  return LABELS[f] || f.replace(/_id$/, "").replace(/_/g, " ").replace(/^./, c => c.toUpperCase());
}

function rowsOf(t) { return Object.values(M.tables[t] || {}); }
function rowOf(t, id) { return (M.tables[t] || {})[id]; }
function titleOf(t, r) {
  if (!r) return "(gone)";
  switch (t) {
    case "time_log": return `${showDate(r.log_date)} - ${r.hours || 0} h${r.step ? " - " + r.step : ""}`;
    case "games": return `${showDate(r.played_on)} vs ${r.opponent || "?"}${r.result ? " (" + r.result + ")" : ""}`;
    case "doc_pages": return `Page ${r.page_no}`;
    case "list_entries": return `${r.model_count || ""}${r.model_count ? "x " : ""}${titleOf("datasheets", rowOf("datasheets", r.datasheet_id))}`;
    case "paints": return [r.brand, r.name].filter(Boolean).join(" ");
    case "model_groups": return `${r.loadout || "Models"} x${r.quantity ?? ""}`;
    case "base_sizes": return `${r.unit || r.model || ""} - ${r.base || ""}`;
  }
  return r.name || r.title || r.loadout || `${NOUN[t] || t} ${r.id}`;
}
function subOf(t, r) {
  const bits = [];
  const ref = (tb, id) => id != null && rowOf(tb, id) ? titleOf(tb, rowOf(tb, id)) : "";
  switch (t) {
    case "datasheets": bits.push(r.edition, pointsText(r.points_options), r.check_state === "unchecked" ? "not checked" : ""); break;
    case "faction_rules": bits.push(r.kind, r.detachment, r.cost ? r.cost + " CP" : ""); break;
    case "weapons": bits.push(r.kind, friendlyInline(r.profile)); break;
    case "abilities": bits.push(String(r.text || "").slice(0, 120)); break;
    case "units": bits.push(ref("factions", r.faction_id), ownedText(r)); break;
    case "projects": bits.push(r.status, ref("units", r.unit_id), r.deadline ? "due " + showDate(r.deadline) : ""); break;
    case "events": bits.push(showDate(r.event_date), r.points_limit ? r.points_limit + " pts" : "", ref("army_lists", r.list_id)); break;
    case "army_lists": bits.push(ref("factions", r.faction_id), r.edition, r.points_limit ? r.points_limit + " pts" : ""); break;
    case "documents": bits.push(r.kind, r.edition, r.info_date ? showDate(r.info_date) : "", r.pages ? r.pages + " pages" : ""); break;
    case "paints": bits.push(r.range_name, r.paint_type, r.status); break;
    case "model_groups": bits.push(stagesText(r.stage_counts)); break;
    case "doc_pages": bits.push(String(r.text || "").replace(/\s+/g, " ").slice(0, 100)); break;
    case "games": bits.push(r.list_name, r.my_score != null ? `${r.my_score}-${r.their_score}` : ""); break;
    case "layouts": bits.push(r.matchup, r.letter); break;
  }
  return bits.filter(Boolean).map(String).join(" · ");
}
function pointsText(p) {
  if (!Array.isArray(p) || !p.length) return "";
  return p.map(o => o && typeof o === "object" ? `${o.models ?? o.count ?? ""}${(o.models ?? o.count) != null ? ": " : ""}${o.points ?? ""}` : o).join(", ") + " pts";
}
function stagesText(sc) {
  if (!sc || typeof sc !== "object") return "";
  return Object.entries(sc).filter(([, v]) => v).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(", ");
}
function ownedText(u) {
  const gs = rowsOf("model_groups").filter(g => g.unit_id === u.id);
  if (!gs.length) return "";
  const own = gs.reduce((a, g) => a + (+g.quantity || 0), 0);
  const painted = gs.reduce((a, g) => a + (+((g.stage_counts || {}).Painted || (g.stage_counts || {}).painted) || 0), 0);
  return `${own} owned, ${painted} painted`;
}
function sortRows(t, rows) {
  const by = {
    doc_pages: r => r.page_no, time_log: r => r.log_date, games: r => r.played_on, events: r => r.event_date,
    list_entries: r => r.sort_order ?? r.id, projects: r => r.sort_order ?? r.id,
  }[t];
  const desc = t === "games" || t === "time_log";
  const key = by || (r => titleOf(t, r).toLowerCase());
  return rows.sort((a, b) => { const x = key(a), y = key(b); return (x > y ? 1 : x < y ? -1 : 0) * (desc ? -1 : 1); });
}

/* ------------------------------------------------------------------ showing values without brackets and commas */
function scalar(v) {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  return showDate(String(v));
}
function friendlyInline(v) {
  if (v && typeof v === "object" && !Array.isArray(v)) return Object.entries(v).map(([k, x]) => `${k} ${scalar(x)}`).join(" · ");
  if (Array.isArray(v)) return v.map(x => typeof x === "object" ? friendlyInline(x) : scalar(x)).join(", ");
  return scalar(v);
}
function friendlyHtml(v) {
  if (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length) ||
      (typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length)) return `<span class="muted">-</span>`;
  if (Array.isArray(v)) {
    if (v.every(x => x === null || typeof x !== "object")) return esc(v.map(scalar).join(", "));
    if (v.every(x => x && typeof x === "object" && !Array.isArray(x))) {
      const keys = [...new Set(v.flatMap(Object.keys))];
      if (keys.every(k => v.every(x => x[k] === undefined || typeof x[k] !== "object" || x[k] === null))) {
        return `<div class="tblwrap"><table class="mini"><tr>${keys.map(k => `<th>${esc(label(k))}</th>`).join("")}</tr>` +
          v.map(x => `<tr>${keys.map(k => `<td>${esc(scalar(x[k]))}</td>`).join("")}</tr>`).join("") + `</table></div>`;
      }
    }
    return v.map(x => `<div class="sub">${friendlyHtml(x)}</div>`).join("");
  }
  if (typeof v === "object") {
    const ents = Object.entries(v);
    if (ents.every(([, x]) => x === null || typeof x !== "object") && ents.length <= 12 && ents.every(([k]) => k.length <= 14)) {
      return `<div class="tblwrap"><table class="mini"><tr>${ents.map(([k]) => `<th>${esc(k)}</th>`).join("")}</tr>
        <tr>${ents.map(([, x]) => `<td>${esc(scalar(x))}</td>`).join("")}</tr></table></div>`;
    }
    return ents.map(([k, x]) => `<div class="kv"><span class="muted">${esc(label(k))}</span> ${friendlyHtml(x)}</div>`).join("");
  }
  return esc(scalar(v)).replace(/\n/g, "<br>");
}

/* ------------------------------------------------------------------ changing things (kept until the next sync) */
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const clone = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
let tmpN = 0;
function isTmp(id) { return typeof id === "string" && id.startsWith("tmp:"); }

async function editRow(t, id, changes) {
  const row = rowOf(t, id);
  if (!row) throw new Error("that has been deleted");
  if (isTmp(id)) {
    const op = M.outbox.find(o => o.op === "insert" && o.t === t && o.id === id);
    if (op) Object.assign(op.data, clone(changes));
  } else {
    let op = M.outbox.find(o => o.op === "update" && o.t === t && o.id === id);
    if (!op) { op = { t, op: "update", id, data: {}, was: {} }; M.outbox.push(op); }
    for (const [k, v] of Object.entries(changes)) {
      if (!(k in op.was)) op.was[k] = clone(row[k] ?? null);
      if (same(op.was[k], v)) { delete op.was[k]; delete op.data[k]; } else op.data[k] = clone(v);
    }
    if (!Object.keys(op.data).length) M.outbox.splice(M.outbox.indexOf(op), 1);
  }
  Object.assign(row, clone(changes));
  await saveTables([t]); await saveOutbox();
}
async function addRow(t, data) {
  const id = `tmp:${Date.now().toString(36)}${(tmpN++).toString(36)}`;
  M.tables[t] = M.tables[t] || {};
  M.tables[t][id] = Object.assign({ id }, clone(data));
  M.outbox.push({ t, op: "insert", id, data: clone(data) });
  await saveTables([t]); await saveOutbox();
  return id;
}
async function deleteRow(t, id) {
  const touched = new Set();
  const drop = (tb, rid, top) => {
    const row = rowOf(tb, rid);
    if (!row) return;
    for (const [ct, fk] of CASCADE[tb] || []) for (const c of rowsOf(ct).filter(r => r[fk] === rid)) drop(ct, c.id, false);
    if (isTmp(rid)) {
      M.outbox = M.outbox.filter(o => !(o.t === tb && o.id === rid));
    } else if (top) {
      const up = M.outbox.find(o => o.op === "update" && o.t === tb && o.id === rid);
      const was = {};
      for (const [k, v] of Object.entries(row)) if (k !== "_rev") was[k] = clone(v);
      if (up) { Object.assign(was, up.was); M.outbox.splice(M.outbox.indexOf(up), 1); }
      M.outbox.push({ t: tb, op: "delete", id: rid, was });
    } else {
      M.outbox = M.outbox.filter(o => !(o.t === tb && o.id === rid));   // the PC deletes these along with it
    }
    delete M.tables[tb][rid];
    touched.add(tb);
  };
  drop(t, id, true);
  await saveTables([...touched]); await saveOutbox();
}
/* Put back everything changed on this phone since the last sync. */
async function undoAll() {
  const touched = new Set();
  for (const op of [...M.outbox].reverse()) {
    const tb = M.tables[op.t] = M.tables[op.t] || {};
    if (op.op === "insert") delete tb[op.id];
    else if (op.op === "update" && tb[op.id]) Object.assign(tb[op.id], clone(op.was));
    else if (op.op === "delete") tb[op.id] = Object.assign({ id: op.id }, clone(op.was));
    touched.add(op.t);
  }
  M.outbox = [];
  await saveTables([...touched]); await saveOutbox();
}
/* After a fresh copy arrives, put this phone's unsent changes back on top of it. */
function replayOutbox() {
  for (const op of M.outbox) {
    const tb = M.tables[op.t] = M.tables[op.t] || {};
    if (op.op === "insert") tb[op.id] = Object.assign({ id: op.id }, clone(op.data));
    else if (op.op === "update" && tb[op.id]) Object.assign(tb[op.id], clone(op.data));
    else if (op.op === "delete") delete tb[op.id];
  }
}

/* ------------------------------------------------------------------ bringing the PC's copy in */
async function applyMirror(data, pushed) {
  if (!data || data.format !== "cogitator-mirror") throw new Error("that isn't a Cogitator 'everything' file");
  if (pushed) M.outbox = [];                     // the PC has them now
  if (M.meta && data.db && M.meta.db && data.db !== M.meta.db && M.outbox.length &&
      !confirm(`This came from a different Cogitator database. Your ${M.outbox.length} unsent change(s) from the old one will be thrown away. Carry on?`)) {
    return false;
  }
  if (M.meta && data.db !== M.meta.db) M.outbox = [];
  const names = new Set();
  if (data.full) {
    M.tables = {};
    for (const [t, rows] of Object.entries(data.tables || {})) {
      M.tables[t] = {};
      for (const r of rows) M.tables[t][r.id] = r;
      names.add(t);
    }
    if (data.schema) { M.schema = data.schema; await idbSet("schema", M.schema); }
    if (data.read_only) { M.readOnly = data.read_only; await idbSet("read_only", M.readOnly); }
    for (const k of await idbKeys()) if (String(k).startsWith("t:") && !names.has(k.slice(2))) await idbSet(k, {});
  } else {
    for (const [t, rows] of Object.entries(data.tables || {})) {
      const tb = M.tables[t] = M.tables[t] || {};
      for (const r of rows) tb[r.id] = r;
      names.add(t);
    }
    for (const [t, ids] of Object.entries(data.deleted || {})) {
      for (const id of ids) delete (M.tables[t] || {})[id];
      names.add(t);
    }
  }
  if (pushed) {                                  // rows made on the phone now have the PC's numbers
    for (const tb of Object.values(M.tables)) for (const id of Object.keys(tb)) if (isTmp(id)) delete tb[id];
    for (const t of Object.keys(M.tables)) names.add(t);
  }
  replayOutbox();
  M.meta = { db: data.db, rev: data.rev, made_at: data.made_at, synced_at: new Date().toISOString(),
             app_version: data.app_version };
  await saveTables([...names]); await saveOutbox(); await idbSet("meta", M.meta);
  if (data.lists_pkg && Array.isArray(data.lists_pkg.lists)) { pkg = data.lists_pkg; save(KEY_PKG, pkg); }
  return true;
}
/* The "Import from PC" button hands everything-files to here. */
async function importMirrorFile(data) {
  await loadMirror();
  data.full = true;
  if (await applyMirror(data, false)) {
    toast(`Everything from the PC is on this phone (${showDate((data.made_at || "").slice(0, 10))}).`);
    go("#/data");
  }
}

/* ------------------------------------------------------------------ one-tap sync through the PC's bridge page */
function handleSyncHash() {
  const h = location.hash;
  if (!h.startsWith("#sync=")) return false;
  const q = new URLSearchParams(h.slice(1));
  const url = (q.get("sync") || "").replace(/\/+$/, ""), token = q.get("t") || "";
  history.replaceState(null, "", location.pathname + "#/data/sync");
  if (/^https?:\/\//.test(url) && token) {
    const pc = { url, token };
    M.pc = pc;
    loadMirror().then(() => { M.pc = pc; return idbSet("pc", pc); }).catch(() => {});
  }
  return true;
}
let syncing = false;
function syncWithPC() {
  if (syncing) return;
  if (!M.pc) { toast("Scan the QR code on the PC and tap Sync with Cogitator app first."); return; }
  const w = window.open(`${M.pc.url}/bridge?t=${encodeURIComponent(M.pc.token)}`, "cogitator-sync");
  if (!w) { toast("The phone blocked the sync window - allow pop-ups for this app, or use the file buttons."); return; }
  syncing = true;
  const origin = new URL(M.pc.url).origin;
  setSyncState("Connecting to the PC...");
  const done = msg => { syncing = false; clearTimeout(timer); window.removeEventListener("message", on); setSyncState(msg); };
  const timer = setTimeout(() => done("No answer from the PC. Is Wi-Fi sync running on the PC, and is this phone on the same Wi-Fi?"), 90000);
  const on = async ev => {
    if (ev.origin !== origin) return;
    const m = ev.data || {};
    if (m.cmd === "ready") {
      setSyncState(M.outbox.length ? `Sending ${M.outbox.length} change(s)...` : "Getting everything from the PC...");
      w.postMessage({ cmd: "sync", ops: M.outbox, rev: (M.meta && M.meta.rev) || 0, db: (M.meta && M.meta.db) || "",
                      device: "phone" }, origin);
    } else if (m.cmd === "result") {
      try {
        await applyMirror(m.data, !!m.pushed || !M.outbox.length);
        const p = m.pushed;
        let msg = "Synced.";
        if (p) msg = `Synced. ${p.applied} change(s) went to the PC.` +
          (p.clashes ? ` ${p.clashes} clashed with changes made on the PC - the PC's version was kept; choose on the PC (Home).` : "") +
          (p.skipped && p.skipped.length ? ` Not taken: ${p.skipped.join("; ")}` : "");
        done(msg); toast("Synced with the PC");
        if (location.hash.startsWith("#/data")) render();
      } catch (e) { done("Sync failed: " + e.message); }
    } else if (m.cmd === "error") done("Sync failed: " + m.message);
  };
  window.addEventListener("message", on);
}
function setSyncState(msg) {
  M.syncMsg = msg;
  const el = document.getElementById("syncmsg");
  if (el) el.textContent = msg;
}
function downloadJson(obj, name) {
  const blob = new Blob([JSON.stringify(obj)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
async function sendChangesFile() {
  if (!M.outbox.length) { toast("Nothing changed on this phone since the last sync."); return; }
  const file = { format: "cogitator-changes", version: 1, device: "phone", db: M.meta && M.meta.db,
                 made_at: new Date().toISOString(), ops: M.outbox };
  const name = "cogitator-changes.json";
  try {
    const f = new File([JSON.stringify(file)], name, { type: "application/json" });
    if (navigator.canShare && navigator.canShare({ files: [f] })) await navigator.share({ files: [f], title: "Cogitator changes" });
    else downloadJson(file, name);
  } catch (e) { if (e.name === "AbortError") return; downloadJson(file, name); }
  if (confirm("Once that file is on the PC (Print & Phone → Import phone changes file, or the Wi-Fi sync page's Upload), " +
              "tap OK so these changes aren't sent twice. Then get everything from the PC again.")) {
    M.outbox = [];
    await saveOutbox();
    render();
  }
}

/* ------------------------------------------------------------------ screens */
let renderToken = 0;
async function renderData(parts) {
  const my = ++renderToken;
  if (!M.ready || !M.meta) view.innerHTML = `<p class="muted">Loading...</p>`;
  try { await loadMirror(); } catch (e) { view.innerHTML = `<div class="empty">Phone storage couldn't open: ${esc(e.message)}</div>`; return; }
  if (my !== renderToken) return;
  const [what, a, b, c] = parts.map(decodeURIComponent);
  header("Everything", true);
  try {
    if (what === "s") return renderSection(a);
    if (what === "t") return renderTable(a, b);
    if (what === "r") return renderRecord(a, keyId(b));
    if (what === "e") return renderEdit(a, b === "new" ? null : keyId(b), c);
    if (what === "find") return renderFind(a || "");
    return renderDataHome(what === "sync");
  } catch (e) { view.innerHTML = `<div class="empty">Something went wrong: ${esc(e.message)}</div>`; }
}
const keyId = s => /^\d+$/.test(s || "") ? Number(s) : s;
const enc = s => encodeURIComponent(String(s));
const hrefRec = (t, id) => `#/data/r/${t}/${enc(id)}`;

function renderDataHome(fromQr) {
  header("Everything", true);
  let h = "";
  if (!M.meta) {
    h += `<div class="empty"><p><b>Nothing from the PC yet.</b></p><p>On the PC: <b>Print &amp; Phone → Start Wi-Fi sync</b>,
      scan the QR code with this phone and tap <b>Sync with Cogitator app</b>. Or on the PC use <b>Export everything for the
      phone</b>, copy the file here and tap <b>Get everything from a file</b>.</p></div>`;
  } else {
    const n = M.outbox.length;
    h += `<div class="card"><div>From the PC: ${esc(showDate((M.meta.made_at || "").slice(0, 10)))}
      ${esc((M.meta.made_at || "").slice(11, 16))}</div>
      <div class="muted">${n ? `<b>${n} change${n > 1 ? "s" : ""} made on this phone</b> waiting to go to the PC` : "No unsent changes"}</div></div>`;
  }
  h += `<button class="btn primary" onclick="syncWithPC()">Sync with PC${M.outbox.length ? ` (${M.outbox.length})` : ""}</button>
    <p id="syncmsg" class="muted">${esc(M.syncMsg || (fromQr && M.pc ? "Connected to your PC. Tap Sync with PC." : (M.pc ? "Needs the PC's Wi-Fi sync running, on the same Wi-Fi." : "")))}</p>`;
  if (M.meta) {
    h += `<input type="search" id="findq" placeholder="Search everything (rules, books, models...)">`;
    for (const s of SECTIONS) {
      const n = rowsOf(s.t).length;
      h += `<div class="card" role="button" onclick="go('#/data/s/${s.key}')"><b>${esc(s.title)}</b>
        <span class="tag">${n}</span><div class="muted">${esc(s.desc)}</div></div>`;
    }
  }
  h += `<h2>Without Wi-Fi</h2>
    <button class="btn" onclick="pickFile()">Get everything from a file</button>
    <button class="btn" onclick="sendChangesFile()">Save my changes as a file</button>`;
  if (M.outbox.length) h += `<button class="btn danger" onclick="if(confirm('Put back everything you changed on this phone since the last sync?')) undoAll().then(render)">Undo my unsent changes</button>`;
  h += `<p class="muted">Book PDFs and page pictures stay on the PC. Points totals, list checks and the printouts are
    worked out on the PC, so they update when you sync.</p>`;
  view.innerHTML = h;
  const q = document.getElementById("findq");
  if (q) q.addEventListener("keydown", ev => { if (ev.key === "Enter" && q.value.trim()) go(`#/data/find/${enc(q.value.trim())}`); });
}

function renderSection(key) {
  const s = SECTIONS.find(x => x.key === key);
  if (!s) return renderDataHome();
  return renderTable(s.t, "", s.title);
}

function parseFilter(f) {
  const out = {};
  for (const part of String(f || "").split("&").filter(Boolean)) {
    const [k, v] = part.split("=");
    out[k] = keyId(decodeURIComponent(v ?? ""));
  }
  return out;
}
function canEdit(t) { return !M.readOnly.includes(t); }

function renderTable(t, filter, title) {
  const f = parseFilter(filter);
  header(title || plural(t), true);
  let rows = rowsOf(t).filter(r => Object.entries(f).every(([k, v]) => String(r[k]) === String(v)));
  rows = sortRows(t, rows);
  let h = "";
  if (t === "documents") h += `<button class="btn" onclick="go('#/data/find/')">Search the books</button>`;
  if (canEdit(t)) h += `<button class="btn primary" onclick="go('#/data/e/${t}/new/${enc(filter || "")}')">Add ${esc((NOUN[t] || t).toLowerCase())}</button>`;
  if (rows.length > 12) h += `<input type="search" id="tf" placeholder="Filter ${rows.length}...">`;
  h += `<div id="rows">${rowsHtml(t, rows)}</div>`;
  if (!rows.length) h += `<p class="muted">None yet.</p>`;
  view.innerHTML = h;
  const tf = document.getElementById("tf");
  if (tf) tf.addEventListener("input", () => {
    const q = tf.value.toLowerCase();
    document.getElementById("rows").innerHTML = rowsHtml(t, rows.filter(r => (titleOf(t, r) + " " + subOf(t, r)).toLowerCase().includes(q)));
  });
}
function plural(t) { const n = NOUN[t] || t; return /s$/.test(n) ? n : n.replace(/y$/, "ie") + "s"; }
function rowsHtml(t, rows, limit = 400) {
  const out = rows.slice(0, limit).map(r => {
    const pend = isTmp(r.id) || M.outbox.some(o => o.t === t && o.id === r.id);
    return `<a class="card row" href="${hrefRec(t, r.id)}"><b>${esc(titleOf(t, r))}</b>${pend ? ` <span class="tag">changed</span>` : ""}
      <div class="muted">${esc(subOf(t, r))}</div></a>`;
  }).join("");
  return out + (rows.length > limit ? `<p class="muted">${rows.length - limit} more - use the filter.</p>` : "");
}

function fieldsOf(t) {
  const sc = M.schema[t];
  if (sc && sc.length) return sc;
  const keys = new Set();
  for (const r of rowsOf(t).slice(0, 50)) Object.keys(r).forEach(k => keys.add(k));
  return [...keys].map(name => ({ name, json: false, type: "TEXT", default: null, required: false, ref: null }));
}

function renderRecord(t, id) {
  const r = rowOf(t, id);
  if (!r) { view.innerHTML = `<div class="empty">That's been deleted.</div>`; return; }
  header(NOUN[t] || t, true);
  let h = `<h2>${esc(titleOf(t, r))}</h2>`;
  if (canEdit(t)) h += `<button class="btn primary" onclick="go('#/data/e/${t}/${enc(id)}')">Change</button>`;
  if (t === "doc_pages") {
    const doc = rowOf("documents", r.doc_id);
    h += `<div class="muted">${esc(titleOf("documents", doc))}</div><div class="card pagetext">${esc(r.text || "").replace(/\n/g, "<br>")}</div>`;
    const pages = sortRows("doc_pages", rowsOf("doc_pages").filter(p => p.doc_id === r.doc_id));
    const i = pages.findIndex(p => p.id === r.id);
    h += `<div class="pager">${i > 0 ? `<a class="btn" href="${hrefRec(t, pages[i - 1].id)}">&larr; Page ${pages[i - 1].page_no}</a>` : ""}
      ${i < pages.length - 1 ? `<a class="btn" href="${hrefRec(t, pages[i + 1].id)}">Page ${pages[i + 1].page_no} &rarr;</a>` : ""}</div>`;
  } else {
    h += `<div class="card">`;
    for (const f of fieldsOf(t)) {
      if (HIDDEN.has(f.name)) continue;
      let v = r[f.name];
      if (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length)) continue;
      if (f.ref) {
        const target = rowOf(f.ref, v);
        h += `<div class="kv"><span class="muted">${esc(label(f.name))}</span> ${target ? `<a href="${hrefRec(f.ref, v)}">${esc(titleOf(f.ref, target))}</a>` : esc(v)}</div>`;
        continue;
      }
      if (BOOL_FIELDS.has(f.name)) v = !!v;
      if (f.name === "colour_hex" && /^#?[0-9a-f]{6}$/i.test(v)) {
        h += `<div class="kv"><span class="muted">Colour</span> <span class="swatch" style="background:${esc(v.startsWith("#") ? v : "#" + v)}"></span> ${esc(v)}</div>`;
        continue;
      }
      const long = typeof v === "string" && (v.length > 60 || v.includes("\n"));
      h += long ? `<div class="kv block"><div class="muted">${esc(label(f.name))}</div>${friendlyHtml(v)}</div>`
                : `<div class="kv"><span class="muted">${esc(label(f.name))}</span> ${friendlyHtml(v)}</div>`;
    }
    h += `</div>`;
  }
  for (const [ct, fk, title] of CHILDREN[t] || []) {
    const kids = sortRows(ct, rowsOf(ct).filter(x => x[fk] === r.id));
    if (!kids.length && !canEdit(ct)) continue;
    const big = ct === "abilities" || ct === "weapons";
    h += `<h3>${esc(title)} <span class="tag">${kids.length}</span></h3>`;
    if (big) h += kids.map(k => `<a class="card row" href="${hrefRec(ct, k.id)}"><b>${esc(titleOf(ct, k))}</b>
        <div>${ct === "abilities" ? esc(k.text || "").replace(/\n/g, "<br>") : friendlyHtml(k.profile)}</div></a>`).join("");
    else h += rowsHtml(ct, kids, 60) + (kids.length > 60 ? `<a class="btn" href="#/data/t/${ct}/${fk}=${enc(r.id)}">All ${kids.length}</a>` : "");
    if (canEdit(ct)) h += `<a class="btn" href="#/data/e/${ct}/new/${fk}=${enc(r.id)}">Add ${esc((NOUN[ct] || ct).toLowerCase())}</a>`;
  }
  if (canEdit(t)) h += `<button class="btn danger" id="del">Delete this ${esc((NOUN[t] || t).toLowerCase())}</button>`;
  view.innerHTML = h;
  const del = document.getElementById("del");
  if (del) del.onclick = async () => {
    const kids = (CASCADE[t] || []).reduce((a, [ct, fk]) => a + rowsOf(ct).filter(x => x[fk] === r.id).length, 0);
    if (!confirm(`Delete "${titleOf(t, r)}"${kids ? ` and the ${kids} thing(s) inside it` : ""}? It goes from the PC too when you sync.`)) return;
    await deleteRow(t, id);
    toast("Deleted - sync to delete it on the PC too");
    history.back();
  };
}

/* ------------------------------------------------------------------ editing form */
let draft = null, draftT = null, draftId = null, draftOrig = null;
function renderEdit(t, id, prefill) {
  if (!canEdit(t)) { view.innerHTML = `<div class="empty">This can only be changed on the PC.</div>`; return; }
  draftT = t; draftId = id;
  if (id !== null) {
    const r = rowOf(t, id);
    if (!r) { view.innerHTML = `<div class="empty">That's been deleted.</div>`; return; }
    draftOrig = clone(r);
  } else {
    draftOrig = {};
    for (const f of fieldsOf(t)) {
      if (f.name === "id") continue;
      const blank = f.ref || f.json || /INT|REAL|NUM/.test(f.type || "") ? null : "";
      draftOrig[f.name] = clone(f.ref ? null : (f.default ?? blank));
    }
    Object.assign(draftOrig, parseFilter(prefill));
    if (t === "model_groups" && (!draftOrig.stage_counts || !Object.keys(draftOrig.stage_counts).length)) {
      const other = rowsOf("model_groups").find(g => g.stage_counts && Object.keys(g.stage_counts).length);
      draftOrig.stage_counts = other ? Object.fromEntries(Object.keys(other.stage_counts).map(k => [k, 0])) : {};
    }
  }
  draft = clone(draftOrig);
  header(id === null ? `New ${(NOUN[t] || t).toLowerCase()}` : `Change ${(NOUN[t] || t).toLowerCase()}`, true);
  drawForm();
}
function drawForm() {
  const t = draftT;
  let h = `<form id="ed" onsubmit="return false">`;
  for (const f of fieldsOf(t)) {
    if (HIDDEN.has(f.name) || READONLY_FIELDS.has(f.name)) continue;
    if (f.name === "doc_id" || (t === "doc_pages" && f.name === "page_no" && draftId !== null)) continue;
    const v = draft[f.name];
    h += `<label class="field"><span>${esc(label(f.name))}${f.required ? " *" : ""}</span>${editorFor(f, v, [f.name])}</label>`;
  }
  h += `</form><button class="btn primary" id="save">Save</button><button class="btn" onclick="history.back()">Cancel</button>
    <p class="muted">Saved on this phone straight away; goes to the PC when you sync.</p>`;
  const y = window.scrollY;
  view.innerHTML = h;
  window.scrollTo(0, y);
  const form = document.getElementById("ed");
  form.addEventListener("input", onFormInput);
  form.addEventListener("change", onFormInput);
  form.addEventListener("click", onFormClick);
  document.getElementById("save").onclick = saveDraft;
}
const P = path => esc(JSON.stringify(path));
function editorFor(f, v, path) {
  const name = path[path.length - 1];
  if (path.length === 1 && f.ref) return refSelect(f, v, path);
  if (path.length === 1 && BOOL_FIELDS.has(name)) return `<input type="checkbox" data-p="${P(path)}" data-k="bool" ${v ? "checked" : ""}>`;
  if (DATE_FIELDS.has(name) || (typeof v === "string" && /^\d{4}-\d{2}-\d{2}(T[\d:]+)?$/.test(v))) {
    return `<input type="text" data-p="${P(path)}" data-k="date" value="${esc(showDate(v || ""))}" placeholder="e.g. 02MAR2026">`;
  }
  if (path.length === 1 && name === "colour_hex") {
    const hex = /^#?[0-9a-f]{6}$/i.test(v || "") ? (v.startsWith("#") ? v : "#" + v) : "#888888";
    return `<input type="color" data-p="${P(path)}" data-k="text" value="${esc(hex)}">`;
  }
  if (Array.isArray(v) || (v === null && f.json && path.length === 1 && Array.isArray(f.default))) return arrayEditor(v || [], path);
  if ((v && typeof v === "object") || (v === null && f.json && path.length === 1)) return objectEditor(v || {}, path);
  if (typeof v === "number" || (path.length === 1 && /INT|REAL|NUM/.test(f.type || "") && (v === null || v === "" || !isNaN(v)))) {
    return `<input type="number" inputmode="decimal" step="any" data-p="${P(path)}" data-k="num" value="${v ?? ""}">`;
  }
  const s = String(v ?? "");
  if (s.length > 60 || s.includes("\n") || ["text", "notes"].includes(name)) {
    return `<textarea data-p="${P(path)}" data-k="text" rows="${Math.min(14, 2 + Math.ceil(s.length / 40))}">${esc(s)}</textarea>`;
  }
  return `<input type="text" data-p="${P(path)}" data-k="text" value="${esc(s)}">`;
}
function refSelect(f, v, path) {
  let rows = rowsOf(f.ref);
  if (f.ref === "factions" && draft.system_id) rows = rows.filter(r => r.system_id === draft.system_id);
  if (f.ref === "datasheets") {
    const sys = draft.system_id ?? (draft.list_id && rowOf("army_lists", draft.list_id) || {}).system_id;
    if (sys) rows = rows.filter(r => r.system_id === sys);
  }
  if (f.name === "attached_to") rows = rows.filter(r => r.list_id === draft.list_id && r.id !== draftId);
  if (f.name === "group_id") rows = rows.filter(r => r.unit_id === draft.unit_id);
  rows = sortRows(f.ref, rows.slice());
  return `<select data-p="${P(path)}" data-k="ref"><option value="">(none)</option>` + rows.map(r =>
    `<option value="${esc(r.id)}" ${String(r.id) === String(v) ? "selected" : ""}>${esc(titleOf(f.ref, r))}${f.ref === "datasheets" && r.edition ? " - " + esc(r.edition) : ""}</option>`).join("") + `</select>`;
}
function arrayEditor(arr, path) {
  if (arr.every(x => x === null || typeof x !== "object")) {
    const nums = arr.length && arr.every(x => typeof x === "number");
    return `<textarea data-p="${P(path)}" data-k="${nums ? "numlines" : "lines"}" rows="${Math.max(2, arr.length + 1)}"
      placeholder="One per line">${esc(arr.join("\n"))}</textarea>`;
  }
  let h = `<div class="arr">`;
  arr.forEach((item, i) => {
    h += `<div class="arritem"><div class="arrhead"><span class="muted">${i + 1}</span>
      <button type="button" class="mini-btn" data-act="del" data-p="${P(path.concat(i))}">Remove</button></div>`;
    if (item && typeof item === "object" && !Array.isArray(item)) {
      for (const [k, x] of Object.entries(item)) {
        h += `<label class="field sub"><span>${esc(label(k))}</span>${editorFor({}, x, path.concat(i, k))}</label>`;
      }
    } else h += editorFor({}, item, path.concat(i));
    h += `</div>`;
  });
  return h + `<button type="button" class="mini-btn" data-act="add" data-p="${P(path)}">Add another</button></div>`;
}
function objectEditor(obj, path) {
  const flat = Object.values(obj).every(x => x === null || typeof x !== "object");
  let h = `<div class="obj">`;
  for (const [k, x] of Object.entries(obj)) {
    h += `<div class="objrow"><span class="objkey">${esc(path.length > 1 ? label(k) : k)}</span>${editorFor({}, x, path.concat(k))}
      ${flat ? `<button type="button" class="mini-btn" data-act="delkey" data-p="${P(path.concat(k))}" aria-label="Remove">&times;</button>` : ""}</div>`;
  }
  if (flat) h += `<div class="objrow"><input type="text" class="newkey" placeholder="Add another (name)" data-for="${P(path)}">
    <button type="button" class="mini-btn" data-act="addkey" data-p="${P(path)}">Add</button></div>`;
  return h + `</div>`;
}
function getPath(o, path) { return path.reduce((a, k) => (a == null ? a : a[k]), o); }
function setPath(o, path, v) {
  let a = o;
  for (let i = 0; i < path.length - 1; i++) {
    if (a[path[i]] == null || typeof a[path[i]] !== "object") a[path[i]] = typeof path[i + 1] === "number" ? [] : {};
    a = a[path[i]];
  }
  a[path[path.length - 1]] = v;
}
function parseDateText(s) {
  s = String(s || "").trim();
  if (!s) return "";
  let m = s.toUpperCase().match(/^(\d{1,2})\s*([A-Z]{3})\s*(\d{4})$/);
  if (m && MONTHS.includes(m[2])) return `${m[3]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return s;
  return null;
}
function onFormInput(ev) {
  const el = ev.target;
  if (!el.dataset.p) return;
  const path = JSON.parse(el.dataset.p), k = el.dataset.k;
  let v = el.value;
  if (k === "bool") v = el.checked ? 1 : 0;
  else if (k === "num") v = v === "" ? null : Number(v);
  else if (k === "ref") v = v === "" ? null : keyId(v);
  else if (k === "lines") v = v.split("\n").map(x => x.trim()).filter(Boolean);
  else if (k === "numlines") v = v.split("\n").map(x => x.trim()).filter(Boolean).map(x => isNaN(x) ? x : Number(x));
  else if (k === "date") {
    const d = parseDateText(v);
    el.classList.toggle("bad", d === null);
    if (d === null) return;
    const old = getPath(draft, path);
    v = (typeof old === "string" && old.length > 10 && d.length === 10 && old.slice(0, 10) !== d) ? d : (old && String(old).slice(0, 10) === d ? old : d);
  }
  setPath(draft, path, v);
  if (ev.type === "change" && k === "ref") drawForm();      // e.g. a new system changes the faction choices
}
function onFormClick(ev) {
  const b = ev.target.closest("button[data-act]");
  if (!b) return;
  const path = JSON.parse(b.dataset.p), act = b.dataset.act;
  if (act === "del") { const arr = getPath(draft, path.slice(0, -1)); arr.splice(path[path.length - 1], 1); }
  else if (act === "add") {
    const arr = getPath(draft, path) || [];
    const proto = arr.find(x => x && typeof x === "object");
    const blank = x => Array.isArray(x) ? [] : (x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, blank(y)])) : (typeof x === "number" ? 0 : ""));
    arr.push(proto ? blank(proto) : "");
    setPath(draft, path, arr);
  } else if (act === "delkey") { const o = getPath(draft, path.slice(0, -1)); delete o[path[path.length - 1]]; }
  else if (act === "addkey") {
    const inp = b.parentElement.querySelector(".newkey");
    const key = (inp.value || "").trim();
    if (!key) { toast("Type a name first"); return; }
    const o = getPath(draft, path) || {};
    const nums = Object.values(o).some(x => typeof x === "number") || draftT === "model_groups";
    o[key] = nums ? 0 : "";
    setPath(draft, path, o);
  }
  drawForm();
}
async function saveDraft() {
  const t = draftT;
  for (const f of fieldsOf(t)) {
    if (f.required && f.name !== "id" && (draft[f.name] === null || draft[f.name] === undefined || draft[f.name] === "")) {
      toast(`${label(f.name)} is needed`); return;
    }
  }
  if (document.querySelector("#ed .bad")) { toast("A date isn't right - write it like 02MAR2026"); return; }
  const changes = {};
  for (const [k, v] of Object.entries(draft)) if (k !== "id" && k !== "_rev" && !same(v, draftOrig[k])) changes[k] = v;
  try {
    if (draftId === null) {
      const data = {};
      for (const [k, v] of Object.entries(draft)) if (k !== "id" && k !== "_rev") data[k] = v;
      const id = await addRow(t, data);
      toast("Added - sync to put it on the PC");
      history.replaceState(null, "", hrefRec(t, id));
      render();
      return;
    }
    if (Object.keys(changes).length) { await editRow(t, draftId, changes); toast("Saved - sync to put it on the PC"); }
    history.back();
  } catch (e) { toast("Couldn't save: " + e.message); }
}

/* ------------------------------------------------------------------ search everything */
function renderFind(q) {
  header("Search", true);
  let h = `<input type="search" id="fq" value="${esc(q)}" placeholder="A rule, unit, ability, paint...">`;
  const needle = q.trim().toLowerCase();
  if (needle.length >= 2) {
    const hits = [];
    const look = (t, fields, max = 40) => {
      let n = 0;
      for (const r of rowsOf(t)) {
        for (const f of fields) {
          const s = typeof r[f] === "string" ? r[f] : (r[f] ? JSON.stringify(r[f]) : "");
          const i = s.toLowerCase().indexOf(needle);
          if (i >= 0) { hits.push({ t, r, snip: s.slice(Math.max(0, i - 60), i + needle.length + 90), i }); n++; break; }
        }
        if (n >= max) break;
      }
    };
    look("datasheets", ["name", "keywords"]); look("abilities", ["name", "text"]); look("faction_rules", ["name", "text"]);
    look("weapons", ["name"]); look("units", ["name", "notes"]); look("paints", ["name", "range_name"]);
    look("events", ["name", "notes"]); look("army_lists", ["name"]); look("projects", ["title", "notes"]);
    look("doc_pages", ["text"], 120);
    if (!hits.length) h += `<p class="muted">Nothing found.</p>`;
    let lastT = null;
    for (const x of hits) {
      if (x.t !== lastT) { h += `<h3>${esc(x.t === "doc_pages" ? "In the books" : plural(x.t))}</h3>`; lastT = x.t; }
      const where = x.t === "doc_pages" ? `${titleOf("documents", rowOf("documents", x.r.doc_id))}, page ${x.r.page_no}` : subOf(x.t, x.r);
      const snip = esc(x.snip.replace(/\s+/g, " ")).replace(new RegExp(esc(needle).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig"), m => `<mark>${m}</mark>`);
      h += `<a class="card row" href="${hrefRec(x.t, x.r.id)}"><b>${esc(x.t === "doc_pages" ? where : titleOf(x.t, x.r))}</b>
        <div class="muted">${x.t === "doc_pages" ? "" : esc(where)}</div><div class="snip">...${snip}...</div></a>`;
    }
  }
  view.innerHTML = h;
  const fq = document.getElementById("fq");
  fq.addEventListener("keydown", ev => { if (ev.key === "Enter") { history.replaceState(null, "", `#/data/find/${enc(fq.value.trim())}`); renderFind(fq.value); } });
  if (!q) fq.focus();
}

loadMirror().catch(() => {});
