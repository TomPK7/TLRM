"use strict";
/* ============================================================
   Formatted value viewer (Dec 14, 2026, Tom's request):
   class run results and bench artifacts as an indented,
   foldable, coloured tree — tap a chevron to fold a node,
   Expand/Collapse all, Copy formatted text, and a
   Formatted/Raw toggle (raw = the previous view, unchanged).
   Scalars render as before; only nested values (class
   instances, lists, rows) get the tree. Large values cap the
   initially rendered node count with Show more, and start
   folded past a shallow depth, so a big GameState never
   freezes the phone. Preference persists under
   app.valueView.v1 (best-effort, like other preferences).
   ============================================================ */
var VALUE_VIEW_KEY = "app.valueView.v1";
var VALUE_VIEW_NODE_CAP = 200;
var VALUE_VIEW_OPEN_DEPTH = 3;
function valueViewMode() {
  try { return localStorage.getItem(VALUE_VIEW_KEY) === "raw" ? "raw" : "formatted"; }
  catch (e) { return "formatted"; }
}
function setValueViewMode(mode) {
  try { localStorage.setItem(VALUE_VIEW_KEY, mode); } catch (e) { /* best-effort */ }
}
function isNestedValue(v) {
  if (Array.isArray(v)) return v.length > 0;
  return !!v && typeof v === "object" && Object.keys(v).length > 0;
}
function isInstanceValue(v) {
  return !!v && typeof v === "object" && !Array.isArray(v) && typeof v.__cls === "string";
}
function valueEntries(v) {
  if (Array.isArray(v)) return v.map(function (x, i) { return { key: "[" + i + "]", value: x }; });
  return Object.keys(v)
    .filter(function (k) { return k !== "__cls" && k !== "__v"; })
    .map(function (k) { return { key: k, value: v[k] }; });
}
function valueSummary(v) {
  if (Array.isArray(v)) return v.length + (v.length === 1 ? " item" : " items");
  var n = valueEntries(v).length;
  return n + (n === 1 ? " field" : " fields");
}
/* Pretty text form: class name as a header, fields indented,
   strings quoted, nul/tru/fal in CShort spelling. This is
   what Copy puts on the clipboard. */
function formattedValueText(v, indent) {
  indent = indent || "";
  if (v === null || v === undefined) return "nul";
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "boolean") return v ? "tru" : "fal";
  if (typeof v === "number") return String(v);
  var entries = valueEntries(v);
  if (!entries.length) return Array.isArray(v) ? "[]" : (isInstanceValue(v) ? v.__cls + " {}" : "{}");
  var head = Array.isArray(v) ? "[" : (isInstanceValue(v) ? v.__cls + " {" : "{");
  var tail = Array.isArray(v) ? "]" : "}";
  var lines = entries.map(function (e) {
    return indent + "  " + e.key + ": " + formattedValueText(e.value, indent + "  ");
  });
  return head + "\n" + lines.join("\n") + "\n" + indent + tail;
}
function scalarSpan(v) {
  var s = document.createElement("span");
  if (v === null || v === undefined) { s.className = "vv-nul"; s.textContent = "nul"; }
  else if (typeof v === "string") { s.className = "vv-str"; s.textContent = JSON.stringify(v); }
  else if (typeof v === "number") { s.className = "vv-num"; s.textContent = String(v); }
  else if (typeof v === "boolean") { s.className = "vv-bool"; s.textContent = v ? "tru" : "fal"; }
  else { s.className = "vv-nul"; s.textContent = String(v); }
  return s;
}
/* One tree node. state.budget counts rendered nodes; when it
   runs out, remaining siblings collapse behind Show more,
   which raises the budget and re-renders that subtree. */
