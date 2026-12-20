
"use strict";
/* ============================================================
   LAYER 3 — WORKBENCH APP (continued)
   Tabs, library tools, bench artifacts, manifest, the
   Export card wiring, and the Phase 1 local autosave.
   ============================================================ */
var $wb = function (id) { return document.getElementById(id); };
/* Manifest, artifact, and run records use generic, versioned,
   product-neutral fields only (kind / version / producer / name /
   status / runN) — the product name is never stored in them, so
   renaming BRAND needs no data migration. */
var MANIFEST_FORMAT = { kind: "workbench-manifest", version: 1 };
var exportLang = "cs";
var lastExport = null;
var benchArtifacts = [];
var runRecords = [];
/* Record times are Date objects in memory but ISO strings after
   any JSON round trip (autosave restore converts them back; the
   golden-suite snapshot clone did not — Dec 13, 2026). Formatting
   must accept both, and never throw: renderManifest sits inside
   doLibrarySave, which Run and tab-close flush through first, so
   a throw here silently killed both buttons. */
function fmtRecordTime(t) {
  var d = t instanceof Date ? t : new Date(t);
  return isNaN(d.getTime()) ? "—" : d.toLocaleTimeString();
}
var runSeq = 0;

/* ---------------- storage layer + history retention (Dec 20, 2026) ----------------
   Large records go through TLRMStore (IndexedDB + sync cache,
   localStorage fallback); see js/19-storage.js. The browser's
   localStorage cap (~5 MB) cannot be raised, so history is
   also bounded: keep the last N run records (Settings, default
   100), the latest artifact per producer+name (prev. needs
   it), and only the newest few prev. snapshots per pipp
   instance. Library files, the current workspace, the latest
   run, and named snapshots are never pruned. */
var storageInitDone = false;
var HISTORY_RETENTION_KEY = "app.historyRetention.v1";
var historyRetention = 100; /* 0 = keep all */
try {
  var _hr = parseInt(localStorage.getItem(HISTORY_RETENTION_KEY), 10);
  if (_hr === 0 || _hr === 50 || _hr === 100 || _hr === 250) historyRetention = _hr;
} catch (err) { /* default stands */ }
var storageNoticeMsg = "";
function storeGet(key) {
  if (typeof TLRMStore !== "undefined") return TLRMStore.get(key);
  try { return localStorage.getItem(key); } catch (err) { return null; }
}
function storeSet(key, value) {
  if (typeof TLRMStore !== "undefined") return TLRMStore.set(key, value);
  try { localStorage.setItem(key, value); return Promise.resolve(true); }
  catch (err) { return Promise.resolve(false); }
}
function storeRemove(key) {
  if (typeof TLRMStore !== "undefined") return TLRMStore.remove(key);
  try { localStorage.removeItem(key); } catch (err) { /* gone either way */ }
  return Promise.resolve(true);
}
function fmtBytes(n) {
  if (!n) return "0 B";
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / (1024 * 1024)).toFixed(2) + " MB";
}
/* Prune run history to the retention limit. level 0 = the
   configured limit; higher levels are emergency pressure
   relief when a durable write still fails. Returns counts. */
function pruneHistory(level) {
  var limit = historyRetention;
  var instanceRuns = 10;
  if (level === 1) { limit = limit ? Math.min(limit, 25) : 25; instanceRuns = 3; }
  if (level >= 2) { limit = 5; instanceRuns = 1; }
  var pruned = { runs: 0, artifacts: 0, instanceRuns: 0 };
  if (limit > 0 && runRecords.length > limit) {
    var sorted = runRecords.slice().sort(function (a, b) { return (b.n || 0) - (a.n || 0); });
    var keep = {};
    sorted.slice(0, limit).forEach(function (r) { keep[r.n] = true; });
    var before = runRecords.length;
    runRecords = runRecords.filter(function (r) { return keep[r.n]; });
    pruned.runs = before - runRecords.length;
    /* Artifacts: keep the latest per key (prev. + bench), drop
       only artifacts whose run was pruned AND that a newer
       artifact with the same key supersedes — putArtifact
       already keeps one per key, so this is just stale keys
       from pruned runs at emergency levels. */
    if (level >= 1) {
      var newestRun = sorted.length ? sorted[0].n : 0;
      var bBefore = benchArtifacts.length;
      benchArtifacts = benchArtifacts.filter(function (a) {
        return keep[a.runN] || a.runN >= newestRun || String(a.name).indexOf("prev.") === 0;
      });
      pruned.artifacts = bBefore - benchArtifacts.length;
    }
  }
  Object.keys(pippInstances || {}).forEach(function (k) {
    var rec = pippInstances[k];
    if (rec && Array.isArray(rec.runs) && rec.runs.length > instanceRuns) {
      pruned.instanceRuns += rec.runs.length - instanceRuns;
      rec.runs = rec.runs.slice(rec.runs.length - instanceRuns);
    }
  });
  if (pruned.runs || pruned.artifacts || pruned.instanceRuns) {
    storageNoticeMsg = "History pruned to fit storage: removed " + pruned.runs +
      " old run record" + (pruned.runs === 1 ? "" : "s") +
      (pruned.artifacts ? ", " + pruned.artifacts + " stale artifact" + (pruned.artifacts === 1 ? "" : "s") : "") +
      (pruned.instanceRuns ? ", " + pruned.instanceRuns + " old prev. snapshot" + (pruned.instanceRuns === 1 ? "" : "s") : "") +
      ". Library files, snapshots, the latest run, and prev. are kept. Change how much history is kept in Settings → Storage & history.";
    if (typeof renderLastRun === "function") renderLastRun();
    if (typeof renderArtifacts === "function") renderArtifacts();
    if (typeof renderStorageSettings === "function") renderStorageSettings();
  }
  return pruned;
}
function setHistoryRetention(v) {
  historyRetention = v;
  try { localStorage.setItem(HISTORY_RETENTION_KEY, String(v)); } catch (err) { /* preference best-effort */ }
  pruneHistory(0);
  if (typeof scheduleAutosave === "function") scheduleAutosave();
  renderStorageSettings();
}
function renderStorageSettings() {
  var sel = $wb("historyRetentionSel");
  if (sel && sel.value !== String(historyRetention)) sel.value = String(historyRetention);
  var meter = $wb("storageMeter"), note = $wb("storageNote");
  if (!meter && !note) return;
  var u = (typeof TLRMStore !== "undefined") ? TLRMStore.usage() : null;
  if (meter && u) {
    var pct = u.estimate && u.estimate.quota ? Math.min(100, Math.round(100 * u.estimate.usage / u.estimate.quota)) : null;
    meter.textContent = "Stored locally: " + fmtBytes(u.bigBytes) + " of workspace/library data" +
      (u.backend === "idb" ? " in IndexedDB" : " in local storage") +
      (pct !== null ? " · browser reports " + fmtBytes(u.estimate.usage) + " of " + fmtBytes(u.estimate.quota) + " used (" + pct + "%)" : "") +
      " · " + runRecords.length + " run records kept" +
      (historyRetention ? " (last " + historyRetention + ")" : " (all)");
  }
  if (note) note.textContent = storageNoticeMsg ||
    (u && u.backend === "idb"
      ? "Large data lives in IndexedDB (the browser's roomy store); the old local-storage cap no longer applies. Old run history is pruned to the limit above before storage can fill."
      : "IndexedDB is unavailable here, so data lives in local storage, which the browser caps around 5 MB. Old run history is pruned to the limit above, and a failed save prunes harder and retries before alarming you.");
}

/* ---------------- pipp instance history (Decisions 14, 16, 19) ----------------
   prev. history lives in the workspace manifest
   (manifest.pippInstances), keyed by instance identity —
   workbench + call path — so it rides everywhere the manifest
   already goes (bundle, sync, sharing) under the existing
   rules. There is no separate prev. store or view: the latest
   snapshot is mirrored onto the bench artifacts under the
   instance's label, and Clear history lives with the artifacts.
   Fresh run reads an empty snapshot and leaves this untouched;
   the run's artifacts then become the new prev. */
var pippInstances = {};
function getPrevSnapshot(key) {
  var rec = pippInstances[key];
  return rec ? JSON.parse(JSON.stringify(rec.snapshot || {})) : null;
}
function putPrevSnapshot(key, record) {
  var nowIso = new Date().toISOString();
  var prev = pippInstances[key];
  var runs = prev && Array.isArray(prev.runs) ? prev.runs : [];
  runs.push({ time: nowIso, snapshot: JSON.parse(JSON.stringify(record.snapshot || {})) });
  /* Bound prev. history: only the latest snapshot is read back;
     older ones are audit trail. Unbounded, this was the main
     storage growth driver (a full snapshot per run). */
  if (runs.length > 10) runs = runs.slice(runs.length - 10);
  pippInstances[key] = {
    key: key, workbenchId: record.workbenchId, workbenchName: record.workbenchName,
    path: record.path, pippId: record.pippId, label: record.label,
    snapshot: record.snapshot, runs: runs, updated: nowIso
  };
  Object.keys(record.snapshot || {}).forEach(function (name) {
    putArtifact(record.label, "prev." + name, record.snapshot[name], runSeq + 1);
  });
  if (typeof scheduleAutosave === "function") scheduleAutosave();
}
function clearPippHistory(key) {
  var rec = pippInstances[key];
  if (!rec) return false;
  delete pippInstances[key];
  benchArtifacts = benchArtifacts.filter(function (a) { return a.producer !== rec.label; });
  renderArtifacts();
  renderManifest();
  if (typeof scheduleAutosave === "function") scheduleAutosave();
  return true;
}
function pippHistoryList() {
  return Object.keys(pippInstances).sort().map(function (k) { return pippInstances[k]; });
}

/* ---------------- tabs ---------------- */
function renderTabs() {
  var tabsEl = $wb("tabs");
  if (!tabsEl) return;
  tabsEl.innerHTML = "";
  openTabs.forEach(function (id) {
    var e = LIBRARY.filter(function (x) { return x.id === id; })[0];
    var b = document.createElement("button");
    b.type = "button";
    b.className = "tab" + (id === currentId && !viewingTranspiled ? " active" : "");
    /* Every namespace the same: short name · namespace. Full
       name in tooltip, aria-label, and close label. */
    var tabParsed = null;
    try { tabParsed = e ? parseFile(sessionOverrides[id] || e.source) : null; } catch (tabErr) { /* status shown in Library */ }
    var tabDisp = (typeof displayNameFor === "function") ? displayNameFor(id, tabParsed) : { full: id, short: id, ns: null, isDefault: false };
    var tabHasNs = !!(tabParsed && tabDisp.ns && e && e.kind !== "parm");
    b.textContent = tabHasNs ? tabDisp.short + " · " + tabDisp.ns : id;
    b.setAttribute("aria-label", id);
    if (typeof isTabDirty === "function" && isTabDirty(id)) {
      var dirtyDot = document.createElement("span");
      dirtyDot.className = "tab-dirty";
      dirtyDot.setAttribute("aria-hidden", "true");
      dirtyDot.title = "Unsaved changes — autosave pending";
      b.appendChild(dirtyDot);
      var dirtyTxt = document.createElement("span");
      dirtyTxt.className = "sr-only";
      dirtyTxt.textContent = "Unsaved changes";
      b.appendChild(dirtyTxt);
      b.title = (e ? e.kind + " file" : "") + " · unsaved changes" + (tabHasNs ? " · full name " + id : "");
    } else {
      b.title = (e ? e.kind + " file" : "") + (tabHasNs ? " · full name " + id + " (namespace " + tabDisp.ns + (tabDisp.isDefault ? ", default" : "") + ")" : "");
    }
    b.setAttribute("role", "tab");
    b.addEventListener("click", function () { openEntry(id); });
    /* Close (×): every tab except the last open one can be closed.
       The last tab keeps a dimmed, inert × so the editor is never
       left with no tab and no way to open one — open another file
       first (Library → Open), then close this one. */
    var x = document.createElement("span");
    x.className = "tab-close" + (openTabs.length <= 1 ? " disabled" : "");
    x.textContent = "×";
    x.setAttribute("aria-label", "Close " + id);
    if (openTabs.length <= 1) {
      x.setAttribute("aria-disabled", "true");
      x.title = "Last open tab — open another file first to close this one";
      /* Tapping the dimmed × must explain itself visibly — a
         hover title never shows on a phone, so this read as a
         dead button (Dec 13, 2026). */
      x.addEventListener("click", function (ev) {
        ev.stopPropagation(); ev.preventDefault();
        if (typeof renderEditorError === "function")
          renderEditorError(CSError("Last open tab — open another file first (Library → Open), then close this one. The editor always keeps one file open.", null, { stage: "ui" }), null);
      });
    } else {
      x.setAttribute("role", "button");
      x.tabIndex = 0;
      x.title = "Close " + id + " (unsaved edits are saved first)";
      x.addEventListener("click", function (ev) { ev.stopPropagation(); ev.preventDefault(); closeTab(id); });
      x.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") { ev.stopPropagation(); ev.preventDefault(); closeTab(id); } });
    }
    b.appendChild(x);
    tabsEl.appendChild(b);
  });
  if (lastExport && lastExport.fileId === currentId) {
    var gb = document.createElement("button");
    gb.type = "button";
    gb.className = "tab gen" + (viewingTranspiled ? " active" : "");
    gb.textContent = "Transpiled · " + LANGS[lastExport.lang].label;
    gb.title = "Generated code — read-only";
    gb.setAttribute("role", "tab");
    gb.addEventListener("click", showTranspiledTab);
    /* The generated tab closes back to its source tab: the code is
       generated, so nothing is lost — Transpile re-creates it. */
    var gx = document.createElement("span");
    gx.className = "tab-close";
    gx.textContent = "×";
    gx.setAttribute("aria-label", "Close transpiled view");
    gx.setAttribute("role", "button");
    gx.tabIndex = 0;
    gx.title = "Close the transpiled view — the source tab stays open; Transpile re-creates it";
    gx.addEventListener("click", function (ev) { ev.stopPropagation(); ev.preventDefault(); closeGeneratedTab(); });
    gx.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") { ev.stopPropagation(); ev.preventDefault(); closeGeneratedTab(); } });
    gb.appendChild(gx);
    tabsEl.appendChild(gb);
  }
}
/* Close one editor tab. Never loses an edit: any pending draft is
   flushed to the saved library (and the autosave cache) first, so
   the closed tab's content survives a reload in the library even
   though the tab itself is gone. Closing the active tab activates
   a neighbour (the tab to the right, else the one to the left).
   The last open tab cannot be closed — see renderTabs. */
function closeTab(id) {
  if (openTabs.indexOf(id) < 0) return;
  if (openTabs.length <= 1) {
    if (typeof renderEditorError === "function")
      renderEditorError(CSError("Last open tab — open another file first (Library → Open), then close this one. The editor always keeps one file open.", null, { stage: "ui" }), null);
    return;
  }
  if (viewingTranspiled && id === currentId) { viewingTranspiled = false; lastExport = null; }
  if (typeof captureCursor === "function") captureCursor();
  /* Flush first: commit any draft (this tab's or another's) to the
     saved library and the autosave cache before the tab goes away.
     If the flush throws, say so under the editor and keep the tab
     open — never abort silently inside the click handler, and
     never close over an unsaved draft (Dec 13, 2026). */
  try {
    if (typeof commitLibraryChange === "function") commitLibraryChange();
    else if (typeof flushLibrarySave === "function") flushLibrarySave();
  } catch (flushErr) {
    if (typeof renderEditorError === "function")
      renderEditorError(CSError("Could not close " + id + " — saving first failed: " + (flushErr && flushErr.message ? flushErr.message : String(flushErr)) + ". The tab stays open and your draft is untouched.", null, { stage: "ui" }), null);
    if (typeof setLibraryNotice === "function")
      setLibraryNotice("Close of " + id + " stopped: saving first failed (" + (flushErr && flushErr.message ? flushErr.message : String(flushErr)) + "). Nothing was closed or lost.");
    return;
  }
  var idx = openTabs.indexOf(id);
  var wasCurrent = (id === currentId);
  openTabs.splice(idx, 1);
  if (typeof tabCursors !== "undefined" && tabCursors[id]) delete tabCursors[id];
  /* sessionOverrides[id] is deliberately left alone: the flush
     above already committed it to the library when writes were
     possible, and when writes are paused the override is the only
     copy of the draft — deleting it would lose the edit. */
  if (wasCurrent) {
    var next = openTabs[idx] || openTabs[idx - 1] || null;
    if (next) openEntry(next);
  }
  if (typeof renderTabs === "function") renderTabs();
  if (typeof doAutosave === "function" && autosaveState !== "paused") doAutosave();
}
/* Close the generated transpiled tab: back to the source tab.
   The source is untouched and Transpile re-generates the code. */
function closeGeneratedTab() {
  if (!lastExport) return;
  lastExport = null;
  viewingTranspiled = false;
  editorEl.readOnly = false;
  if (currentId) openEntry(currentId);
  else if (typeof renderTabs === "function") renderTabs();
  /* Persist the closed state so a reload does not resurrect it. */
  if (typeof doAutosave === "function" && autosaveState !== "paused") doAutosave();
}
function showTranspiledTab() {
  if (!lastExport) return;
  viewingTranspiled = true;
  editorEl.readOnly = true;
  editorEl.value = lastExport.code;
  $wb("fileName").textContent = lastExport.fileId + " → " + LANGS[lastExport.lang].label;
  $wb("editorFoot").textContent = "Generated " + LANGS[lastExport.lang].label + " — read-only. Pick the file's own tab above to go back to the CShort source.";
  renderTabs();
}

/* ---------------- add to bench (paste at cursor) ---------------- */
function addToBench(entryId) {
  if (typeof switchView === "function") switchView("workbench");
  var registry = buildRegistry();
  var entry = registry[entryId];
  var foot = $wb("editorFoot");
  if (!entry) {
    foot.textContent = entryId + " doesn't parse right now, so there's no call template to insert — fix it first.";
    return;
  }
  if (viewingTranspiled) openEntry(currentId);
  var src = editorEl.value;
  var step = entry.name, base = step, n = 2;
  while (new RegExp("\\b" + step + "\\s*=").test(src)) { step = base + "_" + n; n++; }
  var args = entry.inPorts.map(function (p) { return p.name + ": "; }).join(", ");
  if (entry.className) {
    /* A method's plain form takes the instance first: cards.Card.label(card, ...). */
    var recv = entry.className.charAt(0).toLowerCase() + entry.className.slice(1);
    args = recv + (args ? ", " + args : "");
  }
  var line = (currentFile && currentFile.kind === "parm")
    ? "  run " + entryId + "(" + args + ")"
    : "  " + step + " = " + entryId + "(" + args + ")";
  var pos = editorEl.selectionStart || src.length;
  var nl = src.indexOf("\n", pos);
  var insertAt = nl < 0 ? src.length : nl;
  editorEl.setRangeText("\n" + line, insertAt, insertAt, "end");
  editorEl.focus();
  onEditorChange(false);
  renderLibrary();
  if (typeof scheduleLibrarySave === "function") scheduleLibrarySave();
}

/* ---------------- library tools: search + new file ---------------- */
$wb("libSearch").addEventListener("input", function () { renderLibrary(); });
$wb("newBtn").addEventListener("click", function () {
  var f = $wb("newForm");
  f.hidden = !f.hidden;
  if (!f.hidden) {
    /* + New creates within the subtab in front: preset the kind. */
    var kindSel = $wb("newKind");
    if (kindSel && (librarySubtab === "mapp" || librarySubtab === "pipp" || librarySubtab === "parm" || librarySubtab === "cls")) kindSel.value = librarySubtab;
    $wb("newName").focus();
  }
});
$wb("cancelNewBtn").addEventListener("click", function () { $wb("newForm").hidden = true; });
/* Mobile keyboards like to insert a space after a period
   (Games. PotatoDance. Setup) — names never contain spaces,
   so spaces around dots are dropped before validating. */
