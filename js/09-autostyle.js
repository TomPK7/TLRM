
"use strict";
/* ============================================================
   DECISION 8 — AUTOSTYLE
   Per-name-type casing styles: namespace, mapp / pipp, class,
   variable / port / field, plus one for syntax generally. Each
   is off (as typed), lower, UPPER, camelCase, or PascalCase.
   There is no file-name style — a file is named by the ns /
   mapp / cls lines inside it, so styling the content styles
   the name. Autostyle runs only on save (when the Apply select
   is set to On save — doLibrarySave calls autostyleForSave) or
   when the Apply autostyle button is pressed. It NEVER runs
   while typing. Settings are a per-browser preference, stored
   under app.autostyle.v1 like the first-run guide preference.
   The transform is token-based: it re-reads each line with the
   Layer 1 tokeniser, classifies every word (header names by
   their line, ports by position, dotted chains by shape, single
   words by the file's declared names), and rewrites only the
   word's letters — strings, qu strings, comments, numbers, and
   all spacing pass through untouched. Lines that do not
   tokenise are left exactly as they are.
   ============================================================ */
var AUTOSTYLE_KEY = "app.autostyle.v1";
var AUTOSTYLE_STYLES = ["off", "lower", "upper", "camel", "pascal"];
var autostyleSettings = { ns: "off", mapp: "off", cls: "off", variable: "off", syntax: "off", onSave: false };
(function loadAutostyleSettings() {
  try {
    var raw = localStorage.getItem(AUTOSTYLE_KEY);
    if (!raw) return;
    var s = JSON.parse(raw);
    ["ns", "mapp", "cls", "variable", "syntax"].forEach(function (k) {
      if (AUTOSTYLE_STYLES.indexOf(s[k]) >= 0) autostyleSettings[k] = s[k];
    });
    autostyleSettings.onSave = !!s.onSave;
  } catch (e) { /* unreadable preference: the defaults stand */ }
})();
function saveAutostyleSettings() {
  try { localStorage.setItem(AUTOSTYLE_KEY, JSON.stringify(autostyleSettings)); } catch (e) { /* preference is best-effort */ }
}
function autostyleActive() {
  var s = autostyleSettings;
  return s.ns !== "off" || s.mapp !== "off" || s.cls !== "off" || s.variable !== "off" || s.syntax !== "off";
}
/* The doLibrarySave hook: restyle committed content on save
   only when the user turned both a style and On save on. */
function autostyleForSave(src) {
  if (!autostyleSettings.onSave || !autostyleActive()) return src;
  return applyAutostyleToSource(src, autostyleSettings);
}
function asStyleWord(w, style) {
  if (!w || !style || style === "off") return w;
  if (style === "lower") return w.toLowerCase();
  if (style === "upper") return w.toUpperCase();
  var segs = String(w).split("_").filter(function (s) { return s.length > 0; });
  if (!segs.length) return w;
  function flat(s) {
    /* A segment written all one case (HELLO, hello) normalises
       to lower first; a mixed-case segment (helloWorld) keeps
       its internal capitals. */
    return (/^[A-Za-z]+$/.test(s) && (s === s.toLowerCase() || s === s.toUpperCase())) ? s.toLowerCase() : s;
  }
  if (style === "camel") {
    return segs.map(function (s, i) {
      s = flat(s);
      return i === 0 ? s.charAt(0).toLowerCase() + s.slice(1) : s.charAt(0).toUpperCase() + s.slice(1);
    }).join("");
  }
  return segs.map(function (s) { s = flat(s); return s.charAt(0).toUpperCase() + s.slice(1); }).join("");
}

