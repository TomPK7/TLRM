
"use strict";
/* ============================================================
   PHASE 2, PIECE 3 — PRIVATE SHARING (D4: workspaces private
   sharing only; no public sharing anywhere).
   A share is two parts that travel separately:
   - a tlrm-share package (JSON): { format: "tlrm-share",
     formatVersion: 1, shareId, kind ("workspace" | "file"),
     scope, created, salt, verifier, payloadFormat, payload,
     included, parmsIncluded }. The verifier is
     SHA-256(salt + ":" + code) — the package records ONLY the
     hash verifier, never the code itself.
   - a short share code, shown once at creation and kept in
     the local registry so it can be copied again.
   Payloads reuse the existing formats: a workspace share
   carries the workspace bundle (format "workspace-bundle",
   labelled a private bundle); a single-file share carries a
   one-file library bundle (format "library-bundle") holding
   ONLY that file — never its dependencies.
   Parms are excluded by default (D4): a workspace share lists
   every parm with an unchecked opt-in; a parm file share
   needs its opt-in ticked. A parm whose contents look like a
   key or password is flagged and needs a second, explicit
   confirmation before it can be included.
   The registry lives under the generic key app.shares.v1 and
   records sent shares (active / revoked, with their codes)
   and received shares (status "received", code not stored).
   Import checks the entered code against the package's
   verifier, then checks this app's registry for revocation,
   then hands the payload to the existing confirm-first
   bundle / library import — which never runs anything.
   Honest limits (also stated in the card itself): there is
   no server and no hosted revocable link in a static app, so
   revocation is enforced only where the share record lives —
   this app, this device. It cannot remotely disable a
   package already handed out or delete copies already
   imported.
   ============================================================ */
var SHARES_KEY = "app.shares.v1";
var SHARES = [];
var sharesStoreError = "";
var shareKind = "workspace"; /* "workspace" | "file" */
var shareSelectedWorkspaceId = null;
var shareSelectedFileId = null;
var shareParmOptins = {}; /* parm id -> true when the user ticked it for a workspace share */
var shareFileParmOptin = false;
var shareRevokeArmedId = null;
var lastCreatedShareId = null;

/* ---------------- SHA-256 (for the code verifier) ---------------- */
function sha256Hex(input) {
  var K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  function rr(x, n) { return (x >>> n) | (x << (32 - n)); }
  var bytes = new TextEncoder().encode(String(input));
  var len = bytes.length;
  var total = Math.ceil((len + 9) / 64) * 64;
  var padded = new Uint8Array(total);
  padded.set(bytes);
  padded[len] = 0x80;
  var bitLen = len * 8;
  var hi = Math.floor(bitLen / 4294967296), lo = bitLen >>> 0;
  for (var i = 0; i < 4; i++) {
    padded[total - 8 + i] = (hi >>> (24 - 8 * i)) & 0xff;
    padded[total - 4 + i] = (lo >>> (24 - 8 * i)) & 0xff;
  }
  var h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  var w = new Array(64);
  for (var chunk = 0; chunk < total; chunk += 64) {
    for (var t = 0; t < 16; t++) {
      var o = chunk + t * 4;
      w[t] = ((padded[o] << 24) | (padded[o + 1] << 16) | (padded[o + 2] << 8) | padded[o + 3]) | 0;
    }
    for (var t2 = 16; t2 < 64; t2++) {
      var s0 = (rr(w[t2 - 15], 7) ^ rr(w[t2 - 15], 18) ^ (w[t2 - 15] >>> 3)) | 0;
      var s1 = (rr(w[t2 - 2], 17) ^ rr(w[t2 - 2], 19) ^ (w[t2 - 2] >>> 10)) | 0;
      w[t2] = (w[t2 - 16] + s0 + w[t2 - 7] + s1) | 0;
    }
    var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (var t3 = 0; t3 < 64; t3++) {
      var S1 = (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) | 0;
      var ch = ((e & f) ^ (~e & g)) | 0;
      var temp1 = (hh + S1 + ch + K[t3] + w[t3]) | 0;
      var S0 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) | 0;
      var maj = ((a & b) ^ (a & c) ^ (b & c)) | 0;
      var temp2 = (S0 + maj) | 0;
      hh = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
  }
  return h.map(function (x) { return ("0000000" + (x >>> 0).toString(16)).slice(-8); }).join("");
}

/* ---------------- codes & ids ---------------- */
function shareNormalizeCode(code) { return String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); }
function shareRandomBytes(n) {
  var arr = new Uint8Array(n);
  if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(arr);
  else for (var i = 0; i < n; i++) arr[i] = Math.floor(Math.random() * 256);
  return arr;
}
function shareGenerateCode() {
  var alpha = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; /* no 0/O/1/I/L — readable when read aloud */
  var arr = shareRandomBytes(12), raw = "";
  for (var i = 0; i < 12; i++) raw += alpha[arr[i] % alpha.length];
  return raw.slice(0, 4) + "-" + raw.slice(4, 8) + "-" + raw.slice(8, 12);
}
function shareRandomHex(n) {
  var arr = shareRandomBytes(n), out = "";
  for (var i = 0; i < n; i++) out += ("0" + arr[i].toString(16)).slice(-2);
  return out;
}
function shareNewId() { return "share_" + Date.now().toString(36) + Math.floor(Math.random() * 1679616).toString(36); }
function shareVerifierFor(salt, code) { return sha256Hex(String(salt) + ":" + shareNormalizeCode(code)); }