function normalizeDottedName(name) { return String(name || "").trim().replace(/\s*\.\s*/g, "."); }
/* Create errors must be impossible to miss on a phone (Tom,
   Dec 16, 2026: tapping Create for a parm seemed to do
   nothing — the message was small muted text below the
   button, and the parm template itself did not parse).
   Errors now render in an alert box and scroll into view. */
function showNewFormError(text) {
  var msg = $wb("newFormMsg");
  if (!msg) return;
  msg.textContent = text || "";
  msg.hidden = !text;
  if (text && msg.scrollIntoView) { try { msg.scrollIntoView({ block: "nearest" }); } catch (e) { msg.scrollIntoView(); } }
}
$wb("createBtn").addEventListener("click", function () {
 try {
  var kind = $wb("newKind").value;
  var name = normalizeDottedName($wb("newName").value);
  var msg = $wb("newFormMsg");
  if (typeof libraryStorePaused !== "undefined" && libraryStorePaused) { showNewFormError("Library saving is paused because the saved library could not be read, so new files cannot be saved yet. See the banner at the top of the Library view to choose what happens next."); return; }
  var source, id;
  /* Nested namespaces (Dec 12, 2026): + New accepts a.b.mapp /
     a.b.c.mapp (plain mapp in namespace a.b / a.b.c — template
     ns a dt b) and a.b.Class for a cls. A bare name still lands
     in the default user namespace with no ns line. */
  function nsTemplateLine(nsParts) { return "ns " + nsParts.join(" dt ") + "\n"; }
  if (kind === "cls") {
    var cparts = name.split(".");
    if (cparts.length === 1 && csNamePartOk(cparts[0])) cparts = [DEFAULT_NS, cparts[0]];
    if (cparts.length < 2 || !cparts.every(function (pp) { return csNamePartOk(pp); })) {
      showNewFormError("Class files are named ns.ClassName, like cards.Card — a.b.Card for a nested namespace, or just ClassName for the default 'user' namespace. Each part starts with a letter and uses only letters, digits, and underscores. Mixed case is allowed, and names are case-sensitive."); return;
    }
    id = cparts.join(".");
    var accSel = $wb("newAccess");
    var acc = accSel ? accSel.value : "pub";
    if (["pub", "pri", "pro", "itl"].indexOf(acc) < 0) acc = "pub";
    var cNsParts = cparts.slice(0, -1);
    source = (cNsParts.join(".") === DEFAULT_NS ? "" : nsTemplateLine(cNsParts)) + acc + " cls " + cparts[cparts.length - 1] + "\n  in str name\n  use mapp label\n";
  } else if (kind === "parm") {
    if (!csNamePartOk(name)) { showNewFormError("A parm name is one plain word, like deck_check — parms have no namespace. For a nested name like Games.PotatoDance.Setup, set Kind to mapp (or pipp) above. Each part starts with a letter and uses only letters, digits, and underscores. Mixed case is allowed."); return; }
    id = name;
    source = "parm " + name + "\n  cmt Edit the values, then Run. Change the run target to your mapp or pipp.\n  name = \"Tom\"\n  run demo.greet(name: name)\n";
  } else {
    var parts = name.split(".");
    if (parts.length === 1 && csNamePartOk(parts[0])) parts = [DEFAULT_NS, parts[0]];
    if (parts.length < 2 || !parts.every(function (pp) { return csNamePartOk(pp); })) {
      showNewFormError("Mapp and pipp files are named ns.name, like demo.my_mapp — a.b.my_mapp for a nested namespace, or just a name, like my_mapp, for the default 'user' namespace (its full name is user.my_mapp). Each part starts with a letter and uses only letters, digits, and underscores. Mixed case is allowed (Test.HelloWorld is fine), and names are case-sensitive."); return;
    }
    id = parts.join(".");
    var nsPartsNew = parts.slice(0, -1);
    var nsHead = nsPartsNew.join(".") === DEFAULT_NS ? "" : nsTemplateLine(nsPartsNew);
    source = kind === "mapp"
      ? nsHead + "mapp " + parts[parts.length - 1] + "\n  in str txt\n  out str result\n  result = txt\n  ret\n"
      : nsHead + "pipp " + parts[parts.length - 1] + "\n  in str txt\n  out str result\n  result = txt\n  ret\n";
  }
  if (LIBRARY.some(function (x) { return x.id === id; })) { showNewFormError(id + " is already in the library."); return; }
  if (typeof LIBRARY_TRASH !== "undefined" && LIBRARY_TRASH.some(function (x) { return x.id === id; })) { showNewFormError(id + " is in the Library Trash — restore it from there, or pick a different name."); return; }
  LIBRARY.push({ id: id, kind: kind, group: "Mine", desc: "Created in the workbench.", source: source, originalSource: source, version: 1, lastModified: new Date().toISOString(), status: null });
  if (typeof commitLibraryChange === "function") commitLibraryChange();
  $wb("newForm").hidden = true;
  $wb("newName").value = "";
  showNewFormError("");
  /* Land on the subtab the new file lives in, so returning to
     the Library shows it instead of an apparently unchanged
     list (parm created from the mapps subtab read as a no-op). */
  if (typeof setLibrarySubtab === "function") setLibrarySubtab(kind);
  else if (typeof librarySubtab !== "undefined") librarySubtab = kind;
  openEntry(id, "edit");
 } catch (err) {
  showNewFormError("Could not create the file: " + (err && err.message ? err.message : String(err)));
 }
});

/* ---------------- bench artifacts & manifest ---------------- */
/* ============================================================
   SHARED DOWNLOAD MECHANISM (Step 15, spec §9) — every download
   in the app routes through offerDownload: the workspace bundle
   ZIP, the library-export ZIP, the sync snapshot ZIP, the
   transpiled code download, the share file download, the
   recovery copy, the corrupt-library copy, and bench artifact
   downloads. downloadFile (text) and downloadBlob (binary, defined
   with the bundle code below) are thin wrappers over it.

   Why: the old mechanism was Blob → object URL → programmatic
   anchor click → revoke after 500–1000 ms, with no fallback and
   an unconditional success message. On a host that intercepts
   the click (Tom's Android app opened the blob URL in a preview
   screen with no save option) the file was simply unreachable.

   The shared mechanism instead:
   - keeps the last-built blob and its filename in memory until
     the next download replaces them or the page unloads — never
     rebuilt from state, which could have changed;
   - keeps the blob URL alive while its file is the current
     download (revoked only when replaced, after a successful
     save-picker write, or on page unload) — never on a fixed
     short timer, which raced the host's download handler;
   - shows a persistent download bar with a "Save [filename]
     again" button, present after every download, not only on
     failure, so a silently swallowed first click is retryable;
   - on Save again, uses the File System Access save picker
     (window.showSaveFilePicker) where supported — the user picks
     the location and the write's promise resolving is the only
     point at which a save is claimed — and falls back to the
     anchor download where it is not;
   - never opens the blob URL in the page (no window.open, no
     navigation): the anchor's download click and the picker are
     the only two paths.
   ============================================================ */
var lastDownload = null; /* { blob, filename, url|null } — one live blob URL at a time */
var downloadBarDismissed = false; /* per-download: Dismiss hides this bar instance only; the next download shows it again */
function downloadPickerSupported() {
  return typeof window !== "undefined" && typeof window.showSaveFilePicker === "function";
}
function revokeLastDownloadUrl() {
  if (lastDownload && lastDownload.url) {
    try { URL.revokeObjectURL(lastDownload.url); } catch (err) { /* already gone */ }
    lastDownload.url = null;
  }
}
function downloadAnchorClick(url, filename) {
  var a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
function renderDownloadBar(message) {
  var bar = document.getElementById("downloadBar");
  var text = document.getElementById("downloadBarText");
  var btn = document.getElementById("downloadSaveAgainBtn");
  if (!bar || !text || !btn || !lastDownload) return;
  if (downloadBarDismissed) return; /* dismissed for this download: stay hidden until the next one */
  bar.hidden = false;
  text.textContent = "";
  var lead = document.createElement("span");
  lead.className = "mono";
  lead.textContent = lastDownload.filename;
  text.appendChild(lead);
  text.appendChild(document.createTextNode(" — " + message));
  btn.textContent = "Save " + lastDownload.filename + " again";
}
function offerDownload(blob, filename) {
  /* Replacing the previous download revokes its URL: exactly one
     live blob URL at a time, so URLs do not leak across exports. */
  revokeLastDownloadUrl();
  lastDownload = { blob: blob, filename: filename, url: URL.createObjectURL(blob) };
  downloadAnchorClick(lastDownload.url, filename);
  downloadBarDismissed = false; /* a new download is a new bar instance */
  renderDownloadBar(downloadPickerSupported()
    ? "Download started. If it did not arrive, Save again opens the system save dialog — you choose where it goes."
    : "Download started. If it did not arrive, use Save again to download it once more.");
  return lastDownload.url;
}
async function saveDownloadAgain() {
  if (!lastDownload) return;
  var dl = lastDownload;
  if (downloadPickerSupported()) {
    var handle = null;
    try {
      var ext = "";
      var dot = dl.filename.lastIndexOf(".");
      if (dot > 0) ext = dl.filename.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "");
      var mime = (dl.blob.type || "").split(";")[0] || "application/octet-stream";
      var opts = { suggestedName: dl.filename };
      if (ext) { var accept = {}; accept[mime] = ["." + ext]; opts.types = [{ description: "Downloaded file", accept: accept }]; }
      handle = await window.showSaveFilePicker(opts);
    } catch (err) {
      if (err && err.name === "AbortError") {
        renderDownloadBar("Save cancelled — the file is still here; use Save again when ready.");
        return;
      }
      handle = null; /* picker refused (bad options, no gesture…): fall through to the anchor download */
    }
    if (handle) {
      try {
        var writable = await handle.createWritable();
        await writable.write(dl.blob);
        await writable.close();
        /* The write resolved — only now may a save be claimed.
           The blob URL's job is done; the blob itself is kept, so
           Save again can still write it once more. */
        revokeLastDownloadUrl();
        renderDownloadBar("saved to the location you picked.");
        return;
      } catch (err2) {
        renderDownloadBar("the save dialog could not write the file (" + (err2 && err2.message ? err2.message : String(err2)) + ") — use Save again to try once more.");
        return;
      }
    }
  }
  if (!dl.url) dl.url = URL.createObjectURL(dl.blob);
  downloadAnchorClick(dl.url, dl.filename);
  renderDownloadBar("Download started again. If it still does not arrive, your browser or app may be blocking downloads.");
}
(function wireDownloadBar() {
  var btn = document.getElementById("downloadSaveAgainBtn");
  if (btn) btn.addEventListener("click", function () { saveDownloadAgain(); });
  /* Dismiss hides this bar instance only — the file is still here
     (Save again stays available until the next download), and the
     next download shows the bar again. */
  var dis = document.getElementById("downloadDismissBtn");
  if (dis) dis.addEventListener("click", function () {
    downloadBarDismissed = true;
    var bar = document.getElementById("downloadBar");
    if (bar) bar.hidden = true;
  });
  window.addEventListener("pagehide", revokeLastDownloadUrl);
})();
function downloadFile(filename, text) {
  offerDownload(new Blob([text], { type: "text/plain;charset=utf-8" }), filename);
}
function artifactText(v) {
  if (Array.isArray(v) && v.length && v.every(function (x) { return x && typeof x === "object" && !Array.isArray(x); })) {
    var keys = [];
    v.forEach(function (r) { Object.keys(r).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); }); });
    var lines = [keys.join(",")];
    v.forEach(function (r) {
      lines.push(keys.map(function (k) {
        var c = r[k] === undefined ? "" : String(r[k]);
        return /[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c;
      }).join(","));
    });
    return { text: lines.join("\n") + "\n", ext: "csv" };
  }
  if (Array.isArray(v)) {
    if (v.every(function (x) { return !x || typeof x !== "object"; })) return { text: v.map(function (x) { return display(x); }).join("\n") + "\n", ext: "txt" };
    return { text: JSON.stringify(v, null, 1), ext: "json" };
  }
  if (v && typeof v === "object") return { text: JSON.stringify(v, null, 1), ext: "json" };
  return { text: display(v) + "\n", ext: "txt" };
}
function putArtifact(producer, name, value, runN) {
  var key = producer + "|" + name;
  var ex = benchArtifacts.filter(function (a) { return a.key === key; })[0];
  if (ex) { ex.value = value; ex.runN = runN; ex.time = new Date(); }
  else benchArtifacts.push({ key: key, producer: producer, name: name, value: value, runN: runN, time: new Date() });
}
function recordRun(status, outcome, err, extra) {
  runSeq++;
  var fileLabel = currentFile ? (currentFile.kind === "parm" ? currentFile.name : currentFile.id) : (currentId || "—");
  var versionsUsed = (typeof collectRunVersions === "function") ? collectRunVersions(outcome, err) : [];
  var instanceLabels = ((outcome && outcome.instances) || (err && err.instances) || []).map(function (r) { return r.label; });
  /* Decisions 18a/18b: the run record carries what the human
     decided mid-run — connector answers (askLog), skipped steps
     (exceptionLog), and the dialog answers (retry / skip /
     stop / answer) — alongside the start-of-run ask. values, so
     a paused-and-resumed run stays reproducible and auditable. */
  var pauses = {
    asks: ((outcome && outcome.askLog) || (err && err.askLog) || []).map(function (a) {
      return { name: a.name, type: a.type, choices: a.choices || null, answer: a.answer, source: a.source, step: a.step || null, line: a.line || null, fileId: a.fileId || null };
    }),
    exceptions: ((outcome && outcome.exceptionLog) || (err && err.exceptionLog) || []).map(function (x) {
      return { step: x.step, target: x.target || null, action: x.action, error: x.error || "", line: x.line || null, fileId: x.fileId || null };
    }),
    dialog: (extra && extra.dialog) || []
  };
  if (err && err.isAskPause && err.ask) pauses.pendingAsk = { name: err.ask.name, type: err.ask.type, step: err.ask.step || null, line: err.ask.line || null, fileId: err.ask.fileId || null };
  if (err && err.isStepPause) pauses.pendingStep = { step: err.stepName, target: err.stepTarget || null, error: err.message };
  runRecords.unshift({ n: runSeq, time: new Date(), file: fileLabel, status: status, note: err ? err.message : "", warnings: (outcome && outcome.warnings) ? outcome.warnings.slice() : [], libraryVersions: versionsUsed, instances: instanceLabels, pauses: pauses });
  if (status === "done" && outcome) {
    var registry = buildRegistry();
    (outcome.trace || []).forEach(function (tr) {
      if (tr.status !== "done") return;
      if (tr.target === "loop") {
        if (tr.loopName) putArtifact((tr.instanceLabel || fileLabel) + " · loop " + tr.loopName, "prev." + tr.loopName, tr.iterationData || [], runSeq);
        return;
      }
      if (!tr.outputs || typeof tr.outputs !== "object" || Array.isArray(tr.outputs)) return;
      var entry = registry[tr.target];
      var ports = entry ? entry.outPorts : Object.keys(tr.outputs).map(function (k) { return { name: k }; });
      ports.forEach(function (p) { putArtifact((tr.instanceLabel || fileLabel) + " · step " + tr.step, tr.target + "." + p.name, tr.outputs[p.name], runSeq); });
    });
    outcome.results.forEach(function (r) {
      r.outPorts.forEach(function (p) { putArtifact(fileLabel, r.target + "." + p.name, r.bundle[p.name], runSeq); });
    });
  }
  pruneHistory(0);
  renderArtifacts();
  renderManifest();
  if (typeof renderLastRun === "function") renderLastRun();
  if (typeof scheduleAutosave === "function") scheduleAutosave();
}

/* Golden-test probe cleanup (Dec 18, 2026): before the suite
   snapshot/restore covered runSeq + the Last-run/artifacts DOM,
   probe runs could be persisted as the user's Last run (Tom saw
   #248 probe.LoopFlow) and probe files could linger in tabs.
   Purge only exact known test-created ids — never a blanket
   probe.* delete, a user may legitimately use that namespace. */
var TEST_PROBE_IDS = {
  "probe.PopEmpty": 1, "probe.Inner": 1, "probe.Outer": 1, "probe.LoopFlow": 1,
  "probe.zz_a": 1, "probe.zz_b": 1, "probe.zz_silent": 1,
  "probeArt.Alpha": 1, "probeArt.Cyc": 1, "probeArt.Mid": 1, "probeArt.State": 1, "probeArt.Zeta": 1,
  "probeFA.GameState": 1, "probeFA.Player": 1, "probeFA.mutate": 1,
  "probeFeh.GameState": 1, "probeFeh.Player": 1,
  "probeNs.Single": 1, "probeNs.Widget": 1, "probeNs.Widget.label": 1, "probeNs.DeepNs.Deep": 1,
  "probeParm.flow": 1, "probePlay.PotatoDance.Play": 1, "probePlay.PotatoDance.Setup": 1,
  "probeVV.GameState": 1, "probeVV.Player": 1
};
function isTestProbeRef(s) {
  if (typeof s !== "string") return false;
  if (TEST_PROBE_IDS[s]) return true;
  /* Artifact producers/names embed the id: "probe.Outer · step x",
     "probe.Outer.r", instance labels containing the id. */
  return Object.keys(TEST_PROBE_IDS).some(function (id) {
    return s.indexOf(id + " ") === 0 || s.indexOf(id + ".") === 0 || s.indexOf(id + " ·") === 0;
  });
}
function purgeTestProbeState() {
  var changed = false, libChanged = false, recordsChanged = false;
  var before = runRecords.length;
  runRecords = runRecords.filter(function (r) { return !isTestProbeRef(r && r.file); });
  if (runRecords.length !== before) { changed = true; recordsChanged = true; }
  before = benchArtifacts.length;
  benchArtifacts = benchArtifacts.filter(function (a) {
    return !(isTestProbeRef(a && a.producer) || isTestProbeRef(a && a.name));
  });
  if (benchArtifacts.length !== before) changed = true;
  Object.keys(pippInstances || {}).forEach(function (k) {
    var rec = pippInstances[k];
    if (rec && (isTestProbeRef(rec.pippId) || isTestProbeRef(rec.label))) { delete pippInstances[k]; changed = true; }
  });
  if (typeof LIBRARY !== "undefined") {
    before = LIBRARY.length;
    LIBRARY = LIBRARY.filter(function (e) { return !TEST_PROBE_IDS[e.id]; });
    if (LIBRARY.length !== before) { changed = true; libChanged = true; }
  }
  if (typeof LIBRARY_TRASH !== "undefined") {
    before = LIBRARY_TRASH.length;
    LIBRARY_TRASH = LIBRARY_TRASH.filter(function (e) { return !TEST_PROBE_IDS[e.id]; });
    if (LIBRARY_TRASH.length !== before) { changed = true; libChanged = true; }
  }
  if (typeof openTabs !== "undefined") {
    before = openTabs.length;
    openTabs = openTabs.filter(function (id) { return !TEST_PROBE_IDS[id]; });
    if (openTabs.length !== before) changed = true;
  }
  var probeWasOpen = typeof currentId !== "undefined" && TEST_PROBE_IDS[currentId];
  if (probeWasOpen) changed = true;
  if (changed) {
    /* Only a removed probe record may move the counter, and
       only down to the newest surviving user record — purge
       must never revert Last run / runSeq past a real run
       (Dec 18: demo.pick run vanished behind #109). */
    if (recordsChanged)
      runSeq = runRecords.reduce(function (mx, r) { return Math.max(mx, r.n || 0); }, 0);
    if (libChanged && typeof persistLibraryStore === "function") persistLibraryStore();
    if (probeWasOpen) {
      /* Open the replacement properly (header, Run target,
         editor, form all re-render) or clear them — setting
         currentId alone left probe.LoopFlow in the targets. */
      var replacement = (typeof openTabs !== "undefined" && openTabs.length) ? openTabs[0] : null;
      if (replacement && typeof openEntry === "function") openEntry(replacement);
      else {
        currentId = null;
        if (typeof currentFile !== "undefined") currentFile = null;
        if (typeof editorEl !== "undefined" && editorEl) editorEl.value = "";
        ["fileName", "runTargetName", "editorFoot"].forEach(function (id) {
          var el = document.getElementById(id); if (el) el.textContent = id === "fileName" ? "—" : "";
        });
        var nsEl = document.getElementById("fileNs"); if (nsEl) { nsEl.hidden = true; nsEl.textContent = ""; }
        if (typeof renderTabs === "function") renderTabs();
      }
    }
    if (typeof renderLastRun === "function") renderLastRun();
    if (typeof renderArtifacts === "function") renderArtifacts();
    if (typeof scheduleAutosave === "function") scheduleAutosave();
  }
  return changed;
}