function applyAutostyleToSource(src, settings) {
  var st = { ns: "off", mapp: "off", cls: "off", variable: "off", syntax: "off" };
  settings = settings || autostyleSettings;
  ["ns", "mapp", "cls", "variable", "syntax"].forEach(function (k) {
    if (AUTOSTYLE_STYLES.indexOf(settings[k]) >= 0) st[k] = settings[k];
  });
  if (st.ns === "off" && st.mapp === "off" && st.cls === "off" && st.variable === "off" && st.syntax === "off")
    return String(src);
  var text = String(src);
  var parsed = null;
  try { parsed = parseFile(text); } catch (e) { parsed = null; }
  var kind = parsed ? parsed.kind : null;
  var className = parsed ? parsed.className : null;

  /* Names the file itself declares: ports, class fields and
     gets, parm values — plus, from a token scan, assignment
     targets and loop / catch variables. A word in this set is a
     variable wherever it appears on its own. */
  var knownVars = {};
  function addPorts(list) { (list || []).forEach(function (p) { knownVars[p.name] = true; }); }
  if (parsed) {
    (parsed.overloads || [parsed]).forEach(function (e) { addPorts(e.inPorts); addPorts(e.outPorts); });
    if (parsed.kind === "cls") {
      addPorts(parsed.fields);
      (parsed.gets || []).forEach(function (g) { knownVars[g.name] = true; });
    }
    if (parsed.kind === "parm") {
      (parsed.values || []).forEach(function (v) { knownVars[v.name] = true; });
      (parsed.asks || []).forEach(function (v) { knownVars[v.name] = true; });
      (parsed.imports || []).forEach(function (v) { knownVars[v.name] = true; });
    }
  }
  var rawLines = text.split("\n");
  var lineToks = rawLines.map(function (raw) {
    try { return tokenizeLine(raw, 0); } catch (e) { return null; }
  });
  lineToks.forEach(function (T) {
    if (!T || !T.length) return;
    var f = T[0].value;
    if ((f === "feh" || f === "cth") && T[1] && T[1].type === "word") knownVars[T[1].value] = true;
    /* Decision 10: a typed local (dbl tip as …) declares the
       name after its type — without this, the name on its own
       declaration line would not be recognised as a variable. */
    if (T[0].type === "word" && T[1] && T[1].type === "word" && T[2] &&
        ((T[2].type === "word" && T[2].value === "as") || (T[2].type === "sym" && T[2].value === "="))) {
      var tAt = null;
      try { tAt = parseTypeAt(T, 0); } catch (e) { tAt = null; }
      if (tAt && tAt.next === 1) knownVars[T[1].value] = true;
      else if (tAt && tAt.next > 1 && T[tAt.next] && T[tAt.next].type === "word") knownVars[T[tAt.next].value] = true;
    }
    if (T[0].type === "word" && T[1] &&
        ((T[1].type === "word" && (T[1].value === "as" || T[1].value === "app" || T[1].value === "prp" || COMPOUND[T[1].value])) ||
         (T[1].type === "sym" && (T[1].value === "=" || COMPOUND[T[1].value]))))
      knownVars[T[0].value] = true;
  });
  function lineIndent(raw) {
    var lead = raw.match(/^[ \t]*/)[0], ind = 0;
    for (var q = 0; q < lead.length; q++) ind += lead[q] === "\t" ? 2 : 1;
    return Math.round(ind / 2);
  }

  /* Body classification for one word token. Dotted chains are
     classified by shape: three parts are ns.Class.mapp, two
     parts after new are ns.Class, two parts before a call are
     ns.mapp (or variable.method when the receiver is a declared
     variable), two parts ending in an uppercase name are a
     class reference, and any other two parts are a variable and
     its field. ask. / parm. / in. keep their member as a
     variable. A lone word is a variable when the file declares
     it, a named-argument or assignment name by position, a
     mapp when it is called bare, and syntax when it is a
     syntax word. Anything else is left exactly as typed. */
  function bodyStyleFor(T, i) {
    var t = T[i];
    function isDot(x) { return !!x && ((x.type === "sym" && x.value === ".") || (x.type === "word" && x.value === "dt")); }
    var s = i, e = i;
    while (s >= 2 && isDot(T[s - 1]) && T[s - 2].type === "word") s -= 2;
    while (e + 2 < T.length && isDot(T[e + 1]) && T[e + 2].type === "word") e += 2;
    var len = (e - s) / 2 + 1, pos = (i - s) / 2;
    if (len >= 2) {
      var first = T[s].value;
      if (first === "ask" || first === "parm" || first === "in") return pos === 0 ? "syntax" : "variable";
      if (len >= 3) return ["ns", "cls", "mapp"][Math.min(pos, 2)];
      var before = T[s - 1];
      if (before && before.type === "word" && before.value === "new") return pos === 0 ? "ns" : "cls";
      var after = T[e + 1];
      var isCall = !!after && ((after.type === "sym" && after.value === "(") || (after.type === "word" && after.value === "q"));
      if (isCall) return pos === 0 ? (knownVars[first] ? "variable" : "ns") : "mapp";
      if (/^[A-Z]/.test(T[e].value)) return pos === 0 ? "ns" : "cls";
      return "variable";
    }
    var next = T[i + 1];
    if (next && ((next.type === "sym" && next.value === ":") || (next.type === "word" && next.value === "to"))) return "variable";
    if (next && next.type === "sym" && next.value === "=") return "variable";
    if (knownVars[t.value]) return "variable";
    if (CS_SYNTAX_WORDS[t.value]) return "syntax";
    if (next && ((next.type === "sym" && next.value === "(") || (next.type === "word" && next.value === "q"))) return "mapp";
    return null;
  }

  /* Port lines: comma-separated groups of name, type words, an
     optional opt, and an optional default. The name takes the
     variable style, type words the syntax style, a dotted class
     type splits ns / class, and a default is body text. */
  /* Port lines (Decision 10): type-first — the in / out
     keyword, then the type (its words take the syntax style; a
     dotted class type splits ns / class), then the name (the
     variable style), then opt, then an optional default, which
     is body text. The name's position comes from parseTypeAt —
     the parser's own rule — so styling and parsing agree on
     where the type ends and the name begins, for plain types
     (str txt), compound types (lst str parts), and class types
     (cards.Card card) alike. */
  function portLineStyles(T) {
    var styles = [];
    for (var i = 0; i < T.length; i++) styles.push(null);
    var groups = [], depth = 0, cur = [];
    T.forEach(function (t, idx) {
      if (t.type === "sym" && (t.value === "(" || t.value === "[")) depth++;
      if (t.type === "word" && (t.value === "q" || t.value === "u")) depth++;
      if (t.type === "sym" && (t.value === ")" || t.value === "]")) { if (depth > 0) depth--; }
      if (t.type === "word" && (t.value === "p" || t.value === "n")) { if (depth > 0) depth--; }
      if (depth === 0 && ((t.type === "sym" && t.value === ",") || (t.type === "word" && t.value === "cm"))) { groups.push(cur); cur = []; return; }
      cur.push(idx);
    });
    groups.push(cur);
    function isDotTok(x) { return !!x && ((x.type === "sym" && x.value === ".") || (x.type === "word" && x.value === "dt")); }
    groups.forEach(function (g, gi) {
      if (!g.length) return;
      var startAt = 0;
      if (gi === 0) { styles[g[0]] = "syntax"; startAt = 1; }
      var gToks = g.slice(startAt).map(function (idx) { return T[idx]; });
      var tp = null;
      try { tp = parseTypeAt(gToks, 0); } catch (e) { tp = null; }
      if (!tp) {
        for (var q = startAt; q < g.length; q++) styles[g[q]] = bodyStyleFor(T, g[q]);
        return;
      }
      var namePos = startAt + tp.next;
      for (var q2 = startAt; q2 < g.length; q2++) {
        var idx2 = g[q2], t2 = T[idx2];
        if (q2 < namePos) {
          if (t2.type !== "word") { styles[idx2] = null; continue; }
          if (isDotTok(T[idx2 - 1])) styles[idx2] = "cls";
          else if (isDotTok(T[idx2 + 1])) styles[idx2] = "ns";
          else styles[idx2] = "syntax";
        } else if (q2 === namePos) {
          styles[idx2] = t2.type === "word" ? "variable" : bodyStyleFor(T, idx2);
        } else {
          if (t2.type === "word" && t2.value === "opt") { styles[idx2] = "syntax"; continue; }
          styles[idx2] = bodyStyleFor(T, idx2);
        }
      }
      /* A sym "=" or the word as after the name opens the
         default; everything from there is body text (already
         the fallback above for word tokens). */
    });
    return styles;
  }

  function styleKeyFor(role, T, i, ctx) {
    var t = T[i];
    if (t.type !== "word") return null;
    if (role === "nsline") {
      if (i === 0 || t.value === "dt") return "syntax";
      return (className && i === ctx.lastSegIdx) ? "cls" : "ns";
    }
    if (role === "mappheader") return i === 0 ? "syntax" : (i === ctx.lastWordIdx ? "mapp" : null);
    if (role === "clsheader") return i === ctx.lastWordIdx ? "cls" : "syntax";
    if (role === "parmheader") return i === 0 ? "syntax" : (i === 1 ? "mapp" : null);
    if (role === "portline") return ctx.portStyles[i];
    if (role === "useline") return i < 2 ? "syntax" : (i === 2 ? "mapp" : null);
    if (role === "getline") return i === 0 ? "syntax" : (i === 1 ? "variable" : bodyStyleFor(T, i));
    if (role === "imline") return i === 0 ? "syntax" : (i === 1 ? "variable" : bodyStyleFor(T, i));
    if (role === "savline") return i === 0 ? "syntax" : null;
    if (role === "valline") return i === 0 ? "variable" : bodyStyleFor(T, i);
    return bodyStyleFor(T, i);
  }

  function styleLine(raw, T, role) {
    var ctx = { lastWordIdx: -1, lastSegIdx: -1, portStyles: null };
    T.forEach(function (t, idx) { if (t.type === "word") { ctx.lastWordIdx = idx; if (t.value !== "dt") ctx.lastSegIdx = idx; } });
    if (role === "portline") ctx.portStyles = portLineStyles(T);
    var out = "", i = 0, ti = 0, n = raw.length;
    while (i < n) {
      var c = raw[i];
      if (c === " " || c === "\t" || c === "\r") { out += c; i++; continue; }
      if (c === "#") { out += raw.slice(i); break; }
      if (c === "\"") {
        var j = i + 1;
        while (j < n) { if (raw[j] === "\\") { j += 2; continue; } if (raw[j] === "\"") { j++; break; } j++; }
        out += raw.slice(i, j); i = j; ti++; continue;
      }
      if (/[0-9]/.test(c)) {
        var j2 = i;
        while (j2 < n && /[0-9_]/.test(raw[j2])) j2++;
        if (raw[j2] === "." && /[0-9]/.test(raw[j2 + 1] || "")) { j2++; while (j2 < n && /[0-9]/.test(raw[j2])) j2++; }
        out += raw.slice(i, j2); i = j2; ti++; continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        var j3 = i;
        while (j3 < n && /[A-Za-z0-9_]/.test(raw[j3])) j3++;
        var word = raw.slice(i, j3);
        var tok = T[ti];
        if (tok && tok.type === "str" && word.toLowerCase() === "qu") {
          var rest = raw.slice(j3);
          var m = rest.match(/^([\s\S]*?)\bqu\b/i);
          var seg = m ? raw.slice(i, j3 + m[0].length) : raw.slice(i);
          out += seg; i += seg.length; ti++; continue;
        }
        var key = tok && tok.type === "word" ? styleKeyFor(role, T, ti, ctx) : null;
        out += key ? asStyleWord(word, st[key]) : word;
        i = j3; ti++; continue;
      }
      var tk2 = T[ti];
      if (tk2 && tk2.type === "sym") { out += raw.substr(i, tk2.value.length); i += tk2.value.length; ti++; continue; }
      out += c; i++;
    }
    return out;
  }

  var mode = "start";
  return rawLines.map(function (raw, li) {
    var T = lineToks[li];
    if (!T || !T.length) return raw;
    var first = T[0].type === "word" ? T[0].value : null;
    var indent = lineIndent(raw);
    var role = "body";
    if (li === 0 && first === "parm") { role = "parmheader"; mode = "parm"; }
    else if (li === 0 && first === "ns") { role = "nsline"; mode = "header"; }
    else if (mode === "parm") {
      role = first === "imp" ? "imline" : first === "sav" ? "savline" : first === "run" ? "body" : "valline";
    }
    else if ((first === "mapp" || first === "pipp") && indent === 0) { role = "mappheader"; mode = "ports"; }
    else if (kind === "cls" && li === 1) role = "clsheader";
    else if (kind === "cls" && indent === 1 && first === "in") role = "portline";
    else if (kind === "cls" && indent === 1 && first === "use") role = "useline";
    else if (kind === "cls" && indent === 1 && first === "get") role = "getline";
    else if (mode === "ports" && indent === 1 && (first === "in" || first === "out")) role = "portline";
    else mode = "body";
    return styleLine(raw, T, role);
  }).join("\n");
}