/* ---------------- secret-looking parms ---------------- */
function parmLooksSecret(source) {
  var s = String(source || ""), reasons = [];
  if (/api[_-]?key/i.test(s)) reasons.push("mentions an API key (api_key)");
  if (/password\s*=/i.test(s)) reasons.push("contains password=");
  if (/sk-[A-Za-z0-9_\-]{8,}/.test(s)) reasons.push("contains an sk-… token");
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(s)) reasons.push("contains a -----BEGIN … PRIVATE KEY----- block");
  if (/\bsecret\b/i.test(s)) reasons.push("mentions a secret");
  var tokens = s.match(/[A-Za-z0-9_\-\/+.=]{20,}/g) || [];
  for (var i = 0; i < tokens.length; i++) {
    var tk = tokens[i];
    if (/[a-z]/.test(tk) && /[A-Z]/.test(tk) && /[0-9]/.test(tk)) { reasons.push("contains a long mixed-case value that could be a key or password"); break; }
  }
  return { flagged: reasons.length > 0, reasons: reasons };
}

/* ---------------- registry store (app.shares.v1) ---------------- */
function loadShares() {
  var raw = null;
  raw = (typeof storeGet === "function") ? storeGet(SHARES_KEY) : null;
  SHARES = [];
  sharesStoreError = "";
  if (!raw) return;
  var data = null;
  try { data = JSON.parse(raw); } catch (err) { data = null; }
  if (data && data.format === "shares" && data.formatVersion === 1 && Array.isArray(data.shares)) {
    SHARES = data.shares.filter(function (r) { return r && typeof r.id === "string" && r.id; });
  } else {
    /* Unreadable registry: start empty in memory and say so —
       the bad copy is only replaced when the registry next
       changes, mirroring the other stores' caution. */
    sharesStoreError = "The share registry stored in this browser could not be read, so it is shown as empty. Creating or importing a share will start a fresh registry.";
  }
}
function persistShares() {
  try {
    storeSet(SHARES_KEY, JSON.stringify({ format: "shares", formatVersion: 1, savedAt: new Date().toISOString(), shares: SHARES }));
    sharesStoreError = "";
    return true;
  } catch (err) {
    sharesStoreError = "The share registry could not be written just now (" + (err && err.message ? err.message : "local storage is unavailable") + ") — the shares are still listed here in memory and the save will retry on the next change.";
    return false;
  }
}
function shareEntryById(id) { return SHARES.filter(function (r) { return r.id === id; })[0] || null; }
function setShareCreateMsg(msg) { var el = $wb("shareCreateMsg"); if (el) el.textContent = msg || ""; }
function setShareImportMsg(msg) { var el = $wb("shareImportMsg"); if (el) el.textContent = msg || ""; }
function setShareRegistryMsg(msg) { var el = $wb("shareRegistryMsg"); if (el) el.textContent = msg || ""; }
function setShareResultMsg(msg) { var el = $wb("shareResultMsg"); if (el) el.textContent = msg || ""; }
function shareCopyText(text, done) {
  function fallback() {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;opacity:0";
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (err) { ok = false; }
    ta.remove();
    done(ok);
  }
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { done(true); }, fallback);
  else fallback();
}
function downloadShareFile(entry) {
  if (!entry || typeof entry.packageText !== "string") return;
  if (typeof downloadBlob === "function") downloadBlob(new Blob([entry.packageText], { type: "application/json" }), entry.fileName || "share.json");
  else downloadFile(entry.fileName || "share.json", entry.packageText);
}

/* ---------------- payload builders ---------------- */
function buildFileSharePayload(entry) {
  var nowIso = new Date().toISOString();
  var ref = {
    kind: entry.kind, name: entry.id, version: entry.version || 1,
    lastModified: entry.lastModified || nowIso, file: filePathFor(entry.id, entry.kind),
    namespace: entry.kind === "parm" ? "" : (typeof libraryNamespaceOf === "function" ? libraryNamespaceOf(entry) : String(entry.id).split(".")[0]),
    group: entry.group, desc: entry.desc
  };
  var manifest = {
    format: "workspace-manifest", formatVersion: 1,
    productName: (typeof BRAND !== "undefined" && BRAND.name) ? BRAND.name : "TLRM",
    kind: "library-export", exportedAt: nowIso,
    namespacesIncluded: [ref.namespace], includeWorkspaces: false,
    library: { location: "~/Mapps/library", references: [ref] },
    libraryFiles: [ref], workspaces: [], files: [], artifacts: [], runs: [],
    counts: { libraryFiles: 1, workspaces: 0 }
  };
  var entries = {};
  entries["library/" + ref.file] = entry.source;
  return { format: "library-bundle", formatVersion: 1, created: nowIso, manifest: manifest, entries: entries };
}
/* Remove every excluded parm from a workspace-bundle object:
   its library reference, its payload copy, any workspace-local
   draft of it, and version references to it in run records.
   Snapshots are dropped from shares entirely — a snapshot is a
   full capture and could carry parm contents with it. Excluded
   parms are not named anywhere in the package. */