/* Artifact sort (Dec 14, 2026): bench order is insertion order
   and re-running a step updates its artifact in place, so the
   latest run was not reliably on top. Default newest; choice
   persists. Name = last segment, fully qualified = a.name. */
var ARTIFACT_SORT_KEY = "app.artifactSort.v1";
var ARTIFACT_SORTS = ["newest", "oldest", "name-asc", "name-desc", "fq-asc", "fq-desc"];
function artifactSortMode() {
  try {
    var v = localStorage.getItem(ARTIFACT_SORT_KEY);
    return ARTIFACT_SORTS.indexOf(v) >= 0 ? v : "newest";
  } catch (e) { return "newest"; }
}
function setArtifactSortMode(mode) {
  try { localStorage.setItem(ARTIFACT_SORT_KEY, mode); } catch (e) { /* best-effort */ }
}
function artifactShortName(a) {
  var n = String(a && a.name || "");
  var i = n.lastIndexOf(".");
  return i >= 0 ? n.slice(i + 1) : n;
}
function artifactTimeMs(a) {
  var t = a && a.time instanceof Date ? a.time.getTime() : Date.parse(a && a.time);
  return isNaN(t) ? 0 : t;
}
function sortedArtifacts(list, mode) {
  mode = ARTIFACT_SORTS.indexOf(mode) >= 0 ? mode : artifactSortMode();
  return list.map(function (a, i) { return { a: a, i: i }; }).sort(function (x, y) {
    var c = 0;
    if (mode === "newest") c = artifactTimeMs(y.a) - artifactTimeMs(x.a) || (y.a.runN || 0) - (x.a.runN || 0);
    else if (mode === "oldest") c = artifactTimeMs(x.a) - artifactTimeMs(y.a) || (x.a.runN || 0) - (y.a.runN || 0);
    else if (mode === "name-asc" || mode === "name-desc") {
      c = artifactShortName(x.a).localeCompare(artifactShortName(y.a));
      if (mode === "name-desc") c = -c;
    } else {
      c = String(x.a.name || "").localeCompare(String(y.a.name || ""));
      if (mode === "fq-desc") c = -c;
    }
    if (c) return c;
    c = String(x.a.name || "").localeCompare(String(y.a.name || "")) ||
        String(x.a.producer || "").localeCompare(String(y.a.producer || ""));
    return c || x.i - y.i;
  }).map(function (x) { return x.a; });
}
function artifactErrorBox(item, err) {
  var old = item.querySelector(".art-error");
  if (old) old.remove();
  var box = document.createElement("div");
  box.className = "art-error";
  box.setAttribute("role", "alert");
  box.textContent = "Could not show this artifact: " + (err && err.message ? err.message : String(err));
  item.appendChild(box);
  return box;
}
function renderArtifacts() {
  try { renderArtifactsInner(); }
  catch (err) {
    var wrap0 = $wb("artifacts");
    if (wrap0) wrap0.textContent = "Artifacts could not be shown: " + (err && err.message ? err.message : String(err)) + " — your files and run history are untouched.";
  }
}
function renderArtifactsInner() {
  var wrap = $wb("artifacts");
  wrap.innerHTML = "";
  $wb("artEmpty").style.display = benchArtifacts.length ? "none" : "";
  var sortSel = $wb("artSort");
  if (sortSel) {
    sortSel.value = artifactSortMode();
    if (!sortSel._artSortWired) {
      sortSel._artSortWired = true;
      sortSel.addEventListener("change", function () {
        setArtifactSortMode(sortSel.value);
        renderArtifacts();
      });
    }
  }
  sortedArtifacts(benchArtifacts).forEach(function (a) {
    var item = document.createElement("div");
    item.className = "art-item";
    item.setAttribute("data-artifact-name", a.name);
    var nm = document.createElement("div"); nm.className = "nm"; nm.textContent = a.name;
    var meta = document.createElement("div"); meta.className = "meta";
    meta.textContent = "from " + a.producer + " · run #" + a.runN + " · " + fmtRecordTime(a.time);
    var actions = document.createElement("div"); actions.className = "lib-actions";
    var expandBtn = document.createElement("button");
    expandBtn.type = "button"; expandBtn.className = "btn small"; expandBtn.textContent = "Expand";
    expandBtn.setAttribute("aria-expanded", "false");
    var panel = document.createElement("div");
    panel.className = "art-expand";
    panel.hidden = true;
    var rendered = false;
    function setExpanded(open) {
      try {
        if (open && !rendered) {
          rendered = true;
          panel.appendChild(artifactViewer(a));
        }
        panel.hidden = !open;
        expandBtn.textContent = open ? "Collapse" : "Expand";
        expandBtn.setAttribute("aria-expanded", open ? "true" : "false");
      } catch (err) {
        rendered = false;
        panel.hidden = false;
        artifactErrorBox(panel, err);
      }
    }
    expandBtn.addEventListener("click", function () { setExpanded(panel.hidden); });
    var viewBtn = document.createElement("button");
    viewBtn.type = "button"; viewBtn.className = "btn small"; viewBtn.textContent = "View as file";
    viewBtn.addEventListener("click", function () {
      /* Inline, in this card (Dec 14, 2026): the old view rendered
         into #artView below the whole list — off-screen on a
         phone, so the button read as dead. */
      setExpanded(true);
      try { item.scrollIntoView({ block: "nearest" }); } catch (e) { /* best-effort */ }
    });
    var dlBtn = document.createElement("button");
    dlBtn.type = "button"; dlBtn.className = "btn small"; dlBtn.textContent = "Download";
    dlBtn.addEventListener("click", function () {
      try {
        var f = artifactText(a.value);
        downloadFile(a.name.replace(/[^A-Za-z0-9_.-]/g, "_") + "." + f.ext, f.text);
      } catch (err) { artifactErrorBox(item, err); }
    });
    actions.appendChild(expandBtn); actions.appendChild(viewBtn); actions.appendChild(dlBtn);
    item.appendChild(nm); item.appendChild(meta); item.appendChild(actions); item.appendChild(panel);
    wrap.appendChild(item);
  });
  /* Pipp instance history (Decisions 16, 19): each instance is
     labelled by workbench + call path; Clear history is tucked
     here, destructive and confirmed inline, and clears the
     whole history for that labelled instance only. */
  pippHistoryList().forEach(function (rec) {
    var item = document.createElement("div");
    item.className = "art-item pipp-instance";
    var nm = document.createElement("div"); nm.className = "nm"; nm.textContent = rec.label;
    var meta = document.createElement("div"); meta.className = "meta";
    meta.textContent = "prev. history · " + (rec.runs ? rec.runs.length : 0) + " run(s) · artifacts: " +
      Object.keys(rec.snapshot || {}).map(function (k) { return "prev." + k; }).join(", ");
    var actions = document.createElement("div"); actions.className = "lib-actions";
    var clearBtn = document.createElement("button");
    clearBtn.type = "button"; clearBtn.className = "btn small"; clearBtn.textContent = "Clear history";
    clearBtn.title = "Clear the whole prev. history for " + rec.label;
    var confirm = document.createElement("div");
    confirm.className = "meta clear-history-confirm";
    confirm.hidden = true;
    var confirmText = document.createElement("span");
    confirmText.textContent = "Clear the whole history for " + rec.label + "? Its next run starts from prev. = nul. ";
    var yesBtn = document.createElement("button");
    yesBtn.type = "button"; yesBtn.className = "btn small"; yesBtn.textContent = "Clear history";
    yesBtn.addEventListener("click", function () { clearPippHistory(rec.key); });
    var noBtn = document.createElement("button");
    noBtn.type = "button"; noBtn.className = "btn small"; noBtn.textContent = "Keep";
    noBtn.addEventListener("click", function () { confirm.hidden = true; clearBtn.hidden = false; });
    confirm.appendChild(confirmText); confirm.appendChild(yesBtn); confirm.appendChild(noBtn);
    clearBtn.addEventListener("click", function () { confirm.hidden = false; clearBtn.hidden = true; });
    actions.appendChild(clearBtn);
    item.appendChild(nm); item.appendChild(meta); item.appendChild(actions); item.appendChild(confirm);
    wrap.appendChild(item);
  });
}
/* Inline artifact viewer: same valueViewer code as run results
   (js/18-value-viewer.js), raw = the file text. */
