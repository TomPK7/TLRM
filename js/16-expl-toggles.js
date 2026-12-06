
/* Collapsible explanation headers: collapsed by default on every fresh
   load (choice is intentionally NOT persisted). One delegated handler
   covers all .expl-toggle buttons. */
document.addEventListener("click", function (ev) {
  var btn = ev.target && ev.target.closest ? ev.target.closest(".expl-toggle") : null;
  if (!btn) return;
  var body = document.getElementById(btn.getAttribute("aria-controls"));
  if (!body) return;
  var willShow = body.hidden;
  body.hidden = !willShow;
  btn.setAttribute("aria-expanded", willShow ? "true" : "false");
  btn.textContent = (willShow ? "Hide explanation \u2014 " : "Show explanation \u2014 ") + btn.getAttribute("data-label");
});
document.addEventListener("click", function (ev) {
  var t = ev.target && ev.target.closest ? ev.target.closest(".section-toggle") : null;
  if (t) {
    var b = document.getElementById(t.getAttribute("aria-controls"));
    if (!b) return;
    var show = b.hidden;
    b.hidden = !show;
    t.setAttribute("aria-expanded", show ? "true" : "false");
    t.textContent = show ? "Hide" : "Show";
    return;
  }
  var w = ev.target && ev.target.closest ? ev.target.closest("#wsCacheToggle") : null;
  if (w) {
    var wb = document.getElementById("wsCacheBody");
    if (!wb) return;
    var s2 = wb.hidden;
    wb.hidden = !s2;
    w.setAttribute("aria-expanded", s2 ? "true" : "false");
    w.textContent = s2 ? "Hide workspace & storage details" : "Show workspace & storage details";
  }
});
