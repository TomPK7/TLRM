
"use strict";
/* ============================================================
   PHASE 2, PIECE 1 — SYNCED-FOLDER ADAPTER (plan pp. 7–8, 11, 13).
   D1: the synced folder is the folder Tom controls; Git on the
   desktop is the desktop-side adapter. D2: the library is one
   plain folder of text files (~/Mapps/library), namespaced.
   D3: one archive per workspace, manifest at the root.

   What this adapter is, in this static web app:
   - Export: a "sync folder snapshot" ZIP whose layout IS the
     synced folder — library/ (one text file per mapp/pipp/parm),
     workspaces/<name>/ (manifest.json + files/ + artifacts/),
     sync.json at the root recording versions, README.txt. Unpack
     it into ~/Mapps/ and Git tracks it. Where the browser
     supports picking a folder (File System Access API), the same
     files can be written straight into the folder instead.
   - Sync in: pick the folder, a snapshot ZIP (a workspace bundle
     or library-export ZIP works too), or individual .mapp/.pipp/
     .parm files. Compared by namespaced name + version +
     lastModified + contents, confirm-first preview.
   - Conflicts: NEVER a silent overwrite (plan p. 8). A file that
     changed on both sides is kept as two clearly named copies by
     default ("keep both"), with "use synced" (old copy to the
     Library Trash first) and "keep local" as explicit choices.
     A workspace that already exists here imports as
     "<name> (synced)". Every decision is recorded in the sync
     state (app.sync.v1) and, where practical, in the manifest's
     additive `sync` section — schema v1 allows additive fields.
   - Sync is an enhancement, never a gate: with no folder
     connected the app works exactly as before, offline, on the
     local layer. The app cannot reach ~/Mapps/library on the
     desktop by itself and cannot run Git — that stays desktop-side
     (D1) — and the UI says so plainly.
   ============================================================ */

var SYNC_KEY = "app.sync.v1";
var pendingSync = null;

function loadSyncState() {
  try {
    var raw = localStorage.getItem(SYNC_KEY);
    if (!raw) return null;
    var s = JSON.parse(raw);
    return (s && typeof s === "object") ? s : null;
  } catch (err) { return null; }
}
function saveSyncState(s) {
  try { localStorage.setItem(SYNC_KEY, JSON.stringify(s)); } catch (err) { /* sync history is best-effort; the work itself is stored elsewhere */ }
}
function recordSyncEvent(evt) {
  var st = loadSyncState() || {};
  st.lastSyncAt = evt.at;
  st.direction = evt.direction;
  st.sourceLabel = evt.sourceLabel || "";
  st.filesSynced = evt.filesSynced || 0;
  st.conflicts = evt.conflicts || 0;
  st.decisions = evt.decisions || [];
  st.folderName = evt.folderName || st.folderName || "";
  var log = Array.isArray(st.log) ? st.log : [];
  log.unshift({ at: evt.at, direction: evt.direction, sourceLabel: st.sourceLabel, filesSynced: st.filesSynced, conflicts: st.conflicts, decisions: st.decisions });
  st.log = log.slice(0, 10);
  saveSyncState(st);
  renderSyncStatus();
}
function setSyncExportMsg(msg) { var el = $wb("syncExportMsg"); if (el) el.textContent = msg || ""; }
function setSyncImportMsg(msg) { var el = $wb("syncImportMsg"); if (el) el.textContent = msg || ""; }

/* ---------------- sync status ---------------- */
function renderSyncStatus() {
  var st = loadSyncState();
  var badge = $wb("syncLayerBadge");
  if (badge) badge.textContent = "storage layer: " + ((st && st.lastSyncAt) ? "synced" : "local");
  var line = $wb("syncStatusLine");
  if (line) {
    if (st && st.lastSyncAt) {
      line.textContent = "Sync layer: synced — last sync " + (fmtLibraryDateTime(st.lastSyncAt) || st.lastSyncAt) +
        " (" + (st.direction === "out" ? "exported" : "imported") + (st.sourceLabel ? " " + st.sourceLabel : "") + ")" +
        (st.folderName ? " · folder “" + st.folderName + "”" : "") +
        " · " + (st.filesSynced || 0) + " library file(s) synced · " + (st.conflicts || 0) + " conflict(s)" +
        ((st.conflicts || 0) ? " — resolved with no data loss (kept as two copies, or the old version moved to the Library Trash)" : "") +
        ". Local work still opens offline; the synced folder is a copy, not a lock.";
    } else {
      line.textContent = "Sync layer: local — no sync folder connected yet. Everything here is stored locally and opens offline; connect a synced folder below (or unpack a snapshot into one) to carry the library and this workspace to another device.";
    }
  }
  var mode = $wb("syncModeLine");
  if (mode) {
    mode.textContent = (typeof window.showDirectoryPicker === "function")
      ? "Folder mode: this browser can pick a folder — “Export to a synced folder…” and “Choose a synced folder…” write and read the files directly. The ZIP snapshot below works the same way if you prefer it."
      : "Folder mode: this browser cannot pick a folder, so the ZIP snapshot below is the way in and out — download it, unpack it into your synced folder (~/Mapps/ on the desktop), and Git tracks it from there. Folder pick needs a browser with File System Access support (for example Chrome or Edge on desktop).";
  }
  var ro = $wb("syncReadout");
  if (ro && typeof LIBRARY !== "undefined") {
    var libBytes = 0;
    LIBRARY.forEach(function (e) { libBytes += byteLength(e.source || ""); });
    var rec = (typeof workspaceRecord === "function" && typeof activeWorkspaceId !== "undefined") ? workspaceRecord(activeWorkspaceId) : null;
    var wsBytes = 0;
    if (rec && rec.sizeBytes) wsBytes = rec.sizeBytes;
    else if (rec && rec.manifest) { try { wsBytes = byteLength(JSON.stringify(rec.manifest)); } catch (err) { wsBytes = 0; } }
    else if (typeof autosaveSizeBytes === "number" && autosaveSizeBytes) wsBytes = autosaveSizeBytes;
    var syncedCount = (st && typeof st.filesSynced === "number") ? st.filesSynced : null;
    ro.textContent = "Library here: " + LIBRARY.length + " file(s) · " + libBytes + " bytes stored locally · Active workspace “" + workspaceName + "”: " + wsBytes + " bytes stored locally" +
      (syncedCount !== null ? " · Last sync carried " + syncedCount + " library file(s)" : " · Nothing synced yet");
  }
}

/* ---------------- build the sync snapshot ---------------- */
function buildSyncSnapshot() {
  if (typeof doAutosave === "function" && autosaveState !== "paused") doAutosave();
  var bundle = buildBundle();
  var m = JSON.parse(JSON.stringify(bundle.manifest));
  var nowIso = new Date().toISOString();
  m.storage = { layer: "synced", sizeBytes: 0 };
  m.sync = { format: "sync-folder", formatVersion: 1, exportedAt: nowIso, exportedFrom: "local", workspace: { id: m.workspace.id, name: m.workspace.name } };
  var json = JSON.stringify(m, null, 2);
  m.storage.sizeBytes = byteLength(json);
  json = JSON.stringify(m, null, 2);
  m.storage.sizeBytes = byteLength(json);
  json = JSON.stringify(m, null, 2);
  var wsDir = "workspaces/" + bundleSanitize(m.workspace.name) + "/";
  var entries = {};
  LIBRARY.forEach(function (e) { entries["library/" + filePathFor(e.id, e.kind)] = e.source; });
  Object.keys(bundle.zipEntries).forEach(function (k) {
    if (k.indexOf("library/") === 0) return; /* library lives at the snapshot root, not under the workspace */
    if (k === "manifest.json") entries[wsDir + "manifest.json"] = json;
    else entries[wsDir + k] = bundle.zipEntries[k];
  });
  var refs = LIBRARY.map(function (e) {
    return { kind: e.kind, name: e.id, version: e.version || 1, lastModified: e.lastModified || nowIso, file: filePathFor(e.id, e.kind) };
  });
  var syncJson = {
    format: "sync-folder", formatVersion: 1,
    productName: (typeof BRAND !== "undefined" && BRAND.name) ? BRAND.name : "TLRM",
    exportedAt: nowIso, exportedFrom: "local",
    workspace: { id: m.workspace.id, name: m.workspace.name },
    library: { location: "~/Mapps/library", references: refs },
    counts: { libraryFiles: LIBRARY.length, files: bundle.counts.files, artifacts: bundle.counts.artifacts, runs: bundle.counts.runs, tabs: bundle.counts.tabs, snapshots: bundle.counts.snapshots || 0 }
  };
  entries["sync.json"] = JSON.stringify(syncJson, null, 2);
  entries["README.txt"] =
    (m.workspace ? m.workspace.name : "workspace") + " — sync folder snapshot\n" +
    "Layout: this folder IS the synced folder. Unpack it into ~/Mapps/ (so the library lands at ~/Mapps/library) and let your sync tool / Git track it.\n" +
    "Exported: " + nowIso + "\n" +
    "Contents: " + LIBRARY.length + " library file(s) under library/ (one plain text file per mapp / pipp / parm, namespaced; version and last-modified for each are in sync.json), " +
    "workspace \"" + (m.workspace ? m.workspace.name : "") + "\" under " + wsDir + " with its manifest.json (workspace-manifest v1, storage.layer \"synced\"), " +
    bundle.counts.files + " workspace-local file(s), " + bundle.counts.artifacts + " artifact(s), " + bundle.counts.runs + " run(s), " + bundle.counts.tabs + " open tab(s), " + (bundle.counts.snapshots || 0) + " snapshot(s) in manifest.snapshots.\n" +
    "The app itself cannot run Git — committing, pulling, and pushing happen on the desktop (D1). " +
    "Conflicts are never resolved by overwriting: syncing in keeps both copies and lets you choose.\n";
  return {
    entries: entries, syncJson: syncJson, manifest: m,
    fileName: bundleSanitize(workspaceName) + "-sync.zip",
    counts: { libraryFiles: LIBRARY.length, files: bundle.counts.files, artifacts: bundle.counts.artifacts, runs: bundle.counts.runs, tabs: bundle.counts.tabs, snapshots: bundle.counts.snapshots || 0 }
  };
}
function exportSyncZip() {
  var built;
  try { built = buildSyncSnapshot(); }
  catch (err) {
    setSyncExportMsg("The sync snapshot could not be built: " + (err && err.message ? err.message : String(err)) + ". Nothing was downloaded; your work is still here.");
    return;
  }
  var names = Object.keys(built.entries).sort(function (a, b) {
    if (a === "sync.json") return -1;
    if (b === "sync.json") return 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  var enc = new TextEncoder();
  var blob;
  try { blob = zipCreate(names.map(function (k) { return { name: k, data: enc.encode(built.entries[k]) }; })); }
  catch (err) {
    setSyncExportMsg("The sync snapshot could not be packed: " + (err && err.message ? err.message : String(err)) + ". Nothing was downloaded; your work is still here.");
    return;
  }
  downloadBlob(blob, built.fileName);
  var pv = $wb("syncPreview");
  if (pv) { pv.hidden = false; pv.value = JSON.stringify(built.syncJson, null, 2); }
  var c = built.counts;
  setSyncExportMsg("Exported a sync snapshot of \"" + workspaceName + "\" as " + built.fileName + " — " + c.libraryFiles + " library file(s) under library/, workspace manifest under workspaces/" + bundleSanitize(workspaceName) + "/, " + c.files + " workspace-local file(s), " + c.artifacts + " artifact(s), " + c.runs + " run(s), " + c.tabs + " open tab(s), " + (c.snapshots || 0) + " snapshot(s) in manifest.snapshots. Unpack it into your synced folder (~/Mapps/ on the desktop) — Git tracks it from there. The sync.json is shown above. If the file did not arrive, use Save " + built.fileName + " again in the download bar at the bottom of the screen.");
  recordSyncEvent({ at: new Date().toISOString(), direction: "out", sourceLabel: built.fileName, filesSynced: c.libraryFiles, conflicts: 0, decisions: ["Exported sync snapshot " + built.fileName + " (" + c.libraryFiles + " library files, workspace \"" + workspaceName + "\")"] });
}

/* ---------------- folder export (File System Access) ---------------- */
async function syncWriteEntriesToFolder(dirHandle, entries) {
  var names = Object.keys(entries).sort();
  for (var i = 0; i < names.length; i++) {
    var rel = names[i];
    var parts = rel.split("/");
    var dir = dirHandle;
    for (var j = 0; j < parts.length - 1; j++) dir = await dir.getDirectoryHandle(parts[j], { create: true });
    var fh = await dir.getFileHandle(parts[parts.length - 1], { create: true });
    var w = await fh.createWritable();
    try { await w.write(entries[rel]); } finally { await w.close(); }
  }
  return names.length;
}
async function exportSyncToFolder() {
  if (typeof window.showDirectoryPicker !== "function") {
    setSyncExportMsg("This browser cannot pick a folder, so the ZIP snapshot is the way out — downloading that instead.");
    exportSyncZip();
    return;
  }
  var built;
  try { built = buildSyncSnapshot(); }
  catch (err) {
    setSyncExportMsg("The sync snapshot could not be built: " + (err && err.message ? err.message : String(err)) + ". Nothing was written; your work is still here.");
    return;
  }
  var dir;
  try { dir = await window.showDirectoryPicker({ mode: "readwrite" }); }
  catch (err) {
    setSyncExportMsg("Folder pick was cancelled — nothing was written. The ZIP snapshot is still available above.");
    return;
  }
  try {
    var n = await syncWriteEntriesToFolder(dir, built.entries);
    var pv = $wb("syncPreview");
    if (pv) { pv.hidden = false; pv.value = JSON.stringify(built.syncJson, null, 2); }
    setSyncExportMsg("Wrote the sync snapshot into folder “" + dir.name + "” — " + n + " file(s): " + built.counts.libraryFiles + " library file(s) under library/, workspace \"" + workspaceName + "\" under workspaces/" + bundleSanitize(workspaceName) + "/. Your sync tool / Git picks it up from there. The sync.json is shown above.");
    recordSyncEvent({ at: new Date().toISOString(), direction: "out", sourceLabel: "folder “" + dir.name + "”", folderName: dir.name, filesSynced: built.counts.libraryFiles, conflicts: 0, decisions: ["Exported sync snapshot into folder “" + dir.name + "” (" + built.counts.libraryFiles + " library files, workspace \"" + workspaceName + "\")"] });
  } catch (err) {
    setSyncExportMsg("Writing into that folder failed: " + (err && err.message ? err.message : String(err)) + ". Nothing was overwritten silently — download the ZIP snapshot instead and unpack it by hand.");
  }
}

/* ---------------- reading a synced folder / snapshot ---------------- */
function syncParseLibraryFile(path, content) {
  var m = String(path).match(/^(.*)\.(mapp|pipp|parm)$/i);
  if (!m) return null;
  var kind = m[2].toLowerCase();
  var lines = String(content || "").split("\n");
  var ns = null, nm = null;
  lines.forEach(function (l) {
    var t = l.trim();
    var a = t.match(/^ns\s+([A-Za-z][A-Za-z0-9_]*)$/i);
    if (a) ns = a[1];
    var b = t.match(/^(mapp|pipp)\s+([A-Za-z][A-Za-z0-9_]*)$/i);
    if (b) nm = b[2];
    var c = t.match(/^parm\s+([A-Za-z][A-Za-z0-9_]*)$/i);
    if (c) nm = c[1];
  });
  var id = null;
  if (kind === "parm") {
    id = nm;
    if (!id) {
      var base = m[1].split("/").pop();
      if (csNamePartOk(base)) id = base;
    }
  } else if (ns && nm) {
    id = ns + "." + nm;
  } else if (nm && !lines.some(function (l) { return /^ns\s+\S+\s+\S+/.test(l.trim()); })) {
    /* Decision 9: a mapp/pipp file with a name but no ns line
       at all is in the default namespace — the same rule the
       parser applies. (A two-part ns line states a class: that
       is a method file, which keeps the path fallback below.) */
    id = DEFAULT_NS + "." + nm;
  } else {
    /* Fall back to the file path: library/cards/validate_cards.mapp -> cards.validate_cards. */
    var parts = m[1].split("/").filter(function (p) { return p && p !== "library"; });
    if (parts.length === 2 && csNamePartOk(parts[0]) && csNamePartOk(parts[1])) id = parts[0] + "." + parts[1];
  }
  if (!id) return null;
  return { kind: kind, name: id, file: filePathFor(id, kind), content: content };
}
function syncIncomingFromEntries(entries) {
  var incoming = { libraryFiles: [], workspace: null, sourceKind: "files", skipped: [] };
  var syncJson = null;
  if (typeof entries["sync.json"] === "string") {
    try { syncJson = JSON.parse(entries["sync.json"]); } catch (err) { syncJson = null; }
  }
  var rootManifest = null;
  if (typeof entries["manifest.json"] === "string") {
    try { rootManifest = JSON.parse(entries["manifest.json"]); } catch (err) { rootManifest = null; }
  }
  var wsManifest = null, wsPrefix = "";
  if (syncJson) {
    incoming.sourceKind = "sync";
    Object.keys(entries).forEach(function (k) {
      var mm = k.match(/^workspaces\/([^\/]+)\/manifest\.json$/);
      if (mm && !wsManifest) {
        wsPrefix = "workspaces/" + mm[1] + "/";
        try { wsManifest = JSON.parse(entries[k]); } catch (err) { wsManifest = null; }
      }
    });
  }
  if (!wsManifest && rootManifest && rootManifest.format === "workspace-manifest" && rootManifest.workspace && rootManifest.workspace.id) {
    wsManifest = rootManifest;
    wsPrefix = "";
    incoming.sourceKind = syncJson ? "sync" : "bundle";
  }
  var refs = [];
  if (syncJson && syncJson.library && Array.isArray(syncJson.library.references)) refs = syncJson.library.references;
  else if (wsManifest && wsManifest.library && Array.isArray(wsManifest.library.references)) refs = wsManifest.library.references;
  else if (rootManifest && Array.isArray(rootManifest.libraryFiles)) refs = rootManifest.libraryFiles;
  else if (rootManifest && rootManifest.library && Array.isArray(rootManifest.library.references)) refs = rootManifest.library.references;
  var refByName = {};
  refs.forEach(function (r) { if (r && r.name) refByName[r.name] = r; });
  var seen = {};
  Object.keys(entries).forEach(function (k) {
    if (k.indexOf("library/") !== 0) return;
    var parsed = syncParseLibraryFile(k.slice("library/".length), entries[k]);
    if (parsed && !seen[parsed.name]) {
      seen[parsed.name] = true;
      var ref = refByName[parsed.name] || {};
      incoming.libraryFiles.push({ kind: parsed.kind, name: parsed.name, file: parsed.file, version: ref.version || 1, lastModified: ref.lastModified || null, source: entries[k] });
    } else if (!parsed) {
      incoming.skipped.push(k + " (could not read a namespaced name from it)");
    }
  });
  refs.forEach(function (r) {
    if (r && r.name && !seen[r.name]) {
      seen[r.name] = true;
      incoming.libraryFiles.push({ kind: r.kind, name: r.name, file: r.file || filePathFor(r.name, r.kind), version: r.version || 1, lastModified: r.lastModified || null, source: null });
    }
  });
  Object.keys(entries).forEach(function (k) {
    if (k.indexOf("library/") === 0 || k.indexOf("workspaces/") === 0 || k === "manifest.json" || k === "sync.json" || k === "README.txt") return;
    if (!/\.(mapp|pipp|parm)$/i.test(k)) return;
    var p = syncParseLibraryFile(k, entries[k]);
    if (p && !seen[p.name]) {
      seen[p.name] = true;
      incoming.libraryFiles.push({ kind: p.kind, name: p.name, file: p.file, version: 1, lastModified: null, source: entries[k] });
    } else if (!p) {
      incoming.skipped.push(k + " (could not read a namespaced name from it)");
    }
  });
  if (wsManifest) incoming.workspace = { manifest: wsManifest, prefix: wsPrefix };
  return incoming;
}
function syncManifestFingerprint(m) {
  /* Tabs, artifacts, and runs only — NOT files[]: a bundle manifest
     carries drafts in files[] while an autosave manifest carries
     every library file, so files[] differs in shape even when
     nothing changed. Library content differences are compared
     per file, where they belong. */
  try {
    var tabs = ((m.editorSession && Array.isArray(m.editorSession.openTabs)) ? m.editorSession.openTabs : []).map(function (t) { return t.name || t.file; });
    var arts = (Array.isArray(m.artifacts) ? m.artifacts : []).map(function (a) { return a.name + "|" + a.runId; });
    var runs = (Array.isArray(m.runs) ? m.runs : []).map(function (r) { return r.runId + "|" + ((r.entry && r.entry.name) || r.file || "") + "|" + (r.status || r.outcome || ""); });
    return JSON.stringify({ tabs: tabs, artifacts: arts, runs: runs });
  } catch (err) { return ""; }
}
function uniqueSyncCopyId(name) {
  /* Library ids must stay parseable (ns.name, each part a valid
     Decision 8 name part), so a conflict copy is "<name>_synced"
     — shown in the UI as "<name> (synced)". */
  var base;
  if (name.indexOf(".") >= 0) {
    /* Suffix the LAST part, so a method file (ns.Class.mapp)
       keeps its class segment. */
    var parts = name.split(".");
    base = parts.slice(0, -1).join(".") + "." + parts[parts.length - 1] + "_synced";
  } else {
    base = name + "_synced";
  }
  var cand = base, n = 2;
  while (libraryEntry(cand)) { cand = base + "_" + n; n++; }
  return cand;
}
function syncCompare(incoming) {
  var usedCopyIds = {};
  var items = incoming.libraryFiles.map(function (f) {
    var local = libraryEntry(f.name);
    var it = { file: f, local: local, status: "same", choice: "skip", copyId: null };
    if (!local) { it.status = "new"; it.choice = "import"; }
    else if (f.source === null) { it.status = "nocopy"; it.choice = "skip"; }
    else if (f.source === local.source) { it.status = "same"; it.choice = "skip"; }
    else {
      it.status = "conflict";
      it.choice = "both";
      var cid = uniqueSyncCopyId(f.name);
      while (usedCopyIds[cid]) { cid = cid + "_2"; }
      usedCopyIds[cid] = true;
      it.copyId = cid;
    }
    return it;
  });
  var ws = null;
  if (incoming.workspace) {
    var mm = incoming.workspace.manifest;
    var byId = null, byName = null;
    workspaces.forEach(function (r) {
      if (r.manifest && r.manifest.workspace && r.manifest.workspace.id === mm.workspace.id) byId = r;
      if (r.name === mm.workspace.name) byName = r;
    });
    if (byId && syncManifestFingerprint(byId.manifest) === syncManifestFingerprint(mm)) {
      ws = { status: "same", proposedName: mm.workspace.name, choice: "skip" };
    } else if (byId || byName) {
      ws = { status: "conflict", choice: "both", proposedName: uniqueWorkspaceName(mm.workspace.name + " (synced)") };
    } else {
      ws = { status: "new", proposedName: mm.workspace.name, choice: "import" };
    }
  }
  return { items: items, workspace: ws };
}
function previewSyncEntries(entries, sourceLabel) {
  var incoming = syncIncomingFromEntries(entries);
  if (!incoming.libraryFiles.length && !incoming.workspace) {
    pendingSync = null;
    renderSyncPreview(null);
    setSyncImportMsg("That " + (incoming.sourceKind === "sync" ? "sync snapshot" : incoming.sourceKind === "bundle" ? "bundle" : "selection") + " carries no library files and no workspace to sync in. Nothing was changed." +
      (incoming.skipped.length ? " Skipped: " + incoming.skipped.join("; ") + "." : ""));
    return;
  }
  var compared = syncCompare(incoming);
  pendingSync = { incoming: incoming, items: compared.items, workspace: compared.workspace, sourceLabel: sourceLabel };
  renderSyncPreview(pendingSync);
  var news = compared.items.filter(function (i) { return i.status === "new"; }).length;
  var confs = compared.items.filter(function (i) { return i.status === "conflict"; }).length;
  setSyncImportMsg("Sync preview ready from " + sourceLabel + " — " + news + " new file(s), " + confs + " conflict(s), " + compared.items.filter(function (i) { return i.status === "same"; }).length + " already identical. Review it below, then confirm. Nothing has been synced in yet.");
}
function previewSyncFile() {
  var input = $wb("syncFileInput");
  if (!input || !input.files || !input.files.length) {
    setSyncImportMsg("Choose a sync snapshot ZIP, or one or more library files, first.");
    return;
  }
  var files = Array.prototype.slice.call(input.files);
  if (files.length === 1 && /\.zip$/i.test(files[0].name)) {
    var file = files[0];
    var reader = new FileReader();
    reader.onload = function () {
      zipRead(reader.result).then(function (entries) {
        previewSyncEntries(entries, file.name);
      }).catch(function (err) {
        pendingSync = null;
        renderSyncPreview(null);
        setSyncImportMsg("That file could not be read as a sync snapshot: " + (err && err.message ? err.message : String(err)) + ". Nothing was changed.");
      });
    };
    reader.onerror = function () { setSyncImportMsg("That file could not be read. Nothing was changed."); };
    reader.readAsArrayBuffer(file);
    return;
  }
  var entries = {};
  var pending = files.length;
  var failed = [];
  files.forEach(function (f) {
    var r = new FileReader();
    r.onload = function () {
      entries[f.name] = new TextDecoder("utf-8").decode(r.result);
      if (--pending === 0) {
        if (failed.length) setSyncImportMsg("Some files could not be read: " + failed.join(", ") + ". The rest are previewed below — nothing has been synced in yet.");
        previewSyncEntries(entries, files.length === 1 ? files[0].name : files.length + " files");
      }
    };
    r.onerror = function () { failed.push(f.name); if (--pending === 0) previewSyncEntries(entries, files.length + " files"); };
    r.readAsArrayBuffer(f);
  });
}
async function syncWalkFolder(dirHandle, prefix, entries) {
  var iter = dirHandle.values();
  for await (var entry of iter) {
    var rel = prefix ? prefix + "/" + entry.name : entry.name;
    if (entry.kind === "file") {
      if (/\.(mapp|pipp|parm|json|txt)$/i.test(entry.name)) {
        var f = await entry.getFile();
        entries[rel] = await f.text();
      }
    } else if (entry.kind === "directory") {
      await syncWalkFolder(entry, rel, entries);
    }
  }
}
async function importSyncFromFolder() {
  if (typeof window.showDirectoryPicker !== "function") {
    setSyncImportMsg("This browser cannot pick a folder — use the file picker above with a sync snapshot ZIP instead. Nothing was changed.");
    return;
  }
  var dir;
  try { dir = await window.showDirectoryPicker({ mode: "read" }); }
  catch (err) {
    setSyncImportMsg("Folder pick was cancelled — nothing was changed.");
    return;
  }
  try {
    var entries = {};
    await syncWalkFolder(dir, "", entries);
    previewSyncEntries(entries, "folder “" + dir.name + "”");
    if (pendingSync) pendingSync.folderName = dir.name;
  } catch (err) {
    pendingSync = null;
    renderSyncPreview(null);
    setSyncImportMsg("That folder could not be read: " + (err && err.message ? err.message : String(err)) + ". Nothing was changed.");
  }
}

/* ---------------- sync preview + confirm ---------------- */
function renderSyncPreview(pb) {
  var box = $wb("syncImportPreview");
  if (!box) return;
  box.innerHTML = "";
  if (!pb) { box.hidden = true; return; }
  box.hidden = false;
  var head = document.createElement("div");
  head.style.cssText = "font-size:13.5px;font-weight:700";
  head.textContent = "Sync preview — from " + pb.sourceLabel;
  box.appendChild(head);
  if (pb.incoming.skipped.length) {
    var sk = document.createElement("div");
    sk.className = "status-text dep";
    sk.textContent = "Skipped (not imported): " + pb.incoming.skipped.join("; ") + ".";
    box.appendChild(sk);
  }
  var ws = pb.workspace;
  if (ws) {
    var m = pb.incoming.workspace.manifest;
    var wsLine = document.createElement("div");
    wsLine.className = "library-note";
    if (ws.status === "same") {
      wsLine.textContent = "Workspace \"" + m.workspace.name + "\": already here with the same tabs, artifacts, and runs — nothing to do for the workspace itself.";
    } else if (ws.status === "new") {
      wsLine.textContent = "Workspace \"" + m.workspace.name + "\": not here yet — it will be added as a new workspace (" + (m.artifacts || []).length + " artifact(s), " + (m.runs || []).length + " run(s), " + ((m.editorSession && m.editorSession.openTabs) || []).length + " open tab(s)).";
    } else {
      wsLine.textContent = "Workspace \"" + m.workspace.name + "\": changed on both sides — a conflict. Keeping both imports the synced copy as \"" + ws.proposedName + "\"; the workspace here is not touched.";
      var wsChoices = document.createElement("div");
      wsChoices.className = "lib-actions";
      [["both", "Keep both — import as \"" + ws.proposedName + "\" (default)"],
       ["skip", "Keep local — skip the synced workspace"]].forEach(function (opt) {
        var lab = document.createElement("label");
        var rb = document.createElement("input");
        rb.type = "radio";
        rb.name = "sync-ws-choice";
        rb.checked = ws.choice === opt[0];
        rb.addEventListener("change", function () { ws.choice = opt[0]; });
        lab.appendChild(rb);
        lab.appendChild(document.createTextNode(" " + opt[1]));
        wsChoices.appendChild(lab);
      });
      wsLine.appendChild(wsChoices);
    }
    box.appendChild(wsLine);
  }
  var libHead = document.createElement("div");
  libHead.style.cssText = "font-weight:700;margin-top:10px;font-size:13px";
  libHead.textContent = "Library files";
  box.appendChild(libHead);
  if (!pb.items.length) {
    var none = document.createElement("div");
    none.className = "library-note";
    none.textContent = "This source carries no library files.";
    box.appendChild(none);
  } else {
    var table = document.createElement("table");
    table.className = "bundle-table";
    var thead = document.createElement("thead");
    var hr = document.createElement("tr");
    ["Library file", "Synced", "Here", "Decision"].forEach(function (t) {
      var th = document.createElement("th");
      th.textContent = t;
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    table.appendChild(thead);
    var tbody = document.createElement("tbody");
    pb.items.forEach(function (it, idx) {
      var tr = document.createElement("tr");
      var tdName = document.createElement("td");
      tdName.className = "mono";
      tdName.textContent = it.file.name;
      var tdSync = document.createElement("td");
      tdSync.textContent = "v" + (it.file.version || 1);
      var tdHere = document.createElement("td");
      var flag = document.createElement("span");
      if (it.status === "new") { flag.className = "bundle-flag missing"; flag.textContent = "Missing here"; }
      else if (it.status === "same") { flag.className = "bundle-flag ok"; flag.textContent = "v" + (it.local.version || 1) + " — identical"; }
      else if (it.status === "nocopy") { flag.className = "bundle-flag diff"; flag.textContent = "v" + (it.local.version || 1) + " — no copy supplied"; }
      else { flag.className = "bundle-flag diff"; flag.textContent = "Different — local v" + (it.local.version || 1) + ", synced v" + (it.file.version || 1); }
      tdHere.appendChild(flag);
      var tdDec = document.createElement("td");
      if (it.status === "new") {
        var lab = document.createElement("label");
        var cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "sync-new-check";
        cb.checked = it.choice === "import";
        cb.setAttribute("data-sync-file", it.file.name);
        cb.addEventListener("change", function () { it.choice = cb.checked ? "import" : "skip"; });
        lab.appendChild(cb);
        lab.appendChild(document.createTextNode(" Import v" + (it.file.version || 1) + " into the library"));
        tdDec.appendChild(lab);
      } else if (it.status === "same") {
        tdDec.textContent = "Nothing to do — identical here.";
      } else if (it.status === "nocopy") {
        tdDec.textContent = "Listed in the manifest, but no copy was supplied, so it cannot be imported from here.";
      } else {
        var opts = [
          ["both", "Keep both — import the synced copy as “" + it.file.name + " (synced)” (stored as " + it.copyId + "); the local copy is untouched"],
          ["synced", "Use synced — replace local v" + (it.local.version || 1) + " with synced v" + (it.file.version || 1) + "; the current local copy moves to the Library Trash first, restorable for 30 days"],
          ["local", "Keep local — skip the synced copy"]
        ];
        opts.forEach(function (opt) {
          var lab2 = document.createElement("label");
          lab2.style.display = "block";
          var rb = document.createElement("input");
          rb.type = "radio";
          rb.name = "sync-choice-" + idx;
          rb.checked = it.choice === opt[0];
          rb.addEventListener("change", function () { it.choice = opt[0]; });
          lab2.appendChild(rb);
          lab2.appendChild(document.createTextNode(" " + opt[1]));
          tdDec.appendChild(lab2);
        });
      }
      tr.appendChild(tdName); tr.appendChild(tdSync); tr.appendChild(tdHere); tr.appendChild(tdDec);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    box.appendChild(table);
  }
  var safe = document.createElement("div");
  safe.className = "library-note";
  safe.style.marginTop = "10px";
  safe.textContent = "Synced-in files are data until inspected — nothing runs on sync-in. After syncing, look at the files, then Run when you are ready. Conflicts are never resolved by silently overwriting: “keep both” is the default.";
  box.appendChild(safe);
  var actions = document.createElement("div");
  actions.className = "lib-actions";
  var confirmBtn = document.createElement("button");
  confirmBtn.type = "button";
  confirmBtn.className = "btn primary";
  confirmBtn.id = "syncConfirmBtn";
  confirmBtn.textContent = "Sync in — apply the choices above";
  confirmBtn.addEventListener("click", confirmSyncImport);
  var cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "btn";
  cancelBtn.id = "syncCancelBtn";
  cancelBtn.textContent = "Cancel sync-in";
  cancelBtn.addEventListener("click", function () {
    pendingSync = null;
    renderSyncPreview(null);
    setSyncImportMsg("Sync-in cancelled — nothing was changed.");
  });
  actions.appendChild(confirmBtn);
  actions.appendChild(cancelBtn);
  box.appendChild(actions);
}
function confirmSyncImport() {
  var pb = pendingSync;
  if (!pb) return;
  try { captureCursor(); } catch (err) { /* best-effort */ }
  /* Flush the workspace in front of the user FIRST, while the
     library is still untouched — same rule as bundle import, so
     the sync below cannot lose the edit in front of the user. */
  if (typeof flushActiveWorkspace === "function") flushActiveWorkspace();
  var nowIso = new Date().toISOString();
  var now = new Date();
  var decisions = [], importedLib = [], keptLocal = [], conflictCount = 0;
  /* Pre-merge snapshot (Phase 2, piece 2): whenever this sync-in
     contains any conflict — library or workspace — first save
     the current state as an automatic snapshot, so the merge
     can be undone by restoring it. Conflict-free sync-ins take
     none. If snapshot-taking fails, the sync still proceeds
     and the failure is recorded in the decisions below. */
  var syncHasConflict = pb.items.some(function (it) { return it.status === "conflict"; }) ||
    !!(pb.workspace && pb.workspace.status === "conflict");
  if (syncHasConflict) {
    try {
      if (typeof takeAutoSnapshot !== "function") throw new Error("snapshot support is unavailable");
      var snapTime = new Date().toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
      var preSnap = takeAutoSnapshot("Before sync-in from " + pb.sourceLabel + " — " + snapTime, "before-sync-in");
      decisions.push("pre-merge snapshot: took automatic snapshot \"" + preSnap.name + "\" before this conflicting sync-in");
    } catch (snapErr) {
      decisions.push("pre-merge snapshot: FAILED to take the automatic snapshot before this conflicting sync-in (" + (snapErr && snapErr.message ? snapErr.message : String(snapErr)) + ") — the sync proceeded anyway");
    }
  }
  pb.items.forEach(function (it) {
    if (it.status === "new") {
      if (it.choice !== "import") { keptLocal.push(it.file.name + " (new here, skipped)"); return; }
      LIBRARY.push({
        id: it.file.name, kind: it.file.kind, group: defaultGroupFor(it.file.kind),
        desc: "Synced in from " + pb.sourceLabel + ".",
        source: it.file.source, originalSource: it.file.source,
        version: it.file.version || 1, lastModified: it.file.lastModified || nowIso, status: null
      });
      importedLib.push(it.file.name + " (new, v" + (it.file.version || 1) + ")");
      decisions.push(it.file.name + ": new — imported synced v" + (it.file.version || 1));
    } else if (it.status === "conflict") {
      conflictCount++;
      if (it.choice === "local") {
        keptLocal.push(it.file.name + " (conflict, kept local v" + (it.local.version || 1) + ")");
        decisions.push(it.file.name + ": conflict — kept local v" + (it.local.version || 1) + ", skipped synced v" + (it.file.version || 1));
      } else if (it.choice === "synced") {
        var oldVersion = it.local.version || 1;
        LIBRARY_TRASH.unshift({
          id: it.local.id, kind: it.local.kind, group: it.local.group, desc: it.local.desc, source: it.local.source,
          originalSource: it.local.originalSource || it.local.source,
          version: oldVersion, lastModified: it.local.lastModified || nowIso,
          status: it.local.status || null,
          deletedAt: nowIso,
          restoreBy: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString()
        });
        it.local.source = it.file.source;
        it.local.originalSource = it.file.source;
        it.local.version = it.file.version || 1;
        it.local.lastModified = it.file.lastModified || nowIso;
        importedLib.push(it.file.name + " (replaced local v" + oldVersion + " with synced v" + (it.file.version || 1) + "; the old copy is in the Library Trash)");
        decisions.push(it.file.name + ": conflict — used synced v" + (it.file.version || 1) + "; local v" + oldVersion + " moved to the Library Trash");
      } else {
        /* Keep both (the default): the synced copy arrives as a
           second, clearly named library file; the local copy is
           untouched. The id must stay parseable, so it is
           "<name>_synced" with its header rewritten to match. */
        var copySource = rewriteHeader(it.file.source, it.file.kind, it.copyId);
        LIBRARY.push({
          id: it.copyId, kind: it.file.kind, group: defaultGroupFor(it.file.kind),
          desc: "Synced copy of " + it.file.name + " — both sides changed on " + nowIso.slice(0, 10) + "; the local copy was left untouched.",
          source: copySource, originalSource: copySource,
          version: it.file.version || 1, lastModified: it.file.lastModified || nowIso, status: null
        });
        importedLib.push(it.file.name + " (synced) — kept both: synced copy added as " + it.copyId + ", local v" + (it.local.version || 1) + " untouched");
        decisions.push(it.file.name + ": conflict — kept both (synced copy " + it.copyId + ", local v" + (it.local.version || 1) + " untouched)");
      }
    }
  });
  if (importedLib.length || keptLocal.length) {
    refreshAllStatuses();
    persistLibraryStore();
    renderLibrary();
    renderTrash();
    renderLibraryStoreNote();
  }
  var wsSummary = "No workspace was synced in. ";
  var importedWsId = null;
  var ws = pb.workspace;
  if (ws && ws.status !== "same" && ws.choice !== "skip") {
    var importManifest = JSON.parse(JSON.stringify(pb.incoming.workspace.manifest));
    var newId = newWorkspaceId();
    importManifest.workspace.id = newId;
    importManifest.workspace.name = ws.proposedName;
    importManifest.workspace.created = nowIso;
    importManifest.workspace.modified = nowIso;
    importManifest.storage = { layer: "synced", sizeBytes: 0 };
    importManifest.sync = { format: "sync-folder", formatVersion: 1, lastSync: nowIso, direction: "in", sourceLabel: pb.sourceLabel, decisions: decisions };
    var rec = { id: newId, name: ws.proposedName, created: nowIso, modified: nowIso, lastOpened: nowIso, manifest: importManifest, sizeBytes: 0 };
    try { rec.sizeBytes = byteLength(JSON.stringify(importManifest)); } catch (err) { rec.sizeBytes = 0; }
    workspaces.push(rec);
    persistWorkspaces();
    importedWsId = newId;
    wsSummary = ws.status === "conflict"
      ? "Workspace conflict — kept both: synced copy imported as \"" + ws.proposedName + "\"; the workspace here was not touched. "
      : "Workspace \"" + ws.proposedName + "\" added (" + (importManifest.artifacts || []).length + " artifact(s), " + (importManifest.runs || []).length + " run(s)). ";
    decisions.push("workspace \"" + (pb.incoming.workspace.manifest.workspace.name || "") + "\": " + (ws.status === "conflict" ? "conflict — kept both as \"" + ws.proposedName + "\"" : "new — imported as \"" + ws.proposedName + "\""));
  } else if (ws && ws.status === "same") {
    wsSummary = "Workspace \"" + pb.incoming.workspace.manifest.workspace.name + "\" was already here unchanged. ";
    decisions.push("workspace \"" + pb.incoming.workspace.manifest.workspace.name + "\": already here unchanged");
  } else if (ws) {
    wsSummary = "Workspace \"" + pb.incoming.workspace.manifest.workspace.name + "\" was skipped (kept local). ";
    decisions.push("workspace \"" + pb.incoming.workspace.manifest.workspace.name + "\": skipped, kept local");
  }
  var summary = "Synced in from " + pb.sourceLabel + " — " + wsSummary +
    (importedLib.length ? "Library: " + importedLib.join("; ") + ". " : "No library files were imported. ") +
    (keptLocal.length ? "Left alone: " + keptLocal.join("; ") + ". " : "") +
    "Nothing was run — inspect the files, then Run when you are ready.";
  var filesSynced = pb.items.filter(function (i) { return i.status === "new" && i.choice === "import"; }).length +
    pb.items.filter(function (i) { return i.status === "conflict" && i.choice !== "local"; }).length;
  recordSyncEvent({ at: nowIso, direction: "in", sourceLabel: pb.sourceLabel, folderName: pb.folderName || "", filesSynced: filesSynced, conflicts: conflictCount, decisions: decisions });
  pendingSync = null;
  renderSyncPreview(null);
  var fi = $wb("syncFileInput");
  if (fi) fi.value = "";
  if (importedWsId) switchWorkspace(importedWsId, { skipFlush: true });
  setWorkspaceNotice(summary);
  setSyncImportMsg(summary);
}

/* ---------------- sync wiring ---------------- */
var syncExportZipBtn = $wb("syncExportZipBtn");
if (syncExportZipBtn) syncExportZipBtn.addEventListener("click", exportSyncZip);
var syncExportFolderBtn = $wb("syncExportFolderBtn");
if (syncExportFolderBtn) syncExportFolderBtn.addEventListener("click", exportSyncToFolder);
var syncFilePreviewBtn = $wb("syncFilePreviewBtn");
if (syncFilePreviewBtn) syncFilePreviewBtn.addEventListener("click", previewSyncFile);
var syncImportFolderBtn = $wb("syncImportFolderBtn");
if (syncImportFolderBtn) syncImportFolderBtn.addEventListener("click", importSyncFromFolder);
renderSyncStatus();
