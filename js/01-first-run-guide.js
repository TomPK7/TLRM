
        (function () {
          /* First-run guide — Phase 3, piece 4. Dismissal is a local
             preference on this browser only (app.firstRunGuide.v1);
             a fresh profile shows the guide. The guide is a card, not
             a modal: it never blocks the app.
             UI refinement: the Dismiss button removes the whole card
             from the main view and persists that choice ("dismissed")
             across reloads. The guide content is never deleted — a
             small "First-run guide" link in the page footer (at the
             bottom of the page, after this script in the DOM, so it
             is wired on DOMContentLoaded) restores the card, expanded,
             and persists the restored state. */
          var card = document.getElementById("firstRunCard");
          var body = document.getElementById("firstRunBody");
          var toggle = document.getElementById("firstRunToggleBtn");
          var dismiss = document.getElementById("firstRunDismissBtn");
          if (!card || !body || !toggle) return;
          var GUIDE_KEY = "app.firstRunGuide.v1";
          function storeGuide(value) {
            try { localStorage.setItem(GUIDE_KEY, value); } catch (e) { /* private mode: the guide just stays collapsed */ }
          }
          function readGuide() {
            try { return localStorage.getItem(GUIDE_KEY); } catch (e) { return null; }
          }
          function setHidden(hidden) {
            body.hidden = hidden;
            toggle.setAttribute("aria-expanded", hidden ? "false" : "true");
            toggle.textContent = hidden ? "Show guide" : "Hide guide";
            if (!card.hidden) storeGuide(hidden ? "hidden" : "shown");
          }
          function dismissGuide() {
            card.hidden = true;
            storeGuide("dismissed");
            /* The dismissed-explanations list (Docs) listens for
               this, so the guide appears there when dismissed. */
            try { document.dispatchEvent(new CustomEvent("tlrm:dismissed-changed")); } catch (e) { /* no listener yet */ }
          }
          function restoreGuide() {
            card.hidden = false;
            body.hidden = false;
            toggle.setAttribute("aria-expanded", "true");
            toggle.textContent = "Hide guide";
            storeGuide("shown");
            try { document.dispatchEvent(new CustomEvent("tlrm:dismissed-changed")); } catch (e) { /* no listener yet */ }
            if (typeof switchView === "function") switchView("library");
            if (card.scrollIntoView) card.scrollIntoView({ block: "start" });
          }
          toggle.addEventListener("click", function () { setHidden(!body.hidden); });
          if (dismiss) dismiss.addEventListener("click", dismissGuide);
          document.addEventListener("DOMContentLoaded", function () {
            var footerLink = document.getElementById("firstRunFooterLink");
            if (footerLink) footerLink.addEventListener("click", restoreGuide);
          });
          /* UI cleanup: the guide starts collapsed by default on every
             load; the header button is the show/hide control. A guide
             dismissed on an earlier visit stays dismissed. */
          if (readGuide() === "dismissed") {
            card.hidden = true;
            body.hidden = true;
            toggle.setAttribute("aria-expanded", "false");
            toggle.textContent = "Show guide";
          } else {
            setHidden(true);
          }
        })();
        