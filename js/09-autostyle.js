
"use strict";
/* ============================================================
   DECISION 8 — AUTOSTYLE
   Per-name-type casing styles: namespace, mapp, pipp, class,
   variable / port / field, plus one for syntax generally. Each
   is off (as typed), lower, UPPER, camelCase, or PascalCase.
   Mapps and pipps style separately (UI round, Dec 2026): a
   saved combined "Mapps & pipps" value migrates to both until
   the user changes one. Parm-file names keep following the
   Mapps style, and a bare call in body text is styled as a
   mapp — neither can be told apart from a pipp by the file
   alone, so both stay on the Mapps style.
   Syntax form (UI round, Dec 2026) is a second, separate
   syntax control: "asis" (leave as is, the default), "alpha"
   (letters only), or "symbol" (special characters). It converts
   syntax tokens only — brackets, separators, and operators with
   a clean counterpart in the other form — and never touches
   names or string literals. A token with no clean counterpart
   stays exactly as typed rather than guessed (see the maps
   below). It composes with the syntax case style: the case
   style applies first, then the form conversion. There is no
   file-name style — a file is named by the ns / mapp / cls
   lines inside it, so styling the content styles the name.
   Autostyle runs only on save (when the Apply select is set to
   On save — doLibrarySave calls autostyleForSave) or when the
   Apply autostyle button is pressed. It NEVER runs while
   typing. Settings are a per-browser preference, stored under
   app.autostyle.v1 like the first-run guide preference. The
   transform is token-based: it re-reads each line with the
   Layer 1 tokeniser, classifies every word (header names by
   their line, ports by position, dotted chains by shape, single
   words by the file's declared names), and rewrites only the
   word's letters — strings, qu strings, comments, numbers, and
   all spacing pass through untouched. Lines that do not
   tokenise are left exactly as they are.
   ============================================================ */
