
"use strict";
/* ============================================================
   BUNDLE EXPORT / IMPORT — Phase 1, piece 4.
   One archive per workspace (decision D3): a plain ZIP with a
   human-readable manifest.json at its root (manifest schema v1),
   the workspace's own files, bench artifacts, run history, and
   editor session, plus references to the shared library files
   it uses — with their versions — and a copy of each referenced
   library file under library/ as an OFFERED payload only. The
   workspace references the library; it never owns those files,
   and importing a bundle never applies a library copy silently:
   missing or different-version files are flagged in the import
   preview, and a different-version copy is only applied when
   ticked, after the current local copy is moved to the Library
   Trash (restorable 30 days). A workspace-name conflict never
   overwrites: the import lands as a clearly named copy.
   Imported bundles are data until inspected and never auto-run
   (plan p. 12): import only creates the workspace and, when
   chosen, library files — nothing runs. The first run of
   imported code is an explicit Run by the person.
   No dependency: the ZIP writer/reader below is plain JS
   (stored entries; deflate entries are read back with
   DecompressionStream where the browser provides it), so
   export/import work offline from a file:// page.
   ============================================================ */
var lastBundleJsonText = "";
var pendingBundle = null;

function bundleSanitize(name) {
  return String(name || "workspace").replace(/[^A-Za-z0-9_.-]+/g, "-").replace(/^-+|-+$/g, "") || "workspace";
}
function bundleZipFileName() {
  return bundleSanitize(workspaceName) + ".zip";
}
function downloadBlob(blob, filename) {
  /* Step 15 (§9): the binary half of the shared download
     mechanism — see offerDownload where downloadFile is defined.
     The blob is kept with a persistent Save again button, the
     save picker is used on Save again where supported, and the
     blob URL stays alive until the file is saved or replaced. */
  offerDownload(blob, filename);
}
function artifactTypeLabel(v) {
  if (Array.isArray(v)) {
    if (!v.length) return "lst";
    if (v.every(function (x) { return x && typeof x === "object" && !Array.isArray(x); })) return "lst row";
    if (v.every(function (x) { return typeof x === "string"; })) return "lst str";
    if (v.every(function (x) { return typeof x === "number"; })) return "lst int";
    return "lst";
  }
  if (v && typeof v === "object") return "row";
  return typeof v;
}