function filterShareBundle(bundleObj, includedParmIds) {
  var m = bundleObj.manifest;
  var entries = bundleObj.entries || {};
  var refs = (m.library && Array.isArray(m.library.references)) ? m.library.references : [];
  var excluded = {}, includedPresent = [];
  refs.forEach(function (r) {
    if (r && r.kind === "parm") {
      if (includedParmIds.indexOf(r.name) >= 0) includedPresent.push(r.name);
      else excluded[r.name] = true;
    }
  });
  (Array.isArray(m.files) ? m.files : []).forEach(function (f) {
    if (f && f.kind === "parm" && includedParmIds.indexOf(f.name) < 0) excluded[f.name] = true;
  });
  if (m.library) m.library.references = refs.filter(function (r) { return !(r && excluded[r.name]); });
  Object.keys(excluded).forEach(function (id) {
    delete entries["library/" + filePathFor(id, "parm")];
    delete entries["files/" + filePathFor(id, "parm")];
  });
  m.files = (Array.isArray(m.files) ? m.files : []).filter(function (f) { return !(f && excluded[f.name]); });
  m.snapshots = [];
  if (m.editorSession && Array.isArray(m.editorSession.openTabs)) {
    m.editorSession.openTabs = m.editorSession.openTabs.filter(function (t) { return !(t && excluded[t.name]); });
    if (m.editorSession.activeId && excluded[m.editorSession.activeId]) {
      m.editorSession.activeId = m.editorSession.openTabs.length ? m.editorSession.openTabs[0].name : null;
      m.editorSession.activeTab = m.editorSession.activeId ? filePathFor(m.editorSession.activeId, "parm") : null;
    }
  }
  (Array.isArray(m.runs) ? m.runs : []).forEach(function (r) {
    if (!r) return;
    if (Array.isArray(r.libraryVersions)) r.libraryVersions = r.libraryVersions.filter(function (v) { return !(v && excluded[v.name]); });
    if (Array.isArray(r.libraryVersionsUsed)) r.libraryVersionsUsed = r.libraryVersionsUsed.filter(function (v) { return !(v && excluded[v.name]); });
  });
  bundleObj.entries = entries;
  return includedPresent;
}
function buildWorkspaceSharePayload(rec, includedParmIds) {
  var bundleObj, nowIso = new Date().toISOString();
  if (rec.id === activeWorkspaceId) {
    bundleObj = JSON.parse(buildBundle().bundleJsonText);
  } else {
    var m = rec.manifest ? JSON.parse(JSON.stringify(rec.manifest)) : {
      format: "workspace-manifest", formatVersion: 1,
      workspace: { id: rec.id, name: rec.name, created: rec.created, modified: rec.modified },
      library: { references: [] }, files: [], artifacts: [], runs: [],
      editorSession: { openTabs: [], activeTab: null }, snapshots: [], storage: { layer: "local", sizeBytes: 0 }
    };
    if (!m.library || !Array.isArray(m.library.references)) {
      m.library = { references: LIBRARY.map(function (e) { return { kind: e.kind, name: e.id, version: e.version || 1, lastModified: e.lastModified || nowIso, file: filePathFor(e.id, e.kind) }; }) };
    }
    var entries = {};
    LIBRARY.forEach(function (e) { entries["library/" + filePathFor(e.id, e.kind)] = e.source; });
    (Array.isArray(m.files) ? m.files : []).forEach(function (f) {
      if (f && typeof f.content === "string") entries["files/" + (f.path || filePathFor(f.name, f.kind))] = f.content;
    });
    var usedNames = {};
    m.artifacts = (Array.isArray(m.artifacts) ? m.artifacts : []).map(function (a) {
      var f = artifactText(a.value);
      var base = String(a.name).replace(/[^A-Za-z0-9_.-]/g, "_");
      var fname = base + "." + f.ext, n = 2;
      while (usedNames[fname]) { fname = base + "-" + n + "." + f.ext; n++; }
      usedNames[fname] = true;
      entries["artifacts/" + fname] = f.text;
      var copy = JSON.parse(JSON.stringify(a));
      copy.file = "artifacts/" + fname;
      return copy;
    });
    entries["README.txt"] = rec.name + " — workspace bundle (private share)\nExported: " + nowIso + "\nLibrary files are references, not copies. Copies under library/ are an offered payload for import on a device that does not have them — importing never applies one silently.\nImported bundles are data until inspected — they never run on their own.\n";
    bundleObj = { format: "workspace-bundle", formatVersion: 1, created: nowIso, workspace: rec.name, manifest: m, entries: entries };
  }
  var includedParms = filterShareBundle(bundleObj, includedParmIds);
  var mm = bundleObj.manifest;
  var included = [
    "Workspace \"" + rec.name + "\" (private bundle): " + (mm.artifacts || []).length + " artifact(s), " + (mm.runs || []).length + " run(s), " + ((mm.editorSession && mm.editorSession.openTabs) || []).length + " open tab(s)",
    ((mm.library && mm.library.references) || []).length + " library file(s) referenced, with copies offered on import",
    includedParms.length ? "Parameter sets (parms) included: " + includedParms.join(", ") : "Parameter sets (parms): none included — parms are excluded by default"
  ];
  return { payload: bundleObj, included: included, parmsIncluded: includedParms };
}

