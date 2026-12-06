
"use strict";
/* ============================================================
   LAYER 3 — WORKBENCH APP (continued) · Large CSV import — Phase 3, piece 3
   The import card in the Workbench view. A picked CSV is validated by the
   Layer 1 strict pre-check (validateCsvImport) and then run through the
   existing pipeline by runParmSource, exactly as a parm run — no second
   parser, no second runner. The picked file text lives only in memory:
   it is never written to the library or the autosave cache (a 5 MB file
   would not fit the local-storage budget), so a saved import parm records
   the recipe — source file name, target, mode, row limit — and re-running
   means picking the file again. Artifacts and run records are kept the
   usual way, so large results show in the per-workspace storage readout.
   Google Drive: honestly out of reach for a static app (no picker, no
   account, no server) — see the card's explanation.
   ============================================================ */
(function () {
  var limitsLine = document.getElementById("importLimitsLine");
  if (limitsLine && typeof RUN_LIMITS !== "undefined")
    limitsLine.textContent = "Limits: " + RUN_LIMITS.maxCsvRows.toLocaleString() + " rows · 5 MB · " + (RUN_LIMITS.maxRunMs / 1000) + " s per run";
  var state = { fileName: null, text: null, report: null };
  function el(id) { return document.getElementById(id); }
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;"); }
  function fmt(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
  function maxRowsInput() {
    var v = parseInt((el("importMaxRows") || {}).value, 10);
    if (isNaN(v) || v < 1) return RUN_LIMITS.maxCsvRows;
    return Math.min(v, RUN_LIMITS.maxCsvRows);
  }
  function targetId() { var s = el("importTargetSelect"); return s ? s.value : "cards.check_deck"; }
  function importParmSource(name, fileName, target, maxRows) {
    var safe = String(fileName).replace(/"/g, "'");
    var lines = ["parm " + name,
      "  imp cards_csv = \"" + safe + "\"",
      "  max_rows = " + maxRows,
      "  mode = \"strict\""];
    if (target === "cards.validate_cards") lines.push("  run cards.validate_cards(csv: in.cards_csv, mode: mode)");
    else if (target === "cards.parse_cards") lines.push("  run cards.parse_cards(csv: in.cards_csv)");
    else lines.push("  run cards.check_deck(deck: in.cards_csv)");
    return lines.join("\n") + "\n";
  }
  function showSummary(html) { var s = el("importSummary"); if (s) s.innerHTML = html; }
  function showResult(html) { var r = el("importResult"); if (r) r.innerHTML = html; }
  function errBox(messages) {
    var box = document.createElement("div");
    box.className = "err-box";
    messages.forEach(function (m) {
      var d = document.createElement("div");
      d.className = "emsg";
      d.textContent = m;
      box.appendChild(d);
    });
    return box;
  }
  function validateCurrent() {
    showResult("");
    if (!state.text) { showSummary("<p class=\"empty-note\" style=\"margin:0\">No file picked yet — choose a CSV file, or try the 5,000-row sample.</p>"); return null; }
    var t0 = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
    var rep = validateCsvImport(state.text, state.fileName, maxRowsInput());
    var ms = Math.round(((typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now()) - t0);
    state.report = rep;
    if (!rep.ok) {
      showSummary("<p class=\"status-line\" style=\"margin:0\">Checked " + esc(rep.fileName) + " — not imported.</p>");
      var box = errBox(rep.errors.map(function (e) { return e.message; }));
      var holder = el("importResult"); holder.innerHTML = ""; holder.appendChild(box);
      return rep;
    }
    showSummary("<p class=\"status-line ok\" style=\"margin:0\">Checked " + esc(rep.fileName) + ": " + fmt(rep.dataRows) + " data rows, " + rep.columns.length + " columns (" + esc(rep.columns.join(", ")) + "), " + fmt(rep.blankLinesSkipped) + " blank line(s) skipped, " + fmt(rep.bytes) + " bytes, checked in " + ms + " ms. Ready to run.</p>");
    return rep;
  }
  function readPickedFile(file) {
    if (file.text) return Promise.resolve(file.text());
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(String(r.result)); };
      r.onerror = function () { rej(new Error("Could not read that file.")); };
      r.readAsText(file);
    });
  }
  function buildSampleCsv(n) {
    var lines = ["name,cost,text,art"];
    for (var i = 1; i <= n; i++) {
      var bad = (i % 25 === 0);
      var name = (bad && i % 50 === 0) ? "" : "Card " + ("0000" + i).slice(-4);
      var cost = bad ? -1 : (i % 7);
      var text = (i % 10 === 0) ? "Deal " + (i % 5 + 1) + " damage, then draw a card." : "Sample card number " + i + ".";
      lines.push(name + "," + cost + ",\"" + text + "\",card-" + i + ".png");
      if (i % 500 === 0) lines.push("");
    }
    return lines.join("\n") + "\n";
  }
  function withImportLabel(fn) {
    /* Stable on purpose: the run is labelled by the pipeline it ran
       ("import · cards.check_deck"), never by which saved import was
       selected — otherwise re-running the same pipeline after picking
       a saved import records a second set of artifacts under a new
       producer instead of replacing the step's own (owner-only
       replacement, product plan p. 6). */
    var label = "import · " + targetId();
    var had = (typeof currentFile !== "undefined");
    var old = had ? currentFile : null;
    try { currentFile = { kind: "parm", name: label }; return fn(); }
    finally { if (had) currentFile = old; }
  }
  function runImport() {
    if (!state.text) { showSummary("<p class=\"empty-note\" style=\"margin:0\">No file picked yet — choose a CSV file, or try the 5,000-row sample.</p>"); return; }
    var rep = validateCurrent();
    if (!rep || !rep.ok) return;
    var target = targetId();
    var src = importParmSource("import_run", state.fileName, target, maxRowsInput());
    var registry = buildRegistry();
    var t0 = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
    var outcome;
    try {
      outcome = runParmSource(src, { imports: { cards_csv: state.text }, asks: {} }, registry);
    } catch (err) {
      withImportLabel(function () {
        if (err && err.trace && err.trace.length) renderTrace(err.trace);
        showError(err, src);
        if (typeof recordRun === "function") recordRun("failed", null, err);
        renderLibrary();
      });
      var failed = err && err.trace ? err.trace.filter(function (r) { return r.status === "failed"; })[0] : null;
      showSummary("<p class=\"status-line\" style=\"margin:0\">Run stopped" + (failed ? " in step" + failed.step + " (" + failed.target + ")" : "") + " — see the Run card above for the step trace. Nothing was saved from the failed step.</p>");
      return;
    }
    var ms = Math.round(((typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now()) - t0);
    withImportLabel(function () { renderOutcome(outcome); });
    var bundle = (outcome.results && outcome.results[0]) ? outcome.results[0].bundle : {};
    var line = "Ran " + target + " on " + state.fileName + " — " + fmt(rep.dataRows) + " rows in";
    if (typeof bundle.total === "number") line += ", " + fmt(bundle.total) + " total";
    if (Array.isArray(bundle.valid) && Array.isArray(bundle.bad)) line += ", " + fmt(bundle.valid.length) + " valid, " + fmt(bundle.bad.length) + " need fixes";
    if (Array.isArray(bundle.cards)) line += ", " + fmt(bundle.cards.length) + " cards parsed";
    line += ", in " + ms + " ms. Artifacts are on the bench (Artifacts view).";
    showSummary("<p class=\"status-line ok\" style=\"margin:0\">" + esc(line) + "</p><p class=\"empty-note\" style=\"margin:4px 0 0\" id=\"importStorageLine\">Workspace storage readout updates on autosave…</p>");
    setTimeout(function () {
      var lineEl = el("importStorageLine");
      if (!lineEl) return;
      try {
        var rec = workspaceRecord(activeWorkspaceId);
        lineEl.textContent = rec ? "Workspace storage now: " + workspaceCountsText(workspaceCounts(rec)) + "." : "";
      } catch (e) { lineEl.textContent = ""; }
    }, 900);
  }
  function listImportParms() {
    var out = [];
    (typeof LIBRARY !== "undefined" ? LIBRARY : []).forEach(function (e) {
      if (e.kind !== "parm") return;
      try {
        var p = parseFile(e.source);
        if (p.kind === "parm" && p.imports.length && p.values.some(function (v) { return v.name === "max_rows"; })) out.push({ id: e.id, parsed: p });
      } catch (err) { /* not an import parm */ }
    });
    return out;
  }
  function refreshImportParmOptions() {
    var sel = el("importParmSelect");
    if (!sel) return;
    var cur = sel.value;
    sel.innerHTML = "";
    var none = document.createElement("option");
    none.value = ""; none.textContent = "— no saved import —";
    sel.appendChild(none);
    listImportParms().forEach(function (ip) {
      var o = document.createElement("option");
      o.value = ip.id; o.textContent = ip.id;
      sel.appendChild(o);
    });
    if (cur) sel.value = cur;
  }
  function applyImportParm(name) {
    var hint = el("importExpects");
    if (!name) { if (hint) hint.textContent = ""; return; }
    var found = null;
    listImportParms().forEach(function (ip) { if (ip.id === name) found = ip; });
    if (!found) { if (hint) hint.textContent = ""; return; }
    var p = found.parsed;
    var maxV = null, modeV = null;
    p.values.forEach(function (v) { if (v.name === "max_rows") maxV = v.expr; if (v.name === "mode") modeV = v.expr; });
    if (maxV && maxV.t === "num") { var inp = el("importMaxRows"); if (inp) inp.value = String(Math.min(maxV.value, RUN_LIMITS.maxCsvRows)); }
    if (p.runs.length) {
      var parts = flattenCallee(p.runs[0].call.callee);
      var tid = parts ? parts.slice(-2).join(".") : null;
      var ts = el("importTargetSelect");
      if (tid && ts) {
        var ok = false;
        for (var i = 0; i < ts.options.length; i++) if (ts.options[i].value === tid) ok = true;
        if (ok) ts.value = tid;
      }
    }
    if (hint) hint.textContent = "Saved import expects file \"" + (p.imports[0] ? p.imports[0].path : "") + "\" — pick that file (or an updated copy with the same columns) to re-run." + (modeV ? " Mode: " + (modeV.value || "strict") + "." : "");
  }
  function saveImportParm() {
    if (!state.text) { showSummary("<p class=\"empty-note\" style=\"margin:0\">No file picked yet — pick a file first, then save the import.</p>"); return; }
    var base = String(state.fileName || "cards").replace(/\.[^.]*$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "cards";
    var name = "import_" + base;
    if (!/^[a-z][a-z0-9_]*$/.test(name)) name = "import_cards";
    var src = importParmSource(name, state.fileName, targetId(), maxRowsInput());
    var existing = (typeof LIBRARY !== "undefined" ? LIBRARY : []).filter(function (x) { return x.id === name; })[0];
    if (existing) {
      existing.source = src;
      existing.originalSource = src;
      existing.version = (existing.version || 1) + 1;
      existing.lastModified = new Date().toISOString();
    } else {
      LIBRARY.push({ id: name, kind: "parm", group: "Mine", desc: "Saved CSV import: " + state.fileName + " through " + targetId() + ", max " + maxRowsInput() + " rows.", source: src, originalSource: src, version: 1, lastModified: new Date().toISOString(), status: null });
    }
    if (typeof commitLibraryChange === "function") commitLibraryChange();
    if (typeof renderLibrary === "function") renderLibrary();
    refreshImportParmOptions();
    var sel = el("importParmSelect");
    if (sel) sel.value = name;
    applyImportParm(name);
    showSummary("<p class=\"status-line ok\" style=\"margin:0\">Saved import parm \"" + esc(name) + "\" in the library (Parameter sets" + (existing ? ", updated to v" + existing.version : "") + "). It records the file name, the pipeline, and the row limit — the file itself is not stored, so pick it again to re-run.</p>");
  }
  var fileInput = el("importFileInput");
  if (fileInput) fileInput.addEventListener("change", function () {
    var f = fileInput.files && fileInput.files[0];
    if (!f) return;
    readPickedFile(f).then(function (text) {
      state.fileName = f.name;
      state.text = text;
      validateCurrent();
    }).catch(function (err) {
      showSummary("<p class=\"status-line\" style=\"margin:0\">Could not read that file: " + esc(err && err.message ? err.message : String(err)) + "</p>");
    });
  });
  var checkBtn = el("importCheckBtn");
  if (checkBtn) checkBtn.addEventListener("click", function () { validateCurrent(); });
  var runBtn = el("importRunBtn");
  if (runBtn) runBtn.addEventListener("click", function () { runImport(); });
  var saveBtn = el("importSaveParmBtn");
  if (saveBtn) saveBtn.addEventListener("click", function () { saveImportParm(); });
  var sampleBtn = el("importSampleBtn");
  if (sampleBtn) sampleBtn.addEventListener("click", function () {
    state.fileName = "sample-cards-5000.csv";
    state.text = buildSampleCsv(5000);
    validateCurrent();
  });
  var parmSel = el("importParmSelect");
  if (parmSel) parmSel.addEventListener("change", function () { applyImportParm(parmSel.value); });
  refreshImportParmOptions();
  window.TLRM_IMPORT = { validate: validateCsvImport, limits: RUN_LIMITS, sampleCsv: buildSampleCsv, getState: function () { return state; }, runImport: runImport, saveImportParm: saveImportParm, refreshImportParmOptions: refreshImportParmOptions };
})();