var AUTOSTYLE_KEY = "app.autostyle.v1";
var AUTOSTYLE_STYLES = ["off", "lower", "upper", "camel", "pascal"];
var AUTOSTYLE_SYNTAX_FORMS = ["asis", "alpha", "symbol"];
var autostyleSettings = { ns: "off", mapp: "off", pipp: "off", cls: "off", variable: "off", syntax: "off", syntaxForm: "asis", onSave: false };
(function loadAutostyleSettings() {
  try {
    var raw = localStorage.getItem(AUTOSTYLE_KEY);
    if (!raw) return;
    var s = JSON.parse(raw);
    ["ns", "mapp", "cls", "variable", "syntax"].forEach(function (k) {
      if (AUTOSTYLE_STYLES.indexOf(s[k]) >= 0) autostyleSettings[k] = s[k];
    });
    /* Split migration: a saved combined mapp / pipp value (the
       old single "mapp" key) applies to both until the user
       changes one — a saved "pipp" key, when present, wins for
       pipps. The user's setting is never lost by the split. */
    if (AUTOSTYLE_STYLES.indexOf(s.pipp) >= 0) autostyleSettings.pipp = s.pipp;
    else if (AUTOSTYLE_STYLES.indexOf(s.mapp) >= 0) autostyleSettings.pipp = s.mapp;
    if (AUTOSTYLE_SYNTAX_FORMS.indexOf(s.syntaxForm) >= 0) autostyleSettings.syntaxForm = s.syntaxForm;
    autostyleSettings.onSave = !!s.onSave;
  } catch (e) { /* unreadable preference: the defaults stand */ }
})();
function saveAutostyleSettings() {
  try { localStorage.setItem(AUTOSTYLE_KEY, JSON.stringify(autostyleSettings)); } catch (e) { /* preference is best-effort */ }
}
function autostyleActive() {
  var s = autostyleSettings;
  return s.ns !== "off" || s.mapp !== "off" || s.pipp !== "off" || s.cls !== "off" || s.variable !== "off" || s.syntax !== "off" || s.syntaxForm !== "asis";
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
  var st = { ns: "off", mapp: "off", pipp: "off", cls: "off", variable: "off", syntax: "off", syntaxForm: "asis" };
  settings = settings || autostyleSettings;
  ["ns", "mapp", "pipp", "cls", "variable", "syntax"].forEach(function (k) {
    if (AUTOSTYLE_STYLES.indexOf(settings[k]) >= 0) st[k] = settings[k];
  });
  if (AUTOSTYLE_SYNTAX_FORMS.indexOf(settings.syntaxForm) >= 0) st.syntaxForm = settings.syntaxForm;
  if (st.ns === "off" && st.mapp === "off" && st.pipp === "off" && st.cls === "off" && st.variable === "off" && st.syntax === "off" && st.syntaxForm === "asis")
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
    if (f === "cth" && T[1] && T[1].type === "word") knownVars[T[1].value] = true;
    /* Typed feh (Dec 13, 2026): the loop variable is the word
       before `in` — feh player in … and feh Player player in …
       alike, in a mapp header or a pipp feh(…) — never the type. */
    for (var fi = 0; fi < T.length; fi++) {
      if (T[fi].type === "word" && T[fi].value === "feh") {
        for (var fj = fi + 1; fj < T.length; fj++)
          if (T[fj].type === "word" && T[fj].value === "in" && T[fj - 1] && T[fj - 1].type === "word") { knownVars[T[fj - 1].value] = true; break; }
        break;
      }
    }
    /* Decision 10: a typed local (dbl tip as …) declares the
       name after its type — without this, the name on its own
       declaration line would not be recognised as a variable. */
    if (T[0].type === "word" && T[1] && T[1].type === "word" && T[2] &&
        ((T[2].type === "word" && T[2].value === "as") || (T[2].type === "sym" && T[2].value === "="))) {
      var tAt = null;
      try { tAt = parseTypeAt(T, 0, false, true); } catch (e) { tAt = null; }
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
    /* Decision 18b: a choice name is a value (the picker returns
       it), not a variable — never restyle it, even when a
       variable shares the name. The choice keyword itself is
       syntax (CS_SYNTAX_WORDS). */
    if (i === 1 && T[0] && T[0].type === "word" && T[0].value === "choice") return null;
    /* Typed feh (Dec 13, 2026): a bare class type in the header
       (feh Player player in …, feh lst Player team in …) takes
       the class style — it sits between feh and the variable
       name before `in`, and is not a type word. */
    if (t.type === "word" && !CS_SYNTAX_WORDS[t.value]) {
      var fehAt = -1, inAt = -1;
      for (var qi = 0; qi < T.length; qi++) {
        if (T[qi].type === "word" && T[qi].value === "feh" && fehAt < 0) fehAt = qi;
        else if (fehAt >= 0 && T[qi].type === "word" && T[qi].value === "in") { inAt = qi; break; }
      }
      if (fehAt >= 0 && inAt > i + 1 && i > fehAt) return "cls";
    }
    function isDot(x) { return !!x && ((x.type === "sym" && x.value === ".") || (x.type === "word" && x.value === "dt")); }
    var s = i, e = i;
    while (s >= 2 && isDot(T[s - 1]) && T[s - 2].type === "word") s -= 2;
    while (e + 2 < T.length && isDot(T[e + 1]) && T[e + 2].type === "word") e += 2;
    var len = (e - s) / 2 + 1, pos = (i - s) / 2;
    if (len >= 2) {
      var first = T[s].value;
      if (first === "ask" || first === "parm" || first === "in" || first === "prev") return pos === 0 ? "syntax" : "variable";
      var before = T[s - 1];
      var after = T[e + 1];
      var isCall = !!after && ((after.type === "sym" && after.value === "(") || (after.type === "word" && after.value === "q"));
      /* A declared variable's chain is fields (holder.card.name),
         with a called last segment styled as a mapp. */
      if (knownVars[first]) return (isCall && pos === len - 1) ? "mapp" : "variable";
      /* new a.b.Class: every segment but the last is namespace
         (styled per segment), the last is the class. */
      if (before && before.type === "word" && before.value === "new") return pos === len - 1 ? "cls" : "ns";
      if (isCall) {
        if (pos === len - 1) return "mapp";
        /* Exact library hit decides plain-nested vs method:
           a.b.foo styles a, b as namespace; a.b.Card.label styles
           a, b namespace and Card class. Without a hit, the case
           convention decides the second-last segment. */
        var chainParts = [];
        for (var cp = s; cp <= e; cp += 2) chainParts.push(T[cp].value);
        if (typeof LIBRARY !== "undefined") {
          var hit = LIBRARY.filter(function (x) { return x.id === chainParts.join("."); })[0];
          if (hit) {
            try {
              var hitParsed = parseFile(hit.source);
              var nsCount = hitParsed.nsParts ? hitParsed.nsParts.length : String(hitParsed.ns || "").split(".").length;
              if (pos < nsCount) return "ns";
              return hitParsed.className ? "cls" : "ns";
            } catch (hitErr) { /* heuristic below */ }
          }
        }
        if (pos === len - 2 && /^[A-Z]/.test(T[e - 2].value)) return "cls";
        return "ns";
      }
      /* A type reference (a.b.Class as a typed local): last
         segment class, the rest namespace per segment. Any
         other chain is a variable and its fields. */
      if (/^[A-Z]/.test(T[e].value)) return pos === len - 1 ? "cls" : "ns";
      return "variable";
    }
    var next = T[i + 1];
    if (next && ((next.type === "sym" && next.value === ":") || (next.type === "word" && next.value === "to"))) return "variable";
    if (next && next.type === "sym" && next.value === "=") return "variable";
    if (knownVars[t.value]) return "variable";
    if (CS_SYNTAX_WORDS[t.value]) return "syntax";
    /* Decision 21: max is loop-header syntax, not a variable —
       but only there; a variable named max elsewhere styles as
       a variable (knownVars above wins). */
    if (t.value.toLowerCase() === "max" && T.some(function (x) { return x.type === "word" && (x.value === "whl" || x.value === "feh" || x.value === "for"); })) return "syntax";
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
      try { tp = parseTypeAt(gToks, 0, false, true); } catch (e) { tp = null; }
      if (!tp) {
        for (var q = startAt; q < g.length; q++) styles[g[q]] = bodyStyleFor(T, g[q]);
        return;
      }
      var namePos = startAt + tp.next;
      /* Dotted class type (a.b.Class, lst a.b.Class): namespace
         segments style per segment, only the last is the class. */
      var typeWordIdx = [];
      for (var qw = startAt; qw < namePos; qw++) {
        var tw = T[g[qw]];
        if (tw.type === "word" && tw.value !== "dt" && tw.value !== "lst" && tw.value !== "dct") typeWordIdx.push(g[qw]);
      }
      var dottedType = tp.type.indexOf(".") >= 0;
      for (var q2 = startAt; q2 < g.length; q2++) {
        var idx2 = g[q2], t2 = T[idx2];
        if (q2 < namePos) {
          if (t2.type !== "word") { styles[idx2] = null; continue; }
          if (dottedType && typeWordIdx.indexOf(idx2) >= 0)
            styles[idx2] = idx2 === typeWordIdx[typeWordIdx.length - 1] ? "cls" : "ns";
          else if (isDotTok(T[idx2 - 1])) styles[idx2] = "cls";
          else if (isDotTok(T[idx2 + 1])) styles[idx2] = "ns";
          /* A bare class type word (Player, lst Player) styles
             as the class it is, not as syntax. */
          else if (/^[A-Z]/.test(t2.value)) styles[idx2] = "cls";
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
    if (role === "mappheader") return i === 0 ? "syntax" : (i === ctx.lastWordIdx ? (ctx.headerKind === "pipp" ? "pipp" : "mapp") : null);
    if (role === "clsheader") return i === ctx.lastWordIdx ? "cls" : "syntax";
    if (role === "parmheader") return i === 0 ? "syntax" : (i === 1 ? "mapp" : null);
    if (role === "portline") return ctx.portStyles[i];
    if (role === "useline") return i < 2 ? "syntax" : (i === 2 ? "mapp" : null);
    /* Decision 20: a constructor signature line — new is syntax,
       the class name takes the cls style, and the parameters style
       as body text (type words syntax, field names variable, a
       dotted class type ns/cls). Without this the class name,
       sitting before "(", would take the mapp style. */
    if (role === "ctorline") return i === 0 ? "syntax" : (i === 1 ? "cls" : bodyStyleFor(T, i));
    if (role === "getline") return i === 0 ? "syntax" : (i === 1 ? "variable" : bodyStyleFor(T, i));
    if (role === "imline") return i === 0 ? "syntax" : (i === 1 ? "variable" : bodyStyleFor(T, i));
    if (role === "savline") return i === 0 ? "syntax" : null;
    if (role === "valline") return i === 0 ? "variable" : bodyStyleFor(T, i);
    return bodyStyleFor(T, i);
  }

  function styleLine(raw, T, role) {
    var ctx = { lastWordIdx: -1, lastSegIdx: -1, portStyles: null, headerKind: null };
    T.forEach(function (t, idx) { if (t.type === "word") { ctx.lastWordIdx = idx; if (t.value !== "dt") ctx.lastSegIdx = idx; } });
    if (role === "mappheader") ctx.headerKind = T[0] ? T[0].value : null;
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
  var styled = rawLines.map(function (raw, li) {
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
    else if (kind === "cls" && indent === 1 && first === "new") role = "ctorline";
    else if (mode === "ports" && indent === 1 && (first === "in" || first === "out")) role = "portline";
    else mode = "body";
    return styleLine(raw, T, role);
  }).join("\n");
  /* Syntax form runs after the case styling above, on the styled
     text: case first, then form. */
  if (st.syntaxForm !== "asis") return convertSyntaxForm(styled, st.syntaxForm, st.syntax);
  return styled;
}

/* ---------------- Syntax form (alpha <-> symbol) ----------------
   Token-for-token conversion between the two spellings of the
   same syntax, applied only when the syntax-form setting asks
   for it. Only tokens with a clean counterpart in the other
   form are converted; everything else stays exactly as typed.
   Deliberately NOT converted, because a blind token swap would
   change the meaning or break the line:
   - `as`: one word, three jobs (statement assignment, cast
     `x as type`, row-field separator `name as value`). Its
     symbol side splits the jobs (`=` vs `(type) x`), so there
     is no single token to swap to. `=` DOES convert to `as` in
     the symbol-to-alpha direction: every place `=` can appear
     (assignment, port default, wth change, row field, typed
     local) also accepts `as`.
   - `(type) x` cast prefixes and `x as type` casts: a cast is a
     structural rewrite, not a token swap.
   - `ada`/`sba`/`mua`/`dva`/`mda` compound assignment converts
     to `+=`/`-=`/`*=`/`/=`/`%=` and back (Dec 14, 2026): the
     append statement converts too, because `items[] ada x`
     parses as the same append as `items[] += x`.
   - `app` vs `items[] += x`, `at` vs `[ ]`: structural rewrites
     (brackets added / removed, and `at` has no closing bracket
     to bound its index), not token swaps.
   - `dec`: the decimal type as well as the postfix decrement —
     `dec` stays `dec` in the alpha-to-symbol direction, while
     `--` still converts to `dec` (it is only ever the postfix).
   - `and` / `or` / `nco`: convert to `&&` / `||` / `??` and back.
     The Layer 1 tokeniser accepts the symbol spellings, and the
     expression parser maps them to the same AST nodes as the alpha
     words, so a converted file still parses in every spelling.
   - `qu … qu` vs `" … "`, `cmt` vs `#`: string delimiters and
     comments are copied through untouched, like the case pass.
   - `?.`, `..`, `is`, `wth`, `where`, `prp` / `pop` / `pul`,
     and all keywords: no counterpart in the other form.
   - Bracket blocks (Decision 22) convert their spelling here
     (d … b ↔ { … }, like every other bracket pair), but
     converting between indentation and bracket blocks is NOT
     done: that is a structural rewrite (inserting / removing
     block brackets and reindenting, across els / cth / fin /
     cas / def continuations, swi, and get bodies, preserving
     comments and blank lines), not a token swap, and it needs
     its own Syntax form setting. Recorded as a follow-up when
     bracket blocks landed; the parser accepts both forms and
     mixed forms either way.
   Spacing is preserved, with two exceptions: a converted word
   never merges with a neighbouring word character (`txt[0]`
   becomes `txt u 0 n`, never `txtu 0 n` — a space is added
   just where the merge would happen), and a converted member
   dot reads without spaces (`txt dt len` becomes `txt.len`). */
var SYNTAX_ALPHA_TO_SYMBOL = {
  q: "(", p: ")", u: "[", n: "]", d: "{", b: "}",
  cm: ",", dt: ".", to: ":",
  eq: "==", neq: "!=", lt: "<", gt: ">", lte: "<=", gte: ">=",
  ad: "+", sb: "-", mu: "*", dv: "/", mod: "%",
  ada: "+=", sba: "-=", mua: "*=", dva: "/=", mda: "%=",
  and: "&&", or: "||", nco: "??",
  not: "!", inc: "++",
  tru: "true", fal: "false", nul: "null"
};
var SYNTAX_SYMBOL_TO_ALPHA = {
  "(": "q", ")": "p", "[": "u", "]": "n", "{": "d", "}": "b",
  ",": "cm", ".": "dt", ":": "to",
  "==": "eq", "!=": "neq", "<": "lt", ">": "gt", "<=": "lte", ">=": "gte",
  "+": "ad", "-": "sb", "*": "mu", "/": "dv", "%": "mod",
  "+=": "ada", "-=": "sba", "*=": "mua", "/=": "dva", "%=": "mda",
  "&&": "and", "||": "or", "??": "nco",
  "!": "not", "++": "inc", "--": "dec",
  "=": "as",
  "true": "tru", "false": "fal", "null": "nul"
};
function convertSyntaxFormLine(raw, T, mode, syntaxStyle) {
  var map = mode === "alpha" ? SYNTAX_SYMBOL_TO_ALPHA : SYNTAX_ALPHA_TO_SYMBOL;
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
      if (tok && tok.type === "word") {
        var target = map[tok.value];
        if (target !== undefined) {
          /* An alpha target takes the syntax case style (case
             first, then form); a symbol target has no case. */
          var rep = /^[A-Za-z]/.test(target) ? asStyleWord(target, syntaxStyle) : target;
          if (rep === ".") {
            /* Member dot reads without spaces (`txt.len`): drop
               one space on either side when the neighbour is a
               word character, so `txt dt len` becomes `txt.len`. */
            if (out.length >= 2 && out[out.length - 1] === " " && /[A-Za-z0-9_]/.test(out[out.length - 2])) out = out.slice(0, -1);
            out += ".";
            if (j3 < n && raw[j3] === " " && j3 + 1 < n && /[A-Za-z0-9_]/.test(raw[j3 + 1])) j3++;
          } else {
            /* A word replacement must not merge with a
               neighbouring word character: `txt[0]` becomes
               `txt u 0 n`, never `txtu 0 n` — a space is added
               only where the merge would happen. */
            if (/^[A-Za-z]/.test(rep) && out.length && /[A-Za-z0-9_]/.test(out[out.length - 1])) out += " ";
            out += rep;
            if (/^[A-Za-z]/.test(rep) && j3 < n && /[A-Za-z0-9_]/.test(raw[j3])) out += " ";
          }
        } else out += word;
      } else out += word;
      i = j3; ti++; continue;
    }
    var tk2 = T[ti];
    if (tk2 && tk2.type === "sym") {
      var target2 = map[tk2.value];
      var rawTok = raw.substr(i, tk2.value.length);
      if (target2 === undefined) { out += rawTok; i += tk2.value.length; ti++; continue; }
      if (/^[A-Za-z]/.test(target2)) {
        var rep2 = asStyleWord(target2, syntaxStyle);
        if (out.length && /[A-Za-z0-9_]/.test(out[out.length - 1])) out += " ";
        out += rep2;
        i += tk2.value.length; ti++;
        if (i < n && /[A-Za-z0-9_]/.test(raw[i])) out += " ";
        continue;
      }
      out += target2; i += tk2.value.length; ti++; continue;
    }
    out += c; i++;
  }
  return out;
}
function convertSyntaxForm(src, mode, syntaxStyle) {
  return String(src).split("\n").map(function (raw) {
    var T = null;
    try { T = tokenizeLine(raw, 0); } catch (e) { return raw; }
    if (!T || !T.length) return raw;
    /* Header lines carry names, not syntax: a namespace segment
       or file named b, d, q, or p must never become a bracket.
       The one conversion a header needs is the namespace
       separator itself — ns a dt b Card <-> ns a.b Card. */
    var head = T[0].type === "word" ? T[0].value : "";
    if (head === "ns" || head === "mapp" || head === "pipp" || head === "cls" || head === "parm" ||
        (head === "pub" || head === "pri" || head === "pro" || head === "itl") && T[1] && T[1].value === "cls") {
      if (head !== "ns") return raw;
      var hashAt = raw.indexOf("#");
      var code = hashAt >= 0 ? raw.slice(0, hashAt) : raw;
      var comment = hashAt >= 0 ? raw.slice(hashAt) : "";
      if (mode === "symbol") code = code.replace(/\s+dt\s+/gi, ".");
      else code = code.replace(/([A-Za-z0-9_])\.([A-Za-z0-9_])/g, "$1 " + asStyleWord("dt", syntaxStyle) + " $2");
      return code + comment;
    }
    return convertSyntaxFormLine(raw, T, mode, syntaxStyle);
  }).join("\n");
}

(function wireAutostyle() {
  var map = { asNs: "ns", asMapp: "mapp", asPipp: "pipp", asCls: "cls", asVar: "variable", asSyntax: "syntax" };
  Object.keys(map).forEach(function (id) {
    var sel = document.getElementById(id);
    if (!sel) return;
    sel.value = autostyleSettings[map[id]];
    sel.addEventListener("change", function () {
      autostyleSettings[map[id]] = sel.value;
      saveAutostyleSettings();
    });
  });
  var form = document.getElementById("asSyntaxForm");
  if (form) {
    form.value = autostyleSettings.syntaxForm;
    form.addEventListener("change", function () {
      autostyleSettings.syntaxForm = form.value;
      saveAutostyleSettings();
    });
  }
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
    /* UI streamline (Dec 2026): the note carries a Dismiss button —
       keep it when the status text below replaces the note. */
    function setNote(text) {
      if (!note) return;
      var keep = note.querySelector ? note.querySelector(".expl-dismiss") : null;
      note.textContent = text;
      if (keep) note.appendChild(keep);
    }
    if (!ed) return;
    if (typeof viewingTranspiled !== "undefined" && viewingTranspiled) {
      setNote("That tab shows generated code — pick the file's own tab to restyle its CShort source.");
      return;
    }
    if (!autostyleActive()) {
      setNote("Every style in Settings is set to As typed (and syntax form to Leave as is), so there is nothing to apply — pick a style in the Settings tab first.");
      return;
    }
    var before = ed.value;
    var after = applyAutostyleToSource(before, autostyleSettings);
    if (after === before) {
      setNote("The open file already matches the picked styles — nothing changed.");
      return;
    }
    ed.value = after;
    if (typeof onEditorChange === "function") onEditorChange(false);
    if (typeof scheduleLibrarySave === "function") scheduleLibrarySave();
    setNote("Autostyle applied to the open file. It saves like any other edit; if a header line changed, the file's name follows its content.");
  });
})();
