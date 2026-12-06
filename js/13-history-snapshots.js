
"use strict";
/* ============================================================
   PHASE 2, PIECE 2 — HISTORY AND SNAPSHOTS.
   Named snapshots per workspace, stored as full manifest
   captures in the manifest's snapshots array (manifest schema
   v1; a snapshot's own captured manifest always carries
   snapshots: [] — snapshots never nest). A capture is the
   autosave manifest at that moment: files with contents, open
   tabs, bench artifacts, run history, editor session, and the
   library versions used (in the captured manifest's library
   references and run records).

   Restore never silently loses state: confirming a restore
   first takes an automatic snapshot of the current state
   ("Before restore of <name> — <time>"), then writes the
   captured file contents back into the shared library as
   version-bumped edits (workspace files are library files, so
   a restore is visible in other workspaces, same as any edit),
   and restores tabs, artifacts, and runs — including a
   generated transpiled tab if one was open. Files created
   after the snapshot are left alone; files in the Library
   Trash are not brought back. Nothing runs on restore.

   Retention: snapshots are kept until deleted — no
   auto-expiry. Each one copies the workspace, so the
   per-workspace byte readout (which includes snapshot bytes)
   is the growth signal, with per-snapshot sizes shown.
   ============================================================ */
var snapRenamingId = null;
var snapDeleteArmedId = null;
var snapRestoreArmedId = null;
var snapRestoreTimeStr = "";
var snapNoticeMsg = "";
var snapLastFingerprint = "";

function snapFmtTime(d) {
  return d.toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}
function getSnapshots() {
  try {
    var m = buildAutosaveManifest().manifest;
    if (m && Array.isArray(m.snapshots)) return JSON.parse(JSON.stringify(m.snapshots));
  } catch (err) { /* fall through to the stored copies below */ }
  try {
    if (typeof preservedManifest !== "undefined" && preservedManifest && Array.isArray(preservedManifest.snapshots)) return JSON.parse(JSON.stringify(preservedManifest.snapshots));
  } catch (err) { /* ignore */ }
  try {
    var rec = (typeof workspaceRecord === "function") ? workspaceRecord(activeWorkspaceId) : null;
    if (rec && rec.manifest && Array.isArray(rec.manifest.snapshots)) return JSON.parse(JSON.stringify(rec.manifest.snapshots));
  } catch (err) { /* ignore */ }
  return [];
}
function setSnapshots(list) {
  var built = buildAutosaveManifest();
  preservedManifest = built.manifest;
  preservedManifest.snapshots = list;
  doAutosave();
}
function snapCountsOf(snap) {
  if (snap && snap.counts) return snap.counts;
  var m = (snap && snap.manifest) || {};
  return {
    files: Array.isArray(m.files) ? m.files.length : 0,
    tabs: (m.editorSession && Array.isArray(m.editorSession.openTabs)) ? m.editorSession.openTabs.length : 0,
    artifacts: Array.isArray(m.artifacts) ? m.artifacts.length : 0,
    runs: Array.isArray(m.runs) ? m.runs.length : 0
  };
}
function snapSizeOf(snap) {
  if (snap && typeof snap.sizeBytes === "number" && snap.sizeBytes) return snap.sizeBytes;
  try { return byteLength(JSON.stringify(snap)); } catch (err) { return 0; }
}
function createSnapshotObject(name, opts) {
  opts = opts || {};
  var full = buildAutosaveManifest().manifest;
  var capture = JSON.parse(JSON.stringify(full));
  capture.snapshots = []; /* snapshots never nest */
  var nowIso = new Date().toISOString();
  var snap = {
    id: "snap_" + Date.now().toString(36) + Math.floor(Math.random() * 1679616).toString(36),
    name: name,
    takenAt: nowIso,
    auto: !!opts.auto,
    autoKind: opts.autoKind || null,
    manifest: capture,
    counts: {
      files: Array.isArray(capture.files) ? capture.files.length : 0,
      tabs: (capture.editorSession && Array.isArray(capture.editorSession.openTabs)) ? capture.editorSession.openTabs.length : 0,
      artifacts: Array.isArray(capture.artifacts) ? capture.artifacts.length : 0,
      runs: Array.isArray(capture.runs) ? capture.runs.length : 0
    },
    sizeBytes: 0
  };
  try { snap.sizeBytes = byteLength(JSON.stringify(snap)); } catch (err) { snap.sizeBytes = 0; }
  return snap;
}
function takeSnapshotInternal(name, opts) {
  try { captureCursor(); } catch (err) { /* best-effort */ }
  var snap = createSnapshotObject(name, opts);
  var list = getSnapshots();
  list.unshift(snap);
  setSnapshots(list);
  return snap;
}
/* Used by the sync pre-merge step: throws on failure so the
   caller can record the failure and proceed anyway. */
