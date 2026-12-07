"use strict";
/* ============================================================
   DISMISSED EXPLANATIONS (UI round, Dec 2026)
   Every explanation with a Dismiss button can be sent away
   persistently, and read again (or brought back) in Docs.
   - Storage: one JSON array under the NEW key
     app.dismissedExplanations.v1 — the first-run guide keeps
     its own key (app.firstRunGuide.v1) and its own behaviour;
     the guide only JOINS this list (by reading its key) so it
     shows up in Docs when dismissed, and restoring it here
     goes through the guide's own footer restore.
   - Dismissing hides the whole block in place; restoring
     unhides it exactly where it was. Nothing is ever deleted.
   - The two one-line view headers (workbench, artifacts) have
     no Dismiss button and never appear here.
   ============================================================ */
(function () {
  var KEY = "app.dismissedExplanations.v1";
  var GUIDE_KEY = "app.firstRunGuide.v1";
  var LABELS = {
    intro: "what TLRM is",
    largeImport: "Large CSV import",
    export: "Export — transpiled code",
    golden: "Golden Tests",
    execTests: "Executed transpiler tests",
    library: "Library",
    workspaces: "Workspaces",
    "lib-export": "Library — export",
    "lib-import": "Import into the library",
    "bundle-export": "Workspace bundle — export",
    "bundle-import": "Import a bundle",
    snapshots: "Snapshots",
    restoring: "Restoring a snapshot",
    "run-history": "Run history",
    sharing: "Private sharing",
    "honest-limits": "Honest limits",
    registry: "Share registry",
    "import-share": "Import a private share",
    sync: "Sync",
    "sync-export": "Sync — export",
    "sync-import": "Sync — import",
    "sync-limits": "What sync can / cannot do",
    trash: "Library Trash",
    shippedReimport: "Shipped library — re-import",
    firstRunGuide: "First-run guide"
  };

  function readList() {
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || "[]");
      if (!Array.isArray(v)) return [];
      return v.filter(function (k) { return typeof k === "string" && LABELS[k]; });
    } catch (e) { return []; }
  }
  function writeList(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { /* best-effort */ }
  }
  function guideDismissed() {
    try { return localStorage.getItem(GUIDE_KEY) === "dismissed"; } catch (e) { return false; }
  }
  /* Everything dismissed: the stored list, plus the first-run
     guide when its own key says dismissed. */
  function allDismissed() {
    var list = readList();
    if (guideDismissed() && list.indexOf("firstRunGuide") < 0) list.push("firstRunGuide");
    return list;
  }

  /* The block in place, for hiding / restoring / reading. */
  function blockEl(key) {
    if (key === "firstRunGuide") return document.getElementById("firstRunCard");
    if (key === "shippedReimport") return document.getElementById("shippedReimportExpl");
    return document.querySelector('.expl[data-expl="' + key + '"]');
  }
  /* The readable text of a dismissed item, as HTML. The clone's
     ids are stripped so the Docs copy never duplicates the
     original's ids; the shipped re-import copy drops its own
     Dismiss button. */
  function bodyHtml(key) {
    var src = null;
    if (key === "firstRunGuide") src = document.getElementById("firstRunBody");
    else if (key === "shippedReimport") src = document.getElementById("shippedReimportExpl");
    else {
      var w = document.querySelector('.expl[data-expl="' + key + '"]');
      src = w ? w.querySelector(".expl-body") : null;
    }
    if (!src) return "<p>The text for this explanation is no longer on the page.</p>";
    var tmp = document.createElement("div");
    tmp.innerHTML = src.innerHTML;
    tmp.querySelectorAll(".expl-dismiss").forEach(function (b) { b.remove(); });
    tmp.querySelectorAll("[id]").forEach(function (el) { el.removeAttribute("id"); });
    return tmp.innerHTML;
  }

  function applyHidden() {
    readList().forEach(function (key) {
      var el = blockEl(key);
      if (el) el.hidden = true;
    });
    if (guideDismissed()) {
      var card = document.getElementById("firstRunCard");
      if (card) card.hidden = true;
    }
  }

  function render() {
    var listEl = document.getElementById("dismissedList");
    var emptyEl = document.getElementById("dismissedEmpty");
    if (!listEl) return;
    var keys = allDismissed();
    listEl.innerHTML = "";
    if (emptyEl) emptyEl.hidden = keys.length > 0;
    keys.forEach(function (key) {
      var item = document.createElement("div");
      item.className = "dismissed-item";
      var h = document.createElement("h3");
      h.textContent = LABELS[key] || key;
      var body = document.createElement("div");
      body.className = "dismissed-body";
      body.innerHTML = bodyHtml(key);
      var btn = document.createElement("button");
      btn.className = "btn small";
      btn.type = "button";
      btn.setAttribute("data-restore-expl", key);
      btn.textContent = "Restore";
      item.appendChild(h);
      item.appendChild(body);
      item.appendChild(btn);
      listEl.appendChild(item);
    });
  }

  function dismiss(key) {
    if (!LABELS[key] || key === "firstRunGuide") return;
    var list = readList();
    if (list.indexOf(key) < 0) { list.push(key); writeList(list); }
    var el = blockEl(key);
    if (el) el.hidden = true;
    render();
  }
  function restore(key) {
    if (!LABELS[key]) return;
    var list = readList();
    var i = list.indexOf(key);
    if (i >= 0) { list.splice(i, 1); writeList(list); }
    if (key === "firstRunGuide") {
      /* The guide restores through its own footer link, which
         unhides the card, stores "shown", and fires
         tlrm:dismissed-changed so this list re-renders. */
      var link = document.getElementById("firstRunFooterLink");
      if (link) link.click();
      return;
    }
    var el = blockEl(key);
    if (el) el.hidden = false;
    render();
  }

  document.addEventListener("click", function (ev) {
    var d = ev.target && ev.target.closest ? ev.target.closest(".expl-dismiss") : null;
    if (d) { dismiss(d.getAttribute("data-dismiss-expl")); return; }
    var r = ev.target && ev.target.closest ? ev.target.closest("[data-restore-expl]") : null;
    if (r) restore(r.getAttribute("data-restore-expl"));
  });
  /* The first-run guide announces its own dismiss / restore. */
  document.addEventListener("tlrm:dismissed-changed", function () { applyHidden(); render(); });

  applyHidden();
  render();
})();