/* ---------------- create a share ---------------- */
function shareSelectedEntry() {
  var sel = $wb("shareFileSelect");
  var id = sel ? sel.value : shareSelectedFileId;
  return id ? libraryEntry(id) : null;
}
function shareSelectedWorkspace() {
  var sel = $wb("shareWorkspaceSelect");
  var id = sel ? sel.value : shareSelectedWorkspaceId;
  return id ? workspaceRecord(id) : null;
}
function attemptCreateShare(skipSecretGate) {
  if (typeof flushLibrarySave === "function") flushLibrarySave();
  var secretBox = $wb("shareSecretConfirm");
  if (secretBox) secretBox.hidden = true;
  var includedParmIds = [], scopeLabel = "", kind = shareKind;
  if (kind === "workspace") {
    var rec = shareSelectedWorkspace();
    if (!rec) { setShareCreateMsg("Pick a workspace to share first."); return; }
    scopeLabel = "Workspace \"" + rec.name + "\"";
    LIBRARY.forEach(function (e) { if (e.kind === "parm" && shareParmOptins[e.id]) includedParmIds.push(e.id); });
  } else {
    var entry = shareSelectedEntry();
    if (!entry) { setShareCreateMsg("Pick a file to share first."); return; }
    scopeLabel = entry.id + " (" + entry.kind + ")";
    if (entry.kind === "parm") {
      if (!shareFileParmOptin) {
        setShareCreateMsg("Parms are excluded by default — tick the opt-in box above to share the parm " + entry.id + ". Nothing was shared.");
        return;
      }
      includedParmIds = [entry.id];
    }
  }
  var flagged = includedParmIds.map(function (id) {
    var e = libraryEntry(id);
    return { id: id, check: e ? parmLooksSecret(e.source) : { flagged: false, reasons: [] } };
  }).filter(function (x) { return x.check.flagged; });
  if (flagged.length && !skipSecretGate) {
    var txt = $wb("shareSecretText");
    if (txt) txt.textContent = "Second confirmation needed: " + flagged.map(function (x) { return "the parm " + x.id + " looks like it contains a secret — it " + x.check.reasons.join("; it "); }).join(". ") + ". Sharing it sends its full contents in the package to whoever has the package and the code. Include it only if you mean to hand over that secret.";
    if (secretBox) secretBox.hidden = false;
    setShareCreateMsg("A parm you opted into looks like it contains a secret — it needs the second confirmation below before the share is created.");
    return;
  }
  doCreateShare(kind, scopeLabel, includedParmIds);
}
function doCreateShare(kind, scopeLabel, includedParmIds) {
  var built;
  try {
    if (kind === "workspace") {
      var rec = shareSelectedWorkspace();
      if (!rec) { setShareCreateMsg("Pick a workspace to share first."); return; }
      if (rec.id === activeWorkspaceId && typeof flushActiveWorkspace === "function") flushActiveWorkspace();
      built = buildWorkspaceSharePayload(rec, includedParmIds);
    } else {
      var entry = shareSelectedEntry();
      if (!entry) { setShareCreateMsg("Pick a file to share first."); return; }
      built = { payload: buildFileSharePayload(entry), included: ["File " + entry.id + " (" + entry.kind + ", v" + (entry.version || 1) + ") — only this file, not its dependencies"], parmsIncluded: entry.kind === "parm" ? [entry.id] : [] };
    }
  } catch (err) {
    setShareCreateMsg("The share could not be built: " + (err && err.message ? err.message : String(err)) + ". Nothing was shared; your work is still here.");
    return;
  }
  var nowIso = new Date().toISOString();
  var code = shareGenerateCode();
  var salt = shareRandomHex(16);
  var shareId = shareNewId();
  var pkg = {
    format: "tlrm-share", formatVersion: 1,
    shareId: shareId, kind: kind, scope: scopeLabel, created: nowIso,
    salt: salt, verifier: shareVerifierFor(salt, code),
    payloadFormat: built.payload.format, payload: built.payload,
    included: built.included, parmsIncluded: built.parmsIncluded
  };
  var packageText = JSON.stringify(pkg, null, 2);
  var entry2 = {
    id: shareId, kind: kind, scope: scopeLabel, direction: "sent",
    created: nowIso, code: code, status: "active", revokedAt: null,
    included: built.included, parmsIncluded: built.parmsIncluded,
    packageText: packageText,
    fileName: bundleSanitize(kind === "workspace" ? scopeLabel.replace(/^Workspace "|"$/g, "") : scopeLabel.replace(/ \(.*\)$/, "")) + "-share.json"
  };
  SHARES.unshift(entry2);
  persistShares();
  lastCreatedShareId = shareId;
  shareRevokeArmedId = null;
  var result = $wb("shareResult");
  if (result) result.hidden = false;
  var codeEl = $wb("shareResultCode");
  if (codeEl) codeEl.textContent = code;
  setShareResultMsg("Package for " + scopeLabel + " is ready: copy it or download the share file, and send the code separately. The share is listed in the registry below as active." + (sharesStoreError ? " " + sharesStoreError : ""));
  setShareCreateMsg("Share created for " + scopeLabel + " — it is in the registry below as active. The package does not contain the code; the code is shown above and kept in the registry.");
  renderShareRegistry();
}

