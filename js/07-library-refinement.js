
"use strict";
/* ============================================================
   LIBRARY REFINEMENT — subtabs + library export / import.
   1) The Library view is organised into four subtabs — micro
   apps (mapps), pipelines (pipps), parameter sets (parms), and
   workspaces. Each subtab shows only its kind, with its count;
   search / + New / Open / Rename / Delete / Insert keep working
   inside the subtab in front (the library list is filtered by
   the subtab in renderLibrary; the workspaces subtab shows the
   Workspaces card instead). The import/export cards — the
   workspace bundle card, the sync card, and the library
   export/import card — live together in the I/O subtab (the
   "sync" subtab), and the Library Trash has its own subtab at
   the end of the list. The breadcrumb workspace
   switcher is untouched — the workspaces subtab is an
   additional way to browse workspaces, not a replacement.
   2) Library export/import, separate from the workspace bundle:
   export packs the library files themselves (one text file per
   mapp/pipp/parm under library/, namespaced, with version
   metadata in a human-readable manifest.json at the root —
   format "workspace-manifest", formatVersion 1, productName
   display-only) into a ZIP, with a namespace filter (all
   namespaces included by default) and an include-workspaces
   option (off by default). Import is confirm-first and only
   ADDS files whose namespace/name do not conflict; conflicts
   are skipped and listed, the existing file untouched. The
   optional overwrite (off by default) is safe by construction:
   the existing file is moved to the Library Trash first —
   version and contents intact, restorable for 30 days — and
   only then replaced. Imported files are data until inspected;
   nothing runs on import.
   ============================================================ */

/* ---------------- subtabs ---------------- */
function setLibrarySubtab(name) {
  librarySubtab = (name === "pipp" || name === "parm" || name === "cls" || name === "workspaces" || name === "sync" || name === "trash") ? name : "mapp";
  renderLibrarySubtabs();
  renderLibrary();
}
function renderLibrarySubtabs() {
  var counts = { mapp: 0, pipp: 0, parm: 0, cls: 0 };
  if (typeof LIBRARY !== "undefined") LIBRARY.forEach(function (e) { if (counts[e.kind] !== undefined) counts[e.kind]++; });
  var cm = $wb("libTabCountMapp"); if (cm) cm.textContent = String(counts.mapp);
  var cp = $wb("libTabCountPipp"); if (cp) cp.textContent = String(counts.pipp);
  var ca = $wb("libTabCountParm"); if (ca) ca.textContent = String(counts.parm);
  var cc = $wb("libTabCountCls"); if (cc) cc.textContent = String(counts.cls);
  var cw = $wb("libTabCountWorkspaces"); if (cw) cw.textContent = String(typeof workspaces !== "undefined" ? workspaces.length : 0);
  var ct = $wb("libTabCountTrash"); if (ct) ct.textContent = String(typeof LIBRARY_TRASH !== "undefined" ? LIBRARY_TRASH.length : 0);
  document.querySelectorAll(".lib-subtab").forEach(function (b) {
    var on = b.getAttribute("data-libtab") === librarySubtab;
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
  });
  if (typeof renderLibExportNamespaces === "function") renderLibExportNamespaces();
  var isWs = librarySubtab === "workspaces";
  var isSync = librarySubtab === "sync";
  var isTrash = librarySubtab === "trash";
  var wsCard = $wb("wsCardSection"); if (wsCard) wsCard.hidden = !isWs;
  var wsBundle = $wb("wsBundleSection"); if (wsBundle) wsBundle.hidden = !isSync;
  var snapCard = $wb("snapSection"); if (snapCard) snapCard.hidden = !isWs;
  if (isWs && typeof renderSnapshots === "function") renderSnapshots();
  var shareCard = $wb("shareSection"); if (shareCard) shareCard.hidden = !isWs;
  if (isWs && typeof renderShareCard === "function") renderShareCard();
  var syncCard = $wb("syncSection"); if (syncCard) syncCard.hidden = !isSync;
  var ioCard = $wb("libIoSection"); if (ioCard) ioCard.hidden = !isSync;
  var shippedCard = $wb("shippedReimportSection"); if (shippedCard) shippedCard.hidden = !isSync;
  var trashCard = $wb("trashSection"); if (trashCard) trashCard.hidden = !isTrash;
  var libCard = $wb("libCardSection"); if (libCard) libCard.hidden = isWs || isSync || isTrash;
  if (!isWs && !isSync && !isTrash) {
    var title = $wb("libCardTitle");
    if (title) title.textContent = "Library — " + LIB_SUBTAB_LABELS[librarySubtab];
    var cnt = $wb("libCardCount");
    if (cnt) cnt.textContent = counts[librarySubtab] + (counts[librarySubtab] === 1 ? " file" : " files");
    var search = $wb("libSearch");
    if (search) search.placeholder = "Search " + LIB_SUBTAB_LABELS[librarySubtab] + "…";
  }
  if (typeof renderSyncStatus === "function") renderSyncStatus();
}
document.querySelectorAll(".lib-subtab").forEach(function (b) {
  b.addEventListener("click", function () { setLibrarySubtab(b.getAttribute("data-libtab")); });
});

/* ---------------- namespaces ---------------- */
function libraryNamespaceOf(e) {
  if (!e || e.kind === "parm") return "";
  /* The full namespace, nested included (a.b, not just a) —
     read from the file itself, since an id alone cannot say
     where the namespace ends (a.b.foo vs a.Card.label). Each
     nested namespace gets its own export checkbox. */
  try {
    var f = parseFile((typeof sessionOverrides !== "undefined" && sessionOverrides[e.id]) || e.source);
    if (f && f.ns) return f.ns;
  } catch (err) { /* fall through to the root segment */ }
  var i = String(e.id).indexOf(".");
  return i > 0 ? String(e.id).slice(0, i) : "";
}
function libraryNamespaces() {
  var seen = {}, out = [];
  LIBRARY.forEach(function (e) {
    var ns = libraryNamespaceOf(e);
    if (!seen[ns]) { seen[ns] = true; out.push(ns); }
  });
  out.sort(function (a, b) { if (a === "") return 1; if (b === "") return -1; return a < b ? -1 : a > b ? 1 : 0; });
  return out;
}
var libExportExcludedNs = {}; /* namespace -> true when the user unticked it */
var libExportNsSignature = null;
function renderLibExportNamespaces() {
  var wrap = $wb("libExportNsList");
  if (!wrap || typeof LIBRARY === "undefined") return;
  var nss = libraryNamespaces();
  var sig = nss.join("|");
  if (sig === libExportNsSignature) return;
  libExportNsSignature = sig;
  wrap.innerHTML = "";
  if (!nss.length) {
    var p = document.createElement("span");
    p.className = "empty-note";
    p.textContent = "The library is empty — nothing to export yet.";
    wrap.appendChild(p);
    return;
  }
  nss.forEach(function (ns) {
    var lab = document.createElement("label");
    var cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "lib-export-ns";
    cb.setAttribute("data-ns", ns);
    cb.checked = !libExportExcludedNs[ns];
    cb.addEventListener("change", function () {
      if (cb.checked) delete libExportExcludedNs[ns]; else libExportExcludedNs[ns] = true;
    });
    lab.appendChild(cb);
    var span = document.createElement("span");
    span.className = "mono";
    span.textContent = ns === "" ? "(parms — no namespace)" : ns;
    lab.appendChild(span);
    wrap.appendChild(lab);
  });
}
function libExportSelectedNamespaces() {
  return libraryNamespaces().filter(function (ns) { return !libExportExcludedNs[ns]; });
}

