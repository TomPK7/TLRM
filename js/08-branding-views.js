
    "use strict";
    /* Layer 3 — Workbench App (continued).
       Branding: fill every [data-brand] slot from the single BRAND
       config in the head — no UI string hard-codes the product name. */
    if (typeof BRAND !== "undefined") {
      document.title = BRAND.fullName;
      document.querySelectorAll("[data-brand]").forEach(function (el) {
        var key = el.getAttribute("data-brand");
        if (BRAND[key]) el.textContent = BRAND[key];
      });
    }
    /* View navigation: Library (default) / Workbench / Artifacts /
       Docs / Settings. One view at a time; the crumb bar keeps the
       current file visible. switchView is generic over the tab
       buttons' data-view values, so a new view needs only a button
       and a #view-<name> panel. */
    var currentView = "library";
    function switchView(name) {
      currentView = name;
      document.querySelectorAll(".view-tab").forEach(function (b) {
        var on = b.dataset.view === name;
        b.classList.toggle("active", on);
        b.setAttribute("aria-selected", on ? "true" : "false");
      });
      document.querySelectorAll(".view-panel").forEach(function (p) {
        p.hidden = p.id !== "view-" + name;
      });
      updateBadges();
      syncCrumb();
    }
    function updateBadges() {
      var ba = document.getElementById("badgeArtifacts");
      if (ba && typeof benchArtifacts !== "undefined") ba.textContent = String(benchArtifacts.length);
      var bl = document.getElementById("badgeLibrary");
      if (bl && typeof LIBRARY !== "undefined") bl.textContent = String(LIBRARY.length);
    }
    function syncCrumb() {
      var fn = document.getElementById("fileName");
      var cf = document.getElementById("crumbFile");
      if (fn && cf && fn.textContent) cf.textContent = fn.textContent;
      var fk = document.getElementById("fileKind");
      var ck = document.getElementById("crumbKind");
      if (fk && ck) { ck.textContent = fk.textContent; ck.className = "chip " + fk.textContent; }
    }
    document.querySelectorAll(".view-tab").forEach(function (b) {
      b.addEventListener("click", function () { switchView(b.dataset.view); });
    });
    ["fileName", "fileKind"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el && window.MutationObserver) new MutationObserver(syncCrumb).observe(el, { childList: true, characterData: true, subtree: true });
    });
    var artEl = document.getElementById("artifacts");
    if (artEl && window.MutationObserver) new MutationObserver(updateBadges).observe(artEl, { childList: true });
    var libEl = document.getElementById("library");
    if (libEl && window.MutationObserver) new MutationObserver(updateBadges).observe(libEl, { childList: true });
    var qrSearch = document.getElementById("qrSearch");
    if (qrSearch) {
      qrSearch.addEventListener("input", function () {
        var q = qrSearch.value.trim().toLowerCase();
        document.querySelectorAll(".qr-row").forEach(function (r) {
          r.style.display = !q || r.textContent.toLowerCase().indexOf(q) >= 0 ? "" : "none";
        });
      });
    }
    updateBadges();
    syncCrumb();
    