/* ---------------- minimal ZIP (stored entries) ---------------- */
var CRC_TABLE = null;
function crc32Bytes(bytes) {
  if (!CRC_TABLE) {
    CRC_TABLE = [];
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      CRC_TABLE[n] = c >>> 0;
    }
  }
  var crc = 0xFFFFFFFF;
  for (var i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function u16(v) { return [v & 0xFF, (v >> 8) & 0xFF]; }
function u32(v) { return [v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF, (v >> 24) & 0xFF]; }
function concatBytes(parts) {
  var len = 0;
  parts.forEach(function (p) { len += p.length; });
  var out = new Uint8Array(len), off = 0;
  parts.forEach(function (p) { out.set(p, off); off += p.length; });
  return out;
}
function zipCreate(fileList) {
  /* fileList: [{name, data: Uint8Array}] — stored (method 0), UTF-8 names. */
  var now = new Date();
  var dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
  var dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;
  var enc = new TextEncoder();
  var localParts = [], centralParts = [], offset = 0;
  fileList.forEach(function (f) {
    var nameBytes = enc.encode(f.name);
    var crc = crc32Bytes(f.data);
    var local = concatBytes([
      new Uint8Array([0x50, 0x4B, 0x03, 0x04]),
      new Uint8Array(u16(20).concat(u16(0x0800), u16(0), u16(dosTime), u16(dosDate), u32(crc), u32(f.data.length), u32(f.data.length), u16(nameBytes.length), u16(0))),
      nameBytes, f.data
    ]);
    localParts.push(local);
    var central = concatBytes([
      new Uint8Array([0x50, 0x4B, 0x01, 0x02]),
      new Uint8Array(u16(20).concat(u16(20), u16(0x0800), u16(0), u16(dosTime), u16(dosDate), u32(crc), u32(f.data.length), u32(f.data.length), u16(nameBytes.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset))),
      nameBytes
    ]);
    centralParts.push(central);
    offset += local.length;
  });
  var central = concatBytes(centralParts);
  var eocd = concatBytes([
    new Uint8Array([0x50, 0x4B, 0x05, 0x06]),
    new Uint8Array(u16(0).concat(u16(0), u16(fileList.length), u16(fileList.length), u32(central.length), u32(offset), u16(0)))
  ]);
  return new Blob([concatBytes(localParts.concat([central, eocd]))], { type: "application/zip" });
}
async function zipRead(buf) {
  var bytes = new Uint8Array(buf);
  var dec = new TextDecoder("utf-8");
  var dv = new DataView(buf);
  var eocd = -1;
  for (var i = bytes.length - 22; i >= 0 && i >= bytes.length - 65557; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4B && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a ZIP archive (no end-of-central-directory record found)");
  var total = dv.getUint16(eocd + 10, true);
  var cdOff = dv.getUint32(eocd + 16, true);
  var out = {}, p = cdOff;
  for (var n = 0; n < total; n++) {
    if (dv.getUint32(p, true) !== 0x02014B50) throw new Error("the ZIP central directory is damaged at entry " + (n + 1));
    var method = dv.getUint16(p + 10, true);
    var crc = dv.getUint32(p + 16, true);
    var compSize = dv.getUint32(p + 20, true);
    var uncompSize = dv.getUint32(p + 24, true);
    var nameLen = dv.getUint16(p + 28, true);
    var extraLen = dv.getUint16(p + 30, true);
    var commentLen = dv.getUint16(p + 32, true);
    var localOff = dv.getUint32(p + 42, true);
    var name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (name.charAt(0) === "/" || name.indexOf("..") >= 0) throw new Error("the bundle contains an unsafe path: " + name);
    if (dv.getUint32(localOff, true) !== 0x04034B50) throw new Error("the ZIP local header for " + name + " is damaged");
    var lNameLen = dv.getUint16(localOff + 26, true);
    var lExtraLen = dv.getUint16(localOff + 28, true);
    var dataStart = localOff + 30 + lNameLen + lExtraLen;
    var compBytes = bytes.subarray(dataStart, dataStart + compSize);
    var raw;
    if (method === 0) raw = compBytes;
    else if (method === 8) {
      if (typeof DecompressionStream === "undefined") throw new Error("the bundle entry " + name + " uses deflate compression, which this browser cannot read here");
      var stream = new Blob([compBytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      raw = new Uint8Array(await new Response(stream).arrayBuffer());
    } else throw new Error("the bundle entry " + name + " uses unsupported ZIP compression method " + method);
    if (raw.length !== uncompSize) throw new Error("the bundle entry " + name + " has the wrong size after unpacking");
    if (crc32Bytes(raw) !== crc) throw new Error("the bundle entry " + name + " failed its checksum — the file may be damaged");
    out[name] = dec.decode(raw);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/* ---------------- build the bundle ---------------- */
function buildBundle() {
  /* The autosave manifest is the current in-memory state,
     including uncommitted editor drafts (doAutosave persists it
     locally but does not flush drafts into the library, so a
     draft stays a draft in the bundle). The bundle manifest is
     that state reshaped to schema v1: files[] holds workspace-
     local files only (drafts), library files stay references. */
  var auto = buildAutosaveManifest();
  var m = JSON.parse(JSON.stringify(auto.manifest));
  var nowIso = new Date().toISOString();
  var drafts = [];
  LIBRARY.forEach(function (e) {
    var c = currentContent(e.id);
    if (c !== e.source) {
      drafts.push({
        path: "files/" + filePathFor(e.id, e.kind), kind: e.kind, name: e.id,
        version: e.version || 1, lastModified: e.lastModified || nowIso, content: c
      });
    }
  });
  m.files = drafts;
  if (!m.library || typeof m.library !== "object") m.library = {};
  m.library.location = "~/Mapps/library";
  var entries = {};
  var usedNames = {};
  m.artifacts = benchArtifacts.map(function (a, i) {
    var f = artifactText(a.value);
    var base = String(a.name).replace(/[^A-Za-z0-9_.-]/g, "_");
    var fname = base + "." + f.ext, n = 2;
    while (usedNames[fname]) { fname = base + "-" + n + "." + f.ext; n++; }
    usedNames[fname] = true;
    var rel = "artifacts/" + fname;
    entries[rel] = f.text;
    /* Artifact names are <target full name>.<port>; with nested
       namespaces the target may be any depth, so take the
       longest prefix that is a library file. */
    var parts = String(a.name).split(".");
    var targetId = null;
    for (var pi = parts.length - 1; pi >= 2; pi--) {
      var candId = parts.slice(0, pi).join(".");
      if (libraryEntry(candId)) { targetId = candId; break; }
    }
    if (!targetId && parts.length >= 3) targetId = parts.slice(0, -1).join(".");
    var te = targetId ? libraryEntry(targetId) : null;
    var ver = te ? (te.version || 1) : 1;
    var rr = null;
    runRecords.forEach(function (r) { if (r.n === a.runN) rr = r; });
    if (rr && rr.libraryVersions) {
      rr.libraryVersions.forEach(function (lv) { if (lv.name === targetId) ver = lv.version; });
    }
    var created = (a.time instanceof Date ? a.time : new Date(a.time)).toISOString();
    return {
      id: "art_" + String(i + 1).padStart(4, "0"),
      name: a.name, type: artifactTypeLabel(a.value),
      producer: { kind: te ? te.kind : "mapp", name: targetId || a.producer, version: ver },
      producerStep: a.producer, runId: "run_" + a.runN, runN: a.runN, key: a.key,
      created: created, file: rel, state: "temporary",
      sizeBytes: byteLength(f.text), version: 1, value: a.value, sourceArtifactIds: []
    };
  });
  m.runs = runRecords.map(function (r) {
    var iso = (r.time instanceof Date ? r.time : new Date(r.time)).toISOString();
    var e = libraryEntry(r.file);
    var ver = e ? (e.version || 1) : 1;
    (r.libraryVersions || []).forEach(function (lv) { if (lv.name === r.file) ver = lv.version; });
    return {
      runId: "run_" + r.n, n: r.n, started: iso, ended: iso, time: iso,
      entry: { kind: e ? e.kind : "", name: r.file, version: ver }, file: r.file,
      status: r.status, outcome: r.status === "done" ? "pass" : "fail",
      note: r.note || "", libraryVersions: r.libraryVersions || [],
      libraryVersionsUsed: r.libraryVersions || [],
      steps: [], failures: [], promptAnswers: {}, transpiledExports: []
    };
  });
  var exportPaths = [];
  if (typeof lastExport !== "undefined" && lastExport && typeof lastExport.code === "string") {
    var fe = libraryEntry(lastExport.fileId);
    var expName = lastExport.fileId.split(".").pop() + "-v" + (fe ? (fe.version || 1) : 1) + "-" + lastExport.lang + "." + LANGS[lastExport.lang].ext;
    entries["exports/" + expName] = lastExport.code;
    exportPaths.push("exports/" + expName);
  }
  LIBRARY.forEach(function (e) {
    /* The SAVED library content for this version — never the
       editor's current text: an uncommitted draft is workspace-
       local state and travels separately in files/, so the
       payload stays exactly the version the reference names.
       (Using currentContent here would bake a draft into the
       payload at the old version number.) */
    entries["library/" + filePathFor(e.id, e.kind)] = e.source;
  });
  drafts.forEach(function (f) { entries[f.path] = f.content; });
  entries["README.txt"] =
    (m.workspace ? m.workspace.name : "workspace") + " — workspace bundle\n" +
    "Manifest: workspace-manifest v1 (manifest.json at the root)\n" +
    "Exported: " + nowIso + "\n" +
    "Contents: " + drafts.length + " workspace-local file(s), " + benchArtifacts.length + " artifact(s), " +
    runRecords.length + " run(s), " + openTabs.length + " open tab(s), " + LIBRARY.length + " library reference(s), " +
    (Array.isArray(m.snapshots) ? m.snapshots.length : 0) + " snapshot(s) in manifest.snapshots.\n" +
    "Library files are references, not copies. Copies under library/ are an offered payload for import\n" +
    "on a device that does not have them — importing never applies one silently.\n" +
    "Imported bundles are data until inspected — they never run on their own.\n";
  if (!Array.isArray(m.snapshots)) m.snapshots = [];
  m.storage = { layer: "bundle", sizeBytes: 0 };
  var json = JSON.stringify(m, null, 2);
  m.storage.sizeBytes = byteLength(json);
  json = JSON.stringify(m, null, 2);
  m.storage.sizeBytes = byteLength(json);
  json = JSON.stringify(m, null, 2);
  entries["manifest.json"] = json;
  var zipEntries = {};
  Object.keys(entries).forEach(function (k) { zipEntries[k] = entries[k]; });
  var bundleJson = {
    format: "workspace-bundle", formatVersion: 1, created: nowIso,
    workspace: m.workspace ? m.workspace.name : "",
    manifest: m,
    entries: (function () {
      var e2 = {};
      Object.keys(entries).forEach(function (k) { if (k !== "manifest.json") e2[k] = entries[k]; });
      return e2;
    })()
  };
  return {
    manifest: m, manifestJson: json, zipEntries: zipEntries,
    bundleJsonText: JSON.stringify(bundleJson, null, 2),
    fileName: bundleZipFileName(),
    counts: {
      files: drafts.length, artifacts: benchArtifacts.length, runs: runRecords.length,
      tabs: openTabs.length, libraryRefs: LIBRARY.length, exports: exportPaths.length,
      snapshots: Array.isArray(m.snapshots) ? m.snapshots.length : 0
    }
  };
}
function setBundleExportMsg(msg) {
  var el = $wb("bundleExportMsg");
  if (el) el.textContent = msg || "";
}
function setBundleImportMsg(msg) {
  var el = $wb("bundleImportMsg");
  if (el) el.textContent = msg || "";
}
function exportBundle() {
  try { captureCursor(); } catch (err) { /* best-effort */ }
  /* Persist the current state locally first. doAutosave does not
     flush drafts into the library, so a draft stays a draft in
     the bundle and is restored as one on import. */
  if (autosaveState !== "paused") doAutosave();
  var built;
  try { built = buildBundle(); }
  catch (err) {
    setBundleExportMsg("The bundle could not be built: " + (err && err.message ? err.message : String(err)) + ". Nothing was downloaded; your work is still here.");
    return;
  }
  var names = Object.keys(built.zipEntries).sort(function (a, b) {
    if (a === "manifest.json") return -1;
    if (b === "manifest.json") return 1;
    return a < b ? -1 : a > b ? 1 : 0;
  });
  var enc = new TextEncoder();
  var fileList = names.map(function (k) { return { name: k, data: enc.encode(built.zipEntries[k]) }; });
  var blob;
  try { blob = zipCreate(fileList); }
  catch (err) {
    setBundleExportMsg("The bundle file could not be packed: " + (err && err.message ? err.message : String(err)) + ". Nothing was downloaded; your work is still here.");
    return;
  }
  lastBundleJsonText = built.bundleJsonText;
  downloadBlob(blob, built.fileName);
  var pv = $wb("bundlePreview");
  if (pv) { pv.hidden = false; pv.value = built.manifestJson; }
  var c = built.counts;
  setBundleExportMsg("Exported \"" + workspaceName + "\" as " + built.fileName + " — manifest.json at the root, " +
    c.files + " workspace-local file(s), " + c.artifacts + " artifact(s), " + c.runs + " run(s), " + c.tabs +
    " open tab(s), " + c.libraryRefs + " library reference(s), " + (c.snapshots || 0) + " snapshot(s)" + (c.exports ? ", " + c.exports + " transpiled export(s)" : "") +
    ". Snapshots ride in manifest.snapshots and are preserved on import. The manifest is shown above — read it before sending the bundle anywhere. Library copies sit under library/ as an offered payload only; the workspace still references the library, it does not own those files. If the file did not arrive, use Save " + built.fileName + " again in the download bar at the bottom of the screen.");
}
function copyBundleAsText() {
  var built;
  try {
    try { captureCursor(); } catch (err) { /* best-effort */ }
    built = buildBundle();
  } catch (err) {
    setBundleExportMsg("The bundle text could not be built: " + (err && err.message ? err.message : String(err)) + ". Your work is still here.");
    return;
  }
  lastBundleJsonText = built.bundleJsonText;
  var done = function () {
    var pv = $wb("bundlePreview");
    if (pv) { pv.hidden = false; pv.value = built.manifestJson; }
    setBundleExportMsg("Bundle text for \"" + workspaceName + "\" is on the clipboard (manifest + all bundle files as text). Paste it into Import on another device, or save it as a .json file. The manifest is shown above.");
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(built.bundleJsonText).then(done, function () {
      setBundleExportMsg("The clipboard refused the copy — the bundle text is in the preview box below instead; select it and copy it by hand.");
      var pv = $wb("bundlePreview");
      if (pv) { pv.hidden = false; pv.value = built.bundleJsonText; pv.focus(); pv.select(); }
    });
  } else {
    var pv2 = $wb("bundlePreview");
    if (pv2) { pv2.hidden = false; pv2.value = built.bundleJsonText; pv2.focus(); pv2.select(); }
    setBundleExportMsg("Copy the bundle text from the box below (it is selected).");
  }
}

/* ---------------- import: parse + validate ---------------- */
function validateBundleManifest(m) {
  if (!m || typeof m !== "object" || Array.isArray(m)) return "it is not a workspace manifest object";
  if (m.format !== "workspace-manifest") return "its format is not \"workspace-manifest\"";
  if (m.formatVersion !== 1) return "its formatVersion is not 1";
  if (!m.workspace || typeof m.workspace.id !== "string" || !m.workspace.id || typeof m.workspace.name !== "string" || !m.workspace.name) return "it has no workspace id and name";
  if (!Array.isArray(m.files)) return "it has no files list";
  if (!Array.isArray(m.artifacts)) return "it has no artifacts list";
  if (!Array.isArray(m.runs)) return "it has no runs list";
  var bad = [];
  (m.files || []).forEach(function (f) { var p = f && (f.path || f.file); if (p && (p.charAt(0) === "/" || p.indexOf("..") >= 0)) bad.push(p); });
  (m.artifacts || []).forEach(function (a) { var p = a && (a.file || a.path); if (p && (p.charAt(0) === "/" || p.indexOf("..") >= 0)) bad.push(p); });
  if (bad.length) return "it contains an unsafe path: " + bad[0];
  return null;
}
function previewBundle(manifest, entries, sourceLabel) {
  var problem = validateBundleManifest(manifest);
  if (problem) {
    pendingBundle = null;
    renderBundlePreview(null);
    setBundleImportMsg("That bundle could not be imported: " + problem + ". Nothing was changed.");
    return;
  }
  var warnings = [];
  var runIds = {};
  (manifest.runs || []).forEach(function (r) { if (r && r.runId) runIds[r.runId] = true; });
  (manifest.artifacts || []).forEach(function (a) {
    if (a && a.runId && !runIds[a.runId]) warnings.push("Artifact " + a.name + " points at run " + a.runId + ", which is not in the bundle's run history — the artifact is still imported, with that run link left as-is.");
  });
  var refs = (manifest.library && Array.isArray(manifest.library.references)) ? manifest.library.references : [];
  var checks = refs.map(function (ref) {
    var local = libraryEntry(ref.name);
    var copy = (entries && entries["library/" + ref.file] !== undefined) ? entries["library/" + ref.file] : null;
    var status, checked;
    if (!local) { status = "missing"; checked = copy !== null; }
    else if ((local.version || 1) !== ref.version) { status = "different"; checked = false; }
    else { status = "ok"; checked = false; }
    return { ref: ref, local: local, copy: copy, status: status, checked: checked };
  });
  var tabNames = [];
  var es = manifest.editorSession || {};
  (Array.isArray(es.openTabs) ? es.openTabs : []).forEach(function (t) { if (t && t.name) tabNames.push(t.name); });
  var nameTaken = workspaceNameTaken(manifest.workspace.name, null);
  var proposed = nameTaken ? uniqueWorkspaceName(manifest.workspace.name + " (imported)") : manifest.workspace.name;
  pendingBundle = {
    manifest: manifest, entries: entries || {}, sourceLabel: sourceLabel,
    checks: checks, proposedName: proposed, nameTaken: nameTaken,
    warnings: warnings, tabNames: tabNames
  };
  renderBundlePreview(pendingBundle);
  setBundleImportMsg("Preview ready from " + sourceLabel + " — review it below, then confirm. Nothing has been imported yet.");
}
function previewBundleText(text, label) {
  if (typeof tryRedirectSharePackage === "function" && tryRedirectSharePackage(text)) return;
  var parsed;
  try { parsed = JSON.parse(text); }
  catch (err) {
    pendingBundle = null;
    renderBundlePreview(null);
    setBundleImportMsg("That text is not a bundle: it is not valid JSON (" + (err && err.message ? err.message : String(err)) + "). Nothing was changed.");
    return;
  }
  if (parsed && parsed.format === "workspace-bundle" && parsed.manifest) {
    previewBundle(parsed.manifest, parsed.entries || {}, label);
  } else if (parsed && parsed.format === "workspace-manifest") {
    previewBundle(parsed, {}, label + " (manifest only — this bundle carries no library copies)");
  } else {
    pendingBundle = null;
    renderBundlePreview(null);
    setBundleImportMsg("That text is JSON, but it is not a workspace bundle or manifest (format: " + (parsed && parsed.format ? parsed.format : "unknown") + "). Nothing was changed.");
  }
}
function previewBundleFile() {
  var input = $wb("bundleFileInput");
  if (!input || !input.files || !input.files.length) {
    setBundleImportMsg("Choose a bundle file first.");
    return;
  }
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
          pendingBundle = null;
          renderBundlePreview(null);
          setBundleImportMsg("That ZIP has no manifest.json at its root, so it is not a workspace bundle. Nothing was changed.");
          return;
        }
        var m;
        try { m = JSON.parse(mj); }
        catch (err) {
          pendingBundle = null;
          renderBundlePreview(null);
          setBundleImportMsg("That bundle's manifest.json is not valid JSON. Nothing was changed.");
          return;
        }
        previewBundle(m, entries, file.name);
      }).catch(function (err) {
        pendingBundle = null;
        renderBundlePreview(null);
        setBundleImportMsg("That file could not be read as a bundle: " + (err && err.message ? err.message : String(err)) + ". Nothing was changed.");
      });
    } else {
      previewBundleText(new TextDecoder("utf-8").decode(buf), file.name);
    }
  };
  reader.onerror = function () {
    setBundleImportMsg("That file could not be read. Nothing was changed.");
  };
  reader.readAsArrayBuffer(file);
}
function renderBundlePreview(pb) {
  var box = $wb("bundleImportPreview");
  if (!box) return;
  box.innerHTML = "";
  if (!pb) { box.hidden = true; return; }
  box.hidden = false;
  var m = pb.manifest;
  var head = document.createElement("div");
  head.style.cssText = "font-size:13.5px;font-weight:700";
  head.textContent = "Import preview — workspace \"" + m.workspace.name + "\" from " + pb.sourceLabel;
  box.appendChild(head);
  var counts = document.createElement("div");
  counts.className = "library-note";
  counts.textContent = (m.files || []).length + " workspace-local file(s) · " + (m.artifacts || []).length + " artifact(s) · " +
    (m.runs || []).length + " run(s) · " + pb.tabNames.length + " open tab(s)" +
    (pb.tabNames.length ? " (" + pb.tabNames.join(", ") + ")" : "") + " · " + pb.checks.length + " library reference(s) · " +
    (Array.isArray(m.snapshots) ? m.snapshots.length : 0) + " snapshot(s) (preserved on import via the workspace manifest).";
  box.appendChild(counts);
  if (pb.nameTaken) {
    var conflict = document.createElement("div");
    conflict.className = "status-text dep";
    conflict.textContent = "A workspace named \"" + m.workspace.name + "\" already exists here, so this imports as \"" + pb.proposedName + "\" — the existing workspace is not touched or overwritten.";
    box.appendChild(conflict);
  } else {
    var okName = document.createElement("div");
    okName.className = "status-text ok";
    okName.textContent = "No workspace with this name exists here — it will import as \"" + pb.proposedName + "\".";
    box.appendChild(okName);
  }
  pb.warnings.forEach(function (w) {
    var wEl = document.createElement("div");
    wEl.className = "status-text dep";
    wEl.textContent = "Warning: " + w;
    box.appendChild(wEl);
  });
  var libHead = document.createElement("div");
  libHead.style.cssText = "font-weight:700;margin-top:10px;font-size:13px";
  libHead.textContent = "Library files this workspace references";
  box.appendChild(libHead);
  if (!pb.checks.length) {
    var none = document.createElement("div");
    none.className = "library-note";
    none.textContent = "This bundle references no library files.";
    box.appendChild(none);
  } else {
    var table = document.createElement("table");
    table.className = "bundle-table";
    var thead = document.createElement("thead");
    var hr = document.createElement("tr");
    ["Library file", "Bundle", "Here", "Import?"].forEach(function (t) {
      var th = document.createElement("th");
      th.textContent = t;
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    table.appendChild(thead);
    var tbody = document.createElement("tbody");
    pb.checks.forEach(function (ch, idx) {
      var tr = document.createElement("tr");
      var tdName = document.createElement("td");
      tdName.className = "mono";
      tdName.textContent = ch.ref.name;
      var tdBundle = document.createElement("td");
      tdBundle.textContent = "v" + ch.ref.version;
      var tdHere = document.createElement("td");
      var flag = document.createElement("span");
      if (ch.status === "ok") { flag.className = "bundle-flag ok"; flag.textContent = "v" + (ch.local.version || 1) + " — same version"; }
      else if (ch.status === "missing") { flag.className = "bundle-flag missing"; flag.textContent = "Missing here"; }
      else { flag.className = "bundle-flag diff"; flag.textContent = "Different — local v" + (ch.local.version || 1); }
      tdHere.appendChild(flag);
      var tdImp = document.createElement("td");
      if (ch.status === "ok") {
        tdImp.textContent = "Nothing to do — already here at the same version.";
      } else if (ch.copy === null) {
        tdImp.textContent = "No copy in this bundle, so it cannot be imported from here. The workspace still imports; this file's tab will not open until the file is in the library.";
      } else if (ch.status === "missing") {
        var lab = document.createElement("label");
        var cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "bundle-lib-check";
        cb.checked = ch.checked;
        cb.setAttribute("data-bundle-lib", ch.ref.name);
        cb.addEventListener("change", function () { pb.checks[idx].checked = cb.checked; });
        lab.appendChild(cb);
        lab.appendChild(document.createTextNode(" Import the bundle's copy (v" + ch.ref.version + ") into the library"));
        tdImp.appendChild(lab);
      } else {
        var lab2 = document.createElement("label");
        var cb2 = document.createElement("input");
        cb2.type = "checkbox";
        cb2.className = "bundle-lib-check";
        cb2.checked = ch.checked;
        cb2.setAttribute("data-bundle-lib", ch.ref.name);
        cb2.addEventListener("change", function () { pb.checks[idx].checked = cb2.checked; });
        lab2.appendChild(cb2);
        lab2.appendChild(document.createTextNode(" Import the bundle's copy (v" + ch.ref.version + ") — replaces local v" + (ch.local.version || 1) + "; the current local copy is moved to the Library Trash first, restorable for 30 days"));
        tdImp.appendChild(lab2);
      }
      tr.appendChild(tdName); tr.appendChild(tdBundle); tr.appendChild(tdHere); tr.appendChild(tdImp);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    box.appendChild(table);
  }
  var safe = document.createElement("div");
  safe.className = "library-note";
  safe.style.marginTop = "10px";
  safe.textContent = "Imported bundles are data until inspected — nothing runs on import. After importing, look at the files, then Run when you are ready. The first run of imported code is your explicit choice.";
  box.appendChild(safe);
  var actions = document.createElement("div");
  actions.className = "lib-actions";
  var confirmBtn = document.createElement("button");
  confirmBtn.type = "button";
  confirmBtn.className = "btn primary";
  confirmBtn.id = "bundleConfirmImportBtn";
  confirmBtn.textContent = "Import workspace — do not run anything";
  confirmBtn.addEventListener("click", confirmBundleImport);
  var cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "btn";
  cancelBtn.id = "bundleCancelImportBtn";
  cancelBtn.textContent = "Cancel import";
  cancelBtn.addEventListener("click", function () {
    pendingBundle = null;
    renderBundlePreview(null);
    setBundleImportMsg("Import cancelled — nothing was changed.");
  });
  actions.appendChild(confirmBtn);
  actions.appendChild(cancelBtn);
  box.appendChild(actions);
}
function confirmBundleImport() {
  var pb = pendingBundle;
  if (!pb) return;
  try { captureCursor(); } catch (err) { /* best-effort */ }
  /* Flush the workspace in front of the user FIRST, while the
     library is still untouched: the flush commits that
     workspace's own drafts to the library (its normal
     behaviour) and captures its manifest, so the import below
     cannot lose the edit in front of the user — and the switch
     afterwards must not flush again, or it would re-commit the
     editor text still on screen over the just-imported files. */
  flushActiveWorkspace();
  var nowIso = new Date().toISOString();
  var now = new Date();
  var importedLib = [], keptLocal = [];
  pb.checks.forEach(function (ch) {
    if (!ch.checked || ch.copy === null) {
      if (ch.status !== "ok") keptLocal.push(ch.ref.name + " (" + ch.status + ")");
      return;
    }
    var local = libraryEntry(ch.ref.name);
    if (local) {
      var oldVersion = local.version || 1;
      LIBRARY_TRASH.unshift({
        id: local.id, kind: local.kind, group: local.group, desc: local.desc, source: local.source,
        originalSource: local.originalSource || local.source,
        version: oldVersion, lastModified: local.lastModified || nowIso,
        status: local.status || null,
        deletedAt: nowIso,
        restoreBy: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString()
      });
      local.source = ch.copy;
      local.originalSource = ch.copy;
      local.version = ch.ref.version;
      local.lastModified = ch.ref.lastModified || nowIso;
      importedLib.push(ch.ref.name + " (replaced local v" + oldVersion + " with bundle v" + ch.ref.version + "; the old copy is in the Library Trash)");
    } else {
      LIBRARY.push({
        id: ch.ref.name, kind: ch.ref.kind, group: defaultGroupFor(ch.ref.kind),
        desc: "Imported with a workspace bundle (" + pb.manifest.workspace.name + ").",
        source: ch.copy, originalSource: ch.copy,
        version: ch.ref.version, lastModified: ch.ref.lastModified || nowIso, status: null
      });
      importedLib.push(ch.ref.name + " (new, v" + ch.ref.version + ")");
    }
  });
  if (importedLib.length || keptLocal.length) {
    refreshAllStatuses();
    persistLibraryStore();
    renderLibrary();
    renderTrash();
    renderLibraryStoreNote();
  }
  var importManifest = JSON.parse(JSON.stringify(pb.manifest));
  var newId = newWorkspaceId();
  importManifest.workspace.id = newId;
  importManifest.workspace.name = pb.proposedName;
  importManifest.workspace.created = nowIso;
  importManifest.workspace.modified = nowIso;
  importManifest.storage = { layer: "local", sizeBytes: 0 };
  var rec = {
    id: newId, name: pb.proposedName, created: nowIso, modified: nowIso,
    lastOpened: nowIso, manifest: importManifest, sizeBytes: 0
  };
  try { rec.sizeBytes = byteLength(JSON.stringify(importManifest)); } catch (err) { rec.sizeBytes = 0; }
  workspaces.push(rec);
  persistWorkspaces();
  var summary = "Imported bundle as workspace \"" + pb.proposedName + "\" — " +
    (importManifest.files || []).length + " workspace-local file(s), " + (importManifest.artifacts || []).length +
    " artifact(s), " + (importManifest.runs || []).length + " run(s), " + pb.tabNames.length + " open tab(s) restored, " +
    (Array.isArray(importManifest.snapshots) ? importManifest.snapshots.length : 0) + " snapshot(s) preserved. " +
    (importedLib.length ? "Library imports: " + importedLib.join("; ") + ". " : "No library files were imported. ") +
    (keptLocal.length ? "Left alone: " + keptLocal.join("; ") + ". " : "") +
    "Nothing was run — inspect the files, then Run when you are ready.";
  pendingBundle = null;
  renderBundlePreview(null);
  var fi = $wb("bundleFileInput");
  if (fi) fi.value = "";
  switchWorkspace(newId, { skipFlush: true });
  setWorkspaceNotice(summary);
  setBundleImportMsg(summary);
}

/* ---------------- bundle wiring ---------------- */
var bundleExportBtn = $wb("bundleExportBtn");
if (bundleExportBtn) bundleExportBtn.addEventListener("click", exportBundle);
var bundleCopyBtn = $wb("bundleCopyBtn");
if (bundleCopyBtn) bundleCopyBtn.addEventListener("click", copyBundleAsText);
var bundleFilePreviewBtn = $wb("bundleFilePreviewBtn");
if (bundleFilePreviewBtn) bundleFilePreviewBtn.addEventListener("click", previewBundleFile);
var bundlePastePreviewBtn = $wb("bundlePastePreviewBtn");
if (bundlePastePreviewBtn) bundlePastePreviewBtn.addEventListener("click", function () {
  var ta = $wb("bundlePasteInput");
  var text = ta ? ta.value : "";
  if (!text.trim()) { setBundleImportMsg("Paste bundle text first."); return; }
  previewBundleText(text, "pasted text");
});