function artifactViewer(a) {
  var box = document.createElement("div");
  var f = artifactText(a.value);
  var head = document.createElement("div");
  head.className = "meta";
  head.style.cssText = "font-size:12px;color:var(--muted)";
  head.textContent = a.name + "." + f.ext + " — produced by " + a.producer + " (run #" + a.runN + "). Download saves this file out of the bench.";
  var ta = document.createElement("textarea");
  ta.className = "art-view";
  ta.readOnly = true;
  ta.value = f.text;
  ta.setAttribute("aria-label", "Artifact file " + a.name);
  box.appendChild(head);
  if (typeof valueViewer === "function" && typeof isNestedValue === "function" && isNestedValue(a.value))
    box.appendChild(valueViewer(a.value, ta));
  else box.appendChild(ta);
  return box;
}
function viewArtifact(a) {
  var box = $wb("artView");
  if (!box) return artifactViewer(a);
  box.innerHTML = "";
  try { box.appendChild(artifactViewer(a)); }
  catch (err) { artifactErrorBox(box, err); }
  try { box.scrollIntoView({ block: "nearest" }); } catch (e) { /* best-effort */ }
}
function renderManifest() {
  /* A manifest-view failure must never abort a save, a run, or a
     tab close (Dec 13, 2026): show it in the manifest itself. */
  try { renderManifestInner(); }
  catch (err) {
    var m0 = $wb("manifest");
    if (m0) m0.textContent = "Manifest could not be shown: " + (err && err.message ? err.message : String(err)) + " — your files and run history are untouched.";
  }
}
function renderManifestInner() {
  var m = $wb("manifest");
  m.innerHTML = "";
  function section(title) {
    var h = document.createElement("h3"); h.textContent = title; m.appendChild(h);
    var ul = document.createElement("ul"); m.appendChild(ul); return ul;
  }
  function item(ul, html) {
    var li = document.createElement("li"); li.innerHTML = html; ul.appendChild(li);
  }
  var esc = function (s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;"); };
  var fmtUl = section("Format");
  item(fmtUl, "<span class='mono'>" + esc(MANIFEST_FORMAT.kind) + "</span> · v" + MANIFEST_FORMAT.version + " · product-neutral records");
  var refUl = section("References — files in the shared library");
  LIBRARY.forEach(function (e) {
    var mod = (typeof fmtLibraryDateTime === "function" && e.lastModified) ? fmtLibraryDateTime(e.lastModified) : "";
    item(refUl, "<span class='mono'>" + esc(e.id) + "</span> · " + e.kind + " · v" + (e.version || 1) + (mod ? " · modified " + esc(mod) : "") + " · <span class='mono'>" + esc(filePathFor(e.id, e.kind)) + "</span>");
  });
  var libUl = section("Saved library — durable store");
  item(libUl, "<span class='mono'>library</span> · formatVersion 1 · storage key <span class='mono'>" + esc(typeof LIBRARY_KEY === "string" ? LIBRARY_KEY : "app.library.v1") + "</span> · layer local");
  item(libUl, LIBRARY.length + " files saved · " + (typeof LIBRARY_TRASH !== "undefined" ? LIBRARY_TRASH.length : 0) + " in the Library Trash (restorable for 30 days)");
  var runUl = section("Run records");
  if (!runRecords.length) item(runUl, "No runs yet this session.");
  runRecords.slice(0, 12).forEach(function (r) {
    var used = (r.libraryVersions && r.libraryVersions.length)
      ? " · used " + r.libraryVersions.map(function (v) { return esc(v.kind) + " <span class='mono'>" + esc(v.name) + "</span> v" + v.version; }).join(", ")
      : "";
    item(runUl, "#" + r.n + " · " + fmtRecordTime(r.time) + " · <span class='mono'>" + esc(r.file) + "</span> · " + r.status + (r.note ? " — " + esc(r.note) : "") + ((r.warnings && r.warnings.length) ? " — " + r.warnings.map(esc).join("; ") : "") + used);
  });
  var artUl = section("Artifact records");
  if (!benchArtifacts.length) item(artUl, "No artifacts on the bench yet.");
  benchArtifacts.forEach(function (a) {
    item(artUl, "<span class='mono'>" + esc(a.name) + "</span> · from " + esc(a.producer) + " · run #" + a.runN);
  });
  var prevUl = section("Pipp instances — prev. history");
  var prevList = pippHistoryList();
  if (!prevList.length) item(prevUl, "No pipp instance history yet — run a pipp that reads prev. (demo.play) and its artifacts land here.");
  prevList.forEach(function (rec) {
    item(prevUl, "<span class='mono'>" + esc(rec.label) + "</span> · " + (rec.runs ? rec.runs.length : 0) + " run(s) · " +
      Object.keys(rec.snapshot || {}).map(function (k) { return "<span class='mono'>prev." + esc(k) + "</span>"; }).join(", "));
  });
  var asUl = section("Autosave — local working cache");
  item(asUl, "<span class='mono'>workspace-manifest</span> · formatVersion 1 · storage key <span class='mono'>" + esc(AUTOSAVE_KEY) + "</span> · layer local");
  item(asUl, esc(autosaveStatusText()));
}

/* ---------------- export card ---------------- */
function refreshExportFor() {
  $wb("exportFor").textContent = currentFile ? (currentFile.kind === "parm" ? currentFile.name : currentFile.id) : "";
}
document.querySelectorAll(".lang-btn").forEach(function (b) {
  b.addEventListener("click", function () {
    exportLang = b.dataset.lang;
    document.querySelectorAll(".lang-btn").forEach(function (x) { x.classList.toggle("active", x === b); });
  });
});
$wb("exportBtn").addEventListener("click", function () {
  var out = $wb("exportOut");
  out.innerHTML = "";
  var file;
  try { file = parseFile(editorEl.value); }
  catch (e) {
    var eb = document.createElement("div");
    eb.className = "err-box";
    eb.textContent = "Can't transpile yet — the source doesn't parse: " + e.message;
    out.appendChild(eb);
    return;
  }
  var registry = buildRegistry();
  if (file.kind !== "parm") registry[file.id] = file;
  var res;
  try { res = transpileFile(file, exportLang, registry); }
  catch (e2) {
    var eb2 = document.createElement("div");
    eb2.className = "err-box";
    var msg = document.createElement("div"); msg.className = "emsg"; msg.textContent = (e2.stage === "check" ? "Check error — " : e2.stage === "parse" ? "Parse error — " : "Transpile error — ") + e2.message;
    eb2.appendChild(msg);
    if (e2.csLine) {
      var ln = document.createElement("div"); ln.className = "eline";
      ln.textContent = "line " + e2.csLine + " of " + file.id;
      eb2.appendChild(ln);
    }
    out.appendChild(eb2);
    $wb("downloadExportBtn").disabled = true;
    $wb("viewTranspiledBtn").disabled = true;
    return;
  }
  lastExport = res;
  $wb("downloadExportBtn").disabled = false;
  $wb("viewTranspiledBtn").disabled = false;
  var ok = document.createElement("p");
  ok.className = "status-line ok";
  ok.textContent = "Transpiled " + file.id + " to " + LANGS[exportLang].label + " — " + res.code.split("\n").length + " lines. Click a source line below to see which generated lines came from it.";
  out.appendChild(ok);
  var view = document.createElement("div");
  view.className = "gen-view";
  view.id = "genView";
  res.code.split("\n").forEach(function (lineText, i) {
    var span = document.createElement("span");
    span.className = "gen-line";
    span.dataset.tline = String(i + 1);
    var ln = document.createElement("span"); ln.className = "ln"; ln.textContent = String(i + 1);
    span.appendChild(ln);
    span.appendChild(document.createTextNode(lineText || " "));
    view.appendChild(span);
  });
  out.appendChild(view);
  var srcLines = editorEl.value.replace(/\r\n?/g, "\n").split("\n");
  var mapTitle = document.createElement("div");
  mapTitle.className = "run-target";
  mapTitle.textContent = "Line map — CShort source → " + LANGS[exportLang].label;
  out.appendChild(mapTitle);
  var ul = document.createElement("ul");
  ul.className = "map-list";
  Object.keys(res.map).map(Number).sort(function (a, b) { return a - b; }).forEach(function (csLine) {
    var li = document.createElement("li");
    var b = document.createElement("button");
    b.type = "button";
    var no = document.createElement("span"); no.className = "src-no"; no.textContent = "line " + csLine;
    var tx = document.createElement("span"); tx.className = "src-tx";
    tx.textContent = (srcLines[csLine - 1] || "").trim() + "  →  " + LANGS[exportLang].label + " line" + (res.map[csLine].length > 1 ? "s " : " ") + res.map[csLine].join(", ");
    b.appendChild(no); b.appendChild(tx);
    b.addEventListener("click", function () {
      view.querySelectorAll(".gen-line.hl").forEach(function (el) { el.classList.remove("hl"); });
      res.map[csLine].forEach(function (tl) {
        var el = view.querySelector("[data-tline='" + tl + "']");
        if (el) el.classList.add("hl");
      });
      var first = view.querySelector("[data-tline='" + res.map[csLine][0] + "']");
      if (first) first.scrollIntoView({ block: "nearest" });
    });
    li.appendChild(b);
    ul.appendChild(li);
  });
  out.appendChild(ul);
  renderTabs();
});
$wb("downloadExportBtn").addEventListener("click", function () {
  if (!lastExport) return;
  var base = lastExport.fileId.split(".").pop();
  downloadFile(base + "." + LANGS[lastExport.lang].ext, lastExport.code);
});
$wb("viewTranspiledBtn").addEventListener("click", function () { showTranspiledTab(); });
editorEl.addEventListener("input", refreshExportFor);

/* ============================================================
   SAVED LIBRARY — Phase 1, piece 2: the durable library.
   One text file per mapp / pipp / parm, central and shared
   across workbenches (the in-app representation of the single
   plain library folder from decision D2). Stored under its
   own generic, rename-proof key, separate from the autosave
   working cache: the library is the durable copy, the autosave
   is drafts / tabs / artifacts / runs.

   Write-through: every create, edit, rename, and delete in the
   Library view updates this store immediately (typing is
   debounced ~500ms, matching the autosave rhythm; structural
   changes and Run flush synchronously). There is no library
   Save button. A file's version increments by exactly 1 when a
   save actually changes its content versus the last saved
   version, and lastModified moves with it; a no-change save
   bumps neither. Parse / dependency status is computed from
   the saved content and persisted with each file.

   Deletes are soft: a file moves to the Library Trash with a
   restore-by date 30 days out. Restore returns it with its
   version and content intact — or, if a new file has since
   taken its name, as a clearly named copy, never an overwrite.
   ============================================================ */
var LIBRARY_KEY = "app.library.v1";
var LIBRARY_DEBOUNCE_MS = 500;
var LIBRARY_TRASH = [];
var libraryTimer = null;
var librarySavePending = false;
var libraryStoreError = "";
var libraryStorePaused = false; /* true when the stored library was unreadable: writes paused, bad copy preserved in place */
var libraryBackupKey = ""; /* key holding the exact unreadable raw copy, when a backup was made */
var libraryUnreadableRaw = ""; /* the exact unreadable raw value, kept in memory for download */
var libraryNoticeMsg = "";
var shippedSeenIds = []; /* shipped seed ids this saved library has ever had (persisted as shippedSeen) */
var shippedAutoAdded = []; /* seed ids auto-added on this load, for the status note */
var pendingLibraryCommit = false; /* autosave held a draft the library has not committed yet */
var permDeleteArmedKey = null;
var renamingId = null;
/* The as-created source of every starter file, captured before
   any load can replace LIBRARY — Reset source returns to this. */
var starterBaseSources = {};
LIBRARY.forEach(function (e) { starterBaseSources[e.id] = e.source; });
/* Step 15 (§10): the shipped library as built into this artifact
   version — id, kind, group, desc, and source for every seed
   file, captured at the same moment as starterBaseSources,
   before loadLibraryStore can replace LIBRARY with the saved
   copy. This snapshot is the source of truth for the
   "Shipped library — re-import" card and for Reset source on a
   shipped file: both must answer from the seed in THIS build,
   never from a saved copy made by an older build. */
var shippedLibrarySeed = LIBRARY.map(function (e) {
  return { id: e.id, kind: e.kind, group: e.group, desc: e.desc, source: e.source };
});

function libraryEntry(id) {
  return LIBRARY.filter(function (x) { return x.id === id; })[0] || null;
}
function fmtLibraryDateTime(iso) {
  if (!iso) return "";
  var d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}
function fmtLibraryDate(iso) {
  if (!iso) return "";
  var d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}
function defaultGroupFor(kind) { return kind === "pipp" ? "Pipp files" : kind === "parm" ? "Parm files" : kind === "cls" ? "Class files" : "Mapp files"; }

/* Parse / dependency status of the SAVED content of a file —
   the same checks the Library list shows live for drafts. */
function committedStatus(e) {
  try { parseFile(e.source); }
  catch (err) { return { parseOk: false, parseError: err.message, missingDeps: [] }; }
  /* The same nested-aware checker the Library list runs on live
     drafts (dependencyIssues in the workbench script), here on
     saved content. */
  return { parseOk: true, parseError: null, missingDeps: dependencyIssues(e, e.source, false) };
}
function refreshAllStatuses() {
  LIBRARY.forEach(function (e) { e.status = committedStatus(e); });
}
function serializeLibraryItem(e) {
  return {
    kind: e.kind, name: e.id, version: e.version || 1,
    lastModified: e.lastModified || null, file: filePathFor(e.id, e.kind),
    group: e.group, desc: e.desc, source: e.source,
    baseSource: e.originalSource || e.source, status: e.status || null
  };
}
function serializeTrashItem(t) {
  var rec = serializeLibraryItem(t);
  rec.deletedAt = t.deletedAt || null;
  rec.restoreBy = t.restoreBy || null;
  return rec;
}
function deserializeLibraryItem(rec) {
  return {
    id: rec.name, kind: rec.kind || "mapp",
    group: rec.group || defaultGroupFor(rec.kind || "mapp"),
    desc: rec.desc || "", source: rec.source,
    originalSource: rec.baseSource || starterBaseSources[rec.name] || rec.source,
    version: (typeof rec.version === "number" && rec.version >= 1) ? Math.floor(rec.version) : 1,
    lastModified: rec.lastModified || new Date().toISOString(),
    status: rec.status || null
  };
}
function persistLibraryStore() {
  if (!storageInitDone) return false; /* never overwrite IndexedDB with starter state pre-init */
  if (libraryStorePaused) {
    /* Never overwrite an unreadable library copy: all library
       writes stay paused until the user chooses in the banner. */
    return false;
  }
  try {
    var payload = {
      format: "library", formatVersion: 1, savedAt: new Date().toISOString(),
      items: LIBRARY.map(serializeLibraryItem),
      trash: LIBRARY_TRASH.map(serializeTrashItem),
      shippedSeen: shippedSeenIds.slice()
    };
    var json = JSON.stringify(payload);
    libraryStoreError = "";
    storeSet(LIBRARY_KEY, json).then(function (ok) {
      if (!ok) {
        libraryStoreError = "The saved library could not be written just now (storage refused the save) — your files are still here in memory and the save will retry on the next change.";
        renderLibraryStoreNote();
      }
    });
    return true;
  } catch (err) {
    /* The in-memory library is untouched — say so plainly in the
       Library view and retry on the next change. */
    libraryStoreError = "The saved library could not be written just now (" + (err && err.message ? err.message : "local storage is unavailable") + ") — your files are still here in memory and the save will retry on the next change.";
    return false;
  }
}
function renderLibraryCorruptBanner() {
  var banner = $wb("libraryCorruptBanner");
  if (!banner) return;
  banner.hidden = !libraryStorePaused;
  if (libraryStorePaused) {
    var txt = $wb("libraryCorruptText");
    if (txt) txt.textContent = "Your saved library could not be read — it is corrupt or in an unsupported format, so it was not loaded. The starter library is shown instead, so you can keep viewing and running files. What is safe: the unreadable copy has not been overwritten — it is still stored in this browser under " + LIBRARY_KEY + (libraryBackupKey ? ", and a backup copy of it was saved under " + libraryBackupKey : ", though the backup copy could not be saved") + ". Library saving is paused: edits, creates, renames, deletes, and restores are not written to the saved library until you choose below. What is not safe: the files inside the unreadable copy cannot be shown on this screen — download the copy if you want to keep it for inspection. To resume saving, discard the unreadable copy and start fresh with the library shown; the backup copy stays in this browser.";
  }
}
function renderLibraryStoreNote() {
  renderLibraryCorruptBanner();
  var el = $wb("libraryStoreNote");
  if (el) {
    el.textContent = libraryStorePaused
      ? "Saved library paused — the saved library could not be read, so nothing is being written to it. The starter library is shown in memory only, and the unreadable copy is preserved in this browser. See the banner above to choose what happens next."
      : librarySavePending
      ? "Saving to the saved library…"
      : "Saved library · " + LIBRARY.length + " files · " + LIBRARY_TRASH.length + " in trash \u00b7 stored locally under" + LIBRARY_KEY + " — edits write through automatically; there is no Save button." + (libraryStoreError ? " " + libraryStoreError : "") + (typeof shippedReimportNoteText === "function" ? shippedReimportNoteText() : "");
  }
  var nEl = $wb("libraryNotice");
  if (nEl) nEl.textContent = libraryNoticeMsg || "";
  if (typeof renderSyncStatus === "function") renderSyncStatus();
}
function setLibraryNotice(msg) { libraryNoticeMsg = msg; renderLibraryStoreNote(); }
/* Structural changes are refused outright while writes are
   paused — mutating the in-memory starters and then being
   unable to save them would only confuse. Editor drafts are
   different: they stay in memory (and in the autosave working
   cache) but are never written to the library store. */
function libraryWritesPaused() {
  if (!libraryStorePaused) return false;
  setLibraryNotice("Library saving is paused because the saved library could not be read. The unreadable copy is preserved — download it from the banner above if you want to keep it, then choose “Discard it and start fresh” to resume saving.");
  return true;
}
function renderFileMeta() {
  var el = $wb("fileVersion");
  if (!el) return;
  var e = currentId ? libraryEntry(currentId) : null;
  if (!e) { el.textContent = ""; return; }
  el.textContent = "Library v" + (e.version || 1) + " · Modified " + (fmtLibraryDateTime(e.lastModified) || "—");
  el.title = "The saved-library version of " + e.id + " — edits write through to the saved library automatically.";
}

/* The write-through save. Commits any draft whose content
   differs from the saved content: that file moves to the next
   version and its lastModified updates. Files whose content did
   not change keep their version — a save is not an edit. */
function doLibrarySave() {
  libraryTimer = null;
  librarySavePending = false;
  if (libraryStorePaused) { renderLibraryStoreNote(); return; }
  var nowIso = new Date().toISOString();
  var bumped = false;
  var accessWarn = null;
  var renameNote = null, renameRefusal = null;
  LIBRARY.forEach(function (e) {
    var eff = null;
    try { eff = currentContent(e.id); } catch (err) { eff = null; }
    if (typeof eff === "string" && eff !== e.source) {
      /* Decision 8: autostyle on save, when the user has enabled
         it — the committed content is restyled here, at the save,
         never while typing. The open editor and any draft
         override are updated to the styled text so what is shown
         is what was saved. */
      if (typeof autostyleForSave === "function") {
        var styledEff = autostyleForSave(eff);
        if (typeof styledEff === "string" && styledEff !== eff) {
          eff = styledEff;
          if (e.id === currentId && !viewingTranspiled && editorEl) editorEl.value = eff;
          if (sessionOverrides[e.id] !== undefined) sessionOverrides[e.id] = eff;
        }
      }
      /* Decision 9: the file name follows its content. If the
         edited header now names a different full name than the
         stored id — the mapp/pipp/cls name changed, or the ns
         line changed (or was added/removed, moving the file
         into or out of the default namespace) — the file is
         renamed to match, tabs and drafts moving with it. If
         the new full name is already taken, the rename is
         refused and NOTHING is committed for this file: no
         overwrite, no duplicate, and the draft stays in the
         editor for the user to fix. */
      var plan9 = (typeof planHeaderRename === "function")
        ? planHeaderRename(e.id, e.kind, eff, LIBRARY.filter(function (x) { return x !== e; }).map(function (x) { return x.id; }))
        : {};
      if (plan9.conflict) {
        renameRefusal = { from: e.id, to: plan9.conflict };
        return;
      }
      if (plan9.newId) {
        var oldId9 = e.id, newId9 = plan9.newId;
        openTabs = openTabs.map(function (t) { return t === oldId9 ? newId9 : t; });
        if (sessionOverrides[oldId9] !== undefined) { sessionOverrides[newId9] = sessionOverrides[oldId9]; delete sessionOverrides[oldId9]; }
        if (typeof tabCursors !== "undefined" && tabCursors[oldId9]) { tabCursors[newId9] = tabCursors[oldId9]; delete tabCursors[oldId9]; }
        if (currentId === oldId9) currentId = newId9;
        e.id = newId9;
        renameNote = { from: oldId9, to: newId9 };
      }
      /* Decision 5 breaking-change rule: closing a class
         (pub → pri / pro / itl) breaks every extension that
         relied on the open rule, so the save below bumps the
         version (as any content change does) AND warns in the
         Library. Opening a class (pri → pub) is safe: no warning. */
      if (e.kind === "cls") {
        var oldAcc = null, newAcc = null;
        try { oldAcc = parseFile(e.source).access || "pub"; } catch (accErr1) { oldAcc = null; }
        try { newAcc = parseFile(eff).access || "pub"; } catch (accErr2) { newAcc = null; }
        if (oldAcc === "pub" && newAcc && newAcc !== "pub")
          accessWarn = { id: e.id, from: oldAcc, to: newAcc };
      }
      e.source = eff;
      e.version = (typeof e.version === "number" && e.version >= 1 ? e.version : 1) + 1;
      e.lastModified = nowIso;
      if (accessWarn && accessWarn.id === e.id) accessWarn.version = e.version;
      if (sessionOverrides[e.id] !== undefined && sessionOverrides[e.id] === eff) delete sessionOverrides[e.id];
      bumped = true;
    }
  });
  refreshAllStatuses();
  persistLibraryStore();
  renderLibraryStoreNote();
  renderFileMeta();
  renderLibrary();
  if (accessWarn && typeof setLibraryNotice === "function")
    setLibraryNotice("Warning — breaking change: " + accessWarn.id + " changed from pub to " + accessWarn.to + " (now v" + accessWarn.version + "). Mapps that extend " + accessWarn.id + " without a 'use mapp' line in the class file will now fail in both spellings — add the declaration to the class file, or change it back to pub.");
  if (renameNote && typeof renderTabs === "function") renderTabs();
  if (renameRefusal && typeof setLibraryNotice === "function")
    setLibraryNotice("Rename refused: " + renameRefusal.to + " already exists in the library, so " + renameRefusal.from + " was not renamed and that header edit was not saved — nothing was overwritten and no duplicate was made. Change the name or the ns line to a name that is free, or rename or delete " + renameRefusal.to + " first. Your draft is still in the editor.");
  else if (renameNote && typeof setLibraryNotice === "function")
    setLibraryNotice(renameNote.from + " renamed to " + renameNote.to + " — the file name follows its header, so the edit renamed the file automatically. Calls to the old name in other files are not rewritten.");
  if ($wb("manifest")) renderManifest();
  if (bumped && typeof scheduleAutosave === "function") scheduleAutosave();
}
function scheduleLibrarySave() {
  if (libraryStorePaused) { librarySavePending = false; renderLibraryStoreNote(); return; }
  librarySavePending = true;
  renderLibraryStoreNote();
  if (libraryTimer) clearTimeout(libraryTimer);
  libraryTimer = setTimeout(doLibrarySave, LIBRARY_DEBOUNCE_MS);
}
function flushLibrarySave() {
  if (libraryTimer) { clearTimeout(libraryTimer); libraryTimer = null; }
  doLibrarySave();
}
/* Structural changes (create / rename / delete / restore) write
   through synchronously, library store and autosave together,
   so a reload right after can never catch them half-saved. */
function commitLibraryChange() {
  flushLibrarySave();
  if (typeof doAutosave === "function" && autosaveState !== "paused") doAutosave();
}

/* Which library files did a run use, at which versions? The
   file that was run, every step and result target, the parm
   behind the run when it is a library parm, and — by scanning
   the saved sources — every library file those files call, so
   a mapp that calls mapps is explained in full. */
function collectRunVersions(outcome, err) {
  if (libraryTimer) flushLibrarySave();
  var ids = {}, order = [];
  function add(id) { if (id && !ids[id]) { ids[id] = true; order.push(id); } }
  if (currentFile) add(currentFile.kind === "parm" ? currentId : currentFile.id);
  if (outcome) {
    if (outcome.parmName) add(outcome.parmName);
    (outcome.results || []).forEach(function (r) { add(r.target); });
    (outcome.trace || []).forEach(function (t) { add(t.target); });
  }
  if (err && err.trace) err.trace.forEach(function (t) { add(t.target); });
  var queue = order.slice();
  while (queue.length) {
    var cur = queue.shift();
    var e0 = libraryEntry(cur);
    if (!e0) continue;
    var src = e0.source || "";
    var ownNsV = null;
    try { var pfV = parseFile(src); ownNsV = pfV.kind === "parm" ? null : pfV.ns; } catch (errV) { /* status reported elsewhere */ }
    var regV = (typeof depRegistry === "function") ? depRegistry(false) : {};
    scanDottedCalls(src).forEach(function (call) {
      var depId = resolveCallParts(regV, call.parts, ownNsV).id;
      if (depId && !ids[depId] && libraryEntry(depId)) { add(depId); queue.push(depId); }
    });
    scanNewClassIds(src).forEach(function (cid) {
      if (!ids[cid] && libraryEntry(cid)) { add(cid); queue.push(cid); }
    });
  }
  var out = [];
  order.forEach(function (id) {
    var e = libraryEntry(id);
    if (e) out.push({ kind: e.kind, name: e.id, version: e.version || 1 });
  });
  return out;
}

/* ---------------- rename ---------------- */
/* Decision 9 + nested namespaces: rewriteHeader makes a
   source's header name newId, where newId is the FULL name
   (ns.name, a.b.name, ns.Class, a.b.Class, ns.Class.mapp, or
   a.b.Class.mapp). Whether a three-or-more-part name is a plain
   nested mapp (a.b.foo) or a method (a.Card.label) is decided
   by the file being renamed: a method file stays a method
   (second-last part is its class), a plain file stays plain
   (all but the last part is its namespace) — converting one
   into the other is an ns-line edit, which auto-rename then
   follows. The ns line follows the same rule as the parser: a
   file in the default namespace may omit it, nested segments
   join with dt, and a method states its class as the last
   space-separated word. So renaming within "user" keeps a
   no-ns source line-free, renaming a no-ns file to another
   namespace inserts the ns line, and renaming into "user"
   from an explicit ns line keeps the explicit line (it names
   the same namespace — only the name changes). A cls line
   keeps its access modifier. */
function rewriteHeader(source, kind, newId) {
  var lines = String(source).split("\n");
  if (kind === "parm") {
    for (var i = 0; i < lines.length; i++) {
      if (/^\s*parm\s+/i.test(lines[i])) { lines[i] = "parm " + newId; break; }
    }
    return lines.join("\n");
  }
  var parts = newId.split(".");
  var wasMethod = false;
  try { wasMethod = !!parseFile(source).className; } catch (err) { wasMethod = parts.length >= 3 && kind !== "cls"; }
  var isMethod = kind !== "cls" && wasMethod && parts.length >= 3;
  var nsParts = isMethod ? parts.slice(0, -2) : parts.slice(0, -1);
  var clsPart = isMethod ? parts[parts.length - 2] : null;
  var namePart = parts[parts.length - 1];
  var hasNs = lines.some(function (l) { return /^\s*ns\s+/i.test(l); });
  var wantNsLine = hasNs || nsParts.join(".") !== DEFAULT_NS || isMethod;
  var nsLineText = "ns " + nsParts.join(" dt ") + (isMethod ? " " + clsPart : "");
  var nsDone = false, nameDone = false;
  var nameRe = new RegExp("^\\s*" + kind + "\\s+", "i");
  /* Decision 5: a cls header may carry a modifier (pri cls Card) —
     renaming the class keeps the modifier on the cls line. */
  var clsRe = /^\s*((?:pub|pri|pro|itl)\s+)?cls\s+/i;
  for (var j = 0; j < lines.length && !(nsDone && nameDone); j++) {
    if (!nsDone && /^\s*ns\s+/i.test(lines[j])) {
      if (wantNsLine) lines[j] = nsLineText;
      nsDone = true; continue;
    }
    if (!nameDone && kind === "cls" && clsRe.test(lines[j])) { var cm = lines[j].match(clsRe); lines[j] = (cm[1] || "") + "cls " + namePart; nameDone = true; continue; }
    if (!nameDone && nameRe.test(lines[j])) { lines[j] = kind + " " + namePart; nameDone = true; }
  }
  if (!nsDone && wantNsLine) lines.unshift(nsLineText);
  if (!nameDone) {
    var insertAt = (!nsDone && wantNsLine) ? 1 : (hasNs || wantNsLine ? 1 : 0);
    if (kind === "cls") lines.splice(insertAt, 0, "cls " + namePart);
    else lines.splice(insertAt, 0, kind + " " + namePart);
  }
  /* Decision 20: declared constructor signatures carry the class
     name (new myClass(int a)) — renaming the class renames it
     there too, or the signature would name a class that no
     longer exists. The new keyword's own spelling is kept. */
  if (kind === "cls") {
    for (var k2 = 0; k2 < lines.length; k2++)
      lines[k2] = lines[k2].replace(/^(\s*new\s+)[A-Za-z][A-Za-z0-9_]*(\s*(?:\(|q\b))/i, "$1" + namePart + "$2");
  }
  return lines.join("\n");
}
/* Decision 9: the auto-rename decision, as one testable rule.
   When a file's edited header parses to a different full name
   than the id it is stored under, the file is renamed to match
   — unless that full name is already taken by another library
   file, in which case the rename is refused and the conflict
   is named (never an overwrite, never a duplicate). Returns
   { newId } when the stored id should change, { conflict }
   naming the taken full name when it must not, or {} when the
   header still names the stored id (or does not parse — a
   parse error is reported by the usual status, not here).
   existingIds is the list of other files' ids. */
function planHeaderRename(oldId, kind, newSource, existingIds) {
  var parsed = null;
  try { parsed = parseFile(newSource); } catch (err) { return {}; }
  var newId = kind === "parm" ? parsed.name : parsed.id;
  if (!newId || newId === oldId) return {};
  if ((existingIds || []).indexOf(newId) >= 0) return { conflict: newId };
  return { newId: newId };
}
function openRenameForm(id) {
  var e = libraryEntry(id);
  if (!e) return;
  renamingId = id;
  var f = $wb("renameForm");
  if (!f) return;
  $wb("renameName").value = id;
  $wb("renameMsg").textContent = "Renaming " + id + " (currently v" + (e.version || 1) + "). The file's header lines are updated to match the new name, which counts as an edit and moves it to the next version. Calls to the old name in other files are not rewritten." + (e.kind === "parm" ? "" : " A bare name with no dot means the default '" + DEFAULT_NS + "' namespace — its full name becomes " + DEFAULT_NS + ".<name>. A dotted name may nest (a.b.<name>); a method file keeps its class as the second-last part.");
  f.hidden = false;
  $wb("renameName").focus();
  if ($wb("renameName").select) $wb("renameName").select();
}
function closeRenameForm() {
  renamingId = null;
  var f = $wb("renameForm");
  if (f) f.hidden = true;
}
function applyRename() {
  if (libraryWritesPaused()) { closeRenameForm(); return; }
  var e = renamingId ? libraryEntry(renamingId) : null;
  if (!e) { closeRenameForm(); return; }
  var name = normalizeDottedName($wb("renameName").value);
  var msg = $wb("renameMsg");
  if (e.kind === "parm") {
    if (!csNamePartOk(name)) { msg.textContent = "A parm name is one plain word, like deck_check — parms have no namespace. For a nested name like Games.PotatoDance.Setup, set Kind to mapp (or pipp) above. Each part starts with a letter and uses only letters, digits, and underscores. Mixed case is allowed."; return; }
  } else if (e.kind === "cls") {
    /* Decision 8: a class rename follows the same mixed-case
       rule as class creation — the class segment may be
       uppercase-first (cards.Card), as may the namespace.
       Decision 9: a bare class name means the default
       namespace — Card renames to user.Card. */
    var cparts2 = name.split(".");
    if (cparts2.length === 1 && csNamePartOk(cparts2[0])) name = DEFAULT_NS + "." + cparts2[0];
    else if (cparts2.length < 2 || !cparts2.every(function (pp) { return csNamePartOk(pp); })) {
      msg.textContent = "Class files are named ns.ClassName, like cards.Card — a.b.Card for a nested namespace, or just ClassName for the default 'user' namespace. Each part starts with a letter and uses only letters, digits, and underscores. Mixed case is allowed, and names are case-sensitive."; return;
    }
  } else {
    /* Decision 9: a bare name means the default namespace —
       count_words renames to user.count_words. A method file
       may also be renamed with its full ns.Class.mapp name. */
    var parts = name.split(".");
    if (parts.length === 1 && csNamePartOk(parts[0])) name = DEFAULT_NS + "." + parts[0];
    else if (parts.length < 2 || !parts.every(function (p) { return csNamePartOk(p); })) {
      msg.textContent = "Mapp and pipp files are named ns.name, like demo.my_mapp — a.b.my_mapp for a nested namespace, or just a name, like my_mapp, for the default 'user' namespace (its full name is user.my_mapp). Each part starts with a letter and uses only letters, digits, and underscores. Mixed case is allowed (Test.HelloWorld is fine), and names are case-sensitive."; return;
    }
  }
  if (name === e.id) { closeRenameForm(); return; }
  if (libraryEntry(name)) { msg.textContent = name + " is already in the library."; return; }
  flushLibrarySave();
  e = libraryEntry(renamingId);
  if (!e) { closeRenameForm(); return; }
  var oldId = e.id;
  var newSource = rewriteHeader(e.source, e.kind, name);
  openTabs = openTabs.map(function (t) { return t === oldId ? name : t; });
  if (sessionOverrides[oldId] !== undefined) { sessionOverrides[name] = sessionOverrides[oldId]; delete sessionOverrides[oldId]; }
  if (typeof tabCursors !== "undefined" && tabCursors[oldId]) { tabCursors[name] = tabCursors[oldId]; delete tabCursors[oldId]; }
  var wasCurrent = (currentId === oldId);
  e.id = name;
  if (newSource !== e.source) { e.source = newSource; e.version = (e.version || 1) + 1; }
  if (e.originalSource) e.originalSource = rewriteHeader(e.originalSource, e.kind, name);
  e.lastModified = new Date().toISOString();
  if (wasCurrent) currentId = name;
  refreshAllStatuses();
  setLibraryNotice(oldId + " renamed to " + name + " — now v" + e.version + ".");
  closeRenameForm();
  if (wasCurrent) {
    editorEl.value = sessionOverrides[name] !== undefined ? sessionOverrides[name] : e.source;
    onEditorChange(true);
  }
  commitLibraryChange();
  renderLibrary();
  if (typeof renderTabs === "function") renderTabs();
}

/* ---------------- soft delete & trash ---------------- */
function trashKey(t) { return t.id + "|" + (t.deletedAt || ""); }
function deleteLibraryItem(id) {
  if (libraryWritesPaused()) return;
  flushLibrarySave();
  var idx = -1;
  LIBRARY.forEach(function (x, i) { if (x.id === id) idx = i; });
  if (idx < 0) return;
  var e = LIBRARY[idx];
  var now = new Date();
  var trashed = {
    id: e.id, kind: e.kind, group: e.group, desc: e.desc, source: e.source,
    originalSource: e.originalSource || e.source,
    version: e.version || 1, lastModified: e.lastModified || now.toISOString(),
    status: e.status || null,
    deletedAt: now.toISOString(),
    restoreBy: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString()
  };
  LIBRARY.splice(idx, 1);
  LIBRARY_TRASH.unshift(trashed);
  delete sessionOverrides[id];
  openTabs = openTabs.filter(function (t) { return t !== id; });
  var wasCurrent = (currentId === id);
  refreshAllStatuses();
  setLibraryNotice(id + " moved to the Library Trash — restorable until " + fmtLibraryDate(trashed.restoreBy) + ".");
  if (wasCurrent) {
    if (LIBRARY.length) openEntry(LIBRARY[0].id);
    else { currentId = null; editorEl.value = ""; onEditorChange(true); }
  }
  commitLibraryChange();
  renderTrash();
  if (typeof renderTabs === "function") renderTabs();
}
function restoredCopyId(t) {
  function candidate(n) {
    if (t.kind === "parm") return t.id + "_restored" + (n > 1 ? String(n) : "");
    /* The suffix goes on the LAST name part, so a method file
       (ns.Class.mapp) keeps its class: ns.Class.mapp_restored. */
    var parts = t.id.split(".");
    return parts.slice(0, -1).join(".") + "." + parts[parts.length - 1] + "_restored" + (n > 1 ? String(n) : "");
  }
  var n = 1, id = candidate(1);
  while (libraryEntry(id)) { n++; id = candidate(n); }
  return id;
}
function restoreTrashItem(key) {
  if (libraryWritesPaused()) return;
  var idx = -1;
  LIBRARY_TRASH.forEach(function (t, i) { if (trashKey(t) === key) idx = i; });
  if (idx < 0) return;
  var t = LIBRARY_TRASH[idx];
  LIBRARY_TRASH.splice(idx, 1);
  permDeleteArmedKey = null;
  var restored = {
    id: t.id, kind: t.kind, group: t.group || defaultGroupFor(t.kind), desc: t.desc || "",
    source: t.source, originalSource: t.originalSource || t.source,
    version: t.version || 1, lastModified: t.lastModified || new Date().toISOString(), status: null
  };
  var notice;
  if (libraryEntry(restored.id)) {
    var newId = restoredCopyId(restored);
    restored.source = rewriteHeader(restored.source, restored.kind, newId);
    restored.originalSource = rewriteHeader(restored.originalSource, restored.kind, newId);
    restored.desc = (restored.desc ? restored.desc + " " : "") + "Restored copy — " + t.id + " already exists in the library.";
    restored.id = newId;
    notice = t.id + " is already in the library, so the trashed file was restored as " + newId + " — nothing was overwritten.";
  } else {
    notice = t.id + " restored to the library at v" + restored.version + ", contents intact.";
  }
  LIBRARY.push(restored);
  refreshAllStatuses();
  setLibraryNotice(notice);
  commitLibraryChange();
  renderTrash();
  renderLibrary();
}
function permanentDeleteTrashItem(key) {
  if (libraryWritesPaused()) return;
  var idx = -1;
  LIBRARY_TRASH.forEach(function (t, i) { if (trashKey(t) === key) idx = i; });
  if (idx < 0) return;
  var gone = LIBRARY_TRASH[idx];
  LIBRARY_TRASH.splice(idx, 1);
  permDeleteArmedKey = null;
  setLibraryNotice(gone.id + " permanently deleted from the trash.");
  persistLibraryStore();
  renderLibraryStoreNote();
  renderTrash();
  if ($wb("manifest")) renderManifest();
  if (typeof scheduleAutosave === "function") scheduleAutosave();
}
function renderTrash() {
  var wrap = $wb("libraryTrash");
  if (!wrap) return;
  var count = $wb("trashCount");
  if (count) count.textContent = LIBRARY_TRASH.length ? String(LIBRARY_TRASH.length) + (LIBRARY_TRASH.length === 1 ? " file" : " files") : "";
  wrap.innerHTML = "";
  if (!LIBRARY_TRASH.length) {
    var p = document.createElement("p");
    p.className = "empty-note";
    p.style.margin = "0";
    p.textContent = "Trash is empty.";
    wrap.appendChild(p);
    return;
  }
  LIBRARY_TRASH.forEach(function (t) {
    var key = trashKey(t);
    var item = document.createElement("div");
    item.className = "art-item";
    var nm = document.createElement("div"); nm.className = "nm";
    var nameSpan = document.createElement("span");
    /* Same short-name + namespace badge display as the Library,
       every namespace. */
    var parsedT = null;
    try { parsedT = parseFile(t.source); } catch (errT) { /* trashed as-is */ }
    var dispT = (typeof displayNameFor === "function") ? displayNameFor(t.id, parsedT) : { full: t.id, short: t.id, ns: null, isDefault: false };
    var hasNsT = !!(parsedT && dispT.ns && t.kind !== "parm");
    nameSpan.textContent = hasNsT ? dispT.short : t.id;
    if (hasNsT) nameSpan.title = "Full name: " + dispT.full + " (namespace " + dispT.ns + (dispT.isDefault ? ", default" : "") + ")";
    nm.setAttribute("aria-label", t.id);
    var chip = document.createElement("span"); chip.className = "chip " + t.kind; chip.textContent = t.kind;
    chip.style.marginLeft = "7px";
    nm.appendChild(nameSpan);
    if (hasNsT) {
      var nsB2 = document.createElement("span"); nsB2.className = "chip ns-user"; nsB2.textContent = dispT.ns; nsB2.style.marginLeft = "7px";
      nm.appendChild(nsB2);
    }
    nm.appendChild(chip);
    var meta = document.createElement("div"); meta.className = "meta";
    meta.textContent = "v" + (t.version || 1) + " · Deleted " + (fmtLibraryDateTime(t.deletedAt) || "—") + " · Restorable until " + (fmtLibraryDateTime(t.restoreBy) || "—");
    item.appendChild(nm); item.appendChild(meta);
    var actions = document.createElement("div"); actions.className = "lib-actions";
    if (permDeleteArmedKey === key) {
      var warn = document.createElement("span");
      warn.style.cssText = "font-size:12.5px;color:var(--err-ink);font-weight:600";
      warn.textContent = "Permanently delete " + t.id + "? This cannot be undone.";
      var yesBtn = document.createElement("button");
      yesBtn.type = "button"; yesBtn.className = "btn small danger"; yesBtn.textContent = "Yes, delete permanently";
      yesBtn.addEventListener("click", function () { permanentDeleteTrashItem(key); });
      var noBtn = document.createElement("button");
      noBtn.type = "button"; noBtn.className = "btn small"; noBtn.textContent = "Cancel";
      noBtn.addEventListener("click", function () { permDeleteArmedKey = null; renderTrash(); });
      actions.appendChild(warn); actions.appendChild(yesBtn); actions.appendChild(noBtn);
    } else {
      var restoreBtn = document.createElement("button");
      restoreBtn.type = "button"; restoreBtn.className = "btn small"; restoreBtn.textContent = "Restore";
      restoreBtn.addEventListener("click", function () { restoreTrashItem(key); });
      var permBtn = document.createElement("button");
      permBtn.type = "button"; permBtn.className = "btn small danger"; permBtn.textContent = "Delete permanently";
      permBtn.addEventListener("click", function () { permDeleteArmedKey = key; renderTrash(); });
      actions.appendChild(restoreBtn); actions.appendChild(permBtn);
    }
    item.appendChild(actions);
    wrap.appendChild(item);
  });
}

/* ---------------- loading & seeding ---------------- */
function seedItemsFromAutosave() {
  /* One-time migration: a workspace cached by the autosave
     before the saved library existed carries the user's files.
     Seed the library from it (all at version 1) rather than
     losing those edits behind the starter defaults. */
  try {
    var raw = localStorage.getItem("app.workspace.autosave.v1");
    if (!raw) return null;
    var m = JSON.parse(raw);
    if (!m || !Array.isArray(m.files)) return null;
    var map = {};
    m.files.forEach(function (f) {
      if (!f || typeof f.content !== "string") return;
      var id = f.name || null;
      if (!id && f.file) id = String(f.file).replace(/\.(mapp|pipp|parm)$/, "").replace(/\//g, ".");
      if (id) map[id] = f;
    });
    return Object.keys(map).length ? map : null;
  } catch (err) { return null; }
}
/* Seed the in-memory library from the starters, migrated with
   any autosave-cached files, every file at version 1. Memory
   only — persisting is the caller's decision, so an unreadable
   store can show the starters without overwriting anything. */
/* Automatic shipped-seed merge (Dec 12, 2026 bug fix): a saved
   library from an older build gains NEW shipped files it has
   never had, without the manual re-import card. A seed id is
   added only when it is absent from the library, absent from
   the Trash, and not in shippedSeen (ids this library has ever
   had) — so user-modified copies are never overwritten (they
   are present), trashed or permanently deleted shipped files
   stay deleted (trash record / shippedSeen), and user-only
   files are never touched. Different-version shipped files
   remain the manual re-import card's choice. Libraries saved
   before shippedSeen existed have no record: missing, untrashed
   seeds are treated as never-had and added once, then recorded. */
function mergeNewShippedSeeds(seenIds) {
  var seen = {};
  (Array.isArray(seenIds) ? seenIds : []).forEach(function (id) { if (typeof id === "string") seen[id] = true; });
  var added = [];
  var nowIso = new Date().toISOString();
  shippedLibrarySeed.forEach(function (s) {
    if (!libraryEntry(s.id) && !seen[s.id] &&
        !LIBRARY_TRASH.some(function (x) { return x.id === s.id; })) {
      LIBRARY.push({ id: s.id, kind: s.kind || "mapp",
        group: s.group || defaultGroupFor(s.kind || "mapp"), desc: s.desc || "",
        source: s.source, originalSource: s.source, version: 1,
        lastModified: nowIso, status: null });
      added.push(s.id);
    }
    seen[s.id] = true;
  });
  shippedSeenIds = Object.keys(seen);
  shippedAutoAdded = added;
  return added;
}
function seedLibraryInMemory() {
  var nowIso = new Date().toISOString();
  var migrated = seedItemsFromAutosave();
  LIBRARY.forEach(function (e) {
    e.version = 1;
    e.lastModified = nowIso;
    e.originalSource = starterBaseSources[e.id] || e.source;
    if (migrated && migrated[e.id]) e.source = migrated[e.id].content;
    e.status = null;
  });
  if (migrated) {
    Object.keys(migrated).forEach(function (id) {
      if (libraryEntry(id)) return;
      var f = migrated[id];
      LIBRARY.push({
        id: id, kind: f.kind || "mapp", group: f.group || "Mine",
        desc: f.desc || "Migrated from the local autosave cache.",
        source: f.content, originalSource: f.content,
        version: 1, lastModified: nowIso, status: null
      });
    });
  }
  LIBRARY_TRASH = [];
  shippedSeenIds = shippedLibrarySeed.map(function (s) { return s.id; });
  shippedAutoAdded = [];
  refreshAllStatuses();
}
function loadLibraryStore() {
  var raw = null;
  raw = storeGet(LIBRARY_KEY);
  if (raw) {
    var data = null;
    try { data = JSON.parse(raw); } catch (err) { data = null; }
    if (data && data.format === "library" && data.formatVersion === 1 && Array.isArray(data.items)) {
      LIBRARY = data.items.filter(function (r) { return r && typeof r.name === "string" && typeof r.source === "string"; }).map(deserializeLibraryItem);
      LIBRARY_TRASH = (Array.isArray(data.trash) ? data.trash : []).filter(function (r) { return r && typeof r.name === "string" && typeof r.source === "string"; }).map(function (r) {
        var t = deserializeLibraryItem(r);
        t.deletedAt = r.deletedAt || new Date().toISOString();
        t.restoreBy = r.restoreBy || new Date(new Date(t.deletedAt).getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
        return t;
      });
      var autoAdded = mergeNewShippedSeeds(data.shippedSeen);
      refreshAllStatuses();
      if (autoAdded.length || !Array.isArray(data.shippedSeen)) persistLibraryStore();
      if (autoAdded.length) libraryNoticeMsg = "New shipped file" + (autoAdded.length === 1 ? "" : "s") + " added automatically: " + autoAdded.join(", ") + " — added at v1, nothing ran, and none of your files were changed. Changed versions of files you already have are still your choice in Library \u2192 I/O \u2192 Shipped library \u2014 re-import.";
      if (currentId && !libraryEntry(currentId) && LIBRARY.length) openEntry(LIBRARY[0].id);
      else if (currentId && libraryEntry(currentId)) { editorEl.value = sessionOverrides[currentId] !== undefined ? sessionOverrides[currentId] : libraryEntry(currentId).source; onEditorChange(true); }
      renderLibraryStoreNote();
      return;
    }
    /* Unreadable store: preserve it — never overwrite it.
       Mirrors the corrupt-autosave path: copy the exact raw
       value to a timestamped backup key first, leave the bad
       copy under LIBRARY_KEY in place, show the starter
       library in memory only, and pause all library writes
       until the user chooses in the banner. */
    libraryUnreadableRaw = raw;
    libraryBackupKey = LIBRARY_KEY + ".backup-" + new Date().toISOString().replace(/[:.]/g, "-");
    try { localStorage.setItem(libraryBackupKey, raw); }
    catch (err) { libraryBackupKey = ""; }
    libraryStorePaused = true;
    libraryStoreError = "The saved library could not be read, so library saving is paused and the starter library is shown instead. The unreadable copy has not been overwritten.";
    seedLibraryInMemory();
    if (currentId && libraryEntry(currentId)) { editorEl.value = sessionOverrides[currentId] !== undefined ? sessionOverrides[currentId] : libraryEntry(currentId).source; onEditorChange(true); }
    renderLibraryStoreNote();
    return;
  }
  /* First load: seed from the starter library, migrated with
     any autosave-cached files, every file at version 1. */
  seedLibraryInMemory();
  persistLibraryStore();
  if (currentId && libraryEntry(currentId)) { editorEl.value = sessionOverrides[currentId] !== undefined ? sessionOverrides[currentId] : libraryEntry(currentId).source; onEditorChange(true); }
  renderLibraryStoreNote();
}
/* The user's explicit choice in the corrupt-library banner:
   only now may the unreadable copy be replaced — by the
   library currently shown — and saving resume. The backup
   copy under libraryBackupKey is deliberately left in place. */
function discardUnreadableLibrary() {
  if (!libraryStorePaused) return;
  libraryStorePaused = false;
  libraryUnreadableRaw = "";
  libraryStoreError = "";
  storeRemove(LIBRARY_KEY); /* the persist below rewrites it either way */
  setLibraryNotice("The unreadable library copy was discarded" + (libraryBackupKey ? " — its backup stays saved in this browser under " + libraryBackupKey : "") + ". The library shown is now your saved library, and saving has resumed.");
  persistLibraryStore();
  renderLibraryStoreNote();
  renderTrash();
  renderLibrary();
  if ($wb("manifest")) renderManifest();
}

/* ---------------- library wiring ---------------- */
var libCorruptDownloadBtn = $wb("libraryCorruptDownloadBtn");
if (libCorruptDownloadBtn) libCorruptDownloadBtn.addEventListener("click", function () { if (libraryUnreadableRaw) downloadFile("library-unreadable-copy.txt", libraryUnreadableRaw); });
var libCorruptFreshBtn = $wb("libraryCorruptFreshBtn");
if (libCorruptFreshBtn) libCorruptFreshBtn.addEventListener("click", discardUnreadableLibrary);
editorEl.addEventListener("input", function () { scheduleLibrarySave(); });
editorEl.addEventListener("click", function () { if (typeof renderFileMeta === "function") renderFileMeta(); });
var resetBtnForLibrary = $wb("resetBtn");
if (resetBtnForLibrary) resetBtnForLibrary.addEventListener("click", function () { setTimeout(scheduleLibrarySave, 0); });
var renameSaveBtn = $wb("renameSaveBtn");
if (renameSaveBtn) renameSaveBtn.addEventListener("click", applyRename);
var renameCancelBtn = $wb("renameCancelBtn");
if (renameCancelBtn) renameCancelBtn.addEventListener("click", closeRenameForm);
var renameNameInput = $wb("renameName");
if (renameNameInput) renameNameInput.addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); applyRename(); } });
/* Safety net, mirroring the autosave one: edits that reach the
   editor without an input event (Reset, Insert, programmatic
   tab changes) still write through within a second or so. */
setInterval(function () {
  if (libraryTimer) return;
  for (var i = 0; i < LIBRARY.length; i++) {
    var eff = null;
    try { eff = currentContent(LIBRARY[i].id); } catch (err) { eff = null; }
    if (typeof eff === "string" && eff !== LIBRARY[i].source) { scheduleLibrarySave(); return; }
  }
}, 1200);
/* A reload must never lose a completed edit: flush any pending
   debounced saves synchronously on the way out. */
window.addEventListener("beforeunload", function () {
  try { if (libraryTimer) { clearTimeout(libraryTimer); libraryTimer = null; doLibrarySave(); } } catch (err) { /* page is going away either way */ }
  try { if (typeof autosaveTimer !== "undefined" && autosaveTimer) { clearTimeout(autosaveTimer); autosaveTimer = null; doAutosave(); } } catch (err) { /* page is going away either way */ }
});

/* ============================================================
   AUTOSAVE — Phase 1, piece 1: local working cache only.
   The active workspace (editor contents for open files, open
   tabs + active tab + cursor, bench artifacts, run records) is
   autosaved, debounced ~500ms after the last change, to
   localStorage under a generic, rename-proof key. The stored
   shape follows manifest schema v1: format "workspace-manifest",
   formatVersion 1, productName display-only, unknown fields
   preserved on read/re-write. The cache is Layer 1 only, never
   the sole copy: on any save failure the in-memory work stays
   untouched, the failure is stated plainly, and a recovery copy
   (the same manifest-v1 JSON) can be downloaded at any time.
   ============================================================ */