/* ---------------- registry rendering ---------------- */
function renderShareRegistry() {
  var count = $wb("shareRegistryCount");
  if (count) count.textContent = SHARES.length ? String(SHARES.length) + (SHARES.length === 1 ? " share" : " shares") + " · " + SHARES_KEY : "";
  var wrap = $wb("shareRegistryList");
  if (!wrap) return;
  wrap.innerHTML = "";
  if (sharesStoreError) setShareRegistryMsg(sharesStoreError);
  if (!SHARES.length) {
    var p = document.createElement("p");
    p.className = "empty-note";
    p.style.margin = "0";
    p.textContent = "No shares recorded yet. Create one above, or import one below.";
    wrap.appendChild(p);
    return;
  }
  SHARES.forEach(function (entry) {
    var item = document.createElement("div");
    item.className = "share-item";
    item.setAttribute("data-share-id", entry.id);
    item.setAttribute("data-share-status", entry.status);
    item.setAttribute("data-share-kind", entry.kind);
    var nm = document.createElement("div");
    nm.className = "nm";
    var title = document.createElement("span");
    title.textContent = (entry.kind === "workspace" ? "Workspace share — " : "File share — ") + entry.scope;
    nm.appendChild(title);
    var status = document.createElement("span");
    status.className = "share-status " + entry.status;
    status.textContent = entry.status;
    nm.appendChild(status);
    item.appendChild(nm);
    var meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = (entry.direction === "received" ? "Received " : "Created ") + (fmtLibraryDateTime(entry.created) || entry.created || "—") +
      (entry.status === "revoked" && entry.revokedAt ? " · Revoked " + (fmtLibraryDateTime(entry.revokedAt) || entry.revokedAt) : "");
    item.appendChild(meta);
    var codeLine = document.createElement("div");
    codeLine.className = "counts";
    if (entry.code) {
      codeLine.appendChild(document.createTextNode("Code: "));
      var cv = document.createElement("span");
      cv.className = "share-code-value";
      cv.textContent = entry.code;
      codeLine.appendChild(cv);
    } else {
      codeLine.textContent = "Code: not stored for received shares — the code stays with the sender.";
    }
    item.appendChild(codeLine);
    var inc = document.createElement("div");
    inc.className = "counts";
    inc.textContent = "Included: " + ((entry.included || []).join("; ") || "—");
    item.appendChild(inc);
    var actions = document.createElement("div");
    actions.className = "lib-actions";
    if (entry.code) {
      var copyCodeBtn = document.createElement("button");
      copyCodeBtn.type = "button"; copyCodeBtn.className = "btn small share-copy-code"; copyCodeBtn.textContent = "Copy code";
      copyCodeBtn.setAttribute("data-share-id", entry.id);
      copyCodeBtn.addEventListener("click", function () {
        shareCopyText(entry.code, function (ok) { setShareRegistryMsg(ok ? "Code for " + entry.scope + " copied — send it separately from the package." : "The browser refused the copy — the code is shown in the registry entry above; copy it by hand."); });
      });
      actions.appendChild(copyCodeBtn);
    }
    var copyPkgBtn = document.createElement("button");
    copyPkgBtn.type = "button"; copyPkgBtn.className = "btn small share-copy-package"; copyPkgBtn.textContent = "Copy package";
    copyPkgBtn.setAttribute("data-share-id", entry.id);
    copyPkgBtn.addEventListener("click", function () {
      shareCopyText(entry.packageText, function (ok) { setShareRegistryMsg(ok ? "Package for " + entry.scope + " copied. It does not contain the code — send the code separately." : "The browser refused the copy — download the share file instead."); });
    });
    actions.appendChild(copyPkgBtn);
    var dlBtn = document.createElement("button");
    dlBtn.type = "button"; dlBtn.className = "btn small share-download"; dlBtn.textContent = "Download file";
    dlBtn.setAttribute("data-share-id", entry.id);
    dlBtn.addEventListener("click", function () { downloadShareFile(entry); });
    actions.appendChild(dlBtn);
    if (entry.direction !== "received" && entry.status === "active") {
      var revokeBtn = document.createElement("button");
      revokeBtn.type = "button"; revokeBtn.className = "btn small danger share-revoke"; revokeBtn.textContent = "Revoke";
      revokeBtn.setAttribute("data-share-id", entry.id);
      revokeBtn.addEventListener("click", function () { shareRevokeArmedId = entry.id; renderShareRegistry(); });
      actions.appendChild(revokeBtn);
    }
    item.appendChild(actions);
    if (shareRevokeArmedId === entry.id) {
      var confirm = document.createElement("div");
      confirm.className = "ws-confirm";
      var txt = document.createElement("div");
      txt.textContent = "Revoke the share of " + entry.scope + "? Revoking stops this share's code from importing in this app, on this device. It does NOT delete copies already imported, and it does not take back a package already sent — a package already handed out can still be imported wherever its share record has not been revoked. This cannot be undone.";
      confirm.appendChild(txt);
      var cActions = document.createElement("div");
      cActions.className = "lib-actions";
      var yesBtn = document.createElement("button");
      yesBtn.type = "button"; yesBtn.className = "btn small danger share-revoke-yes"; yesBtn.textContent = "Yes, revoke this share";
      yesBtn.setAttribute("data-share-id", entry.id);
      yesBtn.addEventListener("click", function () { revokeShare(entry.id); });
      var noBtn = document.createElement("button");
      noBtn.type = "button"; noBtn.className = "btn small share-revoke-no"; noBtn.textContent = "Cancel";
      noBtn.addEventListener("click", function () { shareRevokeArmedId = null; renderShareRegistry(); });
      cActions.appendChild(yesBtn); cActions.appendChild(noBtn);
      confirm.appendChild(cActions);
      item.appendChild(confirm);
    }
    wrap.appendChild(item);
  });
}
function revokeShare(id) {
  var entry = shareEntryById(id);
  if (!entry) return;
  entry.status = "revoked";
  entry.revokedAt = new Date().toISOString();
  shareRevokeArmedId = null;
  persistShares();
  renderShareRegistry();
  setShareRegistryMsg("Share of " + entry.scope + " revoked. Its code no longer imports in this app, on this device. Copies already imported were not deleted, and a package already sent was not taken back.");
}

/* ---------------- create-form rendering ---------------- */
function renderShareParmArea() {
  var area = $wb("shareParmArea");
  if (!area) return;
  area.innerHTML = "";
  var head = document.createElement("div");
  head.style.cssText = "font-size:12px;font-weight:600";
  head.textContent = "Parameter sets (parms) — excluded by default";
  area.appendChild(head);
  if (shareKind === "workspace") {
    var parms = LIBRARY.filter(function (e) { return e.kind === "parm"; });
    if (!parms.length) {
      var none = document.createElement("div");
      none.className = "library-note";
      none.textContent = "There are no parms in the library, so none can be included.";
      area.appendChild(none);
      return;
    }
    var note = document.createElement("div");
    note.className = "library-note";
    note.textContent = "A workspace share carries copies of the library files the workspace references — except parms. Tick a parm below only if this share should include it:";
    area.appendChild(note);
    parms.forEach(function (e) {
      var check = parmLooksSecret(e.source);
      var lab = document.createElement("label");
      lab.className = "share-parm-row";
      var cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "share-parm-optin";
      cb.setAttribute("data-parm", e.id);
      cb.checked = !!shareParmOptins[e.id];
      cb.addEventListener("change", function () {
        if (cb.checked) shareParmOptins[e.id] = true; else delete shareParmOptins[e.id];
      });
      lab.appendChild(cb);
      var span = document.createElement("span");
      span.appendChild(document.createTextNode("Include parm " + e.id + " (v" + (e.version || 1) + ")"));
      if (check.flagged) {
        var flag = document.createElement("span");
        flag.className = "hint share-flag";
        flag.textContent = "Flagged: this parm looks like it contains a secret — it " + check.reasons.join("; it ") + ". Including it will need a second, explicit confirmation.";
        span.appendChild(flag);
      }
      lab.appendChild(span);
      area.appendChild(lab);
    });
    return;
  }
  var entry = shareSelectedEntry();
  if (entry && entry.kind === "parm") {
    var check2 = parmLooksSecret(entry.source);
    var lab2 = document.createElement("label");
    lab2.className = "share-parm-row";
    var cb2 = document.createElement("input");
    cb2.type = "checkbox";
    cb2.id = "shareParmFileOptin";
    cb2.checked = !!shareFileParmOptin;
    cb2.addEventListener("change", function () { shareFileParmOptin = cb2.checked; });
    lab2.appendChild(cb2);
    var span2 = document.createElement("span");
    span2.appendChild(document.createTextNode("Include this parm in the share — parms are excluded by default, so this share is not created until this box is ticked"));
    if (check2.flagged) {
      var flag2 = document.createElement("span");
      flag2.className = "hint share-flag";
      flag2.textContent = "Flagged: this parm looks like it contains a secret — it " + check2.reasons.join("; it ") + ". Sharing it will need a second, explicit confirmation.";
      span2.appendChild(flag2);
    }
    lab2.appendChild(span2);
    area.appendChild(lab2);
  } else {
    var note2 = document.createElement("div");
    note2.className = "library-note";
    note2.textContent = entry ? "This share is for " + entry.id + " only — parms are not involved." : "Pick a file above.";
    area.appendChild(note2);
  }
}
function renderShareForm() {
  var wsRadio = $wb("shareKindWorkspace"), fileRadio = $wb("shareKindFile");
  if (wsRadio) wsRadio.checked = shareKind !== "file";
  if (fileRadio) fileRadio.checked = shareKind === "file";
  var wsRow = $wb("shareWorkspaceRow"); if (wsRow) wsRow.hidden = shareKind === "file";
  var fileRow = $wb("shareFileRow"); if (fileRow) fileRow.hidden = shareKind !== "file";
  var wsSel = $wb("shareWorkspaceSelect");
  if (wsSel) {
    var curWs = shareSelectedWorkspaceId || activeWorkspaceId;
    wsSel.innerHTML = "";
    sortedWorkspaces().forEach(function (r) {
      var opt = document.createElement("option");
      opt.value = r.id;
      opt.textContent = r.name + (r.id === activeWorkspaceId ? " (active)" : "");
      wsSel.appendChild(opt);
    });
    if (curWs && workspaceRecord(curWs)) wsSel.value = curWs;
    shareSelectedWorkspaceId = wsSel.value || null;
  }
  var fileSel = $wb("shareFileSelect");
  if (fileSel) {
    var curFile = shareSelectedFileId || currentId;
    fileSel.innerHTML = "";
    LIBRARY.forEach(function (e) {
      var opt = document.createElement("option");
      opt.value = e.id;
      opt.textContent = e.id + " (" + e.kind + ", v" + (e.version || 1) + ")";
      fileSel.appendChild(opt);
    });
    if (curFile && libraryEntry(curFile)) fileSel.value = curFile;
    shareSelectedFileId = fileSel.value || null;
  }
  renderShareParmArea();
}
function renderShareCard() {
  renderShareForm();
  renderShareRegistry();
}

/* ---------------- open the card pre-selected ---------------- */
function openShareForFile(id) {
  if (!libraryEntry(id)) return;
  shareKind = "file";
  shareSelectedFileId = id;
  shareFileParmOptin = false;
  if (typeof switchView === "function") switchView("library");
  if (typeof setLibrarySubtab === "function") setLibrarySubtab("workspaces");
  renderShareCard();
  var sec = $wb("shareSection");
  if (sec && sec.scrollIntoView) sec.scrollIntoView({ block: "start" });
  setShareCreateMsg("Sharing the file " + id + " — review the parm rule below, then create the share. The package and the code travel separately.");
}
function openShareForWorkspace(id) {
  if (!workspaceRecord(id)) return;
  shareKind = "workspace";
  shareSelectedWorkspaceId = id;
  if (typeof switchView === "function") switchView("library");
  if (typeof setLibrarySubtab === "function") setLibrarySubtab("workspaces");
  renderShareCard();
  var sec = $wb("shareSection");
  if (sec && sec.scrollIntoView) sec.scrollIntoView({ block: "start" });
  var rec = workspaceRecord(id);
  setShareCreateMsg("Sharing the workspace \"" + (rec ? rec.name : id) + "\" — review the parm rule below, then create the share. The package and the code travel separately.");
}

/* ---------------- import a share ---------------- */
function importSharePackageText(text, label) {
  var pkg;
  try { pkg = JSON.parse(text); }
  catch (err) {
    setShareImportMsg("That is not a share package: it is not valid JSON (" + (err && err.message ? err.message : String(err)) + "). Nothing was changed.");
    return;
  }
  if (!pkg || pkg.format !== "tlrm-share") {
    setShareImportMsg("That text is JSON, but it is not a tlrm-share package (format: " + (pkg && pkg.format ? pkg.format : "unknown") + "). A plain workspace bundle goes in the Workspace bundle card; a plain library export goes in the Library export & import card. Nothing was changed.");
    return;
  }
  if (typeof pkg.salt !== "string" || typeof pkg.verifier !== "string" || !pkg.payload || typeof pkg.payload !== "object") {
    setShareImportMsg("That share package is incomplete — it has no code verifier or no payload. Nothing was changed.");
    return;
  }
  var codeInput = $wb("shareImportCode");
  var code = codeInput ? codeInput.value : "";
  if (!shareNormalizeCode(code)) {
    setShareImportMsg("Enter the share code first — it was sent separately from the package. Nothing was changed.");
    return;
  }
  if (shareVerifierFor(pkg.salt, code) !== pkg.verifier) {
    setShareImportMsg("Wrong code — that code does not match this share package, so the import is refused. Nothing was changed.");
    return;
  }
  var local = shareEntryById(pkg.shareId);
  if (local && local.status === "revoked") {
    setShareImportMsg("This share has been revoked in this app, so its code no longer imports here — the import is refused. Revoking does not delete copies already imported, and copies of this share recorded in other apps are not affected. Nothing was changed.");
    return;
  }
  var recordedReceived = false;
  if (!local) {
    SHARES.unshift({
      id: pkg.shareId, kind: pkg.kind || "file", scope: pkg.scope || "(unnamed share)", direction: "received",
      created: pkg.created || new Date().toISOString(), code: null, status: "received", revokedAt: null,
      included: Array.isArray(pkg.included) ? pkg.included : [], parmsIncluded: Array.isArray(pkg.parmsIncluded) ? pkg.parmsIncluded : [],
      packageText: text, fileName: bundleSanitize(pkg.scope || "share") + "-share.json"
    });
    persistShares();
    renderShareRegistry();
    recordedReceived = true;
  }
  var recordedNote = recordedReceived ? "and the share is recorded below as received. " : "This share is already recorded in this app's registry below. ";
  var sourceLabel = "private share (" + label + ")";
  if (pkg.payload.format === "workspace-bundle" && pkg.payload.manifest) {
    if (typeof previewBundle !== "function") { setShareImportMsg("The workspace import is unavailable in this build. Nothing was changed."); return; }
    previewBundle(pkg.payload.manifest, pkg.payload.entries || {}, sourceLabel);
    setShareImportMsg("Code accepted for the share of " + (pkg.scope || "a workspace") + ", " + recordedNote + "Its payload is a private workspace bundle — review the bundle import preview in the Workspace bundle card above and confirm there. Nothing has been imported yet, and nothing runs on import.");
    if (typeof setLibrarySubtab === "function") setLibrarySubtab("sync");
    var wsSec = $wb("wsBundleSection");
    if (wsSec && wsSec.scrollIntoView) wsSec.scrollIntoView({ block: "start" });
  } else if (pkg.payload.format === "library-bundle" && pkg.payload.manifest) {
    if (typeof previewLibImport !== "function") { setShareImportMsg("The library import is unavailable in this build. Nothing was changed."); return; }
    previewLibImport(pkg.payload.manifest, pkg.payload.entries || {}, sourceLabel);
    setShareImportMsg("Code accepted for the share of " + (pkg.scope || "a file") + ", " + recordedNote + "Its payload is a one-file library bundle — review the library import preview in the Library — export & import card below and confirm there. Nothing has been imported yet, and nothing runs on import.");
    if (typeof setLibrarySubtab === "function") setLibrarySubtab("sync");
    var libPrev = $wb("libImportPreview");
    if (libPrev && libPrev.scrollIntoView) libPrev.scrollIntoView({ block: "start" });
  } else {
    setShareImportMsg("The code is right, but the package's payload is not a workspace bundle or a library bundle (payload format: " + (pkg.payloadFormat || pkg.payload.format || "unknown") + "), so there is nothing here that can be imported. Nothing was changed.");
  }
}
/* The plain bundle / library paste boxes call this first: a
   tlrm-share package pasted there is moved to this card, which
   is the only place a share code can be entered. */