function takeAutoSnapshot(name, autoKind) {
  if (typeof buildAutosaveManifest !== "function") throw new Error("the workspace state could not be prepared for a snapshot");
  return takeSnapshotInternal(name, { auto: true, autoKind: autoKind || null });
}
function setSnapNotice(msg) {
  snapNoticeMsg = msg || "";
  var el = $wb("snapNotice");
  if (el) el.textContent = snapNoticeMsg;
}
function takeNamedSnapshot() {
  var input = $wb("snapNameInput"), msg = $wb("snapCreateMsg");
  var name = input ? input.value.trim() : "";
  if (!name) { if (msg) msg.textContent = "Give the snapshot a name first."; return; }
  if (typeof autosaveState !== "undefined" && autosaveState === "paused") {
    if (msg) msg.textContent = "Autosave is paused because the previous autosave could not be read, so a snapshot cannot be saved right now. Clear the bad autosave first (see the banner at the top of the page).";
    return;
  }
  try {
    var snap = takeSnapshotInternal(name, { auto: false });
    if (input) input.value = "";
    if (msg) msg.textContent = "";
    setSnapNotice("Snapshot \"" + snap.name + "\" taken — " + snap.counts.files + " file(s), " + snap.counts.tabs + " tab(s), " + snap.counts.artifacts + " artifact(s), " + snap.counts.runs + " run(s), " + snapSizeOf(snap) + " bytes. It is kept until you delete it.");
  } catch (err) {
    if (msg) msg.textContent = "The snapshot could not be taken: " + (err && err.message ? err.message : String(err)) + ". Your work is still here.";
    return;
  }
  snapRestoreArmedId = null; snapDeleteArmedId = null; snapRenamingId = null;
  renderSnapshots();
  if (typeof renderWorkspaces === "function") renderWorkspaces();
}
function renameSnapshot(id) {
  var input = $wb("snapRenameInput-" + id);
  var list = getSnapshots();
  var snap = null;
  list.forEach(function (s) { if (s.id === id) snap = s; });
  if (!snap) { snapRenamingId = null; renderSnapshots(); return; }
  var name = input ? input.value.trim() : "";
  if (!name) { setSnapNotice("The snapshot name can't be empty — rename cancelled."); snapRenamingId = null; renderSnapshots(); return; }
  var old = snap.name;
  snap.name = name;
  try { snap.sizeBytes = byteLength(JSON.stringify(snap)); } catch (err) { /* size is a readout only */ }
  setSnapshots(list);
  snapRenamingId = null;
  setSnapNotice("Snapshot \"" + old + "\" renamed to \"" + name + "\".");
  renderSnapshots();
}
function deleteSnapshot(id) {
  var list = getSnapshots();
  var snap = null;
  list.forEach(function (s) { if (s.id === id) snap = s; });
  var next = list.filter(function (s) { return s.id !== id; });
  setSnapshots(next);
  snapDeleteArmedId = null;
  setSnapNotice("Snapshot \"" + (snap ? snap.name : id) + "\" deleted. The current workspace was not touched.");
  renderSnapshots();
  if (typeof renderWorkspaces === "function") renderWorkspaces();
}
function restoreSnapshot(id) {
  var list = getSnapshots();
  var target = null;
  list.forEach(function (s) { if (s.id === id) target = s; });
  if (!target || !target.manifest) { setSnapNotice("That snapshot could not be restored — it has no captured workspace. Nothing was changed."); return; }
  if (typeof libraryStorePaused !== "undefined" && libraryStorePaused) {
    setSnapNotice("Library saving is paused because the saved library could not be read, so a restore cannot write captured files back into the library right now. Nothing was changed — resolve that in the banner at the top of the Library card first.");
    return;
  }
  var now = new Date();
  var nowIso = now.toISOString();
  var timeStr = snapRestoreTimeStr || snapFmtTime(now);
  var autoName = "Before restore of " + target.name + " — " + timeStr;
  var autoSnap;
  try {
    autoSnap = createSnapshotObject(autoName, { auto: true, autoKind: "before-restore" });
  } catch (err) {
    setSnapNotice("Restore stopped: the current state could not be saved as an automatic snapshot first (" + (err && err.message ? err.message : String(err)) + "), so nothing was restored and nothing was lost.");
    return;
  }
  var newList = [autoSnap].concat(list);
  /* Write the captured contents back into the shared library as
     version-bumped edits. Files created after the snapshot are
     not in the capture, so they are left alone; a captured file
     that now sits in the Library Trash is not brought back. */
  var restoredFiles = [], skippedTrash = [];
  var capFiles = Array.isArray(target.manifest.files) ? target.manifest.files : [];
  capFiles.forEach(function (f) {
    if (!f || typeof f.content !== "string") return;
    var fid = f.name || null;
    if (!fid && f.path) fid = String(f.path).replace(/^files\//, "").replace(/\.(mapp|pipp|parm)$/, "").replace(/\//g, ".");
    if (!fid) return;
    var entry = libraryEntry(fid);
    var inTrash = (typeof LIBRARY_TRASH !== "undefined") && LIBRARY_TRASH.some(function (x) { return x.id === fid; });
    if (!entry && inTrash) { skippedTrash.push(fid); return; }
    if (entry) {
      if (entry.source !== f.content) {
        entry.source = f.content;
        entry.originalSource = f.content;
        entry.version = (typeof entry.version === "number" && entry.version >= 1 ? entry.version : 1) + 1;
        entry.lastModified = nowIso;
        restoredFiles.push(fid + " (now v" + entry.version + ")");
      }
      if (typeof sessionOverrides !== "undefined" && sessionOverrides[fid] !== undefined) delete sessionOverrides[fid];
    } else {
      LIBRARY.push({
        id: fid, kind: f.kind || "mapp", group: f.group || defaultGroupFor(f.kind || "mapp"),
        desc: f.desc || "Restored from snapshot \"" + target.name + "\".",
        source: f.content, originalSource: f.content,
        version: (typeof f.version === "number" && f.version >= 1) ? f.version : 1,
        lastModified: f.lastModified || nowIso, status: null
      });
      restoredFiles.push(fid + " (recreated at v" + (f.version || 1) + ")");
    }
  });
  refreshAllStatuses();
  persistLibraryStore();
  /* Restore tabs, artifacts, runs, and the editor session from
     the capture, keeping this workspace's identity and the full
     snapshot list (now including the pre-restore auto-snapshot). */
  var restoredManifest = JSON.parse(JSON.stringify(target.manifest));
  restoredManifest.workspace = restoredManifest.workspace || {};
  restoredManifest.workspace.id = (typeof activeWorkspaceId !== "undefined" && activeWorkspaceId) ? activeWorkspaceId : autosaveWorkspaceId;
  restoredManifest.workspace.name = (typeof workspaceName !== "undefined" && workspaceName) ? workspaceName : (restoredManifest.workspace.name || "Local workspace");
  var curRec = (typeof workspaceRecord === "function") ? workspaceRecord(restoredManifest.workspace.id) : null;
  if (curRec && curRec.created) restoredManifest.workspace.created = curRec.created;
  restoredManifest.workspace.modified = nowIso;
  restoredManifest.snapshots = newList;
  restoredManifest.storage = { layer: "local", sizeBytes: 0 };
  preservedManifest = restoredManifest;
  try { localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(restoredManifest, null, 2)); } catch (err) { /* the in-memory apply below still restores the state */ }
  pendingLibraryCommit = false;
  applyAutosaveManifest(JSON.parse(JSON.stringify(restoredManifest)));
  preservedManifest.snapshots = newList;
  if (autosaveState !== "paused") doAutosave();
  snapRestoreArmedId = null;
  snapRestoreTimeStr = "";
  if (typeof renderLibrary === "function") renderLibrary();
  if (typeof renderTrash === "function") renderTrash();
  if (typeof renderArtifacts === "function") renderArtifacts();
  if (typeof renderManifest === "function") renderManifest();
  if (typeof renderTabs === "function") renderTabs();
  if (typeof renderWorkspaces === "function") renderWorkspaces();
  if (typeof renderLastRun === "function") renderLastRun();
  if (typeof switchView === "function") switchView("library");
  if (typeof setLibrarySubtab === "function") setLibrarySubtab("workspaces");
  var notice = "Restored snapshot \"" + target.name + "\". The state before the restore was saved first as the automatic snapshot \"" + autoName + "\" — restoring replaced the run list with the snapshot's " + (Array.isArray(target.manifest.runs) ? target.manifest.runs.length : 0) + " run(s), and your previous runs are preserved in that automatic snapshot. " +
    (restoredFiles.length ? "Library files written back: " + restoredFiles.join("; ") + ". " : "No library file contents changed. ") +
    (skippedTrash.length ? "Not brought back from the Library Trash: " + skippedTrash.join(", ") + ". " : "") +
    "Files created after the snapshot were left alone. Nothing was run — inspect the files, then Run when you are ready.";
  setSnapNotice(notice);
  if (typeof setWorkspaceNotice === "function") setWorkspaceNotice(notice);
  renderSnapshots();
  /* setSnapNotice wrote to the element before this re-render;
     re-apply it so the notice survives the render. */
  setSnapNotice(notice);
}
function renderSnapRunHistory() {
  var countEl = $wb("snapRunCount");
  var wrap = $wb("snapRunHistory");
  if (!wrap) return;
  var runs = (typeof runRecords !== "undefined" && Array.isArray(runRecords)) ? runRecords : [];
  if (countEl) countEl.textContent = runs.length ? "Latest 12 of " + runs.length + " run(s) in this workspace." : "";
  wrap.innerHTML = "";
  if (!runs.length) {
    var p = document.createElement("p");
    p.className = "empty-note";
    p.style.margin = "0";
    p.textContent = "No runs yet in this workspace.";
    wrap.appendChild(p);
    return;
  }
  runs.slice(0, 12).forEach(function (r) {
    var item = document.createElement("div");
    item.className = "snap-run-item";
    var t = (r.time instanceof Date ? r.time : new Date(r.time));
    var when = isNaN(t.getTime()) ? "" : snapFmtTime(t);
    var head = document.createElement("div");
    var num = document.createElement("strong");
    num.textContent = "#" + r.n;
    head.appendChild(num);
    head.appendChild(document.createTextNode(" · " + when + " · "));
    var fileSpan = document.createElement("span");
    fileSpan.className = "mono";
    fileSpan.textContent = r.file;
    head.appendChild(fileSpan);
    head.appendChild(document.createTextNode(" · "));
    var outcome = document.createElement("span");
    outcome.className = r.status === "done" ? "snap-pass" : "snap-fail";
    outcome.textContent = r.status === "done" ? "Pass" : "Fail";
    head.appendChild(outcome);
    if (r.note) head.appendChild(document.createTextNode(" — " + r.note));
    item.appendChild(head);
    var used = document.createElement("div");
    used.style.cssText = "font-size:12.5px;color:var(--muted)";
    used.textContent = (r.libraryVersions && r.libraryVersions.length)
      ? "Library versions used: " + r.libraryVersions.map(function (v) { return v.name + " v" + v.version; }).join(", ")
      : "Library versions used: none recorded";
    item.appendChild(used);
    wrap.appendChild(item);
  });
}
function renderSnapshots() {
  var listEl = $wb("snapList");
  if (!listEl) return;
  var wsLine = $wb("snapWsLine");
  if (wsLine) wsLine.textContent = "Snapshots for workspace \"" + ((typeof workspaceName !== "undefined" && workspaceName) ? workspaceName : "Local workspace") + "\" — the active workspace. Switch workspaces above to see another workspace's snapshots after opening it.";
  var noticeEl = $wb("snapNotice");
  if (noticeEl) noticeEl.textContent = snapNoticeMsg || "";
  var list = [];
  try { list = getSnapshots(); } catch (err) { list = []; }
  var countEl = $wb("snapCount");
  if (countEl) countEl.textContent = list.length ? String(list.length) + (list.length === 1 ? " snapshot" : " snapshots") : "";
  listEl.innerHTML = "";
  if (!list.length) {
    var none = document.createElement("p");
    none.className = "empty-note";
    none.style.margin = "0";
    none.textContent = "No snapshots yet for this workspace. Take one above — it is kept until you delete it.";
    listEl.appendChild(none);
  }
  list.forEach(function (snap) {
    var c = snapCountsOf(snap);
    var item = document.createElement("div");
    item.className = "snap-item";
    item.setAttribute("data-snap-id", snap.id);
    var nm = document.createElement("div");
    nm.className = "nm";
    var nameSpan = document.createElement("span");
    nameSpan.textContent = snap.name;
    nm.appendChild(nameSpan);
    if (snap.auto) {
      var tag = document.createElement("span");
      tag.className = "snap-auto-tag";
      tag.textContent = snap.autoKind === "before-sync-in" ? "Auto · before sync-in" : snap.autoKind === "before-restore" ? "Auto · before restore" : "Auto";
      nm.appendChild(tag);
    }
    item.appendChild(nm);
    var meta = document.createElement("div");
    meta.className = "meta";
    var taken = snap.takenAt ? snapFmtTime(new Date(snap.takenAt)) : "—";
    meta.textContent = "Taken " + taken + " · " + snapSizeOf(snap) + " bytes";
    item.appendChild(meta);
    var counts = document.createElement("div");
    counts.className = "counts";
    counts.textContent = c.files + (c.files === 1 ? " file" : " files") + " · " + c.tabs + (c.tabs === 1 ? " tab" : " tabs") + " · " + c.artifacts + (c.artifacts === 1 ? " artifact" : " artifacts") + " · " + c.runs + (c.runs === 1 ? " run" : " runs");
    item.appendChild(counts);
    if (snapRenamingId === snap.id) {
      var inp = document.createElement("input");
      inp.type = "text";
      inp.className = "snap-rename-input";
      inp.id = "snapRenameInput-" + snap.id;
      inp.value = snap.name;
      inp.setAttribute("aria-label", "New name for snapshot " + snap.name);
      inp.addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); renameSnapshot(snap.id); } });
      item.appendChild(inp);
      var rActions = document.createElement("div");
      rActions.className = "lib-actions";
      var saveBtn = document.createElement("button");
      saveBtn.type = "button"; saveBtn.className = "btn small primary"; saveBtn.textContent = "Save name";
      saveBtn.addEventListener("click", function () { renameSnapshot(snap.id); });
      var cancelBtn = document.createElement("button");
      cancelBtn.type = "button"; cancelBtn.className = "btn small"; cancelBtn.textContent = "Cancel";
      cancelBtn.addEventListener("click", function () { snapRenamingId = null; renderSnapshots(); });
      rActions.appendChild(saveBtn); rActions.appendChild(cancelBtn);
      item.appendChild(rActions);
    } else {
      var actions = document.createElement("div");
      actions.className = "lib-actions";
      var restoreBtn = document.createElement("button");
      restoreBtn.type = "button"; restoreBtn.className = "btn small"; restoreBtn.textContent = "Restore";
      restoreBtn.addEventListener("click", function () {
        snapRestoreArmedId = snap.id;
        snapDeleteArmedId = null;
        snapRestoreTimeStr = snapFmtTime(new Date());
        renderSnapshots();
      });
      var renameBtn = document.createElement("button");
      renameBtn.type = "button"; renameBtn.className = "btn small"; renameBtn.textContent = "Rename";
      renameBtn.addEventListener("click", function () {
        snapRenamingId = snap.id;
        snapRestoreArmedId = null; snapDeleteArmedId = null;
        renderSnapshots();
        var ri = $wb("snapRenameInput-" + snap.id);
        if (ri) { ri.focus(); if (ri.select) ri.select(); }
      });
      var delBtn = document.createElement("button");
      delBtn.type = "button"; delBtn.className = "btn small danger"; delBtn.textContent = "Delete";
      delBtn.addEventListener("click", function () {
        snapDeleteArmedId = snap.id;
        snapRestoreArmedId = null;
        renderSnapshots();
      });
      actions.appendChild(restoreBtn); actions.appendChild(renameBtn); actions.appendChild(delBtn);
      item.appendChild(actions);
    }
    if (snapRestoreArmedId === snap.id) {
      var confirm = document.createElement("div");
      confirm.className = "ws-confirm";
      var txt = document.createElement("div");
      txt.textContent = "Restore snapshot \"" + snap.name + "\"? The current state is saved FIRST as an automatic snapshot named \"Before restore of " + snap.name + " — " + snapRestoreTimeStr + "\", so nothing is lost silently. Restoring replaces the run list with the snapshot's runs — your current runs are preserved in that automatic snapshot. Files created after the snapshot are left alone, and files in the Library Trash are not brought back. Restoring writes the captured file contents into the shared library as version-bumped edits, so it is visible in other workspaces, same as any edit. Nothing runs on restore.";
      confirm.appendChild(txt);
      var cActions = document.createElement("div");
      cActions.className = "lib-actions";
      var yesBtn = document.createElement("button");
      yesBtn.type = "button"; yesBtn.className = "btn small danger"; yesBtn.textContent = "Yes, restore this snapshot";
      yesBtn.addEventListener("click", function () { restoreSnapshot(snap.id); });
      var noBtn = document.createElement("button");
      noBtn.type = "button"; noBtn.className = "btn small"; noBtn.textContent = "Cancel";
      noBtn.addEventListener("click", function () { snapRestoreArmedId = null; snapRestoreTimeStr = ""; renderSnapshots(); });
      cActions.appendChild(yesBtn); cActions.appendChild(noBtn);
      confirm.appendChild(cActions);
      item.appendChild(confirm);
    }
    if (snapDeleteArmedId === snap.id) {
      var dConfirm = document.createElement("div");
      dConfirm.className = "ws-confirm";
      var dTxt = document.createElement("div");
      dTxt.textContent = "Delete snapshot \"" + snap.name + "\"? The current workspace is not touched — only this snapshot is removed, and deleting a snapshot cannot be undone.";
      dConfirm.appendChild(dTxt);
      var dActions = document.createElement("div");
      dActions.className = "lib-actions";
      var dYes = document.createElement("button");
      dYes.type = "button"; dYes.className = "btn small danger"; dYes.textContent = "Yes, delete this snapshot";
      dYes.addEventListener("click", function () { deleteSnapshot(snap.id); });
      var dNo = document.createElement("button");
      dNo.type = "button"; dNo.className = "btn small"; dNo.textContent = "Cancel";
      dNo.addEventListener("click", function () { snapDeleteArmedId = null; renderSnapshots(); });
      dActions.appendChild(dYes); dActions.appendChild(dNo);
      dConfirm.appendChild(dActions);
      item.appendChild(dConfirm);
    }
    listEl.appendChild(item);
  });
  renderSnapRunHistory();
  try {
    snapLastFingerprint = JSON.stringify({
      snaps: list.map(function (s) { return s.id + "|" + s.name; }),
      runs: (typeof runRecords !== "undefined" ? runRecords : []).map(function (r) { return r.n + "|" + r.status + "|" + r.file; }),
      ws: (typeof workspaceName !== "undefined" ? workspaceName : "")
    });
  } catch (err) { snapLastFingerprint = ""; }
}

/* ---------------- snapshots wiring ---------------- */
var snapTakeBtn = $wb("snapTakeBtn");
if (snapTakeBtn) snapTakeBtn.addEventListener("click", takeNamedSnapshot);
var snapNameInputEl = $wb("snapNameInput");
if (snapNameInputEl) snapNameInputEl.addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); takeNamedSnapshot(); } });
/* Keep the card fresh (new runs, switches, autosaves) without
   tearing down an armed confirm or an in-progress rename. */
setInterval(function () {
  var sec = $wb("snapSection");
  if (!sec || sec.hidden) return;
  if (snapRenamingId || snapDeleteArmedId || snapRestoreArmedId) return;
  var fp = "";
  try {
    fp = JSON.stringify({
      snaps: getSnapshots().map(function (s) { return s.id + "|" + s.name; }),
      runs: (typeof runRecords !== "undefined" ? runRecords : []).map(function (r) { return r.n + "|" + r.status + "|" + r.file; }),
      ws: (typeof workspaceName !== "undefined" ? workspaceName : "")
    });
  } catch (err) { return; }
  if (fp !== snapLastFingerprint) renderSnapshots();
}, 1200);
renderSnapshots();
if (typeof renderLibrarySubtabs === "function") renderLibrarySubtabs();