var AUTOSAVE_KEY = "app.workspace.autosave.v1";
var AUTOSAVE_DEBOUNCE_MS = 500;
var autosaveTimer = null;
var autosaveState = "idle"; /* idle | saving | saved | failed | paused | cleared */
var autosaveLastTime = null;
var autosaveSizeBytes = 0;
var autosaveErrorMessage = "";
var lastSavedContents = {}; /* file id -> source text at last successful save */
var tabCursors = {}; /* file id -> {start, end, scroll} */
var preservedManifest = null; /* last valid loaded manifest, for unknown-field preservation */
var autosaveWorkspaceId = "ws_local_1";
var autosaveWorkspaceCreated = null;
var clearedFingerprint = null; /* set by Clear: suppress re-saving until the state actually changes */

function autosaveExt(kind) { return kind === "mapp" ? "mapp" : kind === "pipp" ? "pipp" : kind === "cls" ? "cls" : "parm"; }
function filePathFor(id, kind) {
  if (kind === "parm") return id + ".parm";
  var parts = String(id).split(".");
  if (parts.length === 2) return parts[0] + "/" + parts[1] + "." + autosaveExt(kind);
  return String(id).replace(/\./g, "/") + "." + autosaveExt(kind);
}
function currentContent(id) {
  if (id === currentId && !viewingTranspiled) return editorEl.value;
  var e = LIBRARY.filter(function (x) { return x.id === id; })[0];
  if (!e) return "";
  return sessionOverrides[id] !== undefined ? sessionOverrides[id] : e.source;
}
function isTabDirty(id) {
  if (!Object.prototype.hasOwnProperty.call(lastSavedContents, id)) return false;
  return currentContent(id) !== lastSavedContents[id];
}
function captureCursor() {
  if (!currentId || viewingTranspiled) return;
  try {
    tabCursors[currentId] = { start: editorEl.selectionStart, end: editorEl.selectionEnd, scroll: editorEl.scrollTop };
  } catch (err) { /* selection unavailable on this platform — cursor restore is best-effort */ }
}
function byteLength(str) {
  if (window.TextEncoder) return new TextEncoder().encode(str).length;
  return String(str).length;
}
function autosaveStatusText() {
  if (autosaveState === "saving") return "Saving…";
  if (autosaveState === "saved" && autosaveLastTime) return "Saved locally · " + autosaveLastTime + " · " + fmtBytes(autosaveSizeBytes) + " in the local cache";
  if (autosaveState === "failed") return "Autosave failed — " + autosaveErrorMessage;
  if (autosaveState === "paused") return "Autosave paused — the previous autosave could not be read. Clear it below or in the banner above to start fresh.";
  if (autosaveState === "cleared") return "Local autosave cleared — the next reload starts from the starter defaults.";
  return "Autosave is on — edits are kept in the local working cache.";
}
/* UI streamline (Dec 2026): one status line, not two. The outer line
   is the card header itself — a button that shows/hides the workspace
   and storage details — so there is no separate toggle button and no
   inside colour-coded line to mirror. The header text is a single
   line: workspace name + autosave state, nothing else. A failed or
   paused save still auto-opens the details so it cannot sit hidden. */
function renderSaveState() {
  var sz = $wb("saveSize");
  var wsLabel = (typeof workspaceName !== "undefined" && workspaceName) ? workspaceName : "Local workspace";
  var shortText = autosaveState === "saving" ? "Saving…"
    : autosaveState === "saved" ? (autosaveLastTime ? wsLabel + " · Saved locally · " + autosaveLastTime : wsLabel + " · Saved locally")
    : autosaveState === "failed" ? "Autosave failed"
    : autosaveState === "paused" ? "Autosave paused"
    : autosaveState === "cleared" ? "Local autosave cleared"
    : wsLabel + " · Autosave on";
  var badge = $wb("wsCacheBadge");
  if (badge) {
    var badgeText = $wb("wsCacheBadgeText") || badge;
    badgeText.textContent = shortText;
    badge.className = "ws-cache-badge" + (autosaveState === "saving" ? " saving" : autosaveState === "saved" ? " saved" : autosaveState === "failed" ? " failed" : "");
  }
  if (sz) sz.textContent = (autosaveSizeBytes ? fmtBytes(autosaveSizeBytes) + " in the local cache" : "") + (storageNoticeMsg ? " " + storageNoticeMsg : "");
  var banner = $wb("saveErrorBanner"), txt = $wb("saveErrorText"), retry = $wb("retrySaveBtn");
  if (banner && txt) {
    if (autosaveState === "failed") {
      txt.textContent = "Autosave failed — your work is still here in memory, but it will not survive a reload. (" + autosaveErrorMessage + ") Download a recovery copy to keep it, or retry the save.";
      banner.hidden = false;
    } else {
      banner.hidden = true;
    }
  }
  if (retry) retry.hidden = autosaveState !== "failed";
  if (autosaveState === "failed" || autosaveState === "paused") {
    var wsBody = $wb("wsCacheBody");
    if (wsBody && wsBody.hidden) {
      wsBody.hidden = false;
      if (badge) badge.setAttribute("aria-expanded", "true");
    }
  }
}
function buildAutosaveManifest() {
  var nowIso = new Date().toISOString();
  var base = preservedManifest ? JSON.parse(JSON.stringify(preservedManifest)) : {};
  var manifest = base; /* unknown top-level fields ride along untouched */
  manifest.format = "workspace-manifest";
  manifest.formatVersion = 1;
  manifest.productName = (typeof BRAND !== "undefined" && BRAND.name) ? BRAND.name : "TLRM";
  var ws = (base.workspace && typeof base.workspace === "object") ? base.workspace : {};
  ws.id = autosaveWorkspaceId;
  ws.name = (typeof workspaceName !== "undefined" && workspaceName) ? workspaceName : (ws.name || "Local workspace");
  if (autosaveWorkspaceCreated) ws.created = autosaveWorkspaceCreated;
  ws.modified = nowIso;
  manifest.workspace = ws;
  var references = LIBRARY.map(function (e) {
    return { kind: e.kind, name: e.id, version: e.version || 1, lastModified: e.lastModified || nowIso, file: filePathFor(e.id, e.kind) };
  });
  var lib = (base.library && typeof base.library === "object") ? base.library : {};
  lib.references = references;
  manifest.library = lib;
  manifest.files = LIBRARY.map(function (e) {
    return {
      path: filePathFor(e.id, e.kind), kind: e.kind, name: e.id, version: e.version || 1,
      lastModified: e.lastModified || nowIso, group: e.group, desc: e.desc, content: currentContent(e.id)
    };
  });
  manifest.artifacts = benchArtifacts.map(function (a, i) {
    var rec = {
      id: "art_" + String(i + 1).padStart(4, "0"),
      name: a.name, producer: a.producer, producerStep: a.producer,
      runId: "run_" + a.runN, runN: a.runN, key: a.key,
      created: (a.time instanceof Date ? a.time : new Date(a.time)).toISOString(),
      state: "temporary", value: a.value
    };
    try { rec.sizeBytes = byteLength(JSON.stringify(a.value)); } catch (err) { rec.sizeBytes = 0; }
    return rec;
  });
  manifest.runs = runRecords.map(function (r) {
    var iso = (r.time instanceof Date ? r.time : new Date(r.time)).toISOString();
    return {
      runId: "run_" + r.n, n: r.n, started: iso, time: iso,
      entry: { kind: "", name: r.file }, file: r.file,
      status: r.status, outcome: r.status === "done" ? "pass" : "fail",
      note: r.note || "", libraryVersions: r.libraryVersions || [], steps: [], failures: [],
      pauses: r.pauses || { asks: [], exceptions: [], dialog: [] }
    };
  });
  manifest.editorSession = {
    openTabs: openTabs.map(function (id) {
      var e = LIBRARY.filter(function (x) { return x.id === id; })[0];
      var cur = tabCursors[id] || null;
      return {
        file: filePathFor(id, e ? e.kind : "mapp"), kind: e ? e.kind : "mapp", name: id,
        active: id === currentId,
        cursor: cur ? { start: cur.start, end: cur.end, line: null, column: null } : null,
        scroll: cur ? cur.scroll : 0,
        /* This manifest IS the saved copy, so its tabs are saved by
           definition; the live dirty dot is tracked separately
           against lastSavedContents. */
        generated: false, readOnly: false, dirty: false
      };
    }),
    activeTab: currentId ? filePathFor(currentId, (LIBRARY.filter(function (x) { return x.id === currentId; })[0] || {}).kind || "mapp") : null,
    activeId: currentId
  };
  /* A generated transpilation tab, when one is open, is part of
     the session too — recorded as generated and read-only so a
     restore brings it back marked exactly that way. */
  manifest.editorSession.generatedTabs = (typeof lastExport !== "undefined" && lastExport && typeof lastExport.code === "string")
    ? [{ name: lastExport.fileId, lang: lastExport.lang, code: lastExport.code, generated: true, readOnly: true, active: !!viewingTranspiled }]
    : [];
  if (manifest.editorSession.generatedTabs.length) {
    var gtEntry = LIBRARY.filter(function (x) { return x.id === lastExport.fileId; })[0];
    manifest.editorSession.openTabs.push({
      file: filePathFor(lastExport.fileId, gtEntry ? gtEntry.kind : "mapp"), kind: gtEntry ? gtEntry.kind : "mapp", name: lastExport.fileId,
      active: !!viewingTranspiled, cursor: null, scroll: 0, generated: true, readOnly: true, dirty: false
    });
  }
  manifest.pippInstances = JSON.parse(JSON.stringify(pippInstances || {}));
  if (!Array.isArray(manifest.snapshots)) manifest.snapshots = [];
  manifest.storage = { layer: "local", sizeBytes: 0 };
  /* Two passes so storage.sizeBytes matches the stored string as closely as it can. */
  var json = JSON.stringify(manifest);
  manifest.storage.sizeBytes = byteLength(json);
  json = JSON.stringify(manifest);
  manifest.storage.sizeBytes = byteLength(json);
  json = JSON.stringify(manifest);
  return { manifest: manifest, json: json, sizeBytes: byteLength(json) };
}
function stateFingerprint() {
  try { return buildAutosaveManifest().json; } catch (err) { return ""; }
}
function doAutosave() {
  autosaveTimer = null;
  if (autosaveState === "paused") { renderSaveState(); return; }
  if (!storageInitDone) { autosaveState = "saving"; renderSaveState(); return; }
  pruneHistory(0);
  var built;
  try {
    built = buildAutosaveManifest();
  } catch (err) {
    autosaveState = "failed";
    autosaveErrorMessage = "the workspace state could not be prepared: " + (err && err.message ? err.message : String(err));
    renderSaveState();
    return;
  }
  autosaveState = "saving";
  renderSaveState();
  var attempt = function (builtNow, level) {
    return storeSet(AUTOSAVE_KEY, builtNow.json).then(function (ok) {
      if (ok) return { ok: true, built: builtNow };
      /* Durable write refused (quota): prune harder and retry
         before alarming the user — history goes before work. */
      if (level < 2) {
        pruneHistory(level + 1);
        var rebuilt;
        try { rebuilt = buildAutosaveManifest(); } catch (err) { return { ok: false, built: builtNow }; }
        return attempt(rebuilt, level + 1);
      }
      return { ok: false, built: builtNow };
    });
  };
  attempt(built, 0).then(function (res) {
    if (!res.ok) {
      autosaveState = "failed";
      autosaveErrorMessage = "the browser refused the save because storage is full, even after pruning old history";
      renderSaveState();
      renderTabs();
      if ($wb("manifest")) renderManifest();
      renderStorageSettings();
      return;
    }
    var builtOk = res.built;
    preservedManifest = builtOk.manifest;
    if (typeof syncActiveWorkspaceRecord === "function") syncActiveWorkspaceRecord(builtOk.manifest);
    autosaveState = "saved";
    autosaveErrorMessage = "";
    autosaveSizeBytes = builtOk.sizeBytes;
    autosaveLastTime = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
    lastSavedContents = {};
    LIBRARY.forEach(function (e) { lastSavedContents[e.id] = currentContent(e.id); });
    clearedFingerprint = null;
    renderSaveState();
    renderTabs();
    if ($wb("manifest")) renderManifest();
    if (typeof refreshWorkspaceCounts === "function") refreshWorkspaceCounts();
    renderStorageSettings();
  });
}
function scheduleAutosave() {
  if (autosaveState === "paused") { renderSaveState(); return; }
  if (clearedFingerprint !== null && stateFingerprint() === clearedFingerprint) {
    autosaveState = "cleared";
    renderSaveState();
    return;
  }
  clearedFingerprint = null;
  autosaveState = "saving";
  renderSaveState();
  renderTabs();
  if (autosaveTimer) clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(doAutosave, AUTOSAVE_DEBOUNCE_MS);
}
function downloadRecoveryCopy() {
  var built;
  try { built = buildAutosaveManifest(); }
  catch (err) {
    autosaveState = "failed";
    autosaveErrorMessage = "a recovery copy could not be prepared: " + (err && err.message ? err.message : String(err));
    renderSaveState();
    return;
  }
  downloadFile("workspace-recovery.json", built.json);
}
function clearLocalAutosave(afterClearNoteEl) {
  storeRemove(AUTOSAVE_KEY);
  /* The active workspace's saved record is a copy of this same
     cache state — clearing must discard it too, or switching
     away and back would resurrect what was just cleared. */
  if (typeof clearActiveWorkspaceRecord === "function") clearActiveWorkspaceRecord();
  if (autosaveTimer) { clearTimeout(autosaveTimer); autosaveTimer = null; }
  preservedManifest = null;
  autosaveSizeBytes = 0;
  autosaveLastTime = null;
  autosaveState = "cleared";
  clearedFingerprint = stateFingerprint();
  /* The cleared state is now the saved baseline: nothing is dirty,
     and nothing is re-saved until the state actually changes. */
  lastSavedContents = {};
  LIBRARY.forEach(function (e) { lastSavedContents[e.id] = currentContent(e.id); });
  renderSaveState();
  renderTabs();
  if ($wb("manifest")) renderManifest();
  if (afterClearNoteEl) afterClearNoteEl.textContent = "Cleared. Reload the page to start from the starter defaults.";
}
function validateAutosaveManifest(m) {
  if (!m || typeof m !== "object" || Array.isArray(m)) return "it is not a workspace manifest object";
  if (m.format !== "workspace-manifest") return "its format is not \"workspace-manifest\"";
  if (m.formatVersion !== 1) return "its formatVersion is not 1";
  if (!m.workspace || typeof m.workspace.id !== "string" || !m.workspace.id || typeof m.workspace.name !== "string" || !m.workspace.name) return "it has no workspace id and name";
  if (!Array.isArray(m.files)) return "it has no files list";
  return null;
}
function applyAutosaveManifest(m) {
  preservedManifest = m;
  if (m.workspace) {
    autosaveWorkspaceId = m.workspace.id;
    autosaveWorkspaceCreated = m.workspace.created || null;
  }
  /* Files: restore contents, and re-add any file created in a
     previous session that is not in the starter library. */
  (m.files || []).forEach(function (f) {
    if (!f || typeof f.content !== "string") return;
    var id = f.name || null;
    if (!id && f.file) id = String(f.file).replace(/\.(mapp|pipp|parm)$/, "").replace(/\//g, ".");
    if (!id) return;
    /* A file sitting in the Library Trash stays deleted — the
       autosave cache must never resurrect it. */
    if (typeof LIBRARY_TRASH !== "undefined" && LIBRARY_TRASH.some(function (x) { return x.id === id; }) && !LIBRARY.some(function (x) { return x.id === id; })) return;
    var entry = LIBRARY.filter(function (x) { return x.id === id; })[0];
    if (!entry) {
      /* A file the saved library does not know (for example one
         cached before the saved library existed): adopt it into
         the library with the version the cache recorded. */
      entry = { id: id, kind: f.kind || "mapp", group: f.group || "Mine", desc: f.desc || "Restored from the local autosave.", source: f.content, originalSource: f.content, version: (typeof f.version === "number" && f.version >= 1) ? f.version : 1, lastModified: f.lastModified || new Date().toISOString(), status: null };
      LIBRARY.push(entry);
      if (typeof refreshAllStatuses === "function") refreshAllStatuses();
      if (typeof persistLibraryStore === "function") persistLibraryStore();
    }
    if (f.content !== entry.source) {
      /* The saved library holds the durable copy; a differing
         cached content is an uncommitted working draft ONLY if
         the cache is at least as new as the library copy. A
         stale cache (older recorded version — e.g. reload inside
         the autosave debounce after the library already committed
         a newer edit) must never overwrite the newer library
         source (Dec 12, 2026 data-loss investigation). */
      var cacheVer = (typeof f.version === "number" && f.version >= 1) ? f.version : null;
      var libVer = (typeof entry.version === "number" && entry.version >= 1) ? entry.version : 1;
      if (cacheVer !== null && cacheVer < libVer) {
        delete sessionOverrides[id];
      } else {
        sessionOverrides[id] = f.content;
        pendingLibraryCommit = true;
      }
    }
    else delete sessionOverrides[id];
  });
  benchArtifacts = (Array.isArray(m.artifacts) ? m.artifacts : []).filter(function (a) { return a && typeof a.name === "string"; }).map(function (a) {
    return {
      key: a.key || ((a.producer || "") + "|" + a.name),
      producer: a.producer || a.producerStep || "",
      name: a.name, value: a.value,
      runN: typeof a.runN === "number" ? a.runN : 0,
      time: a.created ? new Date(a.created) : new Date()
    };
  });
  runRecords = (Array.isArray(m.runs) ? m.runs : []).filter(function (r) { return r && typeof r === "object"; }).map(function (r) {
    return {
      n: typeof r.n === "number" ? r.n : 0,
      time: r.time ? new Date(r.time) : r.started ? new Date(r.started) : new Date(),
      file: r.file || (r.entry && r.entry.name) || "—",
      status: r.status || (r.outcome === "pass" ? "done" : "failed"),
      note: r.note || "",
      pauses: (r.pauses && typeof r.pauses === "object") ? r.pauses : { asks: [], exceptions: [], dialog: [] },
      libraryVersions: Array.isArray(r.libraryVersions) ? r.libraryVersions : []
    };
  });
  runSeq = runRecords.reduce(function (mx, r) { return Math.max(mx, r.n || 0); }, 0);
  pippInstances = (m.pippInstances && typeof m.pippInstances === "object" && !Array.isArray(m.pippInstances))
    ? JSON.parse(JSON.stringify(m.pippInstances)) : {};
  /* Editor session: open tabs, active tab, cursors. */
  tabCursors = {};
  var restoredTabs = [];
  var es = (m.editorSession && typeof m.editorSession === "object") ? m.editorSession : {};
  (Array.isArray(es.openTabs) ? es.openTabs : []).forEach(function (t) {
    if (!t) return;
    var id = t.name || (t.file ? String(t.file).replace(/\.(mapp|pipp|parm)$/, "").replace(/\//g, ".") : null);
    if (!id) return;
    if (!LIBRARY.some(function (x) { return x.id === id; })) return;
    if (restoredTabs.indexOf(id) < 0) restoredTabs.push(id);
    if (t.cursor && typeof t.cursor.start === "number") tabCursors[id] = { start: t.cursor.start, end: typeof t.cursor.end === "number" ? t.cursor.end : t.cursor.start, scroll: t.scroll || 0 };
  });
  var activeId = es.activeId || null;
  if (!activeId && es.activeTab) activeId = String(es.activeTab).replace(/\.(mapp|pipp|parm)$/, "").replace(/\//g, ".");
  if (!activeId) {
    var act = (Array.isArray(es.openTabs) ? es.openTabs : []).filter(function (t) { return t && t.active; })[0];
    if (act) activeId = act.name || null;
  }
  if (restoredTabs.length) openTabs = restoredTabs;
  if (activeId && openTabs.indexOf(activeId) >= 0) {
    openEntry(activeId);
    var cur = tabCursors[activeId];
    if (cur) {
      try {
        editorEl.focus();
        editorEl.setSelectionRange(Math.min(cur.start, editorEl.value.length), Math.min(cur.end, editorEl.value.length));
        editorEl.scrollTop = cur.scroll || 0;
      } catch (err) { /* cursor restore is best-effort */ }
    }
  } else if (openTabs.length) {
    openEntry(openTabs[0]);
  }
  /* Generated transpilation tab: restore it marked read-only,
     and show it if it was the tab in front when saved. */
  lastExport = null;
  var gtRestore = (Array.isArray(es.generatedTabs) && es.generatedTabs.length) ? es.generatedTabs[0] : null;
  if (gtRestore && typeof gtRestore.code === "string" && gtRestore.name && LIBRARY.some(function (x) { return x.id === gtRestore.name; })) {
    lastExport = { fileId: gtRestore.name, lang: gtRestore.lang || "cs", code: gtRestore.code, map: {} };
    if (gtRestore.active && currentId === gtRestore.name && typeof showTranspiledTab === "function") showTranspiledTab();
  }
  try { autosaveSizeBytes = byteLength(storeGet(AUTOSAVE_KEY) || ""); } catch (err) { autosaveSizeBytes = 0; }
  if (m.workspace && m.workspace.modified) {
    var d = new Date(m.workspace.modified);
    if (!isNaN(d.getTime())) autosaveLastTime = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  }
  lastSavedContents = {};
  LIBRARY.forEach(function (e) { lastSavedContents[e.id] = currentContent(e.id); });
  autosaveState = "saved";
  /* A stored workspace manifest may still carry pre-fix probe
     runs/artifacts; purge on every apply (load + switch). */
  if (typeof purgeTestProbeState === "function") purgeTestProbeState();
}
function loadAutosave() {
  var raw = storeGet(AUTOSAVE_KEY);
  if (!raw) {
    /* No autosave yet: starter defaults are already in memory.
       Baseline them as saved and write the first cache copy. */
    lastSavedContents = {};
    LIBRARY.forEach(function (e) { lastSavedContents[e.id] = currentContent(e.id); });
    scheduleAutosave();
    return;
  }
  var parsed = null, problem = null;
  try { parsed = JSON.parse(raw); } catch (err) { problem = "it is not valid JSON"; }
  if (!problem) problem = validateAutosaveManifest(parsed);
  if (problem) {
    /* Corrupt or unsupported: keep the starter defaults that are
       already in memory, say so plainly, and do NOT overwrite the
       bad copy until the user clears it. */
    autosaveState = "paused";
    var banner = $wb("corruptBanner");
    if (banner) banner.hidden = false;
    lastSavedContents = {};
    LIBRARY.forEach(function (e) { lastSavedContents[e.id] = currentContent(e.id); });
    try { autosaveSizeBytes = byteLength(raw); } catch (err) { autosaveSizeBytes = 0; }
    renderSaveState();
    return;
  }
  try { applyAutosaveManifest(parsed); }
  catch (err) {
    autosaveState = "paused";
    var banner2 = $wb("corruptBanner");
    if (banner2) banner2.hidden = false;
    renderSaveState();
    return;
  }
  renderSaveState();
}

/* ---------------- autosave wiring ---------------- */
editorEl.addEventListener("input", function () { captureCursor(); scheduleAutosave(); });
editorEl.addEventListener("keyup", captureCursor);
editorEl.addEventListener("click", captureCursor);
editorEl.addEventListener("select", captureCursor);
editorEl.addEventListener("scroll", captureCursor);
parmBox.addEventListener("input", scheduleAutosave);
$wb("resetBtn").addEventListener("click", function () { setTimeout(scheduleAutosave, 0); });
$wb("createBtn").addEventListener("click", function () { setTimeout(scheduleAutosave, 0); });
document.querySelectorAll(".view-tab").forEach(function (b) {
  b.addEventListener("click", function () { captureCursor(); });
});
var recoveryBtn = $wb("downloadRecoveryBtn");
if (recoveryBtn) recoveryBtn.addEventListener("click", downloadRecoveryCopy);
var retryBtn = $wb("retrySaveBtn");
if (retryBtn) retryBtn.addEventListener("click", function () { autosaveState = "saving"; renderSaveState(); doAutosave(); });
var corruptBtn = $wb("clearCorruptBtn");
if (corruptBtn) corruptBtn.addEventListener("click", function () {
  var banner = $wb("corruptBanner");
  if (banner) banner.hidden = true;
  autosaveState = "idle";
  clearedFingerprint = null;
  clearLocalAutosave(null);
  /* Start fresh means autosaving the starter state now in memory. */
  clearedFingerprint = null;
  autosaveState = "saving";
  renderSaveState();
  doAutosave();
});
var clearBtn = $wb("clearAutosaveBtn"), clearConfirm = $wb("clearAutosaveConfirm"), clearNote = $wb("clearAutosaveNote");
if (clearBtn && clearConfirm) {
  clearBtn.addEventListener("click", function () { clearConfirm.hidden = false; clearBtn.disabled = true; });
  $wb("clearAutosaveNo").addEventListener("click", function () { clearConfirm.hidden = true; clearBtn.disabled = false; });
  $wb("clearAutosaveYes").addEventListener("click", function () {
    clearConfirm.hidden = true;
    clearBtn.disabled = false;
    clearLocalAutosave(clearNote);
  });
}
/* Safety net: runs, tab switches, and library edits that do not go
   through the editor still get picked up and debounced. */
setInterval(function () {
  if (autosaveState === "paused" || autosaveState === "failed") return;
  captureCursor();
  var fp = stateFingerprint();
  if (clearedFingerprint !== null) {
    if (fp !== clearedFingerprint) { clearedFingerprint = null; scheduleAutosave(); }
    return;
  }
  if (autosaveState === "saving") return;
  /* Compare against the last saved manifest without its timestamps:
     a changed open-tab set, artifact, or run also counts as a change. */
  var probe = null;
  probe = storeGet(AUTOSAVE_KEY);
  if (!probe) { scheduleAutosave(); return; }
  var a = JSON.parse(fp), b = null;
  try { b = JSON.parse(probe); } catch (err) { return; }
  if (!b) return;
  var strip = function (o) { var c = JSON.parse(JSON.stringify(o)); if (c.workspace) delete c.workspace.modified; if (c.storage) delete c.storage.sizeBytes; (c.files || []).forEach(function (f) { delete f.lastModified; }); if (c.library) (c.library.references || []).forEach(function (r) { delete r.lastModified; }); return JSON.stringify(c); };
  if (strip(a) !== strip(b)) scheduleAutosave();
}, 1200);

/* ============================================================
   NAMED WORKSPACES — Phase 1, piece 3.
   A registry of named workspaces under its own generic,
   rename-proof key. Each record holds one manifest-v1 document
   for that workspace: workspace {id, name, created, modified},
   library.references (the shared library files it uses — by
   reference, never copies), files (workspace-local only: the
   uncommitted editor drafts for files open in that workspace),
   artifacts, runs, editorSession {openTabs, activeTab, cursors,
   generated tabs marked read-only}, snapshots [] (reserved),
   and storage {layer: "local", sizeBytes}.

   The autosave key stays the working cache for the ACTIVE
   workspace only, so reload behaviour is unchanged: on switch,
   the current workspace is flushed synchronously (library
   write-through first, then the autosave) and its manifest is
   captured into the registry; the target's manifest is written
   into the autosave cache and applied, restoring its open tabs,
   active tab, cursor, bench artifacts, and run history.
   ============================================================ */
var WORKSPACES_KEY = "app.workspaces.v1";
var workspaces = []; /* [{id, name, created, modified, lastOpened, manifest}] */
var activeWorkspaceId = null;
var workspaceName = ""; /* display name of the active workspace — the autosave manifest reads it from here */
var workspaceStoreError = "";
var workspaceNoticeMsg = "";
var wsRenamingId = null;
var wsDeleteArmedId = null;

function workspaceRecord(id) {
  return workspaces.filter(function (r) { return r.id === id; })[0] || null;
}
function sortedWorkspaces() {
  return workspaces.slice().sort(function (a, b) {
    return String(b.lastOpened || "").localeCompare(String(a.lastOpened || ""));
  });
}
function workspaceNameTaken(name, exceptId) {
  var low = String(name).toLowerCase();
  return workspaces.some(function (r) { return r.id !== exceptId && r.name.toLowerCase() === low; });
}
function uniqueWorkspaceName(base) {
  var n = base, i = 2;
  while (workspaceNameTaken(n, null)) { n = base + " " + i; i++; }
  return n;
}
function newWorkspaceId() {
  return "ws_" + Date.now().toString(36) + Math.floor(Math.random() * 1679616).toString(36);
}
function setWorkspaceNotice(msg) {
  workspaceNoticeMsg = msg || "";
  var el = $wb("wsNotice");
  if (el) el.textContent = workspaceNoticeMsg;
}
function persistWorkspaces() {
  if (!storageInitDone) return false;
  try {
    var payload = {
      format: "workspaces", formatVersion: 1, activeId: activeWorkspaceId,
      savedAt: new Date().toISOString(),
      workspaces: workspaces.map(function (r) {
        return { id: r.id, name: r.name, created: r.created, modified: r.modified, lastOpened: r.lastOpened, manifest: r.manifest || null };
      })
    };
    workspaceStoreError = "";
    storeSet(WORKSPACES_KEY, JSON.stringify(payload)).then(function (ok) {
      if (!ok) {
        workspaceStoreError = "The workspace list could not be written just now (storage refused the save) — your workspaces are still here in memory and the save will retry on the next change.";
        if (typeof renderWorkspaces === "function") renderWorkspaces();
      }
    });
    return true;
  } catch (err) {
    /* In-memory workspaces are untouched — the failure is shown
       in the Workspaces card and the write retries on the next
       change. */
    workspaceStoreError = "The workspace list could not be written just now (" + (err && err.message ? err.message : "local storage is unavailable") + ") — your workspaces are still here in memory and the save will retry on the next change.";
    return false;
  }
}
/* A registry manifest keeps only workspace-local files: the
   uncommitted drafts (content that differs from the saved
   library copy, or a file the library does not hold). Library
   file contents themselves are never copied into a workspace —
   the manifest's library.references point at the shared library,
   so editing a library file updates it everywhere. */
function workspaceManifestFromFull(full) {
  var copy = JSON.parse(JSON.stringify(full));
  var drafts = [];
  (Array.isArray(full.files) ? full.files : []).forEach(function (f) {
    if (!f || typeof f.content !== "string") return;
    var e = f.name ? libraryEntry(f.name) : null;
    if (!e || f.content !== e.source) {
      drafts.push({ path: f.path, kind: f.kind, name: f.name, version: f.version, lastModified: f.lastModified, content: f.content });
    }
  });
  copy.files = drafts;
  return copy;
}
function syncActiveWorkspaceRecord(manifest) {
  if (!workspaces.length || !manifest) return;
  var rec = workspaceRecord(activeWorkspaceId || autosaveWorkspaceId);
  if (!rec) return;
  var copy = workspaceManifestFromFull(manifest);
  rec.manifest = copy;
  if (copy.workspace) {
    rec.name = copy.workspace.name || rec.name;
    rec.modified = copy.workspace.modified || rec.modified;
  }
  try { rec.sizeBytes = byteLength(JSON.stringify(copy)); } catch (err) { /* readout is best-effort */ }
  persistWorkspaces();
}
function clearActiveWorkspaceRecord() {
  var rec = workspaceRecord(activeWorkspaceId || autosaveWorkspaceId);
  if (!rec) return;
  rec.manifest = null;
  rec.sizeBytes = 0;
  persistWorkspaces();
}
function loadWorkspaces() {
  var nowIso = new Date().toISOString();
  var raw = null;
  raw = storeGet(WORKSPACES_KEY);
  if (raw) {
    var data = null;
    try { data = JSON.parse(raw); } catch (err) { data = null; }
    if (data && data.format === "workspaces" && data.formatVersion === 1 && Array.isArray(data.workspaces)) {
      workspaces = data.workspaces.filter(function (r) {
        return r && typeof r.id === "string" && r.id && typeof r.name === "string" && r.name;
      }).map(function (r) {
        return {
          id: r.id, name: r.name,
          created: r.created || nowIso, modified: r.modified || r.created || nowIso,
          lastOpened: r.lastOpened || r.modified || nowIso,
          manifest: (r.manifest && typeof r.manifest === "object") ? r.manifest : null,
          sizeBytes: 0
        };
      });
      workspaces.forEach(function (r) {
        if (r.manifest) { try { r.sizeBytes = byteLength(JSON.stringify(r.manifest)); } catch (err) { r.sizeBytes = 0; } }
      });
      if (workspaces.length) activeWorkspaceId = (data.activeId && workspaceRecord(data.activeId)) ? data.activeId : sortedWorkspaces()[0].id;
    } else {
      /* Unreadable registry: preserve the bad copy under a
         backup key (same rule as the library store), then fall
         through to the migration below — the autosave cache
         still holds the active workspace, so nothing in front
         of the user is lost. */
      try { localStorage.setItem(WORKSPACES_KEY + ".backup-" + new Date().toISOString().replace(/[:.]/g, "-"), raw); } catch (err) { /* backup is best-effort */ }
      workspaces = [];
    }
  }
  if (!workspaces.length) {
    /* Migration: the single workspace in the autosave cache
       (ws_local_1, "Local workspace") becomes the first named
       workspace, keeping its tabs, artifacts, runs, and drafts. */
    var m = null;
    try {
      var araw = storeGet(AUTOSAVE_KEY);
      if (araw) {
        var parsed = JSON.parse(araw);
        if (parsed && !validateAutosaveManifest(parsed)) m = parsed;
      }
    } catch (err) { m = null; }
    var rec = {
      id: (m && m.workspace && m.workspace.id) || "ws_local_1",
      name: (m && m.workspace && m.workspace.name) || "Local workspace",
      created: (m && m.workspace && m.workspace.created) || nowIso,
      modified: (m && m.workspace && m.workspace.modified) || nowIso,
      lastOpened: nowIso,
      manifest: m ? workspaceManifestFromFull(m) : null,
      sizeBytes: 0
    };
    if (rec.manifest) { try { rec.sizeBytes = byteLength(JSON.stringify(rec.manifest)); } catch (err) { rec.sizeBytes = 0; } }
    workspaces = [rec];
    activeWorkspaceId = rec.id;
    persistWorkspaces();
  }
  var active = workspaceRecord(activeWorkspaceId) || workspaces[0];
  activeWorkspaceId = active.id;
  autosaveWorkspaceId = active.id;
  workspaceName = active.name;
  autosaveWorkspaceCreated = active.created || null;
  /* The opening screen resumes this workspace, so it is now the
     most recently opened one. */
  active.lastOpened = nowIso;
  workspaces = [active].concat(workspaces.filter(function (r) { return r.id !== active.id; }));
  persistWorkspaces();
}
/* Flush the active workspace synchronously — library
   write-through first (that is where editor edits become
   durable), then the autosave, which also captures the manifest
   into the registry via syncActiveWorkspaceRecord. */
function flushActiveWorkspace() {
  try { captureCursor(); } catch (err) { /* best-effort */ }
  try { if (typeof flushLibrarySave === "function") flushLibrarySave(); } catch (err) { /* in-memory state is untouched either way */ }
  if (autosaveState !== "paused") {
    if (autosaveTimer) { clearTimeout(autosaveTimer); autosaveTimer = null; }
    doAutosave();
  }
}
function switchWorkspace(id, opts) {
  var target = workspaceRecord(id);
  if (!target) return;
  if (id === activeWorkspaceId) { renderWorkspaces(); return; }
  /* Bundle import calls this with {skipFlush: true} after
     flushing explicitly itself: the flush must happen BEFORE
     the import touches the library, or the flush would
     re-commit the editor text still on screen over the
     just-imported library files. */
  if (!opts || !opts.skipFlush) flushActiveWorkspace();
  activeWorkspaceId = target.id;
  autosaveWorkspaceId = target.id;
  workspaceName = target.name;
  autosaveWorkspaceCreated = target.created || null;
  target.lastOpened = new Date().toISOString();
  /* Recency is also kept as array order — the most recently
     opened workspace moves to the front — so the recent list
     stays right even when two opens share a timestamp. */
  workspaces = [target].concat(workspaces.filter(function (r) { return r.id !== target.id; }));
  wsDeleteArmedId = null;
  wsRenamingId = null;
  /* Reset the transient bench state so nothing from the
     workspace being left leaks into the one being opened. */
  sessionOverrides = {};
  tabCursors = {};
  openTabs = [];
  benchArtifacts = [];
  runRecords = [];
  runSeq = 0;
  pippInstances = {};
  lastExport = null;
  viewingTranspiled = false;
  editorEl.readOnly = false;
  currentId = null;
  currentFile = null;
  preservedManifest = null;
  pendingLibraryCommit = false;
  var out = $wb("runOutput"); if (out) out.innerHTML = "";
  var eo = $wb("exportOut"); if (eo) eo.innerHTML = "";
  if (target.manifest) {
    /* The target manifest becomes the autosave working cache,
       so a reload from here resumes this same workspace. */
    storeSet(AUTOSAVE_KEY, JSON.stringify(target.manifest)); /* apply below still restores from memory */
    try { applyAutosaveManifest(JSON.parse(JSON.stringify(target.manifest))); }
    catch (err) {
      autosaveState = "failed";
      autosaveErrorMessage = "the saved state for workspace \"" + target.name + "\" could not be restored (" + (err && err.message ? err.message : String(err)) + ")";
    }
    if (!currentId && LIBRARY.length) openEntry(LIBRARY[0].id);
    if (autosaveState !== "failed") doAutosave();
  } else {
    /* A brand-new workspace: start on the first library file,
       with an empty bench and no runs yet. */
    if (LIBRARY.length) openEntry(LIBRARY[0].id);
    doAutosave();
  }
  if (pendingLibraryCommit && typeof scheduleLibrarySave === "function") scheduleLibrarySave();
  persistWorkspaces();
  renderSaveState();
  renderTabs();
  renderArtifacts();
  renderManifest();
  renderLibrary();
  renderWorkspaces();
  renderLastRun();
  if (typeof refreshExportFor === "function") refreshExportFor();
  setWorkspaceNotice("Switched to workspace \"" + target.name + "\" — its tabs, artifacts, and runs are restored.");
}
function createWorkspace() {
  var input = $wb("wsNewName"), msg = $wb("wsCreateMsg");
  var name = input ? input.value.trim() : "";
  if (!name) { if (msg) msg.textContent = "Give the workspace a name first."; return; }
  if (workspaceNameTaken(name, null)) { if (msg) msg.textContent = "A workspace named \"" + name + "\" already exists — pick a different name."; return; }
  flushActiveWorkspace();
  var nowIso = new Date().toISOString();
  var rec = { id: newWorkspaceId(), name: name, created: nowIso, modified: nowIso, lastOpened: nowIso, manifest: null, sizeBytes: 0 };
  workspaces.push(rec);
  persistWorkspaces();
  if (input) input.value = "";
  if (msg) msg.textContent = "";
  switchWorkspace(rec.id);
  setWorkspaceNotice("Workspace \"" + name + "\" created — it starts empty, with the shared library referenced, not copied.");
}
function openWorkspaceRename(id) {
  var rec = workspaceRecord(id);
  if (!rec) return;
  wsRenamingId = id;
  wsDeleteArmedId = null;
  var f = $wb("wsRenameForm");
  if (!f) return;
  $wb("wsRenameName").value = rec.name;
  $wb("wsRenameMsg").textContent = "Renaming \"" + rec.name + "\" — the workspace keeps its id, tabs, artifacts, and runs; only the name changes.";
  f.hidden = false;
  $wb("wsRenameName").focus();
  if ($wb("wsRenameName").select) $wb("wsRenameName").select();
  renderWorkspaces();
}
function closeWorkspaceRename() {
  wsRenamingId = null;
  var f = $wb("wsRenameForm");
  if (f) f.hidden = true;
}
function applyWorkspaceRename() {
  var rec = wsRenamingId ? workspaceRecord(wsRenamingId) : null;
  if (!rec) { closeWorkspaceRename(); return; }
  var name = $wb("wsRenameName").value.trim();
  var msg = $wb("wsRenameMsg");
  if (!name) { msg.textContent = "The name can't be empty."; return; }
  if (workspaceNameTaken(name, rec.id)) { msg.textContent = "A workspace named \"" + name + "\" already exists — pick a different name."; return; }
  var oldName = rec.name;
  rec.name = name;
  rec.modified = new Date().toISOString();
  if (rec.manifest && rec.manifest.workspace) rec.manifest.workspace.name = name;
  if (rec.id === activeWorkspaceId) {
    workspaceName = name;
    doAutosave(); /* rewrites the manifest + registry record under the new name; the id is untouched */
  } else {
    persistWorkspaces();
  }
  closeWorkspaceRename();
  renderWorkspaces();
  renderSaveState();
  setWorkspaceNotice("Workspace \"" + oldName + "\" renamed to \"" + name + "\".");
}
function duplicateWorkspace(id) {
  var src = workspaceRecord(id);
  if (!src) return;
  if (src.id === activeWorkspaceId) flushActiveWorkspace();
  src = workspaceRecord(id);
  var nowIso = new Date().toISOString();
  var copy = {
    id: newWorkspaceId(),
    name: uniqueWorkspaceName(src.name + " copy"),
    created: nowIso, modified: nowIso,
    lastOpened: src.lastOpened || nowIso,
    manifest: src.manifest ? JSON.parse(JSON.stringify(src.manifest)) : null,
    sizeBytes: src.sizeBytes || 0
  };
  if (copy.manifest && copy.manifest.workspace) {
    copy.manifest.workspace.id = copy.id;
    copy.manifest.workspace.name = copy.name;
    copy.manifest.workspace.created = nowIso;
    copy.manifest.workspace.modified = nowIso;
  }
  workspaces.push(copy);
  persistWorkspaces();
  renderWorkspaces();
  setWorkspaceNotice("Workspace \"" + src.name + "\" duplicated as \"" + copy.name + "\" — same tabs, artifacts, runs, and drafts, under a new workspace id. Nothing was overwritten.");
}
function deleteWorkspace(id) {
  var rec = workspaceRecord(id);
  if (!rec) return;
  if (workspaces.length <= 1) {
    setWorkspaceNotice("You can't delete the last workspace — create another one first.");
    return;
  }
  var wasActive = (id === activeWorkspaceId);
  if (wasActive) {
    /* Switching away autosaves the current workspace first
       (flushing its editor edits into the shared library), so
       leaving it loses nothing that the library should keep. */
    var others = sortedWorkspaces().filter(function (r) { return r.id !== id; });
    var next = others[0];
    workspaces = workspaces.filter(function (r) { return r.id !== id; });
    wsDeleteArmedId = null;
    persistWorkspaces();
    switchWorkspace(next.id);
    setWorkspaceNotice("Workspace \"" + rec.name + "\" deleted — its tabs, artifacts, and run history are gone. The shared library files were not deleted; they belong to the library. You are now in \"" + next.name + "\", and any edit you had open was saved to the library first.");
  } else {
    /* A non-active workspace: the active workspace's state —
       including unsaved edits — is not touched at all. */
    workspaces = workspaces.filter(function (r) { return r.id !== id; });
    wsDeleteArmedId = null;
    persistWorkspaces();
    renderWorkspaces();
    setWorkspaceNotice("Workspace \"" + rec.name + "\" deleted — its tabs, artifacts, and run history are gone. The shared library files were not deleted; they belong to the library, and your current workspace was not touched.");
  }
}
function workspaceCounts(rec) {
  /* One storage definition for every row, active or not: the
     size of the workspace's own stored record in the registry
     (kept current for the active workspace on every autosave).
     The autosave cache size is a different thing — it also
     carries shared-library contents — so it is never used here;
     otherwise merely switching would change a workspace's
     readout while its contents stayed the same. */
  if (rec.id === activeWorkspaceId) {
    return { tabs: openTabs.length, artifacts: benchArtifacts.length, runs: runRecords.length, bytes: rec.sizeBytes || 0 };
  }
  var m = rec.manifest;
  if (!m) return { tabs: 0, artifacts: 0, runs: 0, bytes: rec.sizeBytes || 0 };
  var tabNames = {};
  (m.editorSession && Array.isArray(m.editorSession.openTabs) ? m.editorSession.openTabs : []).forEach(function (t) { if (t && t.name) tabNames[t.name] = true; });
  return {
    tabs: Object.keys(tabNames).length,
    artifacts: Array.isArray(m.artifacts) ? m.artifacts.length : 0,
    runs: Array.isArray(m.runs) ? m.runs.length : 0,
    bytes: rec.sizeBytes || 0
  };
}
function workspaceCountsText(c) {
  return c.tabs + (c.tabs === 1 ? " open tab" : " open tabs") + " · " + c.artifacts + (c.artifacts === 1 ? " artifact" : " artifacts") + " · " + c.runs + (c.runs === 1 ? " run" : " runs") + " · " + c.bytes + " bytes stored locally";
}
/* Refresh only the counts lines in place — a full re-render on
   every autosave would tear down an armed delete confirm or a
   half-read list while the user is looking at it. */
function refreshWorkspaceCounts() {
  document.querySelectorAll("[data-ws-counts]").forEach(function (el) {
    var rec = workspaceRecord(el.getAttribute("data-ws-counts"));
    if (rec) el.textContent = workspaceCountsText(workspaceCounts(rec));
  });
}
function renderWorkspaces() {
  /* Breadcrumb switcher */
  var sel = $wb("wsSelect");
  if (sel) {
    sel.innerHTML = "";
    sortedWorkspaces().forEach(function (r) {
      var opt = document.createElement("option");
      opt.value = r.id;
      opt.textContent = r.name;
      sel.appendChild(opt);
    });
    sel.value = activeWorkspaceId || "";
  }
  var count = $wb("wsCount");
  if (count) count.textContent = workspaces.length ? String(workspaces.length) + (workspaces.length === 1 ? " workspace" : " workspaces") + " · stored locally under " + WORKSPACES_KEY : "";
  var list = $wb("wsList");
  if (!list) return;
  list.innerHTML = "";
  var q = ($wb("wsSearch") ? $wb("wsSearch").value : "").trim().toLowerCase();
  var shown = sortedWorkspaces().filter(function (r) { return !q || r.name.toLowerCase().indexOf(q) >= 0; });
  if (!shown.length) {
    var none = document.createElement("p");
    none.className = "empty-note";
    none.textContent = "No workspace matches that search.";
    list.appendChild(none);
    return;
  }
  shown.forEach(function (r) {
    var isActive = r.id === activeWorkspaceId;
    var c = workspaceCounts(r);
    var item = document.createElement("div");
    item.className = "ws-item" + (isActive ? " active" : "");
    var nm = document.createElement("div"); nm.className = "nm";
    var nameSpan = document.createElement("span"); nameSpan.textContent = r.name;
    nm.appendChild(nameSpan);
    if (isActive) {
      var tag = document.createElement("span"); tag.className = "saved-tag"; tag.textContent = "Active";
      nm.appendChild(tag);
    }
    var meta = document.createElement("div"); meta.className = "meta";
    meta.textContent = "Last opened " + (fmtLibraryDateTime(r.lastOpened) || "—") + " · Modified " + (fmtLibraryDateTime(r.modified) || "—");
    var counts = document.createElement("div"); counts.className = "counts";
    counts.setAttribute("data-ws-counts", r.id);
    counts.textContent = workspaceCountsText(c);
    item.appendChild(nm); item.appendChild(meta); item.appendChild(counts);
    var actions = document.createElement("div"); actions.className = "lib-actions";
    if (!isActive) {
      var openBtn = document.createElement("button");
      openBtn.type = "button"; openBtn.className = "btn small"; openBtn.textContent = "Open";
      openBtn.title = "Switch to " + r.name + " — the current workspace is saved first";
      openBtn.addEventListener("click", function () { switchWorkspace(r.id); });
      actions.appendChild(openBtn);
    }
    var renameBtn = document.createElement("button");
    renameBtn.type = "button"; renameBtn.className = "btn small"; renameBtn.textContent = "Rename";
    renameBtn.addEventListener("click", function () { openWorkspaceRename(r.id); });
    actions.appendChild(renameBtn);
    if (typeof openShareForWorkspace === "function") {
      var wsShareBtn = document.createElement("button");
      wsShareBtn.type = "button"; wsShareBtn.className = "btn small"; wsShareBtn.textContent = "Share";
      wsShareBtn.title = "Share " + r.name + " privately — opens the Private sharing card with this workspace selected";
      wsShareBtn.addEventListener("click", function () { openShareForWorkspace(r.id); });
      actions.appendChild(wsShareBtn);
    }
    var dupBtn = document.createElement("button");
    dupBtn.type = "button"; dupBtn.className = "btn small"; dupBtn.textContent = "Duplicate";
    dupBtn.addEventListener("click", function () { duplicateWorkspace(r.id); });
    actions.appendChild(dupBtn);
    if (workspaces.length > 1) {
      var delBtn = document.createElement("button");
      delBtn.type = "button"; delBtn.className = "btn small danger"; delBtn.textContent = "Delete";
      delBtn.addEventListener("click", function () { wsDeleteArmedId = r.id; renderWorkspaces(); });
      actions.appendChild(delBtn);
    } else {
      var lastNote = document.createElement("span");
      lastNote.style.cssText = "font-size:12px;color:var(--muted)";
      lastNote.textContent = "The last workspace can't be deleted.";
      actions.appendChild(lastNote);
    }
    item.appendChild(actions);
    if (wsDeleteArmedId === r.id) {
      var confirm = document.createElement("div");
      confirm.className = "ws-confirm";
      var txt = document.createElement("div");
      txt.textContent = "Delete workspace \"" + r.name + "\"? What goes away: its open tabs, its bench artifacts, and its run history. What does NOT go away: the shared library files — they belong to the library, not this workspace, and stay available in every workspace." + (isActive ? " You are in this workspace now: you will be switched to another workspace first, and any edit you have open is saved to the shared library before the switch." : " Your current workspace is not touched.");
      confirm.appendChild(txt);
      var cActions = document.createElement("div"); cActions.className = "lib-actions";
      var yesBtn = document.createElement("button");
      yesBtn.type = "button"; yesBtn.className = "btn small danger"; yesBtn.textContent = "Yes, delete this workspace";
      yesBtn.addEventListener("click", function () { deleteWorkspace(r.id); });
      var noBtn = document.createElement("button");
      noBtn.type = "button"; noBtn.className = "btn small"; noBtn.textContent = "Cancel";
      noBtn.addEventListener("click", function () { wsDeleteArmedId = null; renderWorkspaces(); });
      cActions.appendChild(yesBtn); cActions.appendChild(noBtn);
      confirm.appendChild(cActions);
      item.appendChild(confirm);
    }
    list.appendChild(item);
  });
  if (workspaceStoreError) setWorkspaceNotice(workspaceStoreError);
  if (typeof renderLibrarySubtabs === "function") renderLibrarySubtabs();
}
/* The short "last run" summary under Run: context returns
   before code does. Restored from the active workspace's run
   history, so it survives switches and reloads. */
function renderLastRun() {
  var el = $wb("lastRunSummary");
  if (!el) return;
  el.innerHTML = "";
  if (!runRecords.length) {
    el.textContent = "No runs yet in this workspace.";
    return;
  }
  /* Newest by run number, not array head: stored order can
     carry probe runs ahead of the user's latest real run, and
     purging them must surface that run, not an older one. */
  var r = runRecords.reduce(function (best, rec) {
    if (!best) return rec;
    if ((rec.n || 0) !== (best.n || 0)) return (rec.n || 0) > (best.n || 0) ? rec : best;
    var rt = rec.time instanceof Date ? rec.time.getTime() : Date.parse(rec.time);
    var bt = best.time instanceof Date ? best.time.getTime() : Date.parse(best.time);
    return (isNaN(rt) ? 0 : rt) > (isNaN(bt) ? 0 : bt) ? rec : best;
  }, null);
  var t = (r.time instanceof Date ? r.time : new Date(r.time));
  var when = isNaN(t.getTime()) ? "" : t.toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  var strong = document.createElement("strong");
  strong.textContent = "Last run";
  el.appendChild(strong);
  el.appendChild(document.createTextNode(" in this workspace: #" + r.n + (when ? " · " + when : "") + " · "));
  var fileSpan = document.createElement("span");
  fileSpan.className = "mono";
  fileSpan.textContent = r.file;
  el.appendChild(fileSpan);
  if (r.status === "done") {
    el.appendChild(document.createTextNode(" · finished OK"));
  } else {
    var fail = document.createElement("span");
    fail.className = "lr-fail";
    fail.textContent = " · failed" + (r.note ? " — " + r.note : "");
    el.appendChild(fail);
  }
}

/* ---------------- workspace wiring ---------------- */
var wsSelectEl = $wb("wsSelect");
if (wsSelectEl) wsSelectEl.addEventListener("change", function () { switchWorkspace(wsSelectEl.value); });
var wsSearchEl = $wb("wsSearch");
if (wsSearchEl) wsSearchEl.addEventListener("input", function () { renderWorkspaces(); });
var wsCreateBtn = $wb("wsCreateBtn");
if (wsCreateBtn) wsCreateBtn.addEventListener("click", createWorkspace);
var wsNewNameEl = $wb("wsNewName");
if (wsNewNameEl) wsNewNameEl.addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); createWorkspace(); } });
var wsRenameSaveBtn = $wb("wsRenameSaveBtn");
if (wsRenameSaveBtn) wsRenameSaveBtn.addEventListener("click", applyWorkspaceRename);
var wsRenameCancelBtn = $wb("wsRenameCancelBtn");
if (wsRenameCancelBtn) wsRenameCancelBtn.addEventListener("click", function () { closeWorkspaceRename(); renderWorkspaces(); });
var wsRenameNameEl = $wb("wsRenameName");
if (wsRenameNameEl) wsRenameNameEl.addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); applyWorkspaceRename(); } });