/* ---------------- library export ---------------- */
function setLibExportMsg(msg) { var el = $wb("libExportMsg"); if (el) el.textContent = msg || ""; }
function setLibImportMsg(msg) { var el = $wb("libImportMsg"); if (el) el.textContent = msg || ""; }

function buildLibraryExport() {
  if (typeof flushLibrarySave === "function") flushLibrarySave();
  var includeWs = !!($wb("libExportIncludeWs") && $wb("libExportIncludeWs").checked);
  if (includeWs && typeof flushActiveWorkspace === "function") flushActiveWorkspace();
  var selected = libExportSelectedNamespaces();
  var selSet = {};
  selected.forEach(function (ns) { selSet[ns] = true; });
  var items = LIBRARY.filter(function (e) { return !!selSet[libraryNamespaceOf(e)]; });
  var nowIso = new Date().toISOString();
  var refs = items.map(function (e) {
    return {
      kind: e.kind, name: e.id, version: e.version || 1,
      lastModified: e.lastModified || nowIso, file: filePathFor(e.id, e.kind),
      namespace: libraryNamespaceOf(e), group: e.group, desc: e.desc
    };
  });
  var entries = {};
  items.forEach(function (e) { entries["library/" + filePathFor(e.id, e.kind)] = e.source; });
  var wsRecords = [];
  if (includeWs && typeof workspaces !== "undefined") {
    workspaces.forEach(function (r) {
      var rec = { id: r.id, name: r.name, created: r.created, modified: r.modified, lastOpened: r.lastOpened, manifest: r.manifest || null };
      wsRecords.push(rec);
      entries["workspaces/" + bundleSanitize(r.name) + ".json"] = JSON.stringify(rec, null, 2);
    });
  }
  var manifest = {
    format: "workspace-manifest", formatVersion: 1,
    productName: (typeof BRAND !== "undefined" && BRAND.name) ? BRAND.name : "TLRM",
    kind: "library-export", exportedAt: nowIso,
    namespacesIncluded: selected,
    includeWorkspaces: includeWs,
    library: { location: "~/Mapps/library", references: refs },
    libraryFiles: refs,
    workspaces: wsRecords.map(function (r) { return { id: r.id, name: r.name, created: r.created, modified: r.modified, lastOpened: r.lastOpened }; }),
    files: [], artifacts: [], runs: [],
    counts: { libraryFiles: refs.length, workspaces: wsRecords.length }
  };
  var json = JSON.stringify(manifest, null, 2);
  entries["manifest.json"] = json;
  entries["README.txt"] =
    "Library export — " + ((typeof BRAND !== "undefined" && BRAND.name) ? BRAND.name : "TLRM") + "\n" +
    "Manifest: workspace-manifest v1 (manifest.json at the root)\n" +
    "Exported: " + nowIso + "\n" +
    "Namespaces included: " + (selected.map(function (ns) { return ns === "" ? "(parms — no namespace)" : ns; }).join(", ") || "none") + "\n" +
    "Contents: " + refs.length + " library file(s) under library/ (one text file per mapp / pipp / parm, namespaced; version and last-modified for each are in manifest.json)" +
    (includeWs ? ", " + wsRecords.length + " workspace record(s) under workspaces/." : ". Workspaces were not included.") + "\n" +
    "Importing this ZIP only adds files that do not conflict — it never runs anything.\n";
  var bundleJson = { format: "library-bundle", formatVersion: 1, created: nowIso, manifest: manifest, entries: (function () { var e2 = {}; Object.keys(entries).forEach(function (k) { if (k !== "manifest.json") e2[k] = entries[k]; }); return e2; })() };
  return { manifest: manifest, manifestJson: json, entries: entries, bundleJsonText: JSON.stringify(bundleJson, null, 2), counts: manifest.counts, selected: selected, includeWs: includeWs };
}
function exportLibraryZip() {
  if (typeof libraryStorePaused !== "undefined" && libraryStorePaused) { setLibExportMsg("Library saving is paused because the saved library could not be read — resolve that in the banner at the top of the Library card before exporting."); return; }
  var built;
  try { built = buildLibraryExport(); }
  catch (err) { setLibExportMsg("The library export could not be built: " + (err && err.message ? err.message : String(err)) + ". Nothing was downloaded; your library is unchanged."); return; }
  if (!built.counts.libraryFiles && !built.includeWs) {
    setLibExportMsg("Nothing to export — every namespace is unticked. Tick at least one namespace (or include workspaces) and export again.");
    return;
  }
  var names = Object.keys(built.entries).sort(function (a, b) {
    if (a === "manifest.json") return -1;
    if (b === "manifest.json") return 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  var enc = new TextEncoder();
  var blob;
  try { blob = zipCreate(names.map(function (k) { return { name: k, data: enc.encode(built.entries[k]) }; })); }
  catch (err) { setLibExportMsg("The export file could not be packed: " + (err && err.message ? err.message : String(err)) + ". Nothing was downloaded."); return; }
  downloadBlob(blob, "library-export.zip");
  var pv = $wb("libExportPreview");
  if (pv) { pv.hidden = false; pv.value = built.manifestJson; }
  setLibExportMsg("Exported the library as library-export.zip — manifest.json at the root, " + built.counts.libraryFiles +
    " library file(s) from namespace(s) " + (built.selected.map(function (ns) { return ns === "" ? "(parms)" : ns; }).join(", ") || "none") +
    (built.includeWs ? ", plus " + built.counts.workspaces + " workspace record(s)" : ", no workspaces included") +
    ". The manifest is shown above — read it before sending the ZIP anywhere. If the file did not arrive, use Save library-export.zip again in the download bar at the bottom of the screen.");
}
function copyLibraryExportAsText() {
  var built;
  try { built = buildLibraryExport(); }
  catch (err) { setLibExportMsg("The library export text could not be built: " + (err && err.message ? err.message : String(err)) + ". Your library is unchanged."); return; }
  var done = function () {
    var pv = $wb("libExportPreview");
    if (pv) { pv.hidden = false; pv.value = built.manifestJson; }
    setLibExportMsg("Library export text is on the clipboard (manifest + all included files as text). Paste it into Import on another device, or save it as a .json file.");
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(built.bundleJsonText).then(done, function () {
      var pv = $wb("libExportPreview");
      if (pv) { pv.hidden = false; pv.value = built.bundleJsonText; pv.focus(); pv.select(); }
      setLibExportMsg("The clipboard refused the copy — the export text is in the box above instead; select it and copy it by hand.");
    });
  } else {
    var pv2 = $wb("libExportPreview");
    if (pv2) { pv2.hidden = false; pv2.value = built.bundleJsonText; pv2.focus(); pv2.select(); }
    setLibExportMsg("Copy the library export text from the box above (it is selected).");
  }
}

/* ---------------- library import ---------------- */
var pendingLibImport = null;

function libImportItemsFrom(manifest, entries) {
  var refs = [];
  if (manifest) {
    if (Array.isArray(manifest.libraryFiles)) refs = manifest.libraryFiles;
    else if (manifest.library && Array.isArray(manifest.library.references)) refs = manifest.library.references;
  }
  var items = refs.map(function (ref) {
    var copy = null;
    if (entries) {
      if (ref.file && entries["library/" + ref.file] !== undefined) copy = entries["library/" + ref.file];
      else if (ref.file && entries[ref.file] !== undefined) copy = entries[ref.file];
    }
    if (copy === null && typeof ref.content === "string") copy = ref.content;
    var local = (typeof libraryEntry === "function") ? libraryEntry(ref.name) : null;
    var inTrash = (typeof LIBRARY_TRASH !== "undefined") && LIBRARY_TRASH.some(function (x) { return x.id === ref.name; });
    return {
      ref: ref, copy: copy, local: local,
      status: copy === null ? "nocopy" : local ? "conflict" : inTrash ? "trash" : "new"
    };
  });
  var wsRecs = [];
  if (entries) {
    Object.keys(entries).forEach(function (k) {
      if (k.indexOf("workspaces/") !== 0 || !/\.json$/i.test(k)) return;
      try {
        var rec = JSON.parse(entries[k]);
        if (rec && typeof rec.name === "string" && rec.name) wsRecs.push(rec);
      } catch (err) { /* a damaged workspace record is skipped, never fatal */ }
    });
  }
  return { items: items, workspaces: wsRecs };
}
function previewLibImport(manifest, entries, sourceLabel) {
  if (!manifest || typeof manifest !== "object") {
    pendingLibImport = null; renderLibImportPreview(null);
    setLibImportMsg("That import could not be read — it has no manifest. Nothing was changed.");
    return;
  }
  var data = libImportItemsFrom(manifest, entries || {});
  if (!data.items.length && !data.workspaces.length) {
    pendingLibImport = null; renderLibImportPreview(null);
    setLibImportMsg("That file carries no library files (and no workspace records) to import. Nothing was changed.");
    return;
  }
  data.workspaces = data.workspaces.map(function (rec) {
    return { rec: rec, nameTaken: (typeof workspaceNameTaken === "function") ? workspaceNameTaken(rec.name, null) : false };
  });
  pendingLibImport = { manifest: manifest, entries: entries || {}, sourceLabel: sourceLabel, items: data.items, workspaces: data.workspaces, overwrite: false };
  renderLibImportPreview(pendingLibImport);
  setLibImportMsg("Preview ready from " + sourceLabel + " — review it below, then confirm. Nothing has been imported yet.");
}
function previewLibImportText(text, label) {
  if (typeof tryRedirectSharePackage === "function" && tryRedirectSharePackage(text)) return;
  var parsed;
  try { parsed = JSON.parse(text); }
  catch (err) {
    pendingLibImport = null; renderLibImportPreview(null);
    setLibImportMsg("That text is not a library export: it is not valid JSON (" + (err && err.message ? err.message : String(err)) + "). Nothing was changed.");
    return;
  }
  if (parsed && (parsed.format === "library-bundle" || parsed.format === "workspace-bundle") && parsed.manifest) {
    previewLibImport(parsed.manifest, parsed.entries || {}, label);
  } else if (parsed && parsed.format === "workspace-manifest") {
    previewLibImport(parsed, {}, label + " (manifest only — this text carries no file copies, so files cannot be imported from it)");
  } else {
    pendingLibImport = null; renderLibImportPreview(null);
    setLibImportMsg("That text is JSON, but it is not a library export or a workspace bundle (format: " + (parsed && parsed.format ? parsed.format : "unknown") + "). Nothing was changed.");
  }
}
function previewLibImportFile() {
  var input = $wb("libImportFileInput");
  if (!input || !input.files || !input.files.length) { setLibImportMsg("Choose a library export file first."); return; }
  var file = input.files[0];
  var reader = new FileReader();
  reader.onload = function () {
    var buf = reader.result;
    var bytes = new Uint8Array(buf);
    var isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4B && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07);
    if (isZip || /\.zip$/i.test(file.name)) {
      zipRead(buf).then(function (entries) {
        var mj = entries["manifest.json"];
        if (!mj) {
          pendingLibImport = null; renderLibImportPreview(null);
          setLibImportMsg("That ZIP has no manifest.json at its root, so it is not a library export or workspace bundle. Nothing was changed.");
          return;
        }
        var m;
        try { m = JSON.parse(mj); }
        catch (err) {
          pendingLibImport = null; renderLibImportPreview(null);
          setLibImportMsg("That file's manifest.json is not valid JSON. Nothing was changed.");
          return;
        }
        previewLibImport(m, entries, file.name);
      }).catch(function (err) {
        pendingLibImport = null; renderLibImportPreview(null);
        setLibImportMsg("That file could not be read as a library export: " + (err && err.message ? err.message : String(err)) + ". Nothing was changed.");
      });
    } else {
      previewLibImportText(new TextDecoder("utf-8").decode(buf), file.name);
    }
  };
  reader.onerror = function () { setLibImportMsg("That file could not be read. Nothing was changed."); };
  reader.readAsArrayBuffer(file);
}
function renderLibImportPreview(pb) {
  var box = $wb("libImportPreview");
  if (!box) return;
  box.innerHTML = "";
  if (!pb) { box.hidden = true; return; }
  box.hidden = false;
  var newCount = pb.items.filter(function (i) { return i.status === "new"; }).length;
  var conflictCount = pb.items.filter(function (i) { return i.status === "conflict"; }).length;
  var trashCount = pb.items.filter(function (i) { return i.status === "trash"; }).length;
  var nocopyCount = pb.items.filter(function (i) { return i.status === "nocopy"; }).length;
  var wsNew = pb.workspaces.filter(function (w) { return !w.nameTaken; }).length;
  var wsSkip = pb.workspaces.length - wsNew;
  var head = document.createElement("div");
  head.style.cssText = "font-size:13.5px;font-weight:700";
  head.textContent = "Library import preview — from " + pb.sourceLabel;
  box.appendChild(head);
  var counts = document.createElement("div");
  counts.className = "library-note";
  counts.id = "libImportCounts";
  counts.textContent = pb.items.length + " library file(s) in the package: " + newCount + " new (will be added), " +
    conflictCount + " conflicting, " + trashCount + " in the Library Trash, " + nocopyCount + " with no copy included" +
    (pb.workspaces.length ? " · " + pb.workspaces.length + " workspace record(s): " + wsNew + " new, " + wsSkip + " name conflict(s) skipped" : " · no workspace records in this package") + ".";
  box.appendChild(counts);
  var plan = document.createElement("div");
  plan.className = "status-text " + (pb.overwrite && conflictCount ? "dep" : "ok");
  plan.id = "libImportPlan";
  plan.textContent = pb.overwrite
    ? (conflictCount
        ? "Overwrite is ON: these " + conflictCount + " existing file(s) will be replaced — " + pb.items.filter(function (i) { return i.status === "conflict"; }).map(function (i) { return i.ref.name + " (local v" + (i.local.version || 1) + " → package v" + (i.ref.version || 1) + ")"; }).join(", ") + ". Each existing file is moved to the Library Trash first, with its version and contents intact, restorable for 30 days — nothing is lost."
        : "Overwrite is ON, but there are no conflicting library files, so nothing will be overwritten.")
    : (conflictCount
        ? "Conflicting file(s) will be SKIPPED and left untouched: " + pb.items.filter(function (i) { return i.status === "conflict"; }).map(function (i) { return i.ref.name; }).join(", ") + "."
        : "No conflicts — every file with a copy in this package will be added.");
  box.appendChild(plan);
  if (pb.items.length) {
    var table = document.createElement("table");
    table.className = "bundle-table";
    var thead = document.createElement("thead");
    var hr = document.createElement("tr");
    ["Library file", "Package", "Here", "On import"].forEach(function (t) { var th = document.createElement("th"); th.textContent = t; hr.appendChild(th); });
    thead.appendChild(hr); table.appendChild(thead);
    var tbody = document.createElement("tbody");
    pb.items.forEach(function (it) {
      var tr = document.createElement("tr");
      var tdName = document.createElement("td"); tdName.className = "mono"; tdName.textContent = it.ref.name;
      var tdPkg = document.createElement("td"); tdPkg.textContent = (it.ref.kind || "") + " · v" + (it.ref.version || 1);
      var tdHere = document.createElement("td");
      var flag = document.createElement("span");
      if (it.status === "new") { flag.className = "bundle-flag ok"; flag.textContent = "Not here"; }
      else if (it.status === "conflict") { flag.className = "bundle-flag diff"; flag.textContent = "Already here at v" + (it.local.version || 1); }
      else if (it.status === "trash") { flag.className = "bundle-flag missing"; flag.textContent = "In the Library Trash"; }
      else { flag.className = "bundle-flag missing"; flag.textContent = it.local ? "Already here at v" + (it.local.version || 1) : "Not here"; }
      tdHere.appendChild(flag);
      var tdAct = document.createElement("td");
      tdAct.className = "lib-import-action";
      tdAct.textContent = it.status === "new" ? "Will be added at v" + (it.ref.version || 1) + "."
        : it.status === "conflict" ? (pb.overwrite
            ? "Will OVERWRITE local v" + (it.local.version || 1) + " — the existing file goes to the Library Trash first (restorable 30 days), then the package copy (v" + (it.ref.version || 1) + ") takes its place."
            : "Skipped — the existing file stays exactly as it is.")
        : it.status === "trash" ? "Skipped — a file with this name is in the Library Trash; restore it from there or rename it first."
        : "Cannot be imported — this package includes no copy of the file's contents.";
      tr.appendChild(tdName); tr.appendChild(tdPkg); tr.appendChild(tdHere); tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    box.appendChild(table);
  }
  if (pb.workspaces.length) {
    var wsHead = document.createElement("div");
    wsHead.style.cssText = "font-weight:700;margin-top:10px;font-size:13px";
    wsHead.textContent = "Workspace records in this package";
    box.appendChild(wsHead);
    var wsList = document.createElement("div");
    wsList.className = "library-note";
    wsList.textContent = pb.workspaces.map(function (w) {
      return w.rec.name + (w.nameTaken ? " — a workspace with this name already exists here, so it will be SKIPPED (workspaces are never overwritten)" : " — will be added as a new workspace");
    }).join(" · ");
    box.appendChild(wsList);
  }
  var owLab = document.createElement("label");
  owLab.className = "lib-ie-toggle";
  var owCb = document.createElement("input");
  owCb.type = "checkbox";
  owCb.id = "libImportOverwrite";
  owCb.checked = !!pb.overwrite;
  owCb.addEventListener("change", function () { pb.overwrite = owCb.checked; renderLibImportPreview(pb); });
  owLab.appendChild(owCb);
  var owSpan = document.createElement("span");
  owSpan.textContent = "Overwrite conflicting library files";
  var owHint = document.createElement("span");
  owHint.className = "hint";
  owHint.textContent = "Off by default. When on, a conflicting file is replaced only after the existing file is moved to the Library Trash (version and contents intact, restorable for 30 days). Workspaces are never overwritten.";
  owSpan.appendChild(owHint);
  owLab.appendChild(owSpan);
  box.appendChild(owLab);
  var safe = document.createElement("div");
  safe.className = "library-note";
  safe.textContent = "Imported files are data until inspected — nothing runs on import. After importing, open a file, look at it, then Run when you are ready.";
  box.appendChild(safe);
  var actions = document.createElement("div");
  actions.className = "lib-actions";
  var confirmBtn = document.createElement("button");
  confirmBtn.type = "button";
  confirmBtn.className = "btn primary";
  confirmBtn.id = "libImportConfirmBtn";
  confirmBtn.textContent = "Import into the library — do not run anything";
  confirmBtn.addEventListener("click", confirmLibImport);
  var cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "btn";
  cancelBtn.id = "libImportCancelBtn";
  cancelBtn.textContent = "Cancel import";
  cancelBtn.addEventListener("click", function () {
    pendingLibImport = null;
    renderLibImportPreview(null);
    setLibImportMsg("Import cancelled — nothing was changed.");
  });
  actions.appendChild(confirmBtn); actions.appendChild(cancelBtn);
  box.appendChild(actions);
}
function confirmLibImport() {
  var pb = pendingLibImport;
  if (!pb) return;
  if (typeof libraryWritesPaused === "function" && libraryWritesPaused()) {
    setLibImportMsg("Library saving is paused because the saved library could not be read — nothing was imported. Resolve that in the banner at the top of the Library card first.");
    return;
  }
  var now = new Date();
  var nowIso = now.toISOString();
  var added = [], overwritten = [], skipped = [], overwrittenIds = [];
  pb.items.forEach(function (it) {
    if (it.copy === null) { skipped.push(it.ref.name + " (no copy in the package)"); return; }
    var local = libraryEntry(it.ref.name);
    if (!local) {
      if (LIBRARY_TRASH.some(function (x) { return x.id === it.ref.name; })) { skipped.push(it.ref.name + " (in the Library Trash)"); return; }
      LIBRARY.push({
        id: it.ref.name, kind: it.ref.kind || "mapp",
        group: it.ref.group || defaultGroupFor(it.ref.kind || "mapp"),
        desc: it.ref.desc || "Imported from a library export (" + pb.sourceLabel + ").",
        source: it.copy, originalSource: it.copy,
        version: (typeof it.ref.version === "number" && it.ref.version >= 1) ? it.ref.version : 1,
        lastModified: it.ref.lastModified || nowIso, status: null
      });
      added.push(it.ref.name + " (new, v" + (it.ref.version || 1) + ")");
      return;
    }
    if (!pb.overwrite) { skipped.push(it.ref.name + " (conflict — existing v" + (local.version || 1) + " left untouched)"); return; }
    /* Safe overwrite: the existing file goes to the Library
       Trash FIRST, with its version and contents intact, and
       only then is it replaced. If anything below threw, the
       trash copy would still be there to restore. */
    var oldVersion = local.version || 1;
    LIBRARY_TRASH.unshift({
      id: local.id, kind: local.kind, group: local.group, desc: local.desc, source: local.source,
      originalSource: local.originalSource || local.source,
      version: oldVersion, lastModified: local.lastModified || nowIso,
      status: local.status || null,
      deletedAt: nowIso,
      restoreBy: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString()
    });
    local.source = it.copy;
    local.originalSource = it.copy;
    local.kind = it.ref.kind || local.kind;
    local.version = (typeof it.ref.version === "number" && it.ref.version >= 1) ? it.ref.version : 1;
    local.lastModified = it.ref.lastModified || nowIso;
    if (typeof sessionOverrides !== "undefined" && sessionOverrides[it.ref.name] !== undefined) delete sessionOverrides[it.ref.name];
    overwrittenIds.push(it.ref.name);
    overwritten.push(it.ref.name + " (local v" + oldVersion + " moved to the Library Trash, replaced by package v" + (it.ref.version || 1) + ")");
  });
  var wsAdded = [], wsSkipped = [];
  pb.workspaces.forEach(function (w) {
    if (workspaceNameTaken(w.rec.name, null)) { wsSkipped.push(w.rec.name); return; }
    var rec = {
      id: (w.rec.id && !workspaceRecord(w.rec.id)) ? w.rec.id : newWorkspaceId(),
      name: w.rec.name,
      created: w.rec.created || nowIso, modified: w.rec.modified || nowIso,
      lastOpened: w.rec.lastOpened || nowIso,
      manifest: (w.rec.manifest && typeof w.rec.manifest === "object") ? w.rec.manifest : null,
      sizeBytes: 0
    };
    if (rec.manifest && rec.manifest.workspace) { rec.manifest.workspace.id = rec.id; rec.manifest.workspace.name = rec.name; }
    try { rec.sizeBytes = rec.manifest ? byteLength(JSON.stringify(rec.manifest)) : 0; } catch (err) { rec.sizeBytes = 0; }
    workspaces.push(rec);
    wsAdded.push(rec.name);
  });
  /* If the file open in the editor was just overwritten, the
     editor still shows the OLD text — and the library
     write-through would commit that stale text right back over
     the imported copy on the next save. Reload the editor from
     the replaced library entry so what is on screen IS the
     imported file. */
  if (typeof currentId !== "undefined" && currentId && overwrittenIds.indexOf(currentId) >= 0) {
    var curEntry = libraryEntry(currentId);
    if (curEntry && typeof editorEl !== "undefined" && editorEl) {
      editorEl.value = curEntry.source;
      if (typeof onEditorChange === "function") onEditorChange(true);
    }
  }
  if (added.length || overwritten.length) {
    refreshAllStatuses();
    persistLibraryStore();
    renderLibraryStoreNote();
  }
  if (wsAdded.length) { persistWorkspaces(); renderWorkspaces(); }
  renderLibrary();
  renderTrash();
  if (typeof updateBadges === "function") updateBadges();
  var summary = "Library import from " + pb.sourceLabel + " complete. " +
    (added.length ? "Added: " + added.join("; ") + ". " : "Nothing new was added. ") +
    (overwritten.length ? "Overwritten (old copies preserved in the Library Trash): " + overwritten.join("; ") + ". " : "") +
    (skipped.length ? "Skipped: " + skipped.join("; ") + ". " : "") +
    (wsAdded.length ? "Workspaces added: " + wsAdded.join(", ") + ". " : "") +
    (wsSkipped.length ? "Workspaces skipped (name already exists): " + wsSkipped.join(", ") + ". " : "") +
    "Nothing was run — inspect the files, then Run when you are ready.";
  pendingLibImport = null;
  renderLibImportPreview(null);
  var fi = $wb("libImportFileInput");
  if (fi) fi.value = "";
  setLibImportMsg(summary);
  if (typeof setLibraryNotice === "function") setLibraryNotice(summary);
}

/* ============================================================
   SHIPPED LIBRARY — RE-IMPORT (Step 15, spec §10)
   A thin wrapper over the library-import machinery above: the
   source is the seed library built into this page
   (shippedLibrarySeed, captured before the saved library could
   replace it), not a picked file. Confirm-first preview, per-file
   New / Same / Different / Yours-only status, trash-first
   overwrite, nothing runs on import — the same safety rules as
   confirmLibImport, with the differences §10 requires: New files
   are ticked by default and added at v1; a Different file is
   replaced only via its own per-file "Overwrite my copy" box
   (off by default), and its version then advances by exactly 1;
   a shipped file in the Library Trash is never resurrected.
   ============================================================ */
var pendingShippedReimport = null;
var SHIPPED_REIMPORT_KEY = "app.libraryReimport.v1";

function setShippedReimportMsg(msg) { var el = $wb("shippedReimportMsg"); if (el) el.textContent = msg || ""; }
function lastShippedReimportRecord() {
  try {
    var raw = localStorage.getItem(SHIPPED_REIMPORT_KEY);
    if (!raw) return null;
    var rec = JSON.parse(raw);
    return (rec && typeof rec.at === "string") ? rec : null;
  } catch (err) { return null; }
}
function recordShippedReimport(rec) {
  try { localStorage.setItem(SHIPPED_REIMPORT_KEY, JSON.stringify(rec)); } catch (err) { /* the Library note below still reports it for this session */ }
  renderShippedReimportLast();
}
function shippedReimportNoteText() {
  var rec = lastShippedReimportRecord();
  if (!rec) return "";
  return " Last shipped-library re-import: " + fmtLibraryDateTime(rec.at) + " — " +
    (rec.added ? rec.added.length : 0) + " added, " + (rec.overwritten ? rec.overwritten.length : 0) + " overwritten; nothing ran.";
}
function renderShippedReimportLast() {
  var el = $wb("shippedReimportLast");
  if (!el) return;
  var rec = lastShippedReimportRecord();
  el.textContent = rec
    ? "Last re-import of the shipped library: " + fmtLibraryDateTime(rec.at) + " — " +
      (rec.added && rec.added.length ? "added " + rec.added.join(", ") : "nothing added") + "; " +
      (rec.overwritten && rec.overwritten.length ? "overwritten " + rec.overwritten.join(", ") : "nothing overwritten") +
      ". Nothing ran on import."
    : "No re-import of the shipped library has been recorded on this device yet.";
}

function buildShippedReimportPreview() {
  if (typeof libraryWritesPaused === "function" && libraryWritesPaused()) {
    pendingShippedReimport = null;
    renderShippedReimportPreview(null);
    setShippedReimportMsg("Library saving is paused because the saved library could not be read — nothing was changed. Resolve that in the banner at the top of the Library card first.");
    return;
  }
  /* §10.1.3: the in-memory library is the one compared — flush
     the current state first, so a pending editor draft is part
     of what "your copy" means in the table below. */
  if (typeof flushLibrarySave === "function") flushLibrarySave();
  var shippedIds = {};
  var items = shippedLibrarySeed.map(function (s) {
    shippedIds[s.id] = true;
    var local = libraryEntry(s.id);
    var inTrash = (typeof LIBRARY_TRASH !== "undefined") && LIBRARY_TRASH.some(function (x) { return x.id === s.id; });
    var status;
    if (local) status = (local.source === s.source) ? "same" : "different";
    else if (inTrash) status = "trash";
    else status = "new";
    return { shipped: s, local: local, status: status, include: status === "new", overwrite: false };
  });
  var yoursOnly = LIBRARY.filter(function (e) { return !shippedIds[e.id]; }).map(function (e) {
    return { id: e.id, kind: e.kind, version: e.version || 1 };
  });
  /* Shipped files from an older build that are no longer shipped
     and now sit only in the Trash are yours-only too — listed,
     never touched. */
  var trashOnly = [];
  if (typeof LIBRARY_TRASH !== "undefined") {
    LIBRARY_TRASH.forEach(function (t) {
      if (!shippedIds[t.id] && !libraryEntry(t.id)) trashOnly.push({ id: t.id, kind: t.kind, version: t.version || 1 });
    });
  }
  pendingShippedReimport = { items: items, yoursOnly: yoursOnly, trashOnly: trashOnly };
  renderShippedReimportPreview(pendingShippedReimport);
  setShippedReimportMsg("Preview ready — review the shipped library below, then confirm. Nothing has been changed yet, and nothing will run on re-import.");
}
function renderShippedReimportPreview(pb) {
  var box = $wb("shippedReimportPreview");
  if (!box) return;
  box.innerHTML = "";
  if (!pb) { box.hidden = true; return; }
  box.hidden = false;
  var newCount = pb.items.filter(function (i) { return i.status === "new"; }).length;
  var sameCount = pb.items.filter(function (i) { return i.status === "same"; }).length;
  var diffCount = pb.items.filter(function (i) { return i.status === "different"; }).length;
  var trashCount = pb.items.filter(function (i) { return i.status === "trash"; }).length;
  var willAdd = pb.items.filter(function (i) { return i.status === "new" && i.include; }).length;
  var willOverwrite = pb.items.filter(function (i) { return i.status === "different" && i.overwrite; }).length;
  var head = document.createElement("div");
  head.style.cssText = "font-size:13.5px;font-weight:700";
  head.textContent = "Shipped library — re-import preview";
  box.appendChild(head);
  var counts = document.createElement("div");
  counts.className = "library-note";
  counts.id = "shippedReimportCounts";
  counts.textContent = pb.items.length + " shipped file(s): " + newCount + " new, " + sameCount + " same, " +
    diffCount + " different, " + trashCount + " in the Library Trash" +
    (pb.yoursOnly.length ? " · " + pb.yoursOnly.length + " file(s) are yours only (listed below, never touched)" : " · no files are yours only") + ". " +
    "Every shipped file is v1 as shipped; the shipped copy has no last-modified date, so the comparison is by content, not by date.";
  box.appendChild(counts);
  var plan = document.createElement("div");
  plan.className = "status-text " + (willOverwrite ? "dep" : "ok");
  plan.id = "shippedReimportPlan";
  plan.textContent = (willAdd || willOverwrite)
    ? "Confirming will add " + willAdd + " new file(s) at v1" +
      (willOverwrite ? " and overwrite " + willOverwrite + " file(s) — each overwritten file's current copy goes to the Library Trash first (version and contents intact, restorable for 30 days), and its version advances by 1" : "") +
      ". Nothing else changes, and nothing runs on re-import."
    : "Nothing is ticked to add or overwrite — confirming will change nothing. Tick a New file to add it, or a Different file's “Overwrite my copy” box to replace it.";
  box.appendChild(plan);
  var table = document.createElement("table");
  table.className = "bundle-table";
  var thead = document.createElement("thead");
  var hr = document.createElement("tr");
  ["File", "Shipped", "Yours", "Status", "On re-import"].forEach(function (t) { var th = document.createElement("th"); th.textContent = t; hr.appendChild(th); });
  thead.appendChild(hr); table.appendChild(thead);
  var tbody = document.createElement("tbody");
  pb.items.forEach(function (it) {
    var tr = document.createElement("tr");
    var tdName = document.createElement("td"); tdName.className = "mono"; tdName.textContent = it.shipped.id;
    var tdShip = document.createElement("td"); tdShip.textContent = (it.shipped.kind || "") + " · v1";
    var tdHere = document.createElement("td"); tdHere.textContent = it.local ? "v" + (it.local.version || 1) : "—";
    var tdStatus = document.createElement("td");
    var flag = document.createElement("span");
    if (it.status === "new") { flag.className = "bundle-flag ok"; flag.textContent = "New"; }
    else if (it.status === "same") { flag.className = "bundle-flag ok"; flag.textContent = "Same"; }
    else if (it.status === "different") { flag.className = "bundle-flag diff"; flag.textContent = "Different"; }
    else { flag.className = "bundle-flag missing"; flag.textContent = "In the Library Trash"; }
    tdStatus.appendChild(flag);
    var tdAct = document.createElement("td");
    tdAct.className = "lib-import-action";
    if (it.status === "new") {
      var labN = document.createElement("label");
      labN.style.cssText = "display:flex;gap:6px;align-items:flex-start;cursor:pointer";
      var cbN = document.createElement("input");
      cbN.type = "checkbox";
      cbN.checked = !!it.include;
      cbN.setAttribute("aria-label", "Import " + it.shipped.id);
      cbN.addEventListener("change", function () { it.include = cbN.checked; renderShippedReimportPreview(pb); });
      labN.appendChild(cbN);
      var spN = document.createElement("span");
      spN.textContent = it.include ? "Will be added at v1." : "Not ticked — will not be added.";
      labN.appendChild(spN);
      tdAct.appendChild(labN);
    } else if (it.status === "same") {
      var labS = document.createElement("label");
      labS.style.cssText = "display:flex;gap:6px;align-items:flex-start;cursor:pointer";
      var cbS = document.createElement("input");
      cbS.type = "checkbox";
      cbS.checked = !!it.include;
      cbS.setAttribute("aria-label", "Re-import " + it.shipped.id + " (identical — nothing to do)");
      cbS.addEventListener("change", function () { it.include = cbS.checked; renderShippedReimportPreview(pb); });
      labS.appendChild(cbS);
      var spS = document.createElement("span");
      spS.textContent = "Identical to your copy — nothing to do; ticking it changes nothing.";
      labS.appendChild(spS);
      tdAct.appendChild(labS);
    } else if (it.status === "different") {
      var wrapD = document.createElement("div");
      var labD = document.createElement("label");
      labD.style.cssText = "display:flex;gap:6px;align-items:flex-start;cursor:pointer";
      var cbD = document.createElement("input");
      cbD.type = "checkbox";
      cbD.checked = !!it.include;
      cbD.setAttribute("aria-label", "Select " + it.shipped.id);
      cbD.addEventListener("change", function () { it.include = cbD.checked; renderShippedReimportPreview(pb); });
      labD.appendChild(cbD);
      var spD = document.createElement("span");
      spD.textContent = "Your copy differs from the shipped copy (you edited it, or the shipped file changed since you last imported it). Unticked files are left exactly as they are.";
      labD.appendChild(spD);
      wrapD.appendChild(labD);
      var labO = document.createElement("label");
      labO.style.cssText = "display:flex;gap:6px;align-items:flex-start;cursor:pointer;margin-top:4px";
      var cbO = document.createElement("input");
      cbO.type = "checkbox";
      cbO.checked = !!it.overwrite;
      cbO.setAttribute("aria-label", "Overwrite my copy of " + it.shipped.id + " with the shipped copy");
      cbO.addEventListener("change", function () { it.overwrite = cbO.checked; renderShippedReimportPreview(pb); });
      labO.appendChild(cbO);
      var spO = document.createElement("span");
      spO.textContent = it.overwrite
        ? "Overwrite my copy — will OVERWRITE your v" + (it.local.version || 1) + ": your current copy goes to the Library Trash first (restorable 30 days), then the shipped copy replaces it as v" + ((it.local.version || 1) + 1) + "."
        : "Overwrite my copy — off by default, and the only way this file is replaced. Your current copy goes to the Library Trash first.";
      labO.appendChild(spO);
      wrapD.appendChild(labO);
      tdAct.appendChild(wrapD);
    } else {
      tdAct.textContent = "In the Library Trash — restore it from there; re-import does not bring trashed files back.";
    }
    tr.appendChild(tdName); tr.appendChild(tdShip); tr.appendChild(tdHere); tr.appendChild(tdStatus); tr.appendChild(tdAct);
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  box.appendChild(table);
  if (pb.yoursOnly.length || pb.trashOnly.length) {
    var yoHead = document.createElement("div");
    yoHead.style.cssText = "font-weight:700;margin-top:10px;font-size:13px";
    yoHead.textContent = "Yours only — not in the shipped library, never touched";
    box.appendChild(yoHead);
    var yoList = document.createElement("div");
    yoList.className = "library-note";
    var parts = pb.yoursOnly.map(function (y) { return y.id + " (" + y.kind + " · v" + y.version + ")"; });
    pb.trashOnly.forEach(function (y) { parts.push(y.id + " (" + y.kind + " · v" + y.version + ", in the Library Trash)"); });
    yoList.textContent = parts.join(" · ");
    box.appendChild(yoList);
  }
  var safe = document.createElement("div");
  safe.className = "library-note";
  safe.textContent = "An existing file is never silently overwritten. Imported files are data until inspected — nothing runs on re-import. After importing, open a file, look at it, then Run when you are ready.";
  box.appendChild(safe);
  var actions = document.createElement("div");
  actions.className = "lib-actions";
  var confirmBtn = document.createElement("button");
  confirmBtn.type = "button";
  confirmBtn.className = "btn primary";
  confirmBtn.id = "shippedReimportConfirmBtn";
  confirmBtn.textContent = "Re-import the shipped library — do not run anything";
  confirmBtn.addEventListener("click", confirmShippedReimport);
  var cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "btn";
  cancelBtn.id = "shippedReimportCancelBtn";
  cancelBtn.textContent = "Cancel re-import";
  cancelBtn.addEventListener("click", function () {
    pendingShippedReimport = null;
    renderShippedReimportPreview(null);
    setShippedReimportMsg("Re-import cancelled — nothing was changed.");
  });
  actions.appendChild(confirmBtn); actions.appendChild(cancelBtn);
  box.appendChild(actions);
}
function confirmShippedReimport() {
  var pb = pendingShippedReimport;
  if (!pb) return;
  if (typeof libraryWritesPaused === "function" && libraryWritesPaused()) {
    setShippedReimportMsg("Library saving is paused because the saved library could not be read — nothing was imported. Resolve that in the banner at the top of the Library card first.");
    return;
  }
  var now = new Date();
  var nowIso = now.toISOString();
  var added = [], overwritten = [], overwrittenIds = [];
  pb.items.forEach(function (it) {
    if (it.status === "new" && it.include) {
      if (libraryEntry(it.shipped.id)) return; /* appeared since the preview — never overwrite */
      if (LIBRARY_TRASH.some(function (x) { return x.id === it.shipped.id; })) return; /* never resurrect a trashed file */
      LIBRARY.push({
        id: it.shipped.id, kind: it.shipped.kind || "mapp",
        group: it.shipped.group || defaultGroupFor(it.shipped.kind || "mapp"),
        desc: it.shipped.desc || "",
        source: it.shipped.source, originalSource: it.shipped.source,
        version: 1, lastModified: nowIso, status: null
      });
      added.push(it.shipped.id);
      return;
    }
    if (it.status === "different" && it.overwrite) {
      var local = libraryEntry(it.shipped.id);
      if (!local) return;
      if (local.source === it.shipped.source) return; /* became identical since the preview */
      /* Trash-first overwrite, exactly as the library-import
         path: the current copy lands in the Library Trash with
         its version and contents intact BEFORE the shipped copy
         replaces it. The replaced file's version advances by
         exactly 1 — the normal write-through rule. */
      var oldVersion = local.version || 1;
      LIBRARY_TRASH.unshift({
        id: local.id, kind: local.kind, group: local.group, desc: local.desc, source: local.source,
        originalSource: local.originalSource || local.source,
        version: oldVersion, lastModified: local.lastModified || nowIso,
        status: local.status || null,
        deletedAt: nowIso,
        restoreBy: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString()
      });
      local.source = it.shipped.source;
      local.originalSource = it.shipped.source;
      local.kind = it.shipped.kind || local.kind;
      local.group = it.shipped.group || local.group;
      local.desc = it.shipped.desc || local.desc;
      local.version = oldVersion + 1;
      local.lastModified = nowIso;
      if (typeof sessionOverrides !== "undefined" && sessionOverrides[it.shipped.id] !== undefined) delete sessionOverrides[it.shipped.id];
      overwrittenIds.push(it.shipped.id);
      overwritten.push(it.shipped.id + " (v" + oldVersion + " → v" + local.version + ")");
    }
  });
  /* If the file open in the editor was just overwritten, reload
     the editor from the replaced entry — the same stale-editor
     guard as confirmLibImport — so the write-through cannot
     commit the old text back over the shipped copy. */
  if (typeof currentId !== "undefined" && currentId && overwrittenIds.indexOf(currentId) >= 0) {
    var curEntry = libraryEntry(currentId);
    if (curEntry && typeof editorEl !== "undefined" && editorEl) {
      editorEl.value = curEntry.source;
      if (typeof onEditorChange === "function") onEditorChange(true);
    }
  }
  if (added.length || overwritten.length) {
    refreshAllStatuses();
    persistLibraryStore();
  }
  /* Record the re-import (§10.1.5): date, what was added, what
     was overwritten, and that nothing ran. Shown in the Library
     store note and in this card. */
  recordShippedReimport({ at: nowIso, added: added.slice(), overwritten: overwritten.slice(), ranNothing: true });
  renderLibraryStoreNote();
  renderLibrary();
  renderTrash();
  if (typeof updateBadges === "function") updateBadges();
  if (typeof renderLibrarySubtabs === "function") renderLibrarySubtabs();
  var summary = "Shipped library re-import complete. " +
    (added.length ? "Added at v1: " + added.join(", ") + ". " : "Nothing new was added. ") +
    (overwritten.length ? "Overwritten (old copies preserved in the Library Trash): " + overwritten.join("; ") + ". " : "") +
    "Nothing was run — inspect the files, then Run when you are ready.";
  pendingShippedReimport = null;
  renderShippedReimportPreview(null);
  setShippedReimportMsg(summary);
  if (typeof setLibraryNotice === "function") setLibraryNotice(summary);
}
var shippedReimportBtn = $wb("shippedReimportBtn");
if (shippedReimportBtn) shippedReimportBtn.addEventListener("click", buildShippedReimportPreview);
renderShippedReimportLast();

/* ---------------- library refinement wiring ---------------- */
var libExportBtn = $wb("libExportBtn");
if (libExportBtn) libExportBtn.addEventListener("click", exportLibraryZip);
var libExportCopyBtn = $wb("libExportCopyBtn");
if (libExportCopyBtn) libExportCopyBtn.addEventListener("click", copyLibraryExportAsText);
var libImportFilePreviewBtn = $wb("libImportFilePreviewBtn");
if (libImportFilePreviewBtn) libImportFilePreviewBtn.addEventListener("click", previewLibImportFile);
var libImportPastePreviewBtn = $wb("libImportPastePreviewBtn");
if (libImportPastePreviewBtn) libImportPastePreviewBtn.addEventListener("click", function () {
  var ta = $wb("libImportPasteInput");
  var text = ta ? ta.value : "";
  if (!text.trim()) { setLibImportMsg("Paste library export text first."); return; }
  previewLibImportText(text, "pasted text");
});
renderLibrarySubtabs();
renderLibExportNamespaces();
renderLibrary();