(function wireAutostyle() {
  var map = { asNs: "ns", asMapp: "mapp", asCls: "cls", asVar: "variable", asSyntax: "syntax" };
  Object.keys(map).forEach(function (id) {
    var sel = document.getElementById(id);
    if (!sel) return;
    sel.value = autostyleSettings[map[id]];
    sel.addEventListener("change", function () {
      autostyleSettings[map[id]] = sel.value;
      saveAutostyleSettings();
    });
  });
  var when = document.getElementById("asWhen");
  if (when) {
    when.value = autostyleSettings.onSave ? "save" : "manual";
    when.addEventListener("change", function () {
      autostyleSettings.onSave = when.value === "save";
      saveAutostyleSettings();
    });
  }
  var btn = document.getElementById("asApplyBtn");
  if (btn) btn.addEventListener("click", function () {
    var ed = document.getElementById("editor");
    var note = document.getElementById("asNote");
    if (!ed) return;
    if (typeof viewingTranspiled !== "undefined" && viewingTranspiled) {
      if (note) note.textContent = "That tab shows generated code — pick the file's own tab to restyle its CShort source.";
      return;
    }
    if (!autostyleActive()) {
      if (note) note.textContent = "Every style above is set to As typed, so there is nothing to apply — pick a style for at least one kind of name, or for syntax, first.";
      return;
    }
    var before = ed.value;
    var after = applyAutostyleToSource(before, autostyleSettings);
    if (after === before) {
      if (note) note.textContent = "The open file already matches the picked styles — nothing changed.";
      return;
    }
    ed.value = after;
    if (typeof onEditorChange === "function") onEditorChange(false);
    if (typeof scheduleLibrarySave === "function") scheduleLibrarySave();
    if (note) note.textContent = "Autostyle applied to the open file. It saves like any other edit; if a header line changed, the file's name follows its content.";
  });
})();