/* ---------------- init ----------------
   When a previous session migrated large records to
   IndexedDB, init waits for that load (usually milliseconds)
   instead of starting from starter defaults and overwriting
   saved work. Saves are held until init completes. */
function initFromStorage() {
  if (storageInitDone) return;
  storageInitDone = true;
  loadLibraryStore();
  loadWorkspaces();
  loadAutosave();
  purgeTestProbeState();
  pruneHistory(0);
  if (pendingLibraryCommit) scheduleLibrarySave();
  refreshExportFor();
  renderTabs();
  renderArtifacts();
  renderManifest();
  renderSaveState();
  renderLibrary();
  renderTrash();
  renderLibraryStoreNote();
  renderFileMeta();
  renderWorkspaces();
  renderLastRun();
  renderStorageSettings();
  try { document.dispatchEvent(new CustomEvent("tlrm-init-done")); } catch (err) { /* older engines */ }
}
var retentionSel = $wb("historyRetentionSel");
if (retentionSel) {
  retentionSel.value = String(historyRetention);
  retentionSel.addEventListener("change", function () { setHistoryRetention(parseInt(retentionSel.value, 10) || 0); });
}
if (typeof TLRMStore !== "undefined" && TLRMStore.needsAsyncLoad) {
  autosaveState = "saving";
  renderSaveState();
  TLRMStore.ready.then(initFromStorage);
  setTimeout(initFromStorage, 3500); /* never hang on storage */
} else {
  initFromStorage();
  if (typeof TLRMStore !== "undefined") TLRMStore.ready.then(function () { renderStorageSettings(); renderSaveState(); });
}