function valueTreeNode(label, v, depth, state) {
  var node = document.createElement("div");
  node.className = "vv-node";
  var row = document.createElement("div");
  row.className = "vv-row";
  if (label !== null) {
    var key = document.createElement("span");
    key.className = "vv-key";
    key.textContent = label;
    row.appendChild(key);
    row.appendChild(document.createTextNode(": "));
  }
  if (!isNestedValue(v)) {
    if (Array.isArray(v)) {
      var empty = document.createElement("span");
      empty.className = "vv-nul"; empty.textContent = "[]";
      row.appendChild(empty);
    } else if (v && typeof v === "object") {
      if (isInstanceValue(v)) {
        var b0 = document.createElement("span");
        b0.className = "vv-cls"; b0.textContent = v.__cls;
        row.appendChild(b0);
      }
      var e0 = document.createElement("span");
      e0.className = "vv-nul"; e0.textContent = " {}";
      row.appendChild(e0);
    } else row.appendChild(scalarSpan(v));
    node.appendChild(row);
    return node;
  }
  var open = depth < VALUE_VIEW_OPEN_DEPTH;
  var toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "vv-toggle";
  toggle.setAttribute("aria-expanded", open ? "true" : "false");
  toggle.setAttribute("aria-label", (open ? "Fold " : "Unfold ") + (label || "value"));
  toggle.textContent = open ? "▾" : "▸";
  row.insertBefore(toggle, row.firstChild);
  if (isInstanceValue(v)) {
    var badge = document.createElement("span");
    badge.className = "vv-cls";
    badge.textContent = v.__cls;
    row.appendChild(badge);
    row.appendChild(document.createTextNode(" "));
  }
  var sum = document.createElement("span");
  sum.className = "vv-sum";
  sum.textContent = (Array.isArray(v) ? "[ " : "{ ") + valueSummary(v) + (Array.isArray(v) ? " ]" : " }");
  row.appendChild(sum);
  node.appendChild(row);
  var kids = document.createElement("div");
  kids.className = "vv-kids";
  kids.hidden = !open;
  node.appendChild(kids);
  var rendered = false;
  function renderKids() {
    if (rendered) return;
    rendered = true;
    var entries = valueEntries(v);
    var i = 0;
    var moreBtn = null;
    function more() {
      var start = i;
      while (i < entries.length && state.budget > 0) {
        state.budget--;
        kids.appendChild(valueTreeNode(entries[i].key, entries[i].value, depth + 1, state));
        i++;
      }
      if (moreBtn) { moreBtn.remove(); moreBtn = null; }
      if (i < entries.length) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn small vv-more";
        btn.textContent = "Show more (" + (entries.length - i) + " hidden)";
        btn.addEventListener("click", function () {
          state.budget += VALUE_VIEW_NODE_CAP;
          more();
        });
        moreBtn = btn;
        kids.appendChild(btn);
      }
      return start;
    }
    more();
  }
  if (open) renderKids();
  toggle.addEventListener("click", function () {
    open = !open;
    toggle.textContent = open ? "▾" : "▸";
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    toggle.setAttribute("aria-label", (open ? "Fold " : "Unfold ") + (label || "value"));
    kids.hidden = !open;
    if (open) renderKids();
  });
  node._vvSetOpen = function (want, recurse) {
    if (open !== want) toggle.click();
    if (want) renderKids();
    if (recurse === false) return;
    Array.prototype.forEach.call(kids.querySelectorAll(":scope > .vv-node"), function (c) {
      if (c._vvSetOpen) c._vvSetOpen(want);
    });
  };
  return node;
}
/* Full viewer: toolbar (Formatted/Raw, Expand all, Collapse
   all, Copy) + tree or the caller's raw element. */
function valueViewer(v, rawEl) {
  var wrap = document.createElement("div");
  wrap.className = "value-viewer";
  var bar = document.createElement("div");
  bar.className = "vv-bar";
  function barBtn(text, label) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = "btn small";
    b.textContent = text;
    if (label) b.setAttribute("aria-label", label);
    bar.appendChild(b);
    return b;
  }
  var fmtBtn = barBtn("Formatted");
  var rawBtn = barBtn("Raw");
  var expandBtn = barBtn("Expand all");
  var collapseBtn = barBtn("Collapse all");
  var copyBtn = barBtn("Copy", "Copy formatted text");
  var treeBox = document.createElement("div");
  treeBox.className = "out-val vv-tree";
  var state = { budget: VALUE_VIEW_NODE_CAP };
  var root = valueTreeNode(null, v, 0, state);
  treeBox.appendChild(root);
  var rawBox = document.createElement("div");
  rawBox.className = "vv-raw";
  if (rawEl) rawBox.appendChild(rawEl);
  function show(mode) {
    setValueViewMode(mode);
    treeBox.hidden = mode !== "formatted";
    rawBox.hidden = mode !== "raw";
    expandBtn.hidden = collapseBtn.hidden = copyBtn.hidden = mode !== "formatted";
    fmtBtn.classList.toggle("active", mode === "formatted");
    rawBtn.classList.toggle("active", mode === "raw");
    fmtBtn.setAttribute("aria-pressed", mode === "formatted" ? "true" : "false");
    rawBtn.setAttribute("aria-pressed", mode === "raw" ? "true" : "false");
  }
  fmtBtn.addEventListener("click", function () { show("formatted"); });
  rawBtn.addEventListener("click", function () { show("raw"); });
  expandBtn.addEventListener("click", function () {
    state.budget += VALUE_VIEW_NODE_CAP * 10;
    if (root._vvSetOpen) root._vvSetOpen(true);
  });
  collapseBtn.addEventListener("click", function () {
    Array.prototype.forEach.call(treeBox.querySelectorAll(".vv-node"), function (c) {
      if (c._vvSetOpen) c._vvSetOpen(false);
    });
    if (root._vvSetOpen) root._vvSetOpen(true, false);
  });
  copyBtn.addEventListener("click", function () {
    var text = formattedValueText(v);
    function done() {
      copyBtn.textContent = "Copied";
      setTimeout(function () { copyBtn.textContent = "Copy"; }, 1500);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallback(); });
    } else fallback();
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0";
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch (e) { /* best-effort */ }
      ta.remove();
      done();
    }
  });
  wrap.appendChild(bar);
  wrap.appendChild(treeBox);
  wrap.appendChild(rawBox);
  show(valueViewMode());
  return wrap;
}