function tryRedirectSharePackage(text) {
  var parsed;
  try { parsed = JSON.parse(text); } catch (err) { return false; }
  if (!parsed || parsed.format !== "tlrm-share") return false;
  if (typeof switchView === "function") switchView("library");
  if (typeof setLibrarySubtab === "function") setLibrarySubtab("workspaces");
  var paste = $wb("shareImportPaste");
  if (paste) paste.value = text;
  setShareImportMsg("That pasted text is a private share package (tlrm-share), not a plain bundle — it has been moved to the Private sharing card. Enter the share code that was sent separately, then use “Check the code & preview the import”. The code is the second factor and travels separately from the package.");
  var sec = $wb("shareSection");
  if (sec && sec.scrollIntoView) sec.scrollIntoView({ block: "start" });
  var codeInput = $wb("shareImportCode");
  if (codeInput && codeInput.focus) codeInput.focus();
  return true;
}

/* ---------------- sharing wiring ---------------- */
var shareKindWorkspaceEl = $wb("shareKindWorkspace");
if (shareKindWorkspaceEl) shareKindWorkspaceEl.addEventListener("change", function () { if (shareKindWorkspaceEl.checked) { shareKind = "workspace"; renderShareForm(); } });
var shareKindFileEl = $wb("shareKindFile");
if (shareKindFileEl) shareKindFileEl.addEventListener("change", function () { if (shareKindFileEl.checked) { shareKind = "file"; renderShareForm(); } });
var shareWorkspaceSelectEl = $wb("shareWorkspaceSelect");
if (shareWorkspaceSelectEl) shareWorkspaceSelectEl.addEventListener("change", function () { shareSelectedWorkspaceId = shareWorkspaceSelectEl.value; });
var shareFileSelectEl = $wb("shareFileSelect");
if (shareFileSelectEl) shareFileSelectEl.addEventListener("change", function () { shareSelectedFileId = shareFileSelectEl.value; shareFileParmOptin = false; renderShareParmArea(); });
var shareCreateBtn = $wb("shareCreateBtn");
if (shareCreateBtn) shareCreateBtn.addEventListener("click", function () { attemptCreateShare(false); });
var shareSecretYesBtn = $wb("shareSecretYesBtn");
if (shareSecretYesBtn) shareSecretYesBtn.addEventListener("click", function () {
  var box = $wb("shareSecretConfirm");
  if (box) box.hidden = true;
  attemptCreateShare(true);
});
var shareSecretCancelBtn = $wb("shareSecretCancelBtn");
if (shareSecretCancelBtn) shareSecretCancelBtn.addEventListener("click", function () {
  var box = $wb("shareSecretConfirm");
  if (box) box.hidden = true;
  setShareCreateMsg("Share cancelled — the flagged parm was not included and nothing was shared.");
});
var shareCopyCodeBtn = $wb("shareCopyCodeBtn");
if (shareCopyCodeBtn) shareCopyCodeBtn.addEventListener("click", function () {
  var entry = lastCreatedShareId ? shareEntryById(lastCreatedShareId) : null;
  if (!entry || !entry.code) return;
  shareCopyText(entry.code, function (ok) { setShareResultMsg(ok ? "Code copied — send it separately from the package, through a channel you already trust." : "The browser refused the copy — the code is shown above; copy it by hand."); });
});
var shareCopyPackageBtn = $wb("shareCopyPackageBtn");
if (shareCopyPackageBtn) shareCopyPackageBtn.addEventListener("click", function () {
  var entry = lastCreatedShareId ? shareEntryById(lastCreatedShareId) : null;
  if (!entry) return;
  shareCopyText(entry.packageText, function (ok) { setShareResultMsg(ok ? "Package copied. It does not contain the code — send the code separately." : "The browser refused the copy — use Download share file instead."); });
});
var shareDownloadBtn = $wb("shareDownloadBtn");
if (shareDownloadBtn) shareDownloadBtn.addEventListener("click", function () {
  var entry = lastCreatedShareId ? shareEntryById(lastCreatedShareId) : null;
  if (entry) downloadShareFile(entry);
});
var shareImportBtn = $wb("shareImportBtn");
if (shareImportBtn) shareImportBtn.addEventListener("click", function () {
  var paste = $wb("shareImportPaste");
  var text = paste ? paste.value : "";
  if (!text.trim()) { setShareImportMsg("Paste the share package text first, or load the share file above."); return; }
  importSharePackageText(text, "pasted text");
});
var shareImportFileBtn = $wb("shareImportFileBtn");
if (shareImportFileBtn) shareImportFileBtn.addEventListener("click", function () {
  var input = $wb("shareImportFileInput");
  if (!input || !input.files || !input.files.length) { setShareImportMsg("Choose a share file first."); return; }
  var file = input.files[0];
  var reader = new FileReader();
  reader.onload = function () {
    var text = new TextDecoder("utf-8").decode(reader.result);
    var paste = $wb("shareImportPaste");
    if (paste) paste.value = text;
    importSharePackageText(text, file.name);
  };
  reader.onerror = function () { setShareImportMsg("That file could not be read. Nothing was changed."); };
  reader.readAsArrayBuffer(file);
});
loadShares();
document.addEventListener("tlrm-init-done", function () { loadShares(); if (typeof renderShares === "function") renderShares(); });
renderShareCard();
/* The library list and workspace list were first rendered before
   this script loaded, so their Share buttons (guarded by typeof
   checks at render time) are missing — re-render both now that
   openShareForFile / openShareForWorkspace exist. */
if (typeof renderLibrary === "function") renderLibrary();
if (typeof renderWorkspaces === "function") renderWorkspaces();
