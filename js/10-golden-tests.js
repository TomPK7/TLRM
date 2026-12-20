
"use strict";
/* Tests must not depend on saved-library state (Dec 12, 2026):
   fill any shipped seed missing from the registry (older saved
   library, user-deleted demo) from shippedLibrarySeed. */
function seedFilledRegistry(reg) {
  if (typeof shippedLibrarySeed !== "undefined") shippedLibrarySeed.forEach(function (s) {
    if (!reg[s.id] && s.kind !== "parm") { try { reg[s.id] = parseFile(s.source); } catch (e) {} }
  });
  return reg;
}
/* ============================================================
   LAYER 3 — WORKBENCH APP (continued) · Golden Tests — Phase 0
   The frozen spec examples, run as tests against the very same
   parseFile / invoke / runParmSource / transpileFile functions
   that Run and Transpile use — no duplicate implementation.
   Results are reported as observed; what cannot be executed in
   the browser is stated in its row instead of claimed as a pass.
   ============================================================ */
(function () {
  var resultsEl = document.getElementById("goldenResults");
  var summaryEl = document.getElementById("goldenSummary");
  var runBtn = document.getElementById("goldenRunBtn");
  if (!resultsEl || !runBtn) return;

  /* Prefetch our stylesheet text (async, same-origin) as the
     fallback if cssRules is ever blocked on our own sheet.
     Golden tests are synchronous and sync XHR can hang the
     main thread, so the overflow test asserts on cssRules
     normally and on this cached text only if blocked. */
  var ownCssTextCache = "";
  /* Deferred past the synchronous first suite run: an XHR
     started mid-load may never complete in some engines. */
  setTimeout(function () {
    try {
      var ownLink = document.querySelector('link[rel="stylesheet"][href$="css/styles.css"]');
      if (ownLink && typeof fetch === "function") {
        fetch(ownLink.href).then(function (r) { return r.ok ? r.text() : ""; })
          .then(function (t) { ownCssTextCache = t || ""; })
          .catch(function () { /* cssRules path remains primary */ });
      } else if (ownLink && typeof XMLHttpRequest === "function") {
        var xhr = new XMLHttpRequest();
        xhr.open("GET", ownLink.href, true);
        xhr.onload = function () { if (xhr.status >= 200 && xhr.status < 300) ownCssTextCache = xhr.responseText || ""; };
        xhr.onerror = function () { /* cssRules path remains primary */ };
        xhr.send(null);
      }
    } catch (e) { /* prefetch is best-effort */ }
  }, 0);

  function gtCtx(reg) {
    return { registry: reg, ask: {}, parm: {}, imports: {}, depth: 0, currentNs: null, trace: [], topLevel: false, lastValue: undefined };
  }
  function gtInvoke(reg, id, argVals) {
    var entry = reg[id];
    if (!entry) throw CSError(id + " is not in the registry (it may not parse right now)", null);
    return invoke(entry, argVals, gtCtx(reg), 1);
  }
  function named(obj) {
    return Object.keys(obj).map(function (k) { return { name: k, value: obj[k] }; });
  }
  function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function counts(bundle) {
    return "valid " + (bundle.valid ? bundle.valid.length : "?") + " / bad " + (bundle.bad ? bundle.bad.length : "?");
  }
  function starterSource(id) {
    if (typeof sessionOverrides !== "undefined" && sessionOverrides[id]) return sessionOverrides[id];
    var e = LIBRARY.filter(function (x) { return x.id === id; })[0];
    if (e) return e.source;
    var s = (typeof shippedLibrarySeed !== "undefined") ? shippedLibrarySeed.filter(function (x) { return x.id === id; })[0] : null;
    return s ? s.source : "";
  }

  var STARTERS = ["demo.count_words", "demo.greet", "cards.parse_cards", "cards.validate_cards", "cards.deck_report", "cards.check_deck", "demo.batch_counts", "text.clean_text", "cards.names_only", "demo.celsius_to_fahrenheit", "cards.deck_names", "demo.pick", "demo.Counter.add", "demo.play", "demo.play_game", "cards.auto_review", "cards.check_deck_review"];

  /* Step 12 (§5e): the alpha fixture's appends are written with
     the alpha append statement (valid app r) — the alpha spelling
     of the shipped source's valid[] += r — because the host .add
     it used before is deleted in this step and now errors naming
     that syntax. The test's assertion is unchanged: alpha form =
     symbol form = valid 3 / bad 2. csv dt parse stays a member
     read — it resolves to the sys.str.parse library mapp (§5b). */
  var ALPHA_VALIDATE =
    "ns cards\n" +
    "mapp validate_cards\n" +
    "  in str csv cm str mode as qu strict qu\n" +
    "  out lst row valid cm lst row bad\n" +
    "  rows as csv dt parse\n" +
    "  valid as u n\n" +
    "  bad as u n\n" +
    "  feh r in rows\n" +
    "    if r dt name and r dt cost gte 0\n" +
    "      valid app r\n" +
    "    els\n" +
    "      bad app r\n" +
    "  ret\n";

  var PROBE_MAPP =
    "ns demo\n" +
    "mapp source_probe\n" +
    "  in str dummy\n" +
    "  out str greeting, str mode, int count\n" +
    "  greeting = ask.who\n" +
    "  mode = parm.mode\n" +
    "  rows = in.cards_csv.parse\n" +
    "  count = rows.len\n" +
    "  ret\n";

  var PROBE_PARM =
    "parm source_probe_run\n" +
    "  imp cards_csv = \"cards.csv\"\n" +
    "  mode = \"strict\"\n" +
    "  who = ask \"Your name\"\n" +
    "  run demo.source_probe(dummy: \"x\")\n";

  var BROKEN_MAPP =
    "ns demo\n" +
    "mapp broken_probe\n" +
    "  in str txt\n" +
    "  out int count\n" +
    "  count = missing_name\n" +
    "  ret\n";

  /* Step 14 (§5h + Decisions 6–7 amendment): shared helpers for
     the sys.* golden tests below. runProbe invokes a probe mapp
     through the same parseFile / invoke the app uses, with a
     warnings array on the context so cast warnings (Decision 7)
     can be asserted in the run output. sysScan is the Decision 2
     emitter scan from the sys.str.split test, generalised: no
     standalone sys token, no class Sys / Sys., no sys-prefixed
     function name, header comment excluded. sysCases runs a
     method's §6.1 cases through the plain form (each case carries
     its own probe source, so overload arities and port types can
     differ per case), checks the wrong-type receiver error, and
     runs the scan — one golden test per sys.* method, in the
     style of the sys.str.split test. */
  function runProbe(reg, src, args) {
    var c = gtCtx(reg); c.warnings = [];
    var entry = parseFile(src);
    var b = invoke(entry, named(args || {}), c, 1);
    return { bundle: b, warnings: c.warnings };
  }
  function probeError(reg, src, args, regOverride) {
    try {
      var c = gtCtx(regOverride || reg); c.warnings = [];
      invoke(parseFile(src), named(args || {}), c, 1);
      return null;
    } catch (e) { return e; }
  }
  function sysScan(reg, id) {
    var entry = reg[id];
    if (!entry) return id + " is not in the registry";
    var langs = ["cs", "py", "java", "js"];
    for (var i = 0; i < langs.length; i++) {
      try {
        var code = transpileFile(entry, langs[i], reg).code;
        var body = code.split("\n").filter(function (l) { return l.indexOf("Transpiled from CShort:") < 0; }).join("\n");
        if (!body.trim().length) return id + " to " + langs[i] + " came back empty";
        if (/\bsys\b/.test(body)) return id + " to " + langs[i] + " has a standalone sys token";
        if (/class Sys\b/.test(body) || /Sys\./.test(body)) return id + " to " + langs[i] + " emits a Sys class or Sys. name";
        if (/sys_[a-z]/.test(body) || /sys[A-Z]/.test(body)) return id + " to " + langs[i] + " emits a sys-prefixed function name";
      } catch (e) { return id + " to " + langs[i] + ": " + e.message; }
    }
    return null;
  }
  function sysCases(reg, id, cases, wrong) {
    var fails = [], okCount = 0;
    cases.forEach(function (c, i) {
      try {
        var b = runProbe(reg, c.src, c.args).bundle;
        if (eq(b.r, c.want)) okCount++;
        else fails.push("case " + (i + 1) + " got " + JSON.stringify(b.r) + ", want " + JSON.stringify(c.want));
      } catch (e) { fails.push("case " + (i + 1) + " threw: " + e.message); }
    });
    var wrongMsg = "";
    if (wrong) {
      var we = probeError(reg, wrong.src, wrong.args);
      if (!we) fails.push("wrong-type receiver: no error");
      else if (we.message.indexOf(id + " needs a ") !== 0 || !we.csLine) fails.push("wrong-type receiver: " + we.message);
      else wrongMsg = "wrong-type receiver errors at line " + we.csLine + " naming " + wrong.typeWord;
    }
    var scanFail = sysScan(reg, id);
    if (scanFail) fails.push("Decision 2 scan: " + scanFail);
    return { fails: fails, okCount: okCount, wrongMsg: wrongMsg };
  }
  function sysActual(res, total) {
    return res.okCount + " / " + total + " cases" + (res.fails.length ? " (" + res.fails.join("; ") + ")" : "") +
      (res.wrongMsg ? " · " + res.wrongMsg : "") + " · Decision 2 scan: " + (res.fails.some(function (f) { return f.indexOf("Decision 2 scan:") === 0; }) ? "see failures" : "clean in C#, Python, Java, JavaScript");
  }

  var TESTS = [
    {
      name: "count_words returns 6 words",
      expected: "count = 6, words = 6 items",
      run: function (reg) {
        var b = gtInvoke(reg, "demo.count_words", named({ txt: SAMPLE_INPUTS["demo.count_words"].txt }));
        return { pass: b.count === 6 && b.words.length === 6, actual: "count = " + b.count + ", words = " + (b.words || []).length + " items" };
      }
    },
    {
      name: "validate_cards returns 3 valid / 2 bad (named call)",
      expected: "valid 3 / bad 2",
      run: function (reg) {
        var b = gtInvoke(reg, "cards.validate_cards", named({ csv: SAMPLE_CSV, mode: "strict" }));
        return { pass: b.valid.length === 3 && b.bad.length === 2, actual: counts(b) };
      }
    },
    {
      name: "check_deck pipp returns total 5",
      expected: "total = 5",
      run: function (reg) {
        var b = gtInvoke(reg, "cards.check_deck", named({ deck: SAMPLE_CSV }));
        return { pass: b.total === 5, actual: "total = " + b.total + " (" + counts(b) + ")" };
      }
    },
    {
      name: "batch_counts all multi-call returns [4, 3, 1]",
      expected: "counts = [4, 3, 1]",
      run: function (reg) {
        var b = gtInvoke(reg, "demo.batch_counts", named({ texts: ["the quick brown fox", "a b c", "one"] }));
        return { pass: eq(b.counts, [4, 3, 1]), actual: "counts = " + JSON.stringify(b.counts) };
      }
    },
    {
      name: "positional call to validate_cards matches the named call",
      expected: "positional = named = valid 3 / bad 2",
      run: function (reg) {
        var pos = gtInvoke(reg, "cards.validate_cards", [{ name: null, value: SAMPLE_CSV }, { name: null, value: "strict" }]);
        var nam = gtInvoke(reg, "cards.validate_cards", named({ csv: SAMPLE_CSV, mode: "strict" }));
        var same = eq(pos, nam);
        return { pass: same && pos.valid.length === 3 && pos.bad.length === 2, actual: "positional " + counts(pos) + ", named " + counts(nam) + ", identical = " + same };
      }
    },
    {
      name: "deck_check parm resolves its in. import and pinned value",
      expected: "in.cards_csv resolves, mode pinned in the parm, valid 3 / bad 2",
      run: function (reg) {
        var out = runParmSource(starterSource("deck_check"), { asks: {}, imports: {} }, reg);
        var b = out.results[0].bundle;
        return { pass: b.valid.length === 3 && b.bad.length === 2, actual: counts(b) + " via " + out.results[0].target };
      }
    },
    {
      name: "ask. / parm. / in. sources resolve inside a mapp",
      expected: "greeting = Ada (ask.), mode = strict (parm.), count = 5 (in.)",
      run: function (reg) {
        var reg2 = {};
        Object.keys(reg).forEach(function (k) { reg2[k] = reg[k]; });
        reg2["demo.source_probe"] = parseFile(PROBE_MAPP);
        var out = runParmSource(PROBE_PARM, { asks: { who: "Ada" }, imports: {} }, reg2);
        var b = out.results[0].bundle;
        return {
          pass: b.greeting === "Ada" && b.mode === "strict" && b.count === 5,
          actual: "greeting = " + b.greeting + ", mode = " + b.mode + ", count = " + b.count
        };
      }
    },
    {
      name: "all multi-call: one call per input set, outputs collected in order",
      expected: "counts = [1, 3, 4] for inputs in that order, all_words sizes 1, 3, 4",
      run: function (reg) {
        var b = gtInvoke(reg, "demo.batch_counts", named({ texts: ["one", "a b c", "the quick brown fox"] }));
        var sizes = (b.all_words || []).map(function (w) { return w.length; });
        return {
          pass: eq(b.counts, [1, 3, 4]) && eq(sizes, [1, 3, 4]),
          actual: "counts = " + JSON.stringify(b.counts) + ", all_words sizes = " + sizes.join(", ")
        };
      }
    },
    {
      name: "symbol form and alpha (letters-only) form of validate_cards agree",
      expected: "alpha form = symbol form = valid 3 / bad 2",
      run: function (reg) {
        var alphaEntry = parseFile(ALPHA_VALIDATE);
        var ab = invoke(alphaEntry, named({ csv: SAMPLE_CSV, mode: "strict" }), gtCtx(reg), 1);
        var sb = gtInvoke(reg, "cards.validate_cards", named({ csv: SAMPLE_CSV, mode: "strict" }));
        var same = eq(ab, sb);
        return { pass: same && ab.valid.length === 3 && ab.bad.length === 2, actual: "alpha " + counts(ab) + ", symbol " + counts(sb) + ", identical = " + same };
      }
    },
    {
      name: "transpiler: every starter mapp/pipp transpiles to C#, Python, Java, and JavaScript",
      expected: "68 transpilations, each with non-empty code and a non-empty line map",
      run: function (reg) {
        var langs = ["cs", "py", "java", "js"];
        var okCount = 0, total = 0, failures = [];
        STARTERS.forEach(function (id) {
          var entry = reg[id];
          langs.forEach(function (lang) {
            total++;
            try {
              if (!entry) throw new Error("not in registry");
              var r = transpileFile(entry, lang, reg);
              if (r.code && r.code.trim().length && Object.keys(r.map).length) okCount++;
              else failures.push(id + " to " + lang + " came back empty");
            } catch (e) {
              failures.push(id + " to " + lang + ": " + e.message);
            }
          });
        });
        return {
          pass: okCount === total,
          actual: okCount + " / " + total + (failures.length ? " — failed: " + failures.join("; ") : ""),
          note: "C#, Python, and Java outputs are checked for non-empty code and a non-empty line map only — they are not executed in the browser. The JavaScript output is executed in the next test."
        };
      }
    },
    {
      name: "generated JavaScript for validate_cards, when executed, matches the interpreter",
      expected: "executed JavaScript returns valid 3 / bad 2",
      run: function (reg) {
        var entry = reg["cards.validate_cards"];
        if (!entry) throw CSError("cards.validate_cards is not in the registry", null);
        var res = transpileFile(entry, "js", reg);
        var fnName = defName(entry, "js");
        /* §5c: csv.parse now resolves to the sys.str.parse library
           mapp (§5b), so the executed bundle assembles the sys
           primitive-method files first — the same assembly the
           executed-tests bundle uses. The assertion is unchanged:
           the executed JavaScript must still return valid 3 / bad 2. */
        var parts = [];
        Object.keys(reg).forEach(function (id) {
          var e2 = reg[id];
          if (e2 && e2.kind === "mapp" && isSysPrim(e2)) parts.push(transpileFile(e2, "js", reg).code);
        });
        parts.push(res.code);
        var driver = "(function () {\n" + parts.join("\n") + "\ntry { window.__goldenJs = " + fnName + "(" + JSON.stringify(SAMPLE_CSV) + ", \"strict\"); } catch (e) { window.__goldenJsError = String(e && e.message || e); }\n})();";
        var sc = document.createElement("script");
        sc.textContent = driver;
        document.body.appendChild(sc);
        var out = window.__goldenJs;
        var gerr = window.__goldenJsError;
        if (sc.remove) sc.remove();
        delete window.__goldenJs;
        delete window.__goldenJsError;
        if (!out) return { pass: false, actual: "the generated script produced no result" + (gerr ? " — error: " + gerr : "") };
        return {
          pass: out.valid.length === 3 && out.bad.length === 2,
          actual: "executed " + fnName + " returned valid " + out.valid.length + " / bad " + out.bad.length
        };
      }
    },
    {
      name: "names_only builds a cards.Card per row and returns the 5 names (cls proof, in the interpreter)",
      expected: "names = [Ember Drake, Moss Sprite, Broken Relic, (empty), Glass Knight], count = 5",
      run: function (reg) {
        var b = gtInvoke(reg, "cards.names_only", named({ csv: SAMPLE_CSV }));
        var want = ["Ember Drake", "Moss Sprite", "Broken Relic", "", "Glass Knight"];
        return { pass: eq(b.names, want) && b.count === 5, actual: "names = " + JSON.stringify(b.names) + ", count = " + b.count };
      }
    },
    {
      name: "cards.Card: construct, read a field, read the get, call label() both ways",
      expected: "name = Glass Knight, is_expensive = true at cost 150, label() = label(\"full\") minus the cost, shorthand = plain form",
      run: function (reg) {
        var probe = parseFile(
          "ns demo\n" +
          "mapp card_probe\n" +
          "  in str nm, int ct\n" +
          "  out str nm2, bln exp, str lab, str full, str plain\n" +
          "  c = new cards.Card(name: nm, cost: ct)\n" +
          "  nm2 = c.name\n" +
          "  exp = c.is_expensive\n" +
          "  a = c.label()\n" +
          "  lab = a.label\n" +
          "  b = c.label(\"full\")\n" +
          "  full = b.label\n" +
          "  d = cards.Card.label(c)\n" +
          "  plain = d.label\n" +
          "  ret\n");
        var b = invoke(probe, named({ nm: "Glass Knight", ct: 150 }), gtCtx(reg), 1);
        var pass = b.nm2 === "Glass Knight" && b.exp === true && b.lab === "Glass Knight" && b.full === "Glass Knight (150)" && b.plain === b.lab;
        return { pass: pass, actual: "name = " + b.nm2 + ", is_expensive = " + b.exp + ", label() = " + JSON.stringify(b.lab) + ", label(\"full\") = " + JSON.stringify(b.full) + ", plain = " + JSON.stringify(b.plain) };
      }
    },
    {
      name: "wth copy on a Card changes the copy, not the original",
      expected: "before = false (cost 10), after = true (copy at cost 250), original still cost 10",
      run: function (reg) {
        var probe = parseFile(
          "ns demo\n" +
          "mapp card_wth_probe\n" +
          "  in int ct\n" +
          "  out bln before, bln after, int orig\n" +
          "  c = new cards.Card(name: \"Relic\", cost: ct)\n" +
          "  before = c.is_expensive\n" +
          "  c2 = c wth cost = 250\n" +
          "  after = c2.is_expensive\n" +
          "  orig = c.cost\n" +
          "  ret\n");
        var b = invoke(probe, named({ ct: 10 }), gtCtx(reg), 1);
        return { pass: b.before === false && b.after === true && b.orig === 10, actual: "before = " + b.before + ", after = " + b.after + ", orig cost = " + b.orig };
      }
    },
    {
      name: "class errors name the problem, with the CShort line (Decision 5 gates)",
      expected: "on pub cards.Card an undeclared call errors at its line naming the missing mapp file (no declaration needed); missing required field errors at the new line; a declared method with no mapp file errors naming the file; a pri class refuses an undeclared method in both spellings in the interpreter and the transpiler, naming pri; pro and itl refuse with their own wording; a pub probe class accepts an undeclared method in both spellings in both back ends; an unknown modifier is a parse error naming pub / pri / pro / itl",
      run: function (reg) {
        var out = [];
        var undecl = parseFile(
          "ns demo\n" +
          "mapp card_undeclared_probe\n" +
          "  in int ct\n" +
          "  out str r\n" +
          "  c = new cards.Card(name: \"X\", cost: ct)\n" +
          "  r = c.fly()\n" +
          "  ret\n");
        try { invoke(undecl, named({ ct: 1 }), gtCtx(reg), 1); out.push("undeclared: no error"); }
        catch (e) { out.push("undeclared: line " + e.csLine + " — " + (e.message.indexOf("cards.Card.fly") >= 0 && e.message.indexOf("No mapp file") >= 0 ? "names the missing mapp file (pub needs no declaration)" : e.message)); }
        var miss = parseFile(
          "ns demo\n" +
          "mapp card_missing_probe\n" +
          "  out str r\n" +
          "  c = new cards.Card(cost: 3)\n" +
          "  r = c.name\n" +
          "  ret\n");
        try { invoke(miss, [], gtCtx(reg), 1); out.push("missing field: no error"); }
        catch (e) { out.push("missing field: line " + e.csLine + " — " + (e.message.indexOf("missing the required field 'name'") >= 0 ? "names the field" : e.message)); }
        var reg2 = {};
        Object.keys(reg).forEach(function (k) { reg2[k] = reg[k]; });
        reg2["demo.Ghost"] = parseFile("ns demo\ncls Ghost\n  in str name\n  use mapp haunt\n");
        var ghost = parseFile(
          "ns demo\n" +
          "mapp ghost_probe\n" +
          "  out str r\n" +
          "  g = new demo.Ghost(name: \"Boo\")\n" +
          "  r = g.haunt()\n" +
          "  ret\n");
        try { invoke(ghost, [], gtCtx(reg2), 1); out.push("missing method file: no error"); }
        catch (e) { out.push("missing method file: " + (e.message.indexOf("demo.Ghost.haunt") >= 0 ? "names demo.Ghost.haunt" : e.message)); }
        /* Decision 5 (§5f / §6.5): probe classes for each modifier.
           Safe is pri (declares open, not shout); Guard is pro and
           Vault is itl (declare nothing); Open is bare cls = pub
           (declares nothing, but its extra method file exists). */
        var reg5 = {};
        Object.keys(reg).forEach(function (k) { reg5[k] = reg[k]; });
        reg5["demo.Safe"] = parseFile("ns demo\npri cls Safe\n  in str name\n  use mapp open\n");
        reg5["demo.Safe.open"] = parseFile("ns demo Safe\nmapp open\n  out str r\n  r = \"opened\"\n  ret\n");
        reg5["demo.Safe.shout"] = parseFile("ns demo Safe\nmapp shout\n  out str r\n  r = \"shouted\"\n  ret\n");
        reg5["demo.Guard"] = parseFile("ns demo\npro cls Guard\n  in str name\n");
        reg5["demo.Guard.knock"] = parseFile("ns demo Guard\nmapp knock\n  out str r\n  r = \"knocked\"\n  ret\n");
        reg5["demo.Vault"] = parseFile("ns demo\nitl cls Vault\n  in str name\n");
        reg5["demo.Vault.peek"] = parseFile("ns demo Vault\nmapp peek\n  out str r\n  r = \"peeked\"\n  ret\n");
        reg5["demo.Open"] = parseFile("ns demo\ncls Open\n  in str name\n");
        reg5["demo.Open.extra"] = parseFile("ns demo Open\nmapp extra\n  out str r\n  r = \"extra\"\n  ret\n");
        function probe5(body) {
          return parseFile("ns demo\nmapp gate_probe\n  out str res\n" + body + "  ret\n");
        }
        var priShort = probe5("  s = new demo.Safe(name: \"x\")\n  a = s.shout()\n  res = a.r\n");
        try { invoke(priShort, [], gtCtx(reg5), 1); out.push("pri shorthand: no error"); }
        catch (e) { out.push("pri shorthand: " + (e.message.indexOf("pri class demo.Safe") >= 0 && e.message.indexOf("use mapp shout") >= 0 ? "refused, naming pri + the declaration" : e.message)); }
        var priPlain = probe5("  s = new demo.Safe(name: \"x\")\n  a = demo.Safe.shout(s)\n  res = a.r\n");
        try { invoke(priPlain, [], gtCtx(reg5), 1); out.push("pri plain: no error"); }
        catch (e) { out.push("pri plain: " + (e.message.indexOf("pri class demo.Safe") >= 0 && e.message.indexOf("use mapp shout") >= 0 ? "refused, naming pri + the declaration" : e.message)); }
        var priDeclared = probe5("  s = new demo.Safe(name: \"x\")\n  a = s.open()\n  res = a.r\n");
        try { var bd = invoke(priDeclared, [], gtCtx(reg5), 1); out.push("pri declared: " + (bd.res === "opened" ? "opened" : JSON.stringify(bd))); }
        catch (e) { out.push("pri declared: threw " + e.message); }
        var proShort = probe5("  g = new demo.Guard(name: \"x\")\n  a = g.knock()\n  res = a.r\n");
        try { invoke(proShort, [], gtCtx(reg5), 1); out.push("pro shorthand: no error"); }
        catch (e) { out.push("pro shorthand: " + (e.message.indexOf("pro class demo.Guard") >= 0 ? "refused, naming pro" : e.message)); }
        var itlShort = probe5("  v = new demo.Vault(name: \"x\")\n  a = v.peek()\n  res = a.r\n");
        try { invoke(itlShort, [], gtCtx(reg5), 1); out.push("itl shorthand: no error"); }
        catch (e) { out.push("itl shorthand: " + (e.message.indexOf("itl class demo.Vault") >= 0 ? "refused, naming itl" : e.message)); }
        var pubShort = probe5("  o = new demo.Open(name: \"x\")\n  a = o.extra()\n  res = a.r\n");
        try { var bp = invoke(pubShort, [], gtCtx(reg5), 1); out.push("pub shorthand: " + (bp.res === "extra" ? "extra (undeclared, allowed)" : JSON.stringify(bp))); }
        catch (e) { out.push("pub shorthand: threw " + e.message); }
        var pubPlain = probe5("  o = new demo.Open(name: \"x\")\n  a = demo.Open.extra(o)\n  res = a.r\n");
        try { var bq = invoke(pubPlain, [], gtCtx(reg5), 1); out.push("pub plain: " + (bq.res === "extra" ? "extra (undeclared, allowed)" : JSON.stringify(bq))); }
        catch (e) { out.push("pub plain: threw " + e.message); }
        try { transpileFile(priShort, "js", reg5); out.push("transpile pri shorthand: no error"); }
        catch (e) { out.push("transpile pri shorthand: " + (e.message.indexOf("pri class demo.Safe") >= 0 ? "refused, naming pri" : e.message)); }
        try { transpileFile(priPlain, "js", reg5); out.push("transpile pri plain: no error"); }
        catch (e) { out.push("transpile pri plain: " + (e.message.indexOf("pri class demo.Safe") >= 0 ? "refused, naming pri" : e.message)); }
        try { var tc = transpileFile(pubShort, "js", reg5); out.push("transpile pub shorthand: " + (tc.code && tc.code.trim().length ? "emitted" : "empty")); }
        catch (e) { out.push("transpile pub shorthand: threw " + e.message); }
        try { parseFile("ns demo\nxyz cls Bad\n  in str name\n"); out.push("unknown modifier: no error"); }
        catch (e) { out.push("unknown modifier: " + (e.message.indexOf("pub") >= 0 && e.message.indexOf("itl") >= 0 ? "parse error naming pub / pri / pro / itl" : e.message)); }
        var pass = out[0].indexOf("line 6") >= 0 && out[1].indexOf("line 4") >= 0 && out[2].indexOf("names demo.Ghost.haunt") >= 0
          && out[3].indexOf("refused, naming pri") >= 0 && out[4].indexOf("refused, naming pri") >= 0 && out[5].indexOf("pri declared: opened") >= 0
          && out[6].indexOf("refused, naming pro") >= 0 && out[7].indexOf("refused, naming itl") >= 0
          && out[8].indexOf("extra (undeclared, allowed)") >= 0 && out[9].indexOf("extra (undeclared, allowed)") >= 0
          && out[10].indexOf("refused, naming pri") >= 0 && out[11].indexOf("refused, naming pri") >= 0 && out[12].indexOf("emitted") >= 0
          && out[13].indexOf("naming pub / pri / pro / itl") >= 0;
        return { pass: pass, actual: out.join(" · ") };
      }
    },
    {
      name: "overloads in one file: signature picks, ambiguity and no-match error",
      expected: "pick(5.5) chooses the num overload; pick(5) is an ambiguity error; pick(\"s\") errors listing the overloads that exist",
      run: function (reg) {
        var reg2 = {};
        Object.keys(reg).forEach(function (k) { reg2[k] = reg[k]; });
        reg2["demo.pick"] = parseFile(
          "ns demo\n" +
          "mapp pick\n" +
          "  in int x\n" +
          "  out str r\n" +
          "  r = \"int\"\n" +
          "  ret\n" +
          "mapp pick\n" +
          "  in num x\n" +
          "  out str r\n" +
          "  r = \"num\"\n" +
          "  ret\n");
        var picked = gtInvoke(reg2, "demo.pick", [{ name: null, value: 5.5 }]);
        var amb = "", none = "";
        try { gtInvoke(reg2, "demo.pick", [{ name: null, value: 5 }]); amb = "no error"; }
        catch (e) { amb = e.message.indexOf("ambiguous") >= 0 ? "ambiguity error" : e.message; }
        try { gtInvoke(reg2, "demo.pick", [{ name: null, value: "s" }]); none = "no error"; }
        catch (e) { none = e.message.indexOf("(int x)") >= 0 && e.message.indexOf("(num x)") >= 0 ? "lists (int x) and (num x)" : e.message; }
        return { pass: picked.r === "num" && amb === "ambiguity error" && none.indexOf("lists") === 0, actual: "pick(5.5) = " + picked.r + " · pick(5) = " + amb + " · pick(\"s\") = " + none };
      }
    },
    {
      name: "demo.pick (shipped): each overload runs from its sample inputs and says which one ran",
      expected: "pick(x: 5) = int 5; pick(x: 5.5, unit: kg) = num 5.5 kg; pick(x: hello) = str hello; pick(label: apples, count: 3) = pair apples x3",
      run: function (reg) {
        if (!reg["demo.pick"]) return { pass: false, actual: "demo.pick is not in the registry" };
        var a = gtInvoke(reg, "demo.pick", named({ x: 5 }));
        var b = gtInvoke(reg, "demo.pick", named({ x: 5.5, unit: "kg" }));
        var c = gtInvoke(reg, "demo.pick", named({ x: "hello" }));
        var d = gtInvoke(reg, "demo.pick", named({ label: "apples", count: 3 }));
        var pass = a.result === "int 5" && b.result === "num 5.5 kg" && c.result === "str hello" && d.result === "pair apples x3";
        return { pass: pass, actual: "int sample = " + JSON.stringify(a.result) + " · num sample = " + JSON.stringify(b.result) + " · str sample = " + JSON.stringify(c.result) + " · pair sample = " + JSON.stringify(d.result) };
      }
    },
    {
      name: "Run card overload display: signatures listed with no helper or warning text under them, and the live highlight picks the overload the filled values would run; every field has a keyboard toggle defaulting to its type's keyboard",
      expected: "demo.pick lists (int x), (num x, str unit), (str x), (str label, int count) with no note or warning text in the box; sys.str.format lists its three signatures; demo.count_words has no overload display; the highlight index picks int for x=5, num for x=5.5 + unit, str for x=hello, pair for label+count, and -1 for blank, no-fit, and ambiguous values; in the built form the sample x=5 highlights (int x), editing fields moves the highlight live, clearing every field removes it, and the union-only fields show “Optional” inline with the port name and type, not as a hint below the field; every single-line field has a keyboard toggle: the int x field defaults to the numeric keyboard and the str label field to the alpha keyboard, tapping x's toggle switches it to alpha keeping the typed value and returning focus to the field, text typed with the alpha keyboard still highlights (str x), and toggling back to numeric keeps the typed text",
      run: function (reg) {
        var fails = [];
        var pick = reg["demo.pick"];
        if (!pick) return { pass: false, actual: "demo.pick is not in the registry" };
        var info = overloadDisplayInfo(pick);
        if (!info) fails.push("demo.pick: no display info");
        else {
          if (!eq(info.signatures, ["(int x)", "(num x, str unit)", "(str x)", "(str label, int count)"])) fails.push("demo.pick signatures: " + JSON.stringify(info.signatures));
          if (!(info.conflicts.length === 1 && info.conflicts[0].name === "x" && eq(info.conflicts[0].types, ["int", "num", "str"]))) fails.push("demo.pick conflicts: " + JSON.stringify(info.conflicts));
        }
        var fmt = reg["sys.str.format"];
        var fi = fmt ? overloadDisplayInfo(fmt) : null;
        if (!fi) fails.push("sys.str.format: no display info");
        else {
          if (!eq(fi.signatures, ["(any v0)", "(any v0, any v1)", "(any v0, any v1, any v2)"])) fails.push("sys.str.format signatures: " + JSON.stringify(fi.signatures));
          if (fi.conflicts.length) fails.push("sys.str.format conflicts: " + JSON.stringify(fi.conflicts));
        }
        if (overloadDisplayInfo(reg["demo.count_words"]) !== null) fails.push("demo.count_words unexpectedly has overload display info");
        /* Highlight selection, function level: the same scoring
           a run uses, fed the raw strings the form fields hold. */
        var hi = [
          [{ x: "5" }, 0, "x=5 picks (int x)"],
          [{ x: "5.5", unit: "kg" }, 1, "x=5.5 + unit picks (num x, str unit)"],
          [{ x: "hello" }, 2, "x=hello picks (str x)"],
          [{ label: "apples", count: "3" }, 3, "label+count picks (str label, int count)"],
          [{}, -1, "nothing filled picks none"],
          [{ x: "5.5" }, -1, "x=5.5 alone fits none (num needs unit)"]
        ];
        hi.forEach(function (c) {
          var got = overloadHighlightIndex(pick, c[0]);
          if (got !== c[1]) fails.push("highlight " + c[2] + ": got index " + got + ", want " + c[1]);
        });
        /* Ambiguity: (int x) vs (num x) with x=5 fits both
           equally, so nothing is highlighted rather than a guess. */
        try {
          var ambFile = parseFile(
            "ns demo\n" +
            "mapp pick\n" +
            "  in int x\n" +
            "  out str r\n" +
            "  r = \"int\"\n" +
            "  ret\n" +
            "mapp pick\n" +
            "  in num x\n" +
            "  out str r\n" +
            "  r = \"num\"\n" +
            "  ret\n");
          if (overloadHighlightIndex(ambFile, { x: "5" }) !== -1) fails.push("highlight ambiguous x=5: got a pick, want -1");
          if (overloadHighlightIndex(ambFile, { x: "5.5" }) !== 1) fails.push("highlight x=5.5 on (int x)/(num x): want index 1");
        } catch (e) { fails.push("ambiguity highlight check threw: " + (e && e.message || e)); }
        /* DOM: build the Run form for demo.pick and check the
           display and the live highlight land in it, then rebuild
           the form for the file that was open, so the tests leave
           the workbench as they found it. (buildForm only rewrites
           the form itself — the editor, tabs, and parm box are
           untouched.) */
        var savedFile = currentFile, savedId = currentId;
        try {
          currentFile = pick; currentId = "demo.pick";
          buildForm();
          var form = document.getElementById("inputForm");
          var txt = form ? form.textContent : "";
          if (txt.indexOf("(int x)") < 0 || txt.indexOf("(num x, str unit)") < 0 || txt.indexOf("(str x)") < 0 || txt.indexOf("(str label, int count)") < 0) fails.push("Run form does not list the demo.pick signatures");
          var box = document.getElementById("overloadBox");
          if (!box) fails.push("no #overloadBox in the Run form");
          else {
            if (box.querySelector(".ov-note") || box.querySelector(".ov-warn")) fails.push("overload box still renders a note or warning element");
            var btxt = box.textContent;
            if (btxt.indexOf("Run picks") >= 0 || btxt.indexOf("Heads up") >= 0) fails.push("overload box still contains the helper or warning text");
          }
          if (txt.indexOf("only needed for the overload") >= 0) fails.push("Run form still explains the Optional tag");
          var hasInlineOptional = false;
          form.querySelectorAll(".field label .opt-tag").forEach(function (t) { if (t.textContent === "Optional") hasInlineOptional = true; });
          if (!hasInlineOptional) fails.push("no union-only field shows Optional inline with the port name and type");
          form.querySelectorAll(".hint").forEach(function (h) { if (h.textContent === "Optional") fails.push("Optional still appears as a hint below a field"); });
          var selIdx = function () {
            var b = document.getElementById("overloadBox");
            if (!b) return -99;
            var found = -1, dims = 0;
            b.querySelectorAll(".ov-sig").forEach(function (el, i) {
              if (el.classList.contains("ov-selected")) found = i;
              if (el.classList.contains("ov-dim")) dims++;
            });
            return found === -1 ? (dims === 0 ? -1 : -98) : found;
          };
          var setField = function (nm, v) {
            var el = form.querySelector("input[data-port-name='" + nm + "'], textarea[data-port-name='" + nm + "']");
            if (!el) { fails.push("no form field for " + nm); return; }
            el.value = v;
            var ev = document.createEvent("Event");
            ev.initEvent("input", true, false);
            el.dispatchEvent(ev);
          };
          if (selIdx() !== 0) fails.push("initial highlight (sample x=5): got " + selIdx() + ", want 0 (int x)");
          setField("x", "5.5"); setField("unit", "kg");
          if (selIdx() !== 1) fails.push("live highlight after x=5.5 + unit=kg: got " + selIdx() + ", want 1");
          /* Keyboard toggle: every single-line field carries
             one; x (int) defaults to the numeric keyboard and
             label (str) to the alpha keyboard; tapping x's
             toggle flips the mode, keeps the typed value, and
             returns focus to the field — and text typed with
             the alpha keyboard still drives overload selection
             (x=hello highlights (str x)), while toggling back
             to numeric keeps the typed text. */
          var xEl = form.querySelector("input[data-port-name='x']");
          var labelEl = form.querySelector("input[data-port-name='label']");
          if (!xEl || !labelEl) fails.push("missing x or label field for the keyboard-toggle checks");
          else {
            if (form.querySelectorAll(".kb-toggle").length !== form.querySelectorAll("input").length) fails.push("not every single-line field has a keyboard toggle");
            if (xEl.dataset.kbMode !== "num") fails.push("x field default keyboard: got mode " + xEl.dataset.kbMode + ", want num (int)");
            if (xEl.getAttribute("inputmode") !== "numeric") fails.push("x field default inputmode: got " + xEl.getAttribute("inputmode") + ", want numeric");
            if (labelEl.dataset.kbMode !== "alpha") fails.push("label field default keyboard: got mode " + labelEl.dataset.kbMode + ", want alpha (str)");
            var xBtn = xEl.parentElement ? xEl.parentElement.querySelector(".kb-toggle") : null;
            if (!xBtn) fails.push("x field has no keyboard toggle button");
            else {
              if (xBtn.textContent !== "ABC") fails.push("x toggle label in numeric mode: got " + JSON.stringify(xBtn.textContent) + ", want ABC");
              setField("x", "5");
              xBtn.click();
              if (xEl.dataset.kbMode !== "alpha") fails.push("after toggle, x mode: got " + xEl.dataset.kbMode + ", want alpha");
              if (xEl.value !== "5") fails.push("toggle lost the typed value: x = " + JSON.stringify(xEl.value) + ", want \"5\"");
              /* Focus can only land in a rendered form: the
                 suite auto-runs at load with the Workbench
                 hidden, where focus() is a no-op, so the
                 focus-return check applies only when the form
                 is actually on screen. */
              if (xEl.offsetParent !== null && document.activeElement !== xEl) fails.push("toggle did not return focus to the x field");
              if (xBtn.textContent !== "123") fails.push("x toggle label in alpha mode: got " + JSON.stringify(xBtn.textContent) + ", want 123");
              /* unit is still filled from the num-overload step
                 above, and a filled field counts against
                 overloads that do not take it — clear it so
                 x=hello alone selects (str x), as a real run
                 with only x filled would. */
              setField("unit", "");
              setField("x", "hello");
              if (selIdx() !== 2) fails.push("highlight after typing hello with the alpha keyboard: got " + selIdx() + ", want 2 (str x)");
              xBtn.click();
              if (xEl.dataset.kbMode !== "num") fails.push("after toggling back, x mode: got " + xEl.dataset.kbMode + ", want num");
              if (xEl.value !== "hello") fails.push("toggling back lost the typed text: x = " + JSON.stringify(xEl.value) + ", want \"hello\"");
            }
          }
          setField("x", ""); setField("unit", ""); setField("label", "apples"); setField("count", "3");
          if (selIdx() !== 3) fails.push("live highlight after label+count: got " + selIdx() + ", want 3");
          setField("label", ""); setField("count", "");
          if (selIdx() !== -1) fails.push("live highlight after clearing every field: got " + selIdx() + ", want -1 (none)");
        } catch (e) { fails.push("building the demo.pick form threw: " + (e && e.message || e)); }
        try { currentFile = savedFile; currentId = savedId; buildForm(); } catch (e) { /* the next open rebuilds the form anyway */ }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "demo.pick: 4 signatures, no note/warning in the box · sys.str.format: 3 signatures · demo.count_words: no display · highlight picks int / num / str / pair from filled values, none for blank, no-fit, or ambiguous · the built form highlights live as fields change and clears with them · union-only fields show “Optional” inline with name and type, with no Optional hint below · every field has a keyboard toggle: int defaults numeric, str defaults alpha, a toggle flips the mode keeping the typed value and focus, alpha-typed text still selects (str x), and toggling back keeps the text" };
      }
    },
    {
      name: "cards.Card proof transpiles to all four targets, and the generated JavaScript for names_only matches the interpreter",
      expected: "cls, method, and names_only each transpile to C#, Python, Java, JavaScript; executed JS returns the same 5 names",
      run: function (reg) {
        var fails = [];
        ["cards.names_only", "cards.Card.label", "cards.Card"].forEach(function (id) {
          ["cs", "py", "java", "js"].forEach(function (lang) {
            try {
              var r = transpileFile(reg[id], lang, reg);
              if (!r.code || !r.code.trim().length || !Object.keys(r.map).length) fails.push(id + " to " + lang + " came back empty");
            } catch (e) { fails.push(id + " to " + lang + ": " + e.message); }
          });
        });
        /* §5c: names_only's csv.parse now resolves to the
           sys.str.parse library mapp (§5b), so the sys
           primitive-method files are assembled first, as in the
           executed-tests bundle. Assertions unchanged. */
        var parts = [];
        Object.keys(reg).forEach(function (id) {
          var e2 = reg[id];
          if (e2 && e2.kind === "mapp" && isSysPrim(e2)) parts.push(transpileFile(e2, "js", reg).code);
        });
        parts.push(transpileFile(reg["cards.Card.label"], "js", reg).code, transpileFile(reg["cards.names_only"], "js", reg).code);
        var driver = "(function () {\n" + parts.join("\n") + "\ntry { window.__cardJs = " + defName(reg["cards.names_only"], "js") + "(" + JSON.stringify(SAMPLE_CSV) + "); } catch (e) { window.__cardJsError = String(e && e.message || e); }\n})();";
        var sc = document.createElement("script");
        sc.textContent = driver;
        document.body.appendChild(sc);
        var out = window.__cardJs, gerr = window.__cardJsError;
        if (sc.remove) sc.remove();
        delete window.__cardJs;
        delete window.__cardJsError;
        var want = ["Ember Drake", "Moss Sprite", "Broken Relic", "", "Glass Knight"];
        var jsOk = !!out && eq(out.names, want) && out.count === 5;
        if (!jsOk) fails.push("executed JS: " + (gerr || JSON.stringify(out)));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "12 transpilations non-empty · executed JS names match, count = 5", note: "C#, Python, and Java outputs are checked for non-empty code and a line map here; they are executed outside the browser during verification." };
      }
    },
    {
      name: "sys.str.split: plain form splits the manual-split cases plus é, a wrong-type receiver errors naming the type, and no sys identifier is emitted in any target",
      expected: "13/13 cases through sys.str.split(txt, sep) (case 12: empty separator returns [txt] — the library guard, not the built-in's per-character split); a number receiver errors at the call line naming str; 4 transpilations non-empty with no standalone sys token, no class Sys / Sys. / sys_str_split / sysStrSplit (header comment excluded)",
      run: function (reg) {
        var entry = reg["sys.str.split"];
        if (!entry) return { pass: false, actual: "sys.str.split is not in the registry" };
        var probe = parseFile(
          "ns demo\n" +
          "mapp sys_split_probe\n" +
          "  in str txt, str sep\n" +
          "  out lst str parts\n" +
          "  parts = sys.str.split(txt, sep)\n" +
          "  ret\n");
        /* Step 10 (§5d): the probe returns r directly — the plain
           form now returns the single out value, exactly as the
           shorthand does (see evalCall's primitive-receiver path),
           so there is no .parts bundle to read. The 13 cases and
           their expected values are unchanged. */
        var cases = [
          ["the quick brown fox jumps over", " ", ["the", "quick", "brown", "fox", "jumps", "over"]],
          ["", " ", [""]],
          [" a b ", " ", ["", "a", "b", ""]],
          ["a  b   c", " ", ["a", "", "b", "", "", "c"]],
          ["a::b::c", "::", ["a", "b", "c"]],
          ["a,b,c", "::", ["a,b,c"]],
          ["one", " ", ["one"]],
          ["a,,b,", ",", ["a", "", "b", ""]],
          ["a:b::c", "::", ["a:b", "c"]],
          ["a::", "::", ["a", ""]],
          ["aaa", "aa", ["", "a"]],
          ["abc", "", ["abc"]],
          ["café au lait", " ", ["café", "au", "lait"]]
        ];
        var okCount = 0, fails = [];
        cases.forEach(function (c, i) {
          try {
            var b = invoke(probe, named({ txt: c[0], sep: c[1] }), gtCtx(reg), 1);
            if (eq(b.parts, c[2])) okCount++;
            else fails.push("case " + (i + 1) + " got " + JSON.stringify(b.parts));
          } catch (e) { fails.push("case " + (i + 1) + " threw: " + e.message); }
        });
        var wrongType = "";
        try { invoke(probe, named({ txt: 5, sep: " " }), gtCtx(reg), 1); wrongType = "no error"; }
        catch (e) { wrongType = (e.csLine && e.message.indexOf("str") >= 0) ? "line " + e.csLine + ", naming str" : e.message; }
        var scanFails = [];
        ["cs", "py", "java", "js"].forEach(function (lang) {
          try {
            var code = transpileFile(entry, lang, reg).code;
            var body = code.split("\n").filter(function (l) { return l.indexOf("Transpiled from CShort:") < 0; }).join("\n");
            if (!body.trim().length) { scanFails.push(lang + " came back empty"); return; }
            if (/\bsys\b/.test(body)) scanFails.push(lang + " has a standalone sys token");
            if (/class Sys\b/.test(body) || /Sys\./.test(body)) scanFails.push(lang + " emits a Sys class or Sys. name");
            if (body.indexOf("sys_str_split") >= 0 || body.indexOf("sysStrSplit") >= 0) scanFails.push(lang + " emits a sys-prefixed function name");
          } catch (e) { scanFails.push(lang + ": " + e.message); }
        });
        var pass = okCount === cases.length && wrongType.indexOf("line ") === 0 && scanFails.length === 0;
        return {
          pass: pass,
          actual: okCount + " / " + cases.length + " cases" + (fails.length ? " (" + fails.join("; ") + ")" : "") + " · wrong-type receiver: " + wrongType + " · Decision 2 scan: " + (scanFails.length ? scanFails.join("; ") : "clean in C#, Python, Java, JavaScript"),
          note: "C#, Python, and Java outputs are scanned for the emitter rule here and executed outside the browser during verification, like the other transpiler tests."
        };
      }
    },
    {
      name: "an error in a mapp reports the CShort source line",
      expected: "the error carries CShort line 5 (the count = missing_name line)",
      run: function (reg) {
        var entry = parseFile(BROKEN_MAPP);
        try {
          invoke(entry, named({ txt: "x" }), gtCtx(reg), 1);
        } catch (e) {
          return { pass: e.csLine === 5, actual: "line " + e.csLine + " — " + e.message };
        }
        return { pass: false, actual: "no error was thrown" };
      }
    },
    {
      name: "sys.str.trim: plain form trims the §6.1 cases, a wrong-type receiver errors naming str, and no sys identifier is emitted in any target",
      expected: "5/5 cases through sys.str.trim(txt) — \"  hello  \" → \"hello\", tab/newline/CR trimmed, \"\" and \"   \" → \"\", and \"\\fhello\\f\" stays untrimmed (the library trims space/tab/CR/LF only); a number receiver errors at the call line naming str; 4 transpilations non-empty with the Decision 2 scan clean",
      run: function (reg) {
        var src = "ns demo\nmapp probe\n  in str txt\n  out str r\n  r = sys.str.trim(txt)\n  ret\n";
        var wrongSrc = "ns demo\nmapp probe\n  in int txt\n  out str r\n  r = sys.str.trim(txt)\n  ret\n";
        var cases = [["  hello  ", "hello"], ["\t\n hi \r\n", "hi"], ["", ""], ["   ", ""], ["\fhello\f", "\fhello\f"]].map(function (p) { return { src: src, args: { txt: p[0] }, want: p[1] }; });
        var res = sysCases(reg, "sys.str.trim", cases, { src: wrongSrc, args: { txt: 5 }, typeWord: "str" });
        return { pass: res.fails.length === 0, actual: sysActual(res, cases.length), note: "C#, Python, and Java outputs are scanned for the emitter rule here and executed outside the browser during verification, like the sys.str.split test." };
      }
    },
    {
      name: "sys.str.upper: plain form uppercases the §6.1 cases (ASCII a–z only), a wrong-type receiver errors naming str, and no sys identifier is emitted in any target",
      expected: "3/3 cases through sys.str.upper(txt) — \"Hello, World! 123\" → \"HELLO, WORLD! 123\", \"café\" → \"CAFé\" (ASCII-only deviation), \"\" → \"\"; a number receiver errors at the call line naming str; 4 transpilations non-empty with the Decision 2 scan clean",
      run: function (reg) {
        var src = "ns demo\nmapp probe\n  in str txt\n  out str r\n  r = sys.str.upper(txt)\n  ret\n";
        var wrongSrc = "ns demo\nmapp probe\n  in int txt\n  out str r\n  r = sys.str.upper(txt)\n  ret\n";
        var cases = [["Hello, World! 123", "HELLO, WORLD! 123"], ["café", "CAFé"], ["", ""]].map(function (p) { return { src: src, args: { txt: p[0] }, want: p[1] }; });
        var res = sysCases(reg, "sys.str.upper", cases, { src: wrongSrc, args: { txt: 5 }, typeWord: "str" });
        return { pass: res.fails.length === 0, actual: sysActual(res, cases.length), note: "C#, Python, and Java outputs are scanned for the emitter rule here and executed outside the browser during verification, like the sys.str.split test." };
      }
    },
    {
      name: "sys.str.lower: plain form lowercases the §6.1 cases (ASCII A–Z only), a wrong-type receiver errors naming str, and no sys identifier is emitted in any target",
      expected: "2/2 cases through sys.str.lower(txt) — \"Hello, World! 123\" → \"hello, world! 123\", \"CAFÉ\" → \"cafÉ\" (ASCII-only deviation); a number receiver errors at the call line naming str; 4 transpilations non-empty with the Decision 2 scan clean",
      run: function (reg) {
        var src = "ns demo\nmapp probe\n  in str txt\n  out str r\n  r = sys.str.lower(txt)\n  ret\n";
        var wrongSrc = "ns demo\nmapp probe\n  in int txt\n  out str r\n  r = sys.str.lower(txt)\n  ret\n";
        var cases = [["Hello, World! 123", "hello, world! 123"], ["CAFÉ", "cafÉ"]].map(function (p) { return { src: src, args: { txt: p[0] }, want: p[1] }; });
        var res = sysCases(reg, "sys.str.lower", cases, { src: wrongSrc, args: { txt: 5 }, typeWord: "str" });
        return { pass: res.fails.length === 0, actual: sysActual(res, cases.length), note: "C#, Python, and Java outputs are scanned for the emitter rule here and executed outside the browser during verification, like the sys.str.split test." };
      }
    },
    {
      name: "sys.str.contains: plain form finds substrings per §6.1, a wrong-type receiver errors naming str, and no sys identifier is emitted in any target",
      expected: "4/4 cases through sys.str.contains(txt, x) — (\"the quick brown fox\", \"quick\") → true, (\"abc\", \"z\") → false, (\"abc\", \"\") → true, (\"aaa\", \"aa\") → true; a number receiver errors at the call line naming str; 4 transpilations non-empty with the Decision 2 scan clean",
      run: function (reg) {
        var src = "ns demo\nmapp probe\n  in str txt, str x\n  out bln r\n  r = sys.str.contains(txt, x)\n  ret\n";
        var wrongSrc = "ns demo\nmapp probe\n  in int txt, str x\n  out bln r\n  r = sys.str.contains(txt, x)\n  ret\n";
        var cases = [["the quick brown fox", "quick", true], ["abc", "z", false], ["abc", "", true], ["aaa", "aa", true]].map(function (p) { return { src: src, args: { txt: p[0], x: p[1] }, want: p[2] }; });
        var res = sysCases(reg, "sys.str.contains", cases, { src: wrongSrc, args: { txt: 5, x: "a" }, typeWord: "str" });
        return { pass: res.fails.length === 0, actual: sysActual(res, cases.length), note: "C#, Python, and Java outputs are scanned for the emitter rule here and executed outside the browser during verification, like the sys.str.split test." };
      }
    },
    {
      name: "sys.lst.contains: plain form finds list items per §6.1, a wrong-type receiver errors naming lst, and no sys identifier is emitted in any target",
      expected: "4/4 cases through sys.lst.contains(items, x) — ([a, b, c], \"b\") → true, ([1, 2, 3], 2) → true, ([a], \"z\") → false, ([], \"a\") → false; a string receiver errors at the call line naming lst; 4 transpilations non-empty with the Decision 2 scan clean",
      run: function (reg) {
        var src = "ns demo\nmapp probe\n  in lst any items, any x\n  out bln r\n  r = sys.lst.contains(items, x)\n  ret\n";
        var wrongSrc = "ns demo\nmapp probe\n  in str items, str x\n  out bln r\n  r = sys.lst.contains(items, x)\n  ret\n";
        var cases = [
          { src: src, args: { items: ["a", "b", "c"], x: "b" }, want: true },
          { src: src, args: { items: [1, 2, 3], x: 2 }, want: true },
          { src: src, args: { items: ["a"], x: "z" }, want: false },
          { src: src, args: { items: [], x: "a" }, want: false }
        ];
        var res = sysCases(reg, "sys.lst.contains", cases, { src: wrongSrc, args: { items: "abc", x: "a" }, typeWord: "lst" });
        return { pass: res.fails.length === 0, actual: sysActual(res, cases.length), note: "C#, Python, and Java outputs are scanned for the emitter rule here and executed outside the browser during verification, like the sys.str.split test." };
      }
    },
    {
      name: "sys.str.replace: plain form replaces every occurrence per §6.1 (empty old is a guard), a wrong-type receiver errors naming str, and no sys identifier is emitted in any target",
      expected: "3/3 cases through sys.str.replace(txt, old, repl) — (\"a  b   c\", \"  \", \" \") → \"a b  c\", (\"aaa\", \"aa\", \"b\") → \"ba\", (\"abc\", \"\", \"-\") → \"abc\" (the library guard, not the built-in's \"a-b-c\"); a number receiver errors at the call line naming str; 4 transpilations non-empty with the Decision 2 scan clean",
      run: function (reg) {
        var src = "ns demo\nmapp probe\n  in str txt, str o, str n\n  out str r\n  r = sys.str.replace(txt, o, n)\n  ret\n";
        var wrongSrc = "ns demo\nmapp probe\n  in int txt, str o, str n\n  out str r\n  r = sys.str.replace(txt, o, n)\n  ret\n";
        var cases = [["a  b   c", "  ", " ", "a b  c"], ["aaa", "aa", "b", "ba"], ["abc", "", "-", "abc"]].map(function (p) { return { src: src, args: { txt: p[0], o: p[1], n: p[2] }, want: p[3] }; });
        var res = sysCases(reg, "sys.str.replace", cases, { src: wrongSrc, args: { txt: 5, o: "a", n: "b" }, typeWord: "str" });
        return { pass: res.fails.length === 0, actual: sysActual(res, cases.length), note: "C#, Python, and Java outputs are scanned for the emitter rule here and executed outside the browser during verification, like the sys.str.split test." };
      }
    },
    {
      name: "sys.str.substring: both overloads, shorthand and plain, codepoint positions, bounds errors and len clamp, a wrong-type receiver errors naming str, and no sys identifier is emitted in any target (Dec 14, 2026)",
      expected: "substring(1) on \"hello\" \u2192 \"ello\", substring(1, 3) \u2192 \"ell\", \"\" substring(0) \u2192 \"\", \"abc\" substring(3) (start at end) \u2192 \"\", \"abc\" substring(1, 99) clamps \u2192 \"bc\", \"a\uD83D\uDE00b\" substring(1, 1) \u2192 the whole emoji and substring(2) \u2192 \"b\" (codepoint positions, never split), shorthand txt.substring(1, 3) agrees; start -1, start past the end, and len -1 are run errors naming the start/len and the length; a number receiver errors at the call line naming str; 4 transpilations non-empty with the Decision 2 scan clean",
      run: function (reg) {
        var s1 = "ns demo\nmapp probe\n  in str txt, int start\n  out str r\n  r = sys.str.substring(txt, start)\n  ret\n";
        var s2 = "ns demo\nmapp probe\n  in str txt, int start, int len\n  out str r\n  r = sys.str.substring(txt, start, len)\n  ret\n";
        var short = "ns demo\nmapp probe\n  in str txt\n  out str r\n  r = txt.substring(1, 3)\n  ret\n";
        var wrongSrc = "ns demo\nmapp probe\n  in int txt, int start\n  out str r\n  r = sys.str.substring(txt, start)\n  ret\n";
        var cases = [
          { src: s1, args: { txt: "hello", start: 1 }, want: "ello" },
          { src: s2, args: { txt: "hello", start: 1, len: 3 }, want: "ell" },
          { src: s1, args: { txt: "", start: 0 }, want: "" },
          { src: s1, args: { txt: "abc", start: 3 }, want: "" },
          { src: s2, args: { txt: "abc", start: 1, len: 99 }, want: "bc" },
          { src: s2, args: { txt: "a\uD83D\uDE00b", start: 1, len: 1 }, want: "\uD83D\uDE00" },
          { src: s1, args: { txt: "a\uD83D\uDE00b", start: 2 }, want: "b" },
          { src: short, args: { txt: "hello" }, want: "ell" }
        ];
        var res = sysCases(reg, "sys.str.substring", cases, { src: wrongSrc, args: { txt: 5, start: 0 }, typeWord: "str" });
        var fails = res.fails.slice();
        [["start -1", s1, { txt: "abc", start: -1 }, "substring start -1", "length 3"],
         ["start past end", s1, { txt: "abc", start: 4 }, "substring start 4", "length 3"],
         ["len -1", s2, { txt: "abc", start: 1, len: -1 }, "substring len -1", "length 3"]].forEach(function (c) {
          var e = probeError(reg, c[1], c[2]);
          if (!e) fails.push(c[0] + ": no error");
          else if (e.message.indexOf(c[3]) < 0 || e.message.indexOf(c[4]) < 0) fails.push(c[0] + ": " + e.message);
        });
        return { pass: fails.length === 0, actual: res.okCount + " / " + cases.length + " cases" + (fails.length ? " (" + fails.join("; ") + ")" : " \u00b7 bounds errors name start/len and length \u00b7 " + res.wrongMsg + " \u00b7 Decision 2 scan clean in C#, Python, Java, JavaScript"), note: "C#, Python, and Java outputs are scanned for the emitter rule here and executed outside the browser during verification, like the other sys.* tests; the executed panel runs both overloads in JavaScript." };
      }
    },
    {
      name: "sys.lst.join: plain form joins per §6.1 (default separator included), a wrong-type receiver errors naming lst, and no sys identifier is emitted in any target",
      expected: "4/4 cases through sys.lst.join(items, sep) — ([a, b, c], \", \") → \"a, b, c\", ([], \", \") → \"\", ([x], \"-\") → \"x\", and ([a, b]) with no separator → \"a, b\" (the default); a string receiver errors at the call line naming lst; 4 transpilations non-empty with the Decision 2 scan clean",
      run: function (reg) {
        var src = "ns demo\nmapp probe\n  in lst str items, str sep\n  out str r\n  r = sys.lst.join(items, sep)\n  ret\n";
        var defSrc = "ns demo\nmapp probe\n  in lst str items\n  out str r\n  r = sys.lst.join(items)\n  ret\n";
        var wrongSrc = "ns demo\nmapp probe\n  in str items, str sep\n  out str r\n  r = sys.lst.join(items, sep)\n  ret\n";
        var cases = [
          { src: src, args: { items: ["a", "b", "c"], sep: ", " }, want: "a, b, c" },
          { src: src, args: { items: [], sep: ", " }, want: "" },
          { src: src, args: { items: ["x"], sep: "-" }, want: "x" },
          { src: defSrc, args: { items: ["a", "b"] }, want: "a, b" }
        ];
        var res = sysCases(reg, "sys.lst.join", cases, { src: wrongSrc, args: { items: "abc", sep: "," }, typeWord: "lst" });
        return { pass: res.fails.length === 0, actual: sysActual(res, cases.length), note: "C#, Python, and Java outputs are scanned for the emitter rule here and executed outside the browser during verification, like the sys.str.split test." };
      }
    },
    {
      name: "sys.str.format: plain form fills placeholders per §6.1 across the 1/2/3-value overloads, a wrong-type receiver errors naming str, and no sys identifier is emitted in any target",
      expected: "4/4 cases through sys.str.format(fmt, v…) — (\"Hello, {0}\", \"Tom\") → \"Hello, Tom\", (\"Count {0}\", 5) → \"Count 5\" (a number value coerces), (\"{0} {1} {2}\", a, b, c) → \"a b c\", (\"{0} + {1} = {2}\", a, b) → \"a + b = {2}\" (a missing value leaves its placeholder); a number receiver errors at the call line naming str; 4 transpilations non-empty with the Decision 2 scan clean",
      run: function (reg) {
        var s1 = "ns demo\nmapp probe\n  in str fmt, any v0\n  out str r\n  r = sys.str.format(fmt, v0)\n  ret\n";
        var s2 = "ns demo\nmapp probe\n  in str fmt, any v0, any v1\n  out str r\n  r = sys.str.format(fmt, v0, v1)\n  ret\n";
        var s3 = "ns demo\nmapp probe\n  in str fmt, any v0, any v1, any v2\n  out str r\n  r = sys.str.format(fmt, v0, v1, v2)\n  ret\n";
        var wrongSrc = "ns demo\nmapp probe\n  in int fmt, any v0\n  out str r\n  r = sys.str.format(fmt, v0)\n  ret\n";
        var cases = [
          { src: s1, args: { fmt: "Hello, {0}", v0: "Tom" }, want: "Hello, Tom" },
          { src: s1, args: { fmt: "Count {0}", v0: 5 }, want: "Count 5" },
          { src: s3, args: { fmt: "{0} {1} {2}", v0: "a", v1: "b", v2: "c" }, want: "a b c" },
          { src: s2, args: { fmt: "{0} + {1} = {2}", v0: "a", v1: "b" }, want: "a + b = {2}" }
        ];
        var res = sysCases(reg, "sys.str.format", cases, { src: wrongSrc, args: { fmt: 5, v0: "a" }, typeWord: "str" });
        return { pass: res.fails.length === 0, actual: sysActual(res, cases.length), note: "C#, Python, and Java outputs are scanned for the emitter rule here and executed outside the browser during verification, like the sys.str.split test." };
      }
    },
    {
      name: "sys.str.parse: plain form parses CSV per §6.1 (quoted fields, numeric coercion, empty and header-only text, blank line becomes a row, short row's missing fields absent), a wrong-type receiver errors naming str, and no sys identifier is emitted in any target",
      expected: "\"name,cost\\nEmber,3\\nMoss,1\" → 2 rows with cost as the numbers 3 and 1; a quoted \"a,b\" stays one field and a doubled quote inside a quoted field becomes one quote; empty text → [] and header-only → []; a field with surrounding spaces is not trimmed (documented deviation); a blank line → a row with an empty first field and its other fields absent; a row shorter than the header → a row with the missing fields absent and its present fields still coerced (cost the number 3); a number receiver errors at the call line naming str; 4 transpilations non-empty with the Decision 2 scan clean",
      run: function (reg) {
        var src = "ns demo\nmapp probe\n  in str csv\n  out lst row r\n  r = sys.str.parse(csv)\n  ret\n";
        var fails = [];
        function rowsOf(csv) { return runProbe(reg, src, { csv: csv }).bundle.r; }
        function pair(rows) { return rows.map(function (r) { return [r.name, r.cost]; }); }
        try {
          var basic = rowsOf("name,cost\nEmber,3\nMoss,1");
          if (!eq(pair(basic), [["Ember", 3], ["Moss", 1]])) fails.push("basic got " + JSON.stringify(pair(basic)));
          if (!(typeof basic[0].cost === "number" && basic[0].cost % 1 === 0)) fails.push("basic cost is not an integer number: " + JSON.stringify(basic[0].cost));
          var quoted = rowsOf("name,note\nEmber,\"a,b\"\nMoss,\"say \"\"hi\"\"\"");
          var qp = quoted.map(function (r) { return [r.name, r.note]; });
          if (!eq(qp, [["Ember", "a,b"], ["Moss", "say \"hi\""]])) fails.push("quoted got " + JSON.stringify(qp));
          if (!eq(rowsOf(""), [])) fails.push("empty text did not give []");
          if (!eq(rowsOf("name,cost"), [])) fails.push("header-only did not give []");
          var spaced = rowsOf("name,cost\n Ember , 3 ");
          if (!eq(pair(spaced), [[" Ember ", " 3 "]])) fails.push("untrimmed-fields case got " + JSON.stringify(pair(spaced)));
        } catch (e) { fails.push("threw: " + e.message); }
        /* §6.1 / §4.2: a blank line becomes a row whose first
           field is empty and whose remaining fields are absent,
           and a short row returns a row with its missing fields
           absent — neither raises from the field loop. */
        try {
          var blank = rowsOf("name,cost\nEmber,3\n\nMoss,1");
          if (blank.length !== 3) fails.push("blank line: expected 3 rows, got " + blank.length);
          else {
            if (!eq(pair([blank[0], blank[2]]), [["Ember", 3], ["Moss", 1]])) fails.push("blank line: surrounding rows got " + JSON.stringify(pair([blank[0], blank[2]])));
            if (blank[1].name !== "") fails.push("blank line: first field should be an empty string, got " + JSON.stringify(blank[1].name));
            if ("cost" in blank[1]) fails.push("blank line: cost should be absent, got " + JSON.stringify(blank[1].cost));
          }
          var short = rowsOf("name,cost,extra\nEmber,3");
          if (short.length !== 1) fails.push("short row: expected 1 row, got " + short.length);
          else {
            if (short[0].name !== "Ember") fails.push("short row: name got " + JSON.stringify(short[0].name));
            if (!(typeof short[0].cost === "number" && short[0].cost === 3)) fails.push("short row: cost should be the number 3, got " + JSON.stringify(short[0].cost));
            if ("extra" in short[0]) fails.push("short row: extra should be absent, got " + JSON.stringify(short[0].extra));
          }
        } catch (e) { fails.push("blank/short threw: " + e.message); }
        var wrongSrc = "ns demo\nmapp probe\n  in int csv\n  out lst row r\n  r = sys.str.parse(csv)\n  ret\n";
        var we = probeError(reg, wrongSrc, { csv: 5 });
        if (!we || we.message.indexOf("sys.str.parse needs a ") !== 0 || !we.csLine) fails.push("wrong-type receiver: " + (we ? we.message : "no error"));
        var scanFail = sysScan(reg, "sys.str.parse");
        if (scanFail) fails.push("Decision 2 scan: " + scanFail);
        return {
          pass: fails.length === 0,
          actual: fails.length ? fails.join("; ") : "basic / quoted / escape / empty / header-only / untrimmed cases pass · blank line → row with an empty first field and cost absent · short row → missing field absent, present cost still the number 3 · wrong-type receiver errors at line " + (we && we.csLine) + " naming str · Decision 2 scan clean in C#, Python, Java, JavaScript",
          note: "Blank-line and short-row behaviour follows §6.1 / §4.2: the field loop stops at the end of a short vals list, so fields the line did not supply are simply never assigned to the row."
        };
      }
    },
    {
      name: "sys.random: seeded Park–Miller is deterministic and threads, range stays in [min, max), zero/negative/huge seeds are not stuck, unseeded takes the host time, and no sys identifier or seeded time call is emitted",
      expected: "seed 42 threads through the exact sequence (0.2568094233315482, 551494037), (0.9669704167018507, 2076553157), (0.042058948912685246, 90320905); the same seed repeats exactly and a different seed differs; range seed 42 min 1 max 7 gives 2 with the same next seed, values stay in [1, 7) over 200 threaded calls, and max <= min gives min while the seed advances; seeds 0, -1, and 9999999999 give in-range values with a changed seed and thread onward; sys.random() with no seed gives an in-range value and a usable seed, and threading from that seed is deterministic; the Run card lists (), (int seed), (int seed, int min, int max) and highlights the seeded overload for the sample seed 42 and the range overload when min/max are filled; transpiled seeded/range definitions and a seeded caller contain no native time call, the unseeded definition contains each target's native time spelling (Date.now / time.time / System.currentTimeMillis / DateTimeOffset.UtcNow), and the Decision 2 scan is clean in all four targets",
      run: function (reg) {
        var fails = [];
        function inv(args) { return invoke(reg["sys.random"], named(args), gtCtx(reg), 1); }
        try {
          if (!reg["sys.random"]) fails.push("sys.random is not in the registry");
          var want = [[0.2568094233315482, 551494037], [0.9669704167018507, 2076553157], [0.042058948912685246, 90320905]];
          var s = 42, seq = [];
          for (var i = 0; i < 3; i++) { var r = inv({ seed: s }); seq.push([r.value, r.seed]); s = r.seed; }
          if (!eq(seq, want)) fails.push("seed 42 sequence got " + JSON.stringify(seq));
          if (!eq(inv({ seed: 42 }), inv({ seed: 42 }))) fails.push("same seed did not repeat exactly");
          if (eq(inv({ seed: 42 }), inv({ seed: 43 }))) fails.push("different seeds gave the same result");
          var range = inv({ seed: 42, min: 1, max: 7 });
          if (range.value !== 2 || range.seed !== 551494037) fails.push("range seed 42 got " + JSON.stringify(range));
          var rs = 7, inRange = true;
          for (var j = 0; j < 200; j++) { var rr = inv({ seed: rs, min: 1, max: 7 }); if (!(rr.value >= 1 && rr.value < 7 && Math.floor(rr.value) === rr.value)) inRange = false; rs = rr.seed; }
          if (!inRange) fails.push("range value escaped [1, 7) while threading");
          var flat = inv({ seed: 42, min: 5, max: 5 });
          if (flat.value !== 5 || flat.seed === 42) fails.push("max <= min got " + JSON.stringify(flat));
          [0, -1, 9999999999].forEach(function (seed) {
            var a = inv({ seed: seed }), b = inv({ seed: a.seed });
            if (!(a.value >= 0 && a.value < 1)) fails.push("seed " + seed + " value out of range: " + a.value);
            if (a.seed === seed || b.seed === a.seed || b.value === a.value) fails.push("seed " + seed + " looks stuck: " + JSON.stringify([a, b]));
          });
          var un = inv({});
          if (!(un.value >= 0 && un.value < 1 && typeof un.seed === "number")) fails.push("unseeded got " + JSON.stringify(un));
          if (!eq(inv({ seed: un.seed }), inv({ seed: un.seed }))) fails.push("threading from the unseeded seed is not deterministic");
          /* Threading through a caller mapp, the documented shape. */
          var threaded = runProbe(reg, "ns demo\nmapp probe\n  in int s\n  out dbl v, int next, int die\n  r = sys.random(seed: s)\n  v = r.value\n  next = r.seed\n  d = sys.random(seed: s, min: 1, max: 7)\n  die = d.value\n  ret\n", { s: 42 }).bundle;
          if (threaded.v !== want[0][0] || threaded.next !== want[0][1] || threaded.die !== 2) fails.push("caller threading got " + JSON.stringify(threaded));
          var warned = runProbe(reg, "ns demo\nmapp probe\n  in int s\n  out int die\n  d = sys.random(seed: s, min: 1, max: 7)\n  die = d.value\n  ret\n", { s: 42 });
          if (warned.warnings.length) fails.push("range call warned: " + JSON.stringify(warned.warnings));
        } catch (e) { fails.push("threw: " + e.message); }
        try {
          var info = overloadDisplayInfo(reg["sys.random"]);
          if (!info || !eq(info.signatures, ["()", "(int seed)", "(int seed, int min, int max)"]))
            fails.push("signatures got " + JSON.stringify(info && info.signatures));
          if (overloadHighlightIndex(reg["sys.random"], { seed: "42" }) !== 1) fails.push("sample seed does not highlight the seeded overload");
          if (overloadHighlightIndex(reg["sys.random"], { seed: "42", min: "1", max: "7" }) !== 2) fails.push("min/max do not highlight the range overload");
        } catch (e) { fails.push("Run card display threw: " + e.message); }
        var scanFail = sysScan(reg, "sys.random");
        if (scanFail) fails.push("Decision 2 scan: " + scanFail);
        try {
          var timeSpelling = { js: "Date.now()", py: "time.time()", java: "System.currentTimeMillis()", cs: "DateTimeOffset.UtcNow" };
          ["js", "py", "java", "cs"].forEach(function (lang) {
            var code = transpileFile(reg["sys.random"], lang, reg).code;
            if (code.indexOf(timeSpelling[lang]) < 0) fails.push(lang + " unseeded definition has no native time call");
            if (code.split(timeSpelling[lang]).length !== 2) fails.push(lang + " time call appears more than once (seeded definitions must not read the clock)");
            var caller = parseFile("ns demo\nmapp probe\n  in int s\n  out dbl v, int next\n  r = sys.random(seed: s)\n  v = r.value\n  next = r.seed\n  ret\n");
            var callerCode = transpileFile(caller, lang, reg).code;
            if (callerCode.indexOf(timeSpelling[lang]) >= 0) fails.push(lang + " seeded caller emits a time call");
          });
        } catch (e) { fails.push("transpile scan threw: " + e.message); }
        return {
          pass: fails.length === 0,
          actual: fails.length ? fails.join("; ") : "seed 42 exact sequence · same seed repeats, different seed differs · range in [1, 7) over 200 threaded calls, max <= min gives min · 0 / -1 / 9999999999 not stuck · unseeded in range with a deterministic thread onward · Run card signatures + highlight · native time only in the unseeded definition · Decision 2 scan clean in C#, Python, Java, JavaScript",
          note: "C#, Python, and Java outputs are scanned here and executed outside the browser during verification, like the other sys.* tests; the executed panel runs the seeded sequence in JavaScript."
        };
      }
    },
    {
      name: "shorthand switch: every shorthand resolves to its library file, proven by the §3.4 discriminators",
      expected: "txt.split(\"\") on \"abc\" → [\"abc\"], txt.replace(\"\", \"-\") on \"abc\" → \"abc\", and txt.trim() on \"\\fhello\\f\" → \"\\fhello\\f\" unchanged (the library answers, not the old built-in's); shorthand and plain form agree for split / upper / join / contains / format; csv.parse (member read) returns the sys.str.parse rows; txt.len() is an error naming the .len member read",
      run: function (reg) {
        var fails = [];
        function one(src, args, key, want, label) {
          try {
            var b = runProbe(reg, src, args).bundle;
            if (!eq(b[key], want)) fails.push(label + " got " + JSON.stringify(b[key]) + ", want " + JSON.stringify(want));
          } catch (e) { fails.push(label + " threw: " + e.message); }
        }
        one("ns demo\nmapp probe\n  in str txt\n  out lst str a\n  a = txt.split(\"\")\n  ret\n", { txt: "abc" }, "a", ["abc"], "split(\"\") discriminator");
        one("ns demo\nmapp probe\n  in str txt\n  out str a\n  a = txt.replace(\"\", \"-\")\n  ret\n", { txt: "abc" }, "a", "abc", "replace(\"\") discriminator");
        one("ns demo\nmapp probe\n  in str txt\n  out str a\n  a = txt.trim()\n  ret\n", { txt: "\fhello\f" }, "a", "\fhello\f", "trim() form-feed discriminator");
        one("ns demo\nmapp probe\n  in str txt\n  out lst str a, lst str b\n  a = txt.split(\" \")\n  b = sys.str.split(txt, \" \")\n  ret\n", { txt: "a b c" }, "a", ["a", "b", "c"], "split shorthand value");
        try {
          var both = runProbe(reg, "ns demo\nmapp probe\n  in str txt\n  out lst str a, lst str b\n  a = txt.split(\" \")\n  b = sys.str.split(txt, \" \")\n  ret\n", { txt: "a b c" }).bundle;
          if (!eq(both.a, both.b)) fails.push("split shorthand " + JSON.stringify(both.a) + " ≠ plain " + JSON.stringify(both.b));
        } catch (e) { fails.push("split shorthand/plain threw: " + e.message); }
        one("ns demo\nmapp probe\n  in str txt\n  out str a\n  a = txt.upper()\n  ret\n", { txt: "café" }, "a", "CAFé", "upper shorthand");
        one("ns demo\nmapp probe\n  in lst str items\n  out str a\n  a = items.join(\"-\")\n  ret\n", { items: ["a", "b"] }, "a", "a-b", "join shorthand");
        one("ns demo\nmapp probe\n  in str txt\n  out bln a\n  a = txt.contains(\"quick\")\n  ret\n", { txt: "the quick brown fox" }, "a", true, "contains shorthand");
        one("ns demo\nmapp probe\n  in str fmt, any v\n  out str a\n  a = fmt.format(v)\n  ret\n", { fmt: "Hi {0}", v: "Tom" }, "a", "Hi Tom", "format shorthand");
        try {
          var rows = runProbe(reg, "ns demo\nmapp probe\n  in str csv\n  out lst row a\n  a = csv.parse\n  ret\n", { csv: "name,cost\nEmber,3" }).bundle.a;
          var prs = rows.map(function (r) { return [r.name, r.cost]; });
          if (!eq(prs, [["Ember", 3]])) fails.push("csv.parse member read got " + JSON.stringify(prs));
        } catch (e) { fails.push("csv.parse member read threw: " + e.message); }
        var lenErr = probeError(reg, "ns demo\nmapp probe\n  in str txt\n  out int a\n  a = txt.len()\n  ret\n", { txt: "abc" });
        if (!lenErr || lenErr.message.indexOf("txt.len()") < 0 || lenErr.message.indexOf(".len is syntax") < 0) fails.push("txt.len(): " + (lenErr ? lenErr.message : "no error"));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "discriminators give the library answers ([\"abc\"], \"abc\", \"\\fhello\\f\") · shorthand = plain form for split, and upper / join / contains / format shorthands resolve to their sys.* files · csv.parse returns [[Ember, 3]] · txt.len() errors naming the .len read" };
      }
    },
    {
      name: "host removal: the checker warns naming the sys.* replacement, and the removed built-ins error naming the replacement at run and transpile time",
      expected: "the dependency checker reports txt.split(...) as a warning naming sys.str.split and items.add(...) as a warning naming the append syntax, while a plain-form sys.str.split(...) file checks clean; at run time items.add(x), string.format(...), and txt.len() each error naming the replacement, and txt.split(...) with sys.str.split removed from the registry errors naming sys.str.split in both the interpreter and the transpiler",
      run: function (reg) {
        var fails = [];
        function warnOf(src) {
          var st = committedStatus({ id: "demo.host_probe", kind: "mapp", source: src });
          return st.missingDeps || [];
        }
        var wSplit = warnOf("ns demo\nmapp host_probe\n  in str txt\n  out lst str r\n  r = txt.split(\" \")\n  ret\n");
        if (!(wSplit.length === 1 && wSplit[0].indexOf("Warning:") === 0 && wSplit[0].indexOf("sys.str.split") >= 0)) fails.push("checker split warning: " + JSON.stringify(wSplit));
        var wAdd = warnOf("ns demo\nmapp host_probe\n  in lst str items\n  out lst str r\n  r = items.add(\"x\")\n  ret\n");
        if (!(wAdd.length === 1 && wAdd[0].indexOf("Warning:") === 0 && wAdd[0].indexOf("items[] += x") >= 0)) fails.push("checker add warning: " + JSON.stringify(wAdd));
        var wClean = warnOf("ns demo\nmapp host_probe\n  in str txt\n  out lst str r\n  r = sys.str.split(txt, \" \")\n  ret\n");
        if (wClean.length) fails.push("checker plain-form warnings: " + JSON.stringify(wClean));
        var addErr = probeError(reg, "ns demo\nmapp probe\n  in lst str items, str x\n  out lst str a\n  items app x\n  a = items.add(x)\n  ret\n", { items: ["a"], x: "b" });
        if (!addErr || addErr.message.indexOf("items.add(...)") < 0 || addErr.message.indexOf("items[] += x") < 0) fails.push("items.add run error: " + (addErr ? addErr.message : "no error"));
        var fmtErr = probeError(reg, "ns demo\nmapp probe\n  in str dummy\n  out str a\n  a = string.format(\"Hi {0}\", \"Tom\")\n  ret\n", { dummy: "x" });
        if (!fmtErr || fmtErr.message.indexOf("string.format(...) is gone") < 0 || fmtErr.message.indexOf("sys.str.format") < 0) fails.push("string.format run error: " + (fmtErr ? fmtErr.message : "no error"));
        var lenErr = probeError(reg, "ns demo\nmapp probe\n  in str txt\n  out int a\n  a = txt.len()\n  ret\n", { txt: "abc" });
        if (!lenErr || lenErr.message.indexOf("use txt.len") < 0) fails.push("txt.len() run error: " + (lenErr ? lenErr.message : "no error"));
        var regNoSplit = {};
        Object.keys(reg).forEach(function (k) { if (k !== "sys.str.split") regNoSplit[k] = reg[k]; });
        var splitSrc = "ns demo\nmapp probe\n  in str txt\n  out lst str a\n  a = txt.split(\" \")\n  ret\n";
        var noLibErr = probeError(reg, splitSrc, { txt: "a b" }, regNoSplit);
        if (!noLibErr || noLibErr.message.indexOf("sys.str.split") < 0) fails.push("split with no library file, interpreter: " + (noLibErr ? noLibErr.message : "no error"));
        var noLibTErr = null;
        try { transpileFile(parseFile(splitSrc), "js", regNoSplit); } catch (e) { noLibTErr = e; }
        if (!noLibTErr || noLibTErr.message.indexOf("sys.str.split") < 0) fails.push("split with no library file, transpiler: " + (noLibTErr ? noLibTErr.message : "no error"));
        var addTErr = null;
        try { transpileFile(parseFile("ns demo\nmapp probe\n  in lst str items, str x\n  out lst str a\n  a = items.add(x)\n  ret\n"), "js", reg); } catch (e) { addTErr = e; }
        if (!addTErr || addTErr.message.indexOf("items[] += x") < 0) fails.push("items.add transpile error: " + (addTErr ? addTErr.message : "no error"));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "checker warnings name sys.str.split and the append syntax, plain form checks clean · run errors name the replacement for add / string.format / len() · split with no sys.str.split in the registry errors naming sys.str.split in interpreter and transpiler · items.add transpiles to the same error" };
      }
    },
    {
      name: "row literal: named, positional 0-based, inferred, nested, and empty rows, with dynamic assignment, wth, and value equality",
      expected: "new d name as \"Ember\" cost as 3 b reads back .name \"Ember\" / .cost 3; new d \"Ember\" 3 b reads .0 \"Ember\" / .1 3 (also via r at 1); inferred new d name cost b takes the variables; a nested row reads .stats.hp 10; new d b is empty (a missing field reads nul); mixing named and unnamed is an error naming the row; r[k] as 3 sets the field named by the string variable; r wth cost as 5 copies without touching the original; eq compares field by field; the desktop new { … } spelling and the new row d … b alias build the same row; a positional read out of range errors naming the position and the field count; the row probe transpiles to all four targets",
      run: function (reg) {
        var fails = [];
        function bnd(src, args) { return runProbe(reg, src, args || { dummy: "x" }).bundle; }
        var H = "ns demo\nmapp probe\n  in str dummy\n";
        try {
          var namedB = bnd(H + "  out str n, int c\n  r = new d name as \"Ember\" cost as 3 b\n  n = r.name\n  c = r.cost\n  ret\n");
          if (!(namedB.n === "Ember" && namedB.c === 3)) fails.push("named got " + JSON.stringify(namedB));
          var posB = bnd(H + "  out str a, int c, int d\n  r = new d \"Ember\" 3 b\n  a = r.0\n  c = r.1\n  d = r at 1\n  ret\n");
          if (!(posB.a === "Ember" && posB.c === 3 && posB.d === 3)) fails.push("positional got " + JSON.stringify(posB));
          var infB = bnd(H + "  out str n, int c\n  name = \"Ember\"\n  cost = 3\n  r = new d name cost b\n  n = r.name\n  c = r.cost\n  ret\n");
          if (!(infB.n === "Ember" && infB.c === 3)) fails.push("inferred got " + JSON.stringify(infB));
          var nestB = bnd(H + "  out int hp, int mp\n  r = new d name as \"Ember\" stats as new d hp as 10 mp as 5 b b\n  hp = r.stats.hp\n  mp = r.stats.mp\n  ret\n");
          if (!(nestB.hp === 10 && nestB.mp === 5)) fails.push("nested got " + JSON.stringify(nestB));
          var emptyB = bnd(H + "  out any m\n  r = new d b\n  m = r.missing\n  ret\n");
          if (emptyB.m !== null && emptyB.m !== undefined) fails.push("empty row missing field got " + JSON.stringify(emptyB.m));
          var dynB = bnd(H + "  out int c\n  r = new d b\n  k = \"cost\"\n  r[k] as 3\n  c = r.cost\n  ret\n");
          if (dynB.c !== 3) fails.push("dynamic assignment got " + JSON.stringify(dynB));
          var wthB = bnd(H + "  out int a, int b\n  r = new d name as \"Ember\" cost as 3 b\n  r2 = r wth cost as 5\n  a = r.cost\n  b = r2.cost\n  ret\n");
          if (!(wthB.a === 3 && wthB.b === 5)) fails.push("wth got " + JSON.stringify(wthB));
          var eqB = bnd(H + "  out bln a, bln c\n  r = new d name as \"Ember\" cost as 3 b\n  s = new d name as \"Ember\" cost as 3 b\n  t = new d name as \"Ember\" cost as 4 b\n  a = r eq s\n  c = r eq t\n  ret\n");
          if (!(eqB.a === true && eqB.c === false)) fails.push("eq got " + JSON.stringify(eqB));
          var deskB = bnd(H + "  out str n, int c\n  r = new { name as \"Ember\" cost as 3 }\n  n = r.name\n  c = r.cost\n  ret\n");
          if (!(deskB.n === "Ember" && deskB.c === 3)) fails.push("desktop new { } got " + JSON.stringify(deskB));
          var aliasB = bnd(H + "  out str n, int c\n  r = new row d name as \"Ember\" cost as 3 b\n  n = r.name\n  c = r.cost\n  ret\n");
          if (!(aliasB.n === "Ember" && aliasB.c === 3)) fails.push("new row d alias got " + JSON.stringify(aliasB));
        } catch (e) { fails.push("threw: " + e.message); }
        var mixErr = probeError(reg, H + "  out str n\n  r = new d name as \"Ember\" 3 b\n  n = r.name\n  ret\n", { dummy: "x" });
        if (!mixErr || mixErr.message.indexOf("mix named and unnamed") < 0) fails.push("mixing: " + (mixErr ? mixErr.message : "no error"));
        var oorErr = probeError(reg, H + "  out str a\n  r = new d \"Ember\" 3 b\n  a = r.5\n  ret\n", { dummy: "x" });
        if (!oorErr || oorErr.message.indexOf("Row position 5 is out of range") < 0 || oorErr.message.indexOf("2 fields") < 0) fails.push("out of range:" + (oorErr ? oorErr.message : "no error"));
        var rowEntry = null;
        try { rowEntry = parseFile(H + "  out str n\n  r = new d name as \"Ember\" cost as 3 b\n  n = r.name\n  ret\n"); } catch (e) { fails.push("row probe parse: " + e.message); }
        if (rowEntry) ["cs", "py", "java", "js"].forEach(function (lang) {
          try { var code = transpileFile(rowEntry, lang, reg).code; if (!code || !code.trim().length) fails.push("row literal to " + lang + " came back empty"); }
          catch (e) { fails.push("row literal to " + lang + ": " + e.message); }
        });
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "named / positional (.0, .1, r at 1) / inferred / nested / empty all read back as expected · mixing errors naming the row · r[k] as 3 sets cost · wth copies (3 stays 3, copy is 5) · eq true for same fields, false for a different cost · desktop and alias spellings build the same row · position 5 errors naming the position and the 2 fields · 4 transpilations non-empty", note: "C#, Python, and Java outputs are checked for non-empty code here; they are executed outside the browser during verification." };
      }
    },
    {
      name: "append syntax: desktop items[] += x and alpha items app x append the same way, and the bare += trap is an error",
      expected: "[a, b] then items[] += \"c\" → [a, b, c], and the alpha spelling items app \"c\" → [a, b, c] (one statement, two spellings); bare items += \"c\" on a list is an error naming the append syntax, never a silent string; items app on a non-list errors naming the list requirement; number += and string += still compound as before",
      run: function (reg) {
        var fails = [];
        function bnd(src, args) { return runProbe(reg, src, args).bundle; }
        try {
          var desk = bnd("ns demo\nmapp probe\n  in lst str items\n  out lst str r\n  items[] += \"c\"\n  r = items\n  ret\n", { items: ["a", "b"] });
          if (!eq(desk.r, ["a", "b", "c"])) fails.push("desktop got " + JSON.stringify(desk.r));
          var alpha = bnd("ns demo\nmapp probe\n  in lst str items\n  out lst str r\n  items app \"c\"\n  r = items\n  ret\n", { items: ["a", "b"] });
          if (!eq(alpha.r, ["a", "b", "c"])) fails.push("alpha got " + JSON.stringify(alpha.r));
          var comp = bnd("ns demo\nmapp probe\n  in str dummy\n  out int a, str b\n  n = 5\n  n += 3\n  a = n\n  s = \"a\"\n  s += \"b\"\n  b = s\n  ret\n", { dummy: "x" });
          if (!(comp.a === 8 && comp.b === "ab")) fails.push("number/string += got " + JSON.stringify(comp));
        } catch (e) { fails.push("threw: " + e.message); }
        var trapErr = probeError(reg, "ns demo\nmapp probe\n  in lst str items\n  out lst str r\n  items += \"c\"\n  r = items\n  ret\n", { items: ["a", "b"] });
        if (!trapErr || trapErr.message.indexOf("does not append to it") < 0 || trapErr.message.indexOf("items app") < 0) fails.push("+= trap: " + (trapErr ? trapErr.message : "no error"));
        var nonListErr = probeError(reg, "ns demo\nmapp probe\n  in str txt\n  out str r\n  txt app \"c\"\n  r = txt\n  ret\n", { txt: "ab" });
        if (!nonListErr || nonListErr.message.indexOf("to be a list") < 0) fails.push("app on a string: " + (nonListErr ? nonListErr.message : "no error"));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "desktop [a, b, c] · alpha [a, b, c] · bare list += errors naming 'items app …' / 'items[] += …' · app on a string errors naming the list requirement · n += 3 → 8 and s += \"b\" → \"ab\" still work" };
      }
    },
    {
      name: "Decision 5: pro and itl classes refuse an undeclared method in the plain form and in the transpiler, with their own wording (the class-errors test covers pri / pub in the interpreter)",
      expected: "a pro class refuses demo.Guard.knock(g) in the interpreter naming pro, and its shorthand transpilation errors naming pro; an itl class refuses demo.Vault.peek(v) in the interpreter naming itl, and its shorthand transpilation errors naming itl; a pri class's plain form transpilation errors naming pri; a declared pri method and a pub class's plain form both transpile to non-empty code",
      run: function (reg) {
        var fails = [];
        var reg5 = {};
        Object.keys(reg).forEach(function (k) { reg5[k] = reg[k]; });
        reg5["demo.Safe"] = parseFile("ns demo\npri cls Safe\n  in str name\n  use mapp open\n");
        reg5["demo.Safe.open"] = parseFile("ns demo Safe\nmapp open\n  out str r\n  r = \"opened\"\n  ret\n");
        reg5["demo.Safe.shout"] = parseFile("ns demo Safe\nmapp shout\n  out str r\n  r = \"shouted\"\n  ret\n");
        reg5["demo.Guard"] = parseFile("ns demo\npro cls Guard\n  in str name\n");
        reg5["demo.Guard.knock"] = parseFile("ns demo Guard\nmapp knock\n  out str r\n  r = \"knocked\"\n  ret\n");
        reg5["demo.Vault"] = parseFile("ns demo\nitl cls Vault\n  in str name\n");
        reg5["demo.Vault.peek"] = parseFile("ns demo Vault\nmapp peek\n  out str r\n  r = \"peeked\"\n  ret\n");
        reg5["demo.Open"] = parseFile("ns demo\ncls Open\n  in str name\n");
        reg5["demo.Open.extra"] = parseFile("ns demo Open\nmapp extra\n  out str r\n  r = \"extra\"\n  ret\n");
        function probe5(body) { return parseFile("ns demo\nmapp gate_probe\n  out str res\n" + body + "  ret\n"); }
        function iErr(entry) { try { invoke(entry, [], gtCtx(reg5), 1); return null; } catch (e) { return e; } }
        function tErr(entry) { try { transpileFile(entry, "js", reg5); return null; } catch (e) { return e; } }
        function tOk(entry) { try { var c = transpileFile(entry, "js", reg5).code; return !!(c && c.trim().length); } catch (e) { return false; } }
        var proPlain = iErr(probe5("  g = new demo.Guard(name: \"x\")\n  a = demo.Guard.knock(g)\n  res = a.r\n"));
        if (!proPlain || proPlain.message.indexOf("pro class demo.Guard") < 0) fails.push("pro plain interpreter: " + (proPlain ? proPlain.message : "no error"));
        var itlPlain = iErr(probe5("  v = new demo.Vault(name: \"x\")\n  a = demo.Vault.peek(v)\n  res = a.r\n"));
        if (!itlPlain || itlPlain.message.indexOf("itl class demo.Vault") < 0) fails.push("itl plain interpreter: " + (itlPlain ? itlPlain.message : "no error"));
        var proT = tErr(probe5("  g = new demo.Guard(name: \"x\")\n  a = g.knock()\n  res = a.r\n"));
        if (!proT || proT.message.indexOf("pro class demo.Guard") < 0) fails.push("pro transpile: " + (proT ? proT.message : "no error"));
        var itlT = tErr(probe5("  v = new demo.Vault(name: \"x\")\n  a = v.peek()\n  res = a.r\n"));
        if (!itlT || itlT.message.indexOf("itl class demo.Vault") < 0) fails.push("itl transpile: " + (itlT ? itlT.message : "no error"));
        var priPlainT = tErr(probe5("  s = new demo.Safe(name: \"x\")\n  a = demo.Safe.shout(s)\n  res = a.r\n"));
        if (!priPlainT || priPlainT.message.indexOf("pri class demo.Safe") < 0) fails.push("pri plain transpile: " + (priPlainT ? priPlainT.message : "no error"));
        if (!tOk(probe5("  s = new demo.Safe(name: \"x\")\n  a = s.open()\n  res = a.r\n"))) fails.push("pri declared transpile did not emit");
        if (!tOk(probe5("  o = new demo.Open(name: \"x\")\n  a = demo.Open.extra(o)\n  res = a.r\n"))) fails.push("pub plain transpile did not emit");
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "pro plain + itl plain refused in the interpreter naming pro / itl · pro + itl shorthand refused in the transpiler with the same wording · pri plain refused in the transpiler naming pri · declared pri method and pub plain form both emit code" };
      }
    },
    {
      name: "list ops (Decision 6): app / prp / pop / pul work at both ends, both append spellings agree, empty-list pop and pul error, and psh / shf do not parse",
      expected: "starting from [b, c]: app \"d\", prp \"a\", then [] += \"e\" leaves [a, b, c, d, e]; last = items pop → \"e\" and first = items pul → \"a\", leaving [b, c, d]; pop and pul on an empty list each error naming the empty list; pop on a non-list errors naming the list requirement; items psh \"b\" and r = items shf are parse errors (stray token) — neither word is a keyword; the combined probe transpiles to all four targets and its generated JavaScript, when executed, matches the interpreter",
      run: function (reg) {
        var fails = [];
        var combined = "ns demo\nmapp probe\n  in str dummy\n  out lst str res, str first, str last\n  items = [\"b\", \"c\"]\n  items app \"d\"\n  items prp \"a\"\n  items[] += \"e\"\n  last = items pop\n  first = items pul\n  res = items\n  first = first\n  last = last\n  ret\n";
        var interpB = null;
        try {
          interpB = runProbe(reg, combined, { dummy: "x" }).bundle;
          if (!eq(interpB.res, ["b", "c", "d"]) || interpB.first !== "a" || interpB.last !== "e") fails.push("combined got " + JSON.stringify(interpB));
        } catch (e) { fails.push("combined threw: " + e.message); }
        var popErr = probeError(reg, "ns demo\nmapp probe\n  in str dummy\n  out str r\n  items = []\n  r = items pop\n  ret\n", { dummy: "x" });
        if (!popErr || popErr.message.indexOf("the list is empty") < 0) fails.push("empty pop: " + (popErr ? popErr.message : "no error"));
        var pulErr = probeError(reg, "ns demo\nmapp probe\n  in str dummy\n  out str r\n  items = []\n  r = items pul\n  ret\n", { dummy: "x" });
        if (!pulErr || pulErr.message.indexOf("the list is empty") < 0) fails.push("empty pul: " + (pulErr ? pulErr.message : "no error"));
        var nonListErr = probeError(reg, "ns demo\nmapp probe\n  in str txt\n  out str r\n  r = txt pop\n  ret\n", { txt: "ab" });
        if (!nonListErr || nonListErr.message.indexOf("pop needs a list") < 0) fails.push("pop on a string: " + (nonListErr ? nonListErr.message : "no error"));
        var pshErr = null, shfErr = null;
        try { parseFile("ns demo\nmapp probe\n  in str dummy\n  out lst str r\n  items = [\"a\"]\n  items psh \"b\"\n  r = items\n  ret\n"); } catch (e) { pshErr = e; }
        if (!pshErr || pshErr.message.indexOf("stray token") < 0) fails.push("psh: " + (pshErr ? pshErr.message : "parsed without an error"));
        try { parseFile("ns demo\nmapp probe\n  in str dummy\n  out str r\n  items = [\"a\"]\n  r = items shf\n  ret\n"); } catch (e) { shfErr = e; }
        if (!shfErr || shfErr.message.indexOf("stray token") < 0) fails.push("shf: " + (shfErr ? shfErr.message : "parsed without an error"));
        var entry = null;
        try { entry = parseFile(combined); } catch (e) { fails.push("combined parse: " + e.message); }
        if (entry) {
          ["cs", "py", "java"].forEach(function (lang) {
            try { var code = transpileFile(entry, lang, reg).code; if (!code || !code.trim().length) fails.push("list ops to " + lang + " came back empty"); }
            catch (e) { fails.push("list ops to " + lang + ": " + e.message); }
          });
          try {
            var parts = [];
            Object.keys(reg).forEach(function (id) { var e2 = reg[id]; if (e2 && e2.kind === "mapp" && isSysPrim(e2)) parts.push(transpileFile(e2, "js", reg).code); });
            parts.push(transpileFile(entry, "js", reg).code);
            var driver = "(function () {\n" + parts.join("\n") + "\ntry { window.__listOpsJs = " + defName(entry, "js") + "(\"x\"); } catch (e) { window.__listOpsJsError = String(e && e.message || e); }\n})();";
            var sc = document.createElement("script");
            sc.textContent = driver;
            document.body.appendChild(sc);
            var jsOut = window.__listOpsJs, jsErr = window.__listOpsJsError;
            if (sc.remove) sc.remove();
            delete window.__listOpsJs;
            delete window.__listOpsJsError;
            if (!jsOut) fails.push("executed JS produced no result" + (jsErr ? " — " + jsErr : ""));
            else if (!eq(jsOut, interpB)) fails.push("executed JS " + JSON.stringify(jsOut) + " ≠ interpreter " + JSON.stringify(interpB));
          } catch (e) { fails.push("executed JS threw: " + e.message); }
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "app / prp / [] += / pop / pul leave [b, c, d] with first \"a\" and last \"e\" · empty pop and pul error naming the empty list · pop on a string errors · psh and shf are parse errors · 4 transpilations non-empty · executed JS matches the interpreter", note: "C#, Python, and Java outputs are checked for non-empty code here; JavaScript is executed in this test." };
      }
    },
    {
      name: "casting (Decision 7): the full cast table, chained as, the desktop (type) x spelling, failed-cast and overflow errors, and truncation warnings in the run output",
      expected: "\"\" as bln → fal and \"false\" as bln → tru (the empty rule); \"3\" as num → the integer 3, \"3.5\" as num → 3.5, \"-2\" as num → -2; \"3.7\" as int → 3 and \"-3.7\" as int → -3 (truncated toward zero, each with a Cast warning in the run output); 3 as str → \"3\", 3.7 as str → \"3.7\"; 0 as bln → fal, 2 as bln → tru; 3.7 as int → 3 with a warning; tru as str → \"true\", fal as str → \"false\", tru as num → 1, fal as num → 0; an empty list as bln → fal, a non-empty list → tru, a list as str → its display form, a row as str → its display form; myvar as mystring as int assigns the cast (42, and 4.9 → 4 with a warning); (int) x and the alpha q int p x both give 42 for \"42\"; \"abc\" as num errors naming the value and the target type; \"12345678901234567890\" as int errors (overflow is an error, not a clamp); the cast probe transpiles to all four targets and its generated JavaScript matches the interpreter, including the failed-cast error",
      run: function (reg) {
        var fails = [];
        function castVal(expr, outType) {
          var src = "ns demo\nmapp probe\n  in str dummy\n  out " + outType + " r\n  r = " + expr + "\n  ret\n";
          return runProbe(reg, src, { dummy: "x" });
        }
        var table = [
          ['"" as bln', "bln", false], ['"false" as bln', "bln", true], ['"hello" as bln', "bln", true],
          ['"3" as num', "num", 3], ['"3.5" as num', "num", 3.5], ['"-2" as num', "num", -2],
          ['"3.7" as int', "int", 3], ['"-3.7" as int', "int", -3],
          ["3 as str", "str", "3"], ["3.7 as str", "str", "3.7"],
          ["0 as bln", "bln", false], ["2 as bln", "bln", true],
          ["3.7 as int", "int", 3], ["-3.7 as int", "int", -3],
          ["tru as str", "str", "true"], ["fal as str", "str", "false"],
          ["tru as num", "num", 1], ["fal as num", "num", 0],
          ["5 as num", "num", 5], ["5 as str", "str", "5"]
        ];
        table.forEach(function (row) {
          try {
            var got = castVal(row[0], row[1]).bundle.r;
            if (!eq(got, row[2])) fails.push(row[0] + " got " + JSON.stringify(got) + ", want " + JSON.stringify(row[2]));
          } catch (e) { fails.push(row[0] + " threw: " + e.message); }
        });
        try {
          var intThree = castVal('"3" as num', "num").bundle.r;
          if (!(intThree === 3 && intThree % 1 === 0)) fails.push("\"3\" as num is not the integer 3: " + JSON.stringify(intThree));
          var lstEmpty = runProbe(reg, "ns demo\nmapp probe\n  in str dummy\n  out bln r\n  items = []\n  r = items as bln\n  ret\n", { dummy: "x" }).bundle.r;
          var lstFull = runProbe(reg, "ns demo\nmapp probe\n  in str dummy\n  out bln r\n  items = [\"a\"]\n  r = items as bln\n  ret\n", { dummy: "x" }).bundle.r;
          var lstStr = runProbe(reg, "ns demo\nmapp probe\n  in str dummy\n  out str r\n  items = [\"a\", \"b\"]\n  r = items as str\n  ret\n", { dummy: "x" }).bundle.r;
          var rowStr = runProbe(reg, "ns demo\nmapp probe\n  in str dummy\n  out str r\n  row = new d name as \"Ember\" cost as 3 b\n  r = row as str\n  ret\n", { dummy: "x" }).bundle.r;
          if (lstEmpty !== false || lstFull !== true) fails.push("lst as bln got empty " + lstEmpty + ", full " + lstFull);
          if (lstStr !== "[a, b]") fails.push("lst as str got " + JSON.stringify(lstStr));
          if (!(typeof rowStr === "string" && rowStr.indexOf("Ember") >= 0 && rowStr.indexOf("3") >= 0)) fails.push("row as str got " + JSON.stringify(rowStr));
          var chained = runProbe(reg, "ns demo\nmapp probe\n  in str mystring\n  out int myvar\n  myvar as mystring as int\n  ret\n", { mystring: "42" });
          if (chained.bundle.myvar !== 42) fails.push("chained as got " + JSON.stringify(chained.bundle));
          var chainedLossy = runProbe(reg, "ns demo\nmapp probe\n  in str mystring\n  out int myvar\n  myvar as mystring as int\n  ret\n", { mystring: "4.9" });
          if (chainedLossy.bundle.myvar !== 4) fails.push("chained as (4.9) got " + JSON.stringify(chainedLossy.bundle));
          if (!(chainedLossy.warnings.length === 1 && chainedLossy.warnings[0].indexOf("truncated toward zero") >= 0)) fails.push("chained as (4.9) warnings: " + JSON.stringify(chainedLossy.warnings));
          var desk = runProbe(reg, "ns demo\nmapp probe\n  in str x\n  out int r\n  r = (int) x\n  ret\n", { x: "42" }).bundle.r;
          var deskStmt = runProbe(reg, "ns demo\nmapp probe\n  in str mystring\n  out int myvar\n  myvar = (int) mystring\n  ret\n", { mystring: "42" }).bundle.myvar;
          var alphaParen = runProbe(reg, "ns demo\nmapp probe\n  in str x\n  out int r\n  r = q int p x\n  ret\n", { x: "42" }).bundle.r;
          if (desk !== 42 || deskStmt !== 42 || alphaParen !== 42) fails.push("desktop (int) x spellings got " + desk + " / " + deskStmt + " / " + alphaParen);
          var trunc = castVal('"3.7" as int', "int");
          if (!(trunc.warnings.length === 1 && trunc.warnings[0].indexOf("Cast warning:") === 0 && trunc.warnings[0].indexOf("\"3.7\" as int") >= 0 && trunc.warnings[0].indexOf("truncated toward zero") >= 0)) fails.push("truncation warning: " + JSON.stringify(trunc.warnings));
          var numTrunc = castVal("3.7 as int", "int");
          if (!(numTrunc.warnings.length === 1 && numTrunc.warnings[0].indexOf("3.7 as int") >= 0)) fails.push("num truncation warning: " + JSON.stringify(numTrunc.warnings));
        } catch (e) { fails.push("threw: " + e.message); }
        var failLit = probeError(reg, "ns demo\nmapp probe\n  in str dummy\n  out num r\n  r = \"abc\" as num\n  ret\n", { dummy: "x" });
        if (!failLit || failLit.message !== "\"abc\" cannot be read as num") fails.push("failed cast (literal): " + (failLit ? failLit.message : "no error"));
        var failVar = probeError(reg, "ns demo\nmapp probe\n  in str x\n  out num r\n  r = x as num\n  ret\n", { x: "abc" });
        if (!failVar || failVar.message !== "\"abc\" cannot be read as num") fails.push("failed cast (variable): " + (failVar ? failVar.message : "no error"));
        var over = probeError(reg, "ns demo\nmapp probe\n  in str dummy\n  out int r\n  r = \"12345678901234567890\" as int\n  ret\n", { dummy: "x" });
        if (!over || over.message !== "\"12345678901234567890\" cannot be read as int") fails.push("overflow: " + (over ? over.message : "no error"));
        var castEntry = null;
        try { castEntry = parseFile("ns demo\nmapp probe\n  in str x\n  out int r\n  r = x as int\n  ret\n"); } catch (e) { fails.push("cast probe parse: " + e.message); }
        if (castEntry) {
          ["cs", "py", "java"].forEach(function (lang) {
            try { var code = transpileFile(castEntry, lang, reg).code; if (!code || !code.trim().length) fails.push("cast probe to " + lang + " came back empty"); }
            catch (e) { fails.push("cast probe to " + lang + ": " + e.message); }
          });
          try {
            var parts = [];
            Object.keys(reg).forEach(function (id) { var e2 = reg[id]; if (e2 && e2.kind === "mapp" && isSysPrim(e2)) parts.push(transpileFile(e2, "js", reg).code); });
            parts.push(transpileFile(castEntry, "js", reg).code);
            var fn = defName(castEntry, "js");
            var driver = "(function () {\n" + parts.join("\n") + "\ntry { window.__castJs = " + fn + "(\"3.7\"); } catch (e) { window.__castJsError = String(e && e.message || e); }\ntry { " + fn + "(\"abc\"); window.__castJsFail = \"no error\"; } catch (e) { window.__castJsFail = String(e && e.message || e); }\n})();";
            var sc = document.createElement("script");
            sc.textContent = driver;
            document.body.appendChild(sc);
            var jsVal = window.__castJs, jsBuildErr = window.__castJsError, jsFail = window.__castJsFail;
            if (sc.remove) sc.remove();
            delete window.__castJs;
            delete window.__castJsError;
            delete window.__castJsFail;
            if (jsVal !== 3) fails.push("executed JS cast \"3.7\" as int got " + JSON.stringify(jsVal) + (jsBuildErr ? " — " + jsBuildErr : ""));
            if (jsFail !== "\"abc\" cannot be read as int") fails.push("executed JS failed cast: " + JSON.stringify(jsFail));
          } catch (e) { fails.push("executed JS threw: " + e.message); }
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "20/20 cast-table cases · lst / row casts as expected · chained as assigns 42 (and 4.9 → 4 with a truncation warning in the run output) · (int) x, myvar = (int) mystring, and q int p x all give 42 · failed casts error as \"abc\" cannot be read as num · overflow errors naming the value and int · truncation warnings name the cast and the fraction dropped · 4 transpilations non-empty · executed JS matches, including the failed-cast error", note: "C#, Python, and Java outputs are checked for non-empty code here; JavaScript is executed in this test. Overflow is an error, not a clamp — the Step 4 build decision for Decision 7's one open sub-point." };
      }
    },
    {
      name: "codepoint strings (Decision 7): indexing gives a full character and .len counts codepoints, in the interpreter and in all four transpiled targets",
      expected: "\"😀\".len is 1 and \"😀\"[0] is \"😀\"; \"a😀b\".len is 3 and \"a😀b\"[1] is \"😀\"; \"café\".len is 4 — as literals and through a variable; sys.str.split on an emoji separator splits on the whole character; the codepoint probe transpiles to all four targets and its generated JavaScript, when executed, matches the interpreter for both \"a😀b\" and \"😀\"",
      run: function (reg) {
        var fails = [];
        function bnd(src, args) { return runProbe(reg, src, args || { dummy: "x" }).bundle; }
        var H = "ns demo\nmapp probe\n  in str dummy\n";
        try {
          var lit = bnd(H + "  out int a, str b, int c, str d, int e\n  a = \"\ud83d\ude00\".len\n  b = \"\ud83d\ude00\"[0]\n  c = \"a\ud83d\ude00b\".len\n  d = \"a\ud83d\ude00b\"[1]\n  e = \"caf\u00e9\".len\n  ret\n");
          if (!(lit.a === 1 && lit.b === "😀" && lit.c === 3 && lit.d === "😀" && lit.e === 4)) fails.push("literals got " + JSON.stringify(lit));
          var viaVar = bnd("ns demo\nmapp probe\n  in str txt\n  out int n, str c\n  n = txt.len\n  c = txt[1]\n  ret\n", { txt: "a😀b" });
          if (!(viaVar.n === 3 && viaVar.c === "😀")) fails.push("via variable got " + JSON.stringify(viaVar));
          var splitE = bnd("ns demo\nmapp probe\n  in str txt, str sep\n  out lst str r\n  r = sys.str.split(txt, sep)\n  ret\n", { txt: "a😀b", sep: "😀" });
          if (!eq(splitE.r, ["a", "b"])) fails.push("split on emoji separator got " + JSON.stringify(splitE.r));
        } catch (e) { fails.push("threw: " + e.message); }
        var cpEntry = null, cpEntry0 = null;
        try {
          cpEntry = parseFile("ns demo\nmapp probe\n  in str txt\n  out int n, str c\n  n = txt.len\n  c = txt[1]\n  ret\n");
          cpEntry0 = parseFile("ns demo\nmapp probe0\n  in str txt\n  out int n, str c\n  n = txt.len\n  c = txt[0]\n  ret\n");
        } catch (e) { fails.push("codepoint probe parse: " + e.message); }
        if (cpEntry) {
          ["cs", "py", "java"].forEach(function (lang) {
            try { var code = transpileFile(cpEntry, lang, reg).code; if (!code || !code.trim().length) fails.push("codepoint probe to " + lang + " came back empty"); }
            catch (e) { fails.push("codepoint probe to " + lang + ": " + e.message); }
          });
          try {
            var parts = [];
            Object.keys(reg).forEach(function (id) { var e2 = reg[id]; if (e2 && e2.kind === "mapp" && isSysPrim(e2)) parts.push(transpileFile(e2, "js", reg).code); });
            parts.push(transpileFile(cpEntry, "js", reg).code, transpileFile(cpEntry0, "js", reg).code);
            var driver = "(function () {\n" + parts.join("\n") + "\ntry { window.__cpA = " + defName(cpEntry, "js") + "(\"a😀b\"); window.__cpB = " + defName(cpEntry0, "js") + "(\"😀\"); } catch (e) { window.__cpError = String(e && e.message || e); }\n})();";
            var sc = document.createElement("script");
            sc.textContent = driver;
            document.body.appendChild(sc);
            var jsA = window.__cpA, jsB = window.__cpB, jsErr = window.__cpError;
            if (sc.remove) sc.remove();
            delete window.__cpA;
            delete window.__cpB;
            delete window.__cpError;
            if (!jsA || !jsB) fails.push("executed JS produced no result" + (jsErr ? " — " + jsErr : ""));
            else {
              if (!eq(jsA, { n: 3, c: "😀" })) fails.push("executed JS on \"a😀b\" got " + JSON.stringify(jsA));
              if (!eq(jsB, { n: 1, c: "😀" })) fails.push("executed JS on \"😀\" got " + JSON.stringify(jsB));
            }
          } catch (e) { fails.push("executed JS threw: " + e.message); }
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "\"😀\".len 1, \"😀\"[0] \"😀\", \"a😀b\".len 3, \"a😀b\"[1] \"😀\", \"café\".len 4 — literals and via a variable · split on \"😀\" gives [a, b] · 4 transpilations non-empty · executed JS matches for \"a😀b\" and \"😀\"", note: "C#, Python, and Java outputs are checked for non-empty code here (their emitters use the codepoint APIs — Rune / codePointAt — per §5a.7); JavaScript is executed in this test." };
      }
    },
    {
      name: "Decision 8: names are case-sensitive — Test.HelloWorld and test.helloworld are two different mapps",
      expected: "each parses and registers under its exact id, one caller can call both, and a third casing (Test.helloworld) resolves to neither",
      run: function (reg) {
        var r2 = {};
        Object.keys(reg).forEach(function (k) { r2[k] = reg[k]; });
        r2["Test.HelloWorld"] = parseFile("ns Test\nmapp HelloWorld\n  in str txt\n  out str r\n  r = \"upper\"\n  ret\n");
        r2["test.helloworld"] = parseFile("ns test\nmapp helloworld\n  in str txt\n  out str r\n  r = \"lower\"\n  ret\n");
        var caller = parseFile("ns probe\nmapp callboth\n  in str txt\n  out str up, str low\n  up = Test.HelloWorld(txt)\n  low = test.helloworld(txt)\n  ret\n");
        var b = invoke(caller, named({ txt: "x" }), gtCtx(r2), 1);
        var wrong = null;
        try { gtInvoke(r2, "Test.helloworld", named({ txt: "x" })); } catch (e) { wrong = e; }
        var pass = !!b.up && b.up.r === "upper" && !!b.low && b.low.r === "lower" && !!wrong;
        return { pass: pass, actual: "Test.HelloWorld → " + JSON.stringify(b.up && b.up.r) + " · test.helloworld → " + JSON.stringify(b.low && b.low.r) + " · Test.helloworld → " + (wrong ? "not in the registry, as it must be" : "resolved — a differently-cased name must not resolve") };
      }
    },
    {
      name: "Decision 8: syntax is case-insensitive — Ns / MAPP / In / STR / As / Qu / D…B parse like their lowercase forms, and string literals keep their case",
      expected: "the mixed-case probe runs: R is the uppercased input, L is the literal MiXeD untouched, Count reads field A of the D…B row as 7",
      run: function (reg) {
        var src = "Ns Demo\nMAPP Shout\n  In Str Txt\n  Out Str R, Str L, Int Count\n  R As sys.str.upper(Txt)\n  L As Qu MiXeD QU\n  W As new D A As 7 B\n  Count As W.A\n  ret\n";
        var b = runProbe(reg, src, { Txt: "hey" }).bundle;
        var pass = b.R === "HEY" && b.L === "MiXeD" && b.Count === 7;
        return { pass: pass, actual: "R = " + JSON.stringify(b.R) + " · L = " + JSON.stringify(b.L) + " · Count = " + JSON.stringify(b.Count) };
      }
    },
    {
      name: "Decision 8: rename rewrites a header to a mixed-case name — mapp and class alike — under the one shared name rule",
      expected: "rewriteHeader turns test.helloworld into Test.HelloWorld and cards.card into cards.Card, both parse back under the new ids; the shared rule accepts mixed case and still refuses a leading digit, a space, a leading underscore, and an empty part",
      run: function (reg) {
        var mOut = rewriteHeader("ns test\nmapp helloworld\n  in str txt\n  out str r\n  r = txt\n  ret\n", "mapp", "Test.HelloWorld");
        var mFile = parseFile(mOut);
        var cOut = rewriteHeader("ns cards\ncls card\n  in str name\n", "cls", "cards.Card");
        var cFile = parseFile(cOut);
        var rule = csNamePartOk("Test") && csNamePartOk("HelloWorld") && csNamePartOk("deck_check") &&
          !csNamePartOk("1bad") && !csNamePartOk("has space") && !csNamePartOk("_lead") && !csNamePartOk("");
        var pass = mFile.id === "Test.HelloWorld" && cFile.id === "cards.Card" && rule;
        return { pass: pass, actual: "mapp rename → " + mFile.id + " · class rename → " + cFile.id + " · shared rule (create / rename / checker / sync all call csNamePartOk): " + (rule ? "accepts Test, HelloWorld, deck_check; refuses 1bad, 'has space', _lead, empty" : "MISBEHAVING") };
      }
    },
    {
      name: "Decision 8: transpilers emit mixed-case names exactly as typed in C#, Python, Java, and JavaScript — and the two casings stay distinct",
      expected: "Python and JavaScript define Test_HelloWorld, C# and Java put HelloWorld in class Test, test.helloworld generates test_helloworld with no collision, and the generated JavaScript for Test.HelloWorld executes to the interpreter's answer",
      run: function (reg) {
        var r2 = {};
        Object.keys(reg).forEach(function (k) { r2[k] = reg[k]; });
        r2["Test.HelloWorld"] = parseFile("ns Test\nmapp HelloWorld\n  in str txt\n  out str r\n  r = sys.str.upper(txt)\n  ret\n");
        r2["test.helloworld"] = parseFile("ns test\nmapp helloworld\n  in str txt\n  out str r\n  r = sys.str.lower(txt)\n  ret\n");
        var up = r2["Test.HelloWorld"], low = r2["test.helloworld"];
        var fails = [];
        var py = transpileFile(up, "py", r2).code;
        if (py.indexOf("def Test_HelloWorld(") < 0) fails.push("Python does not define Test_HelloWorld");
        if (py.indexOf("test_helloworld") >= 0) fails.push("Python folds the two casings together");
        var pyLow = transpileFile(low, "py", r2).code;
        if (pyLow.indexOf("def test_helloworld(") < 0) fails.push("Python does not define test_helloworld");
        var js = transpileFile(up, "js", r2).code;
        if (js.indexOf("function Test_HelloWorld(") < 0) fails.push("JavaScript does not define Test_HelloWorld");
        var cs = transpileFile(up, "cs", r2).code;
        if (cs.indexOf("class Test") < 0 || cs.indexOf("HelloWorld(") < 0) fails.push("C# does not emit class Test / HelloWorld as typed");
        var jv = transpileFile(up, "java", r2).code;
        if (jv.indexOf("class Test") < 0 || jv.indexOf("HelloWorld(") < 0) fails.push("Java does not emit class Test / HelloWorld as typed");
        var parts = [];
        Object.keys(r2).forEach(function (id) { var e2 = r2[id]; if (e2 && e2.kind === "mapp" && isSysPrim(e2)) parts.push(transpileFile(e2, "js", r2).code); });
        parts.push(js);
        var driver = "(function () {\n" + parts.join("\n") + "\ntry { window.__d8Js = Test_HelloWorld(\"hey\"); } catch (e) { window.__d8JsError = String(e && e.message || e); }\n})();";
        var sc = document.createElement("script");
        sc.textContent = driver;
        document.body.appendChild(sc);
        var out = window.__d8Js, gerr = window.__d8JsError;
        if (sc.remove) sc.remove();
        delete window.__d8Js; delete window.__d8JsError;
        if (gerr || out !== "HEY") fails.push("executed JS: " + (gerr || JSON.stringify(out)));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "Python def Test_HelloWorld · JavaScript function Test_HelloWorld · C# / Java class Test with HelloWorld · Python test_helloworld distinct · executed JS Test_HelloWorld(\"hey\") → \"HEY\"", note: "C#, Python, and Java outputs are checked for the as-typed names here; JavaScript is executed in this test." };
      }
    },
    {
      name: "Decision 8: autostyle restyles each name type and syntax separately, and the styled source still parses",
      expected: "with namespaces and mapps lower, variables camelCase, and syntax lower, the mixed-case source comes back fully restyled and parses as myns.mymapp; a class takes PascalCase on its own setting; all-off changes nothing",
      run: function (reg) {
        var src = "Ns MyNs\nMAPP MyMapp\n  In STR My_Var\n  Out STR Result\n  Result As My_Var\n  ret\n";
        var styled = applyAutostyleToSource(src, { ns: "lower", mapp: "lower", cls: "pascal", variable: "camel", syntax: "lower" });
        var want = "ns myns\nmapp mymapp\n  in str myVar\n  out str result\n  result as myVar\n  ret\n";
        var fails = [];
        if (styled !== want) fails.push("styled source: " + JSON.stringify(styled));
        var f = null;
        try { f = parseFile(styled); } catch (e) { fails.push("styled source does not parse: " + e.message); }
        if (f && f.id !== "myns.mymapp") fails.push("styled id: " + f.id);
        var clsStyled = applyAutostyleToSource("ns cards\ncls card\n  in str name\n", { ns: "off", mapp: "off", cls: "pascal", variable: "off", syntax: "off" });
        if (clsStyled.indexOf("cls Card") < 0) fails.push("class style: " + JSON.stringify(clsStyled));
        var untouched = applyAutostyleToSource(src, { ns: "off", mapp: "off", cls: "off", variable: "off", syntax: "off" });
        if (untouched !== src) fails.push("all-off changed the source");
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "styled to ns myns / mapp mymapp / myVar / result and parses as myns.mymapp · cls card → cls Card under PascalCase alone · all-off is a no-op" };
      }
    },
    {
      name: "Autostyle: mapp and pipp names style separately — a mapp takes the Mapps style, a pipp takes the Pipps style",
      expected: "with Mapps PascalCase and Pipps lower, a mapp header becomes MyMapp while a pipp header becomes my_pipp; each styled file still parses under its own id",
      run: function (reg) {
        var settings = { ns: "off", mapp: "pascal", pipp: "lower", cls: "off", variable: "off", syntax: "off" };
        var mappSrc = "ns demo\nmapp my_mapp\n  in str txt\n  out str r\n  r = txt\n  ret\n";
        var pippSrc = "ns demo\npipp MY_PIPP\n  in str txt\n  out int n\n  n = txt.len\n  ret\n";
        var mStyled = applyAutostyleToSource(mappSrc, settings);
        var pStyled = applyAutostyleToSource(pippSrc, settings);
        var fails = [];
        if (mStyled.indexOf("\nmapp MyMapp\n") < 0) fails.push("mapp header: " + JSON.stringify(mStyled));
        if (pStyled.indexOf("\npipp my_pipp\n") < 0) fails.push("pipp header: " + JSON.stringify(pStyled));
        var mf = null, pf = null;
        try { mf = parseFile(mStyled); } catch (e) { fails.push("styled mapp does not parse: " + e.message); }
        try { pf = parseFile(pStyled); } catch (e) { fails.push("styled pipp does not parse: " + e.message); }
        if (mf && mf.id !== "demo.MyMapp") fails.push("mapp id: " + mf.id);
        if (pf && pf.id !== "demo.my_pipp") fails.push("pipp id: " + pf.id);
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "mapp my_mapp → MyMapp (PascalCase) · pipp MY_PIPP → my_pipp (lower) · both still parse" };
      }
    },
    {
      name: "Autostyle syntax form: alpha → symbol converts brackets, separators, and operators, and the result still parses",
      expected: "with syntax form symbol, dt becomes . (txt.len, no spaces), gt becomes >, not becomes !, eq becomes ==, and becomes &&, while as, at, and the string \"a == b\" stay exactly as typed; the converted source parses as demo.form_probe",
      run: function (reg) {
        var src = "ns demo\nmapp form_probe\n  in str txt\n  out bln r\n  r as txt dt len gt 0 and not txt at 0 eq \"a == b\"\n  ret\n";
        var styled = applyAutostyleToSource(src, { ns: "off", mapp: "off", pipp: "off", cls: "off", variable: "off", syntax: "off", syntaxForm: "symbol" });
        var want = "ns demo\nmapp form_probe\n  in str txt\n  out bln r\n  r as txt.len > 0 && ! txt at 0 == \"a == b\"\n  ret\n";
        var fails = [];
        if (styled !== want) fails.push("styled source: " + JSON.stringify(styled));
        var f = null;
        try { f = parseFile(styled); } catch (e) { fails.push("converted source does not parse: " + e.message); }
        if (f && f.id !== "demo.form_probe") fails.push("converted id: " + (f && f.id));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "alpha → symbol: txt.len > 0 && ! txt at 0 == \"a == b\" · as, at, and the string untouched · parses as demo.form_probe" };
      }
    },
    {
      name: "Autostyle syntax form: symbol → alpha converts the same tokens back, and the result still parses",
      expected: "with syntax form alpha, = becomes as, . becomes dt, > becomes gt, ! becomes not, [0] becomes u 0 n (spaced, never merged), and == becomes eq, while the string \"a == b\" stays exactly as typed; the converted source parses as demo.form_probe",
      run: function (reg) {
        var src = "ns demo\nmapp form_probe\n  in str txt\n  out bln r\n  r = txt.len > 0 and !txt[0] eq \"a == b\"\n  ret\n";
        var styled = applyAutostyleToSource(src, { ns: "off", mapp: "off", pipp: "off", cls: "off", variable: "off", syntax: "off", syntaxForm: "alpha" });
        var want = "ns demo\nmapp form_probe\n  in str txt\n  out bln r\n  r as txt dt len gt 0 and not txt u 0 n eq \"a == b\"\n  ret\n";
        var fails = [];
        if (styled !== want) fails.push("styled source: " + JSON.stringify(styled));
        var f = null;
        try { f = parseFile(styled); } catch (e) { fails.push("converted source does not parse: " + e.message); }
        if (f && f.id !== "demo.form_probe") fails.push("converted id: " + (f && f.id));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "symbol → alpha: r as txt dt len gt 0 and not txt u 0 n eq \"a == b\" · string untouched · parses as demo.form_probe" };
      }
    },
    {
      name: "Autostyle syntax form: leave-as-is is the default and changes nothing",
      expected: "with syntax form asis (and every case style off) the source comes back byte-for-byte, and a settings object with no syntaxForm key at all behaves the same way",
      run: function (reg) {
        var src = "ns demo\nmapp form_probe\n  in str txt\n  out bln r\n  r = txt.len > 0 && txt[0] == \"a == b\"\n  ret\n";
        var fails = [];
        var asis = applyAutostyleToSource(src, { ns: "off", mapp: "off", pipp: "off", cls: "off", variable: "off", syntax: "off", syntaxForm: "asis" });
        if (asis !== src) fails.push("asis changed the source: " + JSON.stringify(asis));
        var legacy = applyAutostyleToSource(src, { ns: "off", mapp: "off", cls: "off", variable: "off", syntax: "off" });
        if (legacy !== src) fails.push("settings without syntaxForm changed the source: " + JSON.stringify(legacy));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "asis and legacy settings both return the source unchanged" };
      }
    },
    {
      name: "Tokenizer: &&, ||, and ?? parse as and / or / nco — complex conditionals and null-coalescing, alpha and symbol spellings equivalent, in the interpreter and all four transpilers",
      expected: "a probe using (x1 && x2) || (!x1 && x3) and word ?? \"dflt\" gives the same r and t as the alpha-spelled probe on 6 input sets (including word nul → \"dflt\"); both spellings transpile to C#, Python, Java, JavaScript with the target's own operators (JS/C# && || ??, Python and/or + walrus is not None, Java && || + ternary, no Cs.nco); the transpiled JavaScript executed here matches the interpreter",
      run: function (reg) {
        var fails = [];
        var alphaSrc = "ns demo\nmapp logic_probe\n  in bln x1, bln x2, bln x3\n  in str word\n  out bln r\n  out str t\n  r as q x1 and x2 p or q not x1 and x3 p\n  t as word nco \"dflt\"\n  ret\n";
        var symSrc = "ns demo\nmapp logic_probe\n  in bln x1, bln x2, bln x3\n  in str word\n  out bln r\n  out str t\n  r as (x1 && x2) || (!x1 && x3)\n  t as word ?? \"dflt\"\n  ret\n";
        var aF = null, sF = null;
        try { aF = parseFile(alphaSrc); } catch (e) { fails.push("alpha probe does not parse: " + e.message); }
        try { sF = parseFile(symSrc); } catch (e) { fails.push("symbol probe does not parse: " + e.message); }
        if (aF && sF) {
          var cases = [
            [true, true, false, "hi", true, "hi"],
            [false, false, true, "hi", true, "hi"],
            [false, false, false, "hi", false, "hi"],
            [true, false, true, "hi", false, "hi"],
            [true, true, false, null, true, "dflt"],
            [false, false, true, null, true, "dflt"]
          ];
          cases.forEach(function (c, i) {
            var ar, sr;
            try { ar = invoke(aF, named({ x1: c[0], x2: c[1], x3: c[2], word: c[3] }), gtCtx(reg), 1); } catch (e) { fails.push("alpha case " + (i + 1) + " threw: " + e.message); return; }
            try { sr = invoke(sF, named({ x1: c[0], x2: c[1], x3: c[2], word: c[3] }), gtCtx(reg), 1); } catch (e) { fails.push("symbol case " + (i + 1) + " threw: " + e.message); return; }
            if (ar.r !== c[4] || ar.t !== c[5]) fails.push("alpha case " + (i + 1) + ": r=" + ar.r + " t=" + JSON.stringify(ar.t) + ", want r=" + c[4] + " t=" + JSON.stringify(c[5]));
            if (sr.r !== c[4] || sr.t !== c[5]) fails.push("symbol case " + (i + 1) + ": r=" + sr.r + " t=" + JSON.stringify(sr.t) + ", want r=" + c[4] + " t=" + JSON.stringify(c[5]));
          });
          ["cs", "py", "java", "js"].forEach(function (lang) {
            var code;
            try { code = transpileFile(sF, lang, reg).code; } catch (e) { fails.push("symbol probe to " + lang + " threw: " + e.message); return; }
            if (!code || !code.trim().length) { fails.push("symbol probe to " + lang + " came back empty"); return; }
            if (lang === "py") {
              if (code.indexOf(" and ") < 0 || code.indexOf(" or ") < 0) fails.push("python output lacks and / or");
              /* Decision 14: the walrus binds the left side once. */
              if (code.indexOf("(_cs_nco if (_cs_nco := word) is not None else \"dflt\")") < 0) fails.push("python output lacks the walrus nco conditional");
            } else if (lang === "java") {
              if (code.indexOf("&&") < 0 || code.indexOf("||") < 0) fails.push("java output lacks && / ||");
              /* Decision 14: the ternary's else branch is lazy, so
                 the right side runs only when word is nul; the old
                 Cs.nco(word, "dflt") helper call evaluated both
                 arguments and is gone, helper included. The ternary
                 still lands in the typed String t. */
              if (code.indexOf("(word != null ? word : \"dflt\")") < 0) fails.push("java output lacks the nco ternary");
              if (code.indexOf("Cs.nco") >= 0) fails.push("java output still mentions Cs.nco");
            } else {
              if (code.indexOf("&&") < 0 || code.indexOf("||") < 0 || code.indexOf("??") < 0) fails.push(lang + " output lacks && / || / ??");
            }
          });
          try {
            var fn = defName(sF, "js");
            var driver = "(function () {\n" + transpileFile(sF, "js", reg).code + "\ntry { window.__logicJs = " + fn + "(true, false, true, \"hi\"); } catch (e) { window.__logicJsError = String(e && e.message || e); }\n})();";
            var sc = document.createElement("script");
            sc.textContent = driver;
            document.body.appendChild(sc);
            var out = window.__logicJs, gerr = window.__logicJsError;
            if (sc.remove) sc.remove();
            delete window.__logicJs; delete window.__logicJsError;
            if (gerr) fails.push("executed JS threw: " + gerr);
            else if (!out || out.r !== false || out.t !== "hi") fails.push("executed JS: " + JSON.stringify(out) + ", want {r:false, t:\"hi\"}");
          } catch (e) { fails.push("executed JS check threw: " + (e && e.message || e)); }
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "&& / || / ?? parse as and / or / nco · 6 cases identical across spellings, including word nul → \"dflt\" · all four targets emit their own operators · executed JS matches the interpreter", note: "C#, Python, and Java outputs are checked for their operator spellings here; they are executed outside the browser during verification." };
      }
    },
    {
      name: "Decision 14: ?? (nco) short-circuits in every target — a right side that would error runs only when the left is nul, and Python evaluates the left side once",
      expected: "sys.str.trim(word) ?? items pop (items empty, so the pop throws if evaluated) returns \"hi\" for word \" hi \" in the interpreter and in the executed JavaScript, while word ?? items pop throws for word nul; Java emits the lazy ternary with no Cs.nco anywhere, Python binds the left call once with a walrus, JS/C# emit ??; a primitive left (int x ?? 5) takes the boxed ternary in Java and C#, an any left is cast in Java, nested ?? and a user variable named _cs_nco survive Python emission",
      run: function (reg) {
        var fails = [];
        var mainSrc = "ns demo\nmapp nco_main\n  in str word\n  out str t\n  lst str items = []\n  t = sys.str.trim(word) ?? items pop\n  ret\n";
        var popSrc = "ns demo\nmapp nco_pop\n  in str word\n  out str t\n  lst str items = []\n  t = word ?? items pop\n  ret\n";
        var intSrc = "ns demo\nmapp nco_int\n  in int x\n  out int t\n  t = x ?? 5\n  ret\n";
        var anySrc = "ns demo\nmapp nco_any\n  in any v\n  out str t\n  t = v ?? \"dflt\"\n  ret\n";
        var nestSrc = "ns demo\nmapp nco_nested\n  in str a, str b\n  out str t\n  t = a ?? b ?? \"x\"\n  ret\n";
        var tempSrc = "ns demo\nmapp nco_temp\n  in str word\n  out str t\n  str _cs_nco = \"keep\"\n  t = word ?? \"dflt\"\n  t = t + _cs_nco\n  ret\n";
        var lstSrc = "ns demo\nmapp nco_lst\n  in lst str items\n  out lst str t\n  t = items ?? []\n  ret\n";
        var files = {};
        [["main", mainSrc], ["pop", popSrc], ["int", intSrc], ["any", anySrc], ["nest", nestSrc], ["temp", tempSrc], ["lst", lstSrc]].forEach(function (p) {
          try { files[p[0]] = parseFile(p[1]); } catch (e) { fails.push(p[0] + " probe does not parse: " + e.message); }
        });
        function interp(key, args) {
          try { return invoke(files[key], named(args), gtCtx(reg), 1); }
          catch (e) { return { threw: e.message }; }
        }
        if (files.main) {
          var m = interp("main", { word: " hi " });
          if (m.t !== "hi") fails.push("interpreter main: " + JSON.stringify(m) + ", want t \"hi\" (the pop must not run)");
        }
        if (files.pop) {
          var p1 = interp("pop", { word: "hi" });
          if (p1.t !== "hi") fails.push("interpreter pop word hi: " + JSON.stringify(p1));
          var p2 = interp("pop", { word: null });
          if (!p2.threw) fails.push("interpreter pop word nul: " + JSON.stringify(p2) + ", want the pop to throw");
        }
        if (files.any) {
          var a1 = interp("any", { v: null });
          if (a1.t !== "dflt") fails.push("interpreter any nul: " + JSON.stringify(a1));
        }
        if (files.nest) {
          var n1 = interp("nest", { a: null, b: "bee" }), n2 = interp("nest", { a: null, b: null });
          if (n1.t !== "bee" || n2.t !== "x") fails.push("interpreter nested: " + JSON.stringify(n1) + " / " + JSON.stringify(n2));
        }
        function code(key, lang) {
          try { return transpileFile(files[key], lang, reg).code; }
          catch (e) { fails.push(key + " to " + lang + " threw: " + e.message); return ""; }
        }
        function want(key, lang, needle, why) {
          var c = code(key, lang);
          if (c && c.indexOf(needle) < 0) fails.push(key + " " + lang + " lacks " + JSON.stringify(needle) + " (" + why + ")");
          return c;
        }
        if (files.main) {
          want("main", "js", "(str_trim(word) ?? csPop(items))", "JS ?? short-circuits");
          want("main", "cs", "?? Cs.Pop(items)", "C# ?? short-circuits");
          var py = want("main", "py", "(_cs_nco if (_cs_nco := str_trim(word)) is not None else cs_pop(items))", "Python walrus binds the left once");
          if (py && py.split("str_trim(word)").length - 1 !== 1) fails.push("python main evaluates the left call " + (py.split("str_trim(word)").length - 1) + " times in the source, want once");
          var java = want("main", "java", "(str.str_trim(word) != null ? str.str_trim(word) : (String)(Cs.pop(items)))", "Java ternary is lazy and lands in the String t");
          if (java && java.indexOf("Cs.nco") >= 0) fails.push("java main still mentions Cs.nco");
        }
        if (files.int) {
          want("int", "java", "((Object)(x) != null ? x : 5)", "a primitive left cannot be compared to null in Java");
          want("int", "cs", "((object)(x) != null ? x : 5)", "a primitive left cannot take ?? in C#");
          want("int", "js", "(x ?? 5)", "JS ?? takes a primitive left as-is");
        }
        if (files.any) want("any", "java", "(v != null ? (String)(v) : \"dflt\")", "an any left is cast so the ternary is a String");
        if (files.nest) want("nest", "py", "(_cs_nco if (_cs_nco := (_cs_nco if (_cs_nco := a) is not None else b)) is not None else \"x\")", "nested ?? reuses the one Python temp");
        if (files.lst) {
          var l1 = interp("lst", { items: null });
          if (!l1.t || l1.t.length !== 0) fails.push("interpreter lst nul: " + JSON.stringify(l1) + ", want []");
          want("lst", "java", "(items != null ? items : new ArrayList<String>())", "the [] fallback lands in the List<String> t");
          want("lst", "cs", "(items ?? new List<string>())", "the [] fallback takes the left side's element type in C#");
        }
        if (files.temp) {
          var tp = want("temp", "py", "_cs_nco_user = \"keep\"", "a user _cs_nco is renamed in Python output");
          if (tp && tp.indexOf("t + _cs_nco_user") < 0) fails.push("python temp probe lost the renamed user variable at its use site");
        }
        /* Executed JavaScript: the bundle carries sys.str.trim
           plus both probes, so the pop really would throw if ??
           evaluated its right side with a value on the left. */
        try {
          var bundle = transpileFile(reg["sys.str.trim"], "js", reg).code + "\n" +
            transpileFile(files.main, "js", reg).code + "\n" +
            transpileFile(files.pop, "js", reg).code;
          var driver = "(function () {\n" + bundle + "\nwindow.__ncoJs = {};\n" +
            "try { window.__ncoJs.main = demo_nco_main(\" hi \"); } catch (e) { window.__ncoJs.mainError = String(e && e.message || e); }\n" +
            "try { window.__ncoJs.popHi = demo_nco_pop(\"hi\"); } catch (e) { window.__ncoJs.popHiError = String(e && e.message || e); }\n" +
            "try { window.__ncoJs.popNul = demo_nco_pop(null); } catch (e) { window.__ncoJs.popNulError = String(e && e.message || e); }\n})();";
          var sc = document.createElement("script");
          sc.textContent = driver;
          document.body.appendChild(sc);
          var out = window.__ncoJs || {};
          if (sc.remove) sc.remove();
          delete window.__ncoJs;
          if (out.main !== "hi") fails.push("executed JS main: " + JSON.stringify(out) + ", want \"hi\" with no pop");
          if (out.popHi !== "hi") fails.push("executed JS pop word hi: " + JSON.stringify(out));
          if (!out.popNulError) fails.push("executed JS pop word nul: " + JSON.stringify(out) + ", want the pop to throw");
        } catch (e) { fails.push("executed JS check threw: " + (e && e.message || e)); }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "interpreter and executed JS return \"hi\" without running the throwing pop, and throw on nul · Java lazy ternary, no Cs.nco · Python walrus, left call once · JS/C# ?? · primitive-left boxed ternary in Java/C# · any-left cast · nested ?? and user _cs_nco survive", note: "Python, C#, and Java outputs are checked for their short-circuit spellings here; they are executed outside the browser during verification." };
      }
    },
    {
      name: "Autostyle syntax form: and / or / nco convert to && / || / ?? and back, round-tripping exactly",
      expected: "with syntax form symbol, and becomes &&, or becomes ||, nco becomes ??, while the string \"a && b\" stays untouched; symbol → alpha converts them back; alpha → symbol → alpha returns the source byte-for-byte, and the converted source parses",
      run: function (reg) {
        var src = "ns demo\nmapp form_ops\n  in bln x1\n  in bln x2\n  in str word\n  out bln r\n  out str t\n  r as x1 and x2 or not x1\n  t as word nco \"a && b\"\n  ret\n";
        var sym = applyAutostyleToSource(src, { ns: "off", mapp: "off", pipp: "off", cls: "off", variable: "off", syntax: "off", syntaxForm: "symbol" });
        var wantSym = "ns demo\nmapp form_ops\n  in bln x1\n  in bln x2\n  in str word\n  out bln r\n  out str t\n  r as x1 && x2 || ! x1\n  t as word ?? \"a && b\"\n  ret\n";
        var fails = [];
        if (sym !== wantSym) fails.push("alpha → symbol: " + JSON.stringify(sym));
        var back = applyAutostyleToSource(sym, { ns: "off", mapp: "off", pipp: "off", cls: "off", variable: "off", syntax: "off", syntaxForm: "alpha" });
        if (back !== src) fails.push("symbol → alpha round trip: " + JSON.stringify(back));
        var f = null;
        try { f = parseFile(sym); } catch (e) { fails.push("converted source does not parse: " + e.message); }
        if (f && f.id !== "demo.form_ops") fails.push("converted id: " + (f && f.id));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "and → && · or → || · nco → ?? · \"a && b\" untouched · round trip byte-for-byte · converted source parses as demo.form_ops" };
      }
    },
    {
      name: "Run card: building the form shows the sample inputs — a blanked field in the open file must not blank the sample, while typing in the editor keeps what was entered",
      expected: "with demo.pick open and x cleared, a re-parse after an edit keeps x blank, but building the form fresh (opening the file, or switching away and back) shows the sample x=5 and highlights (int x)",
      run: function (reg) {
        var fails = [];
        var pick = reg["demo.pick"];
        if (!pick) return { pass: false, actual: "demo.pick is not in the registry" };
        var savedFile = currentFile, savedId = currentId;
        try {
          currentFile = pick; currentId = "demo.pick";
          buildForm();
          var form = document.getElementById("inputForm");
          var xEl = form.querySelector("input[data-port-name='x']");
          if (!xEl) fails.push("no x field in the demo.pick form");
          else {
            if (xEl.value !== "5") fails.push("fresh demo.pick form shows x = " + JSON.stringify(xEl.value) + ", want \"5\" (the sample)");
            xEl.value = "";
            /* A re-parse after an edit (fresh === false) must keep
               what the user entered — a deliberately cleared field
               stays cleared. */
            buildForm(false);
            var xKept = form.querySelector("input[data-port-name='x']");
            if (!xKept || xKept.value !== "") fails.push("re-parse after an edit refilled x = " + JSON.stringify(xKept && xKept.value) + ", want \"\" (the cleared value is the user's)");
            /* Building the form fresh shows the sample again. */
            buildForm();
            var xFresh = form.querySelector("input[data-port-name='x']");
            if (!xFresh || xFresh.value !== "5") fails.push("fresh build after clearing shows x = " + JSON.stringify(xFresh && xFresh.value) + ", want \"5\" (the sample)");
            var other = reg["cards.validate_cards"];
            if (!other) fails.push("cards.validate_cards is not in the registry");
            else {
              currentFile = other; currentId = "cards.validate_cards"; buildForm();
              currentFile = pick; currentId = "demo.pick"; buildForm();
              var xBack = form.querySelector("input[data-port-name='x']");
              if (!xBack || xBack.value !== "5") fails.push("after switching away and back, x = " + JSON.stringify(xBack && xBack.value) + ", want \"5\" (the sample)");
              var box = document.getElementById("overloadBox");
              var sel = -99;
              if (box) box.querySelectorAll(".ov-sig").forEach(function (el, i) { if (el.classList.contains("ov-selected")) sel = i; });
              if (sel !== 0) fails.push("highlight after switching back: got " + sel + ", want 0 (int x)");
            }
          }
        } catch (e) { fails.push("threw: " + (e && e.message || e)); }
        try { currentFile = savedFile; currentId = savedId; buildForm(); } catch (e) { /* the next open rebuilds the form anyway */ }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "re-parse after an edit keeps a cleared x blank · building the form fresh restores the sample x=5 and highlights (int x), including after switching away and back" };
      }
    },
    {
      name: "Decision 9: a file with no ns line is created in the default namespace 'user' — mapp, pipp, and cls — and explicit namespaces are unchanged",
      expected: "parseFile gives user.count_words, user.tally, and user.Card with nsImplicit set; an explicit ns demo file keeps demo.* with nsImplicit unset; displayNameFor shows short name + namespace badge info for every namespace (single, nested, default)",
      run: function (reg) {
        var fails = [];
        var m = parseFile("mapp count_words\n  in str txt\n  out str r\n  r = txt\n  ret\n");
        if (m.id !== "user.count_words" || m.ns !== "user" || !m.nsImplicit) fails.push("mapp: " + m.id + " nsImplicit=" + m.nsImplicit);
        var p = parseFile("pipp tally\n  in str txt\n  out str result\n  result = txt\n  ret\n");
        if (p.id !== "user.tally" || !p.nsImplicit) fails.push("pipp: " + p.id + " nsImplicit=" + p.nsImplicit);
        var c = parseFile("cls Card\n  in str name\n  use mapp label\n");
        if (c.id !== "user.Card" || !c.nsImplicit) fails.push("cls: " + c.id + " nsImplicit=" + c.nsImplicit);
        var x = parseFile("ns demo\nmapp count_words\n  in str txt\n  out str r\n  r = txt\n  ret\n");
        if (x.id !== "demo.count_words" || x.nsImplicit) fails.push("explicit ns changed: " + x.id + " nsImplicit=" + x.nsImplicit);
        var d1 = displayNameFor("user.count_words");
        if (d1.short !== "count_words" || !d1.isDefault || d1.ns !== "user" || d1.full !== "user.count_words") fails.push("displayNameFor(user.count_words): " + JSON.stringify(d1));
        var d2 = displayNameFor("demo.count_words", x);
        if (d2.short !== "count_words" || d2.ns !== "demo" || d2.isDefault || d2.full !== "demo.count_words") fails.push("displayNameFor(demo.count_words): " + JSON.stringify(d2));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "no-ns mapp → user.count_words (nsImplicit) · no-ns pipp → user.tally · no-ns cls → user.Card · explicit ns demo unchanged · user.count_words and demo.count_words both display as short 'count_words' with their namespace badge" };
      }
    },
    {
      name: "Decision 9: the file name follows its header — renaming within 'user' keeps the ns line out, renaming out inserts it, and a taken name is refused naming the conflict",
      expected: "rewriteHeader renames a no-ns file to user.word_count with still no ns line, to demo.count_words with an ns demo line inserted, and an explicit-ns file into user; planHeaderRename returns the new id when free, a conflict naming user.other when taken, and nothing when the name is unchanged",
      run: function (reg) {
        var fails = [];
        var src = "mapp count_words\n  in str txt\n  out str r\n  r = txt\n  ret\n";
        var within = rewriteHeader(src, "mapp", "user.word_count");
        if (/^\s*ns\s/m.test(within)) fails.push("rename within user added an ns line: " + JSON.stringify(within.split("\n")[0]));
        var wf = null; try { wf = parseFile(within); } catch (e) { fails.push("within-user rename does not parse: " + e.message); }
        if (wf && wf.id !== "user.word_count") fails.push("within-user rename id: " + wf.id);
        var out = rewriteHeader(src, "mapp", "demo.count_words");
        var of = null; try { of = parseFile(out); } catch (e) { fails.push("rename out does not parse: " + e.message); }
        if (of && of.id !== "demo.count_words") fails.push("rename-out id: " + of.id);
        if (!/^ns demo$/m.test(out)) fails.push("rename out did not insert the ns line");
        var into = rewriteHeader("ns demo\nmapp count_words\n  in str txt\n  out str r\n  r = txt\n  ret\n", "mapp", "user.count_words");
        var inf = null; try { inf = parseFile(into); } catch (e) { fails.push("rename into user does not parse: " + e.message); }
        if (inf && inf.id !== "user.count_words") fails.push("rename-into-user id: " + inf.id);
        var free = planHeaderRename("user.count_words", "mapp", "mapp other\n  in str txt\n  out str r\n  r = txt\n  ret\n", ["demo.count_words"]);
        if (!free.newId || free.newId !== "user.other") fails.push("free rename plan: " + JSON.stringify(free));
        var taken = planHeaderRename("user.count_words", "mapp", "mapp other\n  in str txt\n  out str r\n  r = txt\n  ret\n", ["user.other", "demo.count_words"]);
        if (!taken.conflict || taken.conflict !== "user.other" || taken.newId) fails.push("taken rename plan: " + JSON.stringify(taken));
        var same = planHeaderRename("user.count_words", "mapp", src, ["user.other"]);
        if (same.newId || same.conflict) fails.push("unchanged plan: " + JSON.stringify(same));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "count_words → user.word_count with no ns line added · → demo.count_words with 'ns demo' inserted · ns demo → user.count_words · plan: free name renames, user.other taken refuses naming user.other, unchanged name is a no-op", note: "planHeaderRename is the exact rule doLibrarySave applies on save; the refusal leaves the stored file and the draft untouched." };
      }
    },
    {
      name: "Decision 9: an unqualified call resolves in the caller's own namespace first — a demo caller gets demo's helper, not user's",
      expected: "demo.d9_caller calling d9_helper() returns \"from demo\" in the interpreter, and the transpiled JavaScript calls demo_d9_helper",
      run: function (reg) {
        var r2 = {};
        Object.keys(reg).forEach(function (k) { r2[k] = reg[k]; });
        r2["user.d9_helper"] = parseFile("mapp d9_helper\n  in str dummy\n  out str r\n  r = \"from user\"\n  ret\n");
        r2["demo.d9_helper"] = parseFile("ns demo\nmapp d9_helper\n  in str dummy\n  out str r\n  r = \"from demo\"\n  ret\n");
        r2["demo.d9_caller"] = parseFile("ns demo\nmapp d9_caller\n  in str dummy\n  out str r\n  h = d9_helper(dummy)\n  r = h.r\n  ret\n");
        var fails = [];
        var b = gtInvoke(r2, "demo.d9_caller", named({ dummy: "x" }));
        if (b.r !== "from demo") fails.push("interpreter: " + JSON.stringify(b.r));
        var js = transpileFile(r2["demo.d9_caller"], "js", r2).code;
        if (js.indexOf("demo_d9_helper(") < 0) fails.push("transpiled JS does not call demo_d9_helper");
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "interpreter: \"from demo\" (own namespace wins over the default) · transpiled JS calls demo_d9_helper — interpreter and transpiler agree" };
      }
    },
    {
      name: "Decision 9: an unqualified call falls back to the default namespace, and a fully qualified call still works from anywhere",
      expected: "cards.d9_caller calling d9_helper() returns \"from user\" in the interpreter and transpiled JavaScript calls user_d9_helper; a text caller writing user.d9_helper(...) in full also returns \"from user\"",
      run: function (reg) {
        var r2 = {};
        Object.keys(reg).forEach(function (k) { r2[k] = reg[k]; });
        r2["user.d9_helper"] = parseFile("mapp d9_helper\n  in str dummy\n  out str r\n  r = \"from user\"\n  ret\n");
        r2["demo.d9_helper"] = parseFile("ns demo\nmapp d9_helper\n  in str dummy\n  out str r\n  r = \"from demo\"\n  ret\n");
        r2["cards.d9_caller"] = parseFile("ns cards\nmapp d9_caller\n  in str dummy\n  out str r\n  h = d9_helper(dummy)\n  r = h.r\n  ret\n");
        var fails = [];
        var b = gtInvoke(r2, "cards.d9_caller", named({ dummy: "x" }));
        if (b.r !== "from user") fails.push("interpreter fallback: " + JSON.stringify(b.r));
        var js = transpileFile(r2["cards.d9_caller"], "js", r2).code;
        if (js.indexOf("user_d9_helper(") < 0) fails.push("transpiled JS does not call user_d9_helper");
        var fq = runProbe(r2, "ns text\nmapp d9_fq\n  in str dummy\n  out str r\n  h = user.d9_helper(dummy)\n  r = h.r\n  ret\n", { dummy: "x" }).bundle;
        if (fq.r !== "from user") fails.push("fully qualified: " + JSON.stringify(fq.r));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "interpreter fallback: \"from user\" · transpiled JS calls user_d9_helper · fully qualified user.d9_helper(...) from ns text: \"from user\"" };
      }
    },
    {
      name: "Decision 9: an unqualified call that is still ambiguous after own-namespace and default is an error naming the candidates — never a guess",
      expected: "a text caller calling dup() with demo.dup and cards.dup in the library fails in the interpreter with an error naming demo.dup and cards.dup, and transpilation fails with the same candidates named",
      run: function (reg) {
        var r2 = {};
        Object.keys(reg).forEach(function (k) { r2[k] = reg[k]; });
        r2["demo.dup"] = parseFile("ns demo\nmapp dup\n  in str dummy\n  out str r\n  r = \"demo\"\n  ret\n");
        r2["cards.dup"] = parseFile("ns cards\nmapp dup\n  in str dummy\n  out str r\n  r = \"cards\"\n  ret\n");
        var callerSrc = "ns text\nmapp d9_ambig\n  in str dummy\n  out str r\n  r = dup(dummy)\n  ret\n";
        var fails = [];
        var ie = probeError(r2, callerSrc, { dummy: "x" });
        if (!ie) fails.push("interpreter: no error");
        else if (ie.message.indexOf("demo.dup") < 0 || ie.message.indexOf("cards.dup") < 0) fails.push("interpreter error does not name both candidates: " + ie.message);
        var te = null;
        try { transpileFile(parseFile(callerSrc), "js", r2); } catch (e) { te = e; }
        if (!te) fails.push("transpiler: no error");
        else if (te.message.indexOf("demo.dup") < 0 || te.message.indexOf("cards.dup") < 0) fails.push("transpiler error does not name both candidates: " + te.message);
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "interpreter error: " + (ie ? ie.message : "") + " · transpiler error names the same two candidates — no call is guessed" };
      }
    },
    {
      name: "Decision 10: type-first ports, class fields and typed locals — TipCalc runs in both spellings",
      expected: "in dbl bill / out str result with a typed local (alpha: dbl tip as …; desktop: dbl tip = …) runs to $5 for a $50 bill; a multi-port line in any v0, any v1 and a compound out lst str parts parse and run; the shipped Card's fields are declared type-first (str name, int cost)",
      run: function (reg) {
        var tipSrc = function (decl) {
          return "mapp TipCalc\n  in dbl bill\n  out str result\n  " + decl + "\n  result = sys.str.format(\"${0}\", tip)\n  ret\n";
        };
        var a = runProbe(reg, tipSrc("dbl tip as q bill dv 100 p mu 10"), { bill: 50 }).bundle;
        var d = runProbe(reg, tipSrc("dbl tip = (bill / 100) * 10"), { bill: 50 }).bundle;
        var multi = runProbe(reg,
          "ns demo\nmapp d10_multi\n  in any v0, any v1\n  out lst str parts\n  parts = []\n  parts app sys.str.format(\"{0}{1}\", v0, v1)\n  ret\n",
          { v0: "a", v1: "b" }).bundle;
        var card = reg["cards.Card"];
        var fields = card && card.fields ? card.fields.map(function (f) { return f.type + " " + f.name; }).join(", ") : "no cls";
        var pass = a.result === "$5" && d.result === "$5" && JSON.stringify(multi.parts) === "[\"ab\"]" && fields === "str name, int cost";
        return { pass: pass, actual: "alpha " + a.result + " · desktop " + d.result + " · multi " + JSON.stringify(multi.parts) + " · Card fields: " + fields };
      }
    },
    {
      name: "Decision 10: the old name-first form is a check error naming the type-first form",
      expected: "in bill dbl and a name-first class field both fail at the check stage, naming the type-first spelling to write instead",
      run: function (reg) {
        var e1 = null, e2 = null;
        try { parseFile("ns demo\nmapp old1\n  in bill dbl\n  out str r\n  ret\n"); } catch (e) { e1 = e; }
        try { parseFile("ns cards\ncls OldCard\n  in name str\n"); } catch (e) { e2 = e; }
        var ok = !!e1 && e1.stage === "check" && e1.message.indexOf("type-first") >= 0 && e1.message.indexOf("'dbl bill'") >= 0 &&
                 !!e2 && e2.stage === "check" && e2.message.indexOf("type-first") >= 0;
        return { pass: ok, actual: "port: " + (e1 ? e1.message : "no error") + " · field: " + (e2 ? e2.message : "no error") };
      }
    },
    {
      name: "Decision 10: assigning the wrong type to a typed local or an out port is a check error",
      expected: "dbl tip given a str value, and an out str port given an int, both fail at the check stage naming the variable, the declared type, and the value's type",
      run: function (reg) {
        var e1 = probeError(reg, "ns demo\nmapp d10_bad1\n  in dbl bill\n  out str r\n  dbl tip as \"hello\"\n  r = \"x\"\n  ret\n", { bill: 50 });
        var e2 = probeError(reg, "ns demo\nmapp d10_bad2\n  in int x\n  out str r\n  r = 42\n  ret\n", { x: 1 });
        var ok = !!e1 && e1.stage === "check" && e1.message.indexOf("Type mismatch") === 0 && e1.message.indexOf("'tip'") >= 0 && e1.message.indexOf("dbl") >= 0 && e1.message.indexOf("str") >= 0 &&
                 !!e2 && e2.stage === "check" && e2.message.indexOf("Type mismatch") === 0 && e2.message.indexOf("'r'") >= 0;
        return { pass: ok, actual: "local: " + (e1 ? e1.message : "no error") + " · port: " + (e2 ? e2.message : "no error") };
      }
    },
    {
      name: "Decision 11: bare ret returns all the outs in declared order; an early ret leaves unassigned outs nul",
      expected: "outs declared x, y, z come back in that order with their values (assignment order does not matter); a ret taken before y is assigned returns y as nul",
      run: function (reg) {
        var b = runProbe(reg,
          "ns demo\nmapp d11_order\n  in int v\n  out int x, str y, int z\n  z = v * 2\n  x = v\n  y = \"mid\"\n  ret\n",
          { v: 3 }).bundle;
        var e = runProbe(reg,
          "ns demo\nmapp d11_early\n  in int v\n  out int x, str y\n  x = v\n  if v gt 0\n    ret\n  y = \"late\"\n  ret\n",
          { v: 3 }).bundle;
        var keys = Object.keys(b).join(",");
        var pass = keys === "x,y,z" && b.x === 3 && b.y === "mid" && b.z === 6 && e.x === 3 && e.y === null;
        return { pass: pass, actual: "order " + keys + " = " + JSON.stringify(b) + " · early " + JSON.stringify(e) };
      }
    },
    {
      name: "Decision 11: ret with values is a check error in a mapp — and a get field still returns its ret value",
      expected: "ret result in a mapp fails at the check stage with the bare-ret message (which notes the get-field exception); the shipped Card's get is_expensive still answers through its ret value",
      run: function (reg) {
        var err = null;
        try { parseFile("ns demo\nmapp d11_bad\n  in int v\n  out int r\n  r = v\n  ret r\n"); } catch (e) { err = e; }
        var getSrc = "ns demo\nmapp d11_getprobe\n  in int c\n  out bln r\n  card = new cards.Card(name: \"A\", cost: c)\n  r = card.is_expensive\n  ret\n";
        var probe = runProbe(reg, getSrc, { c: 150 }).bundle;
        var probe2 = runProbe(reg, getSrc, { c: 5 }).bundle;
        var ok = !!err && err.stage === "check" && err.message.indexOf("ret takes no values") === 0 && err.message.indexOf("get field") >= 0 &&
                 probe.r === true && probe2.r === false;
        return { pass: ok, actual: "mapp ret: " + (err ? err.message : "no error") + " · is_expensive(150) " + probe.r + " · is_expensive(5) " + probe2.r };
      }
    },
    {
      name: "Debug messages: the typed-local trap names the line, the token, and the fix",
      expected: "tip dbl as … fails at the check stage on its own line (line 5), pointing at the dbl token, with the message that locals don't take a type there and the type-first form to write instead",
      run: function (reg) {
        var err = null;
        try {
          parseFile("mapp TipCalc\n  in dbl bill\n  out str result\n\n  tip dbl as q bill dv 100 p mu 10\n  result = sys.str.format(\"${0}\", tip)\n  ret\n");
        } catch (e) { err = e; }
        var ok = !!err && err.stage === "check" && err.csLine === 5 && err.csToken === "dbl" &&
                 err.message.indexOf("Local variables don't take a type here") === 0 && err.message.indexOf("dbl tip as") >= 0;
        return { pass: ok, actual: err ? ("stage " + err.stage + " · line " + err.csLine + " · token " + err.csToken + " · " + err.message) : "no error" };
      }
    },
    {
      name: "Debug messages: an unknown name suggests the closest match, and a name in another namespace suggests the qualified form",
      expected: "reslut (a typo of the out port result) suggests 'result'; calling validate_cards unqualified from another namespace names cards.validate_cards as the qualified form",
      run: function (reg) {
        var e1 = probeError(reg, "ns demo\nmapp dbg1\n  in str v\n  out str result\n  result = reslut\n  ret\n", { v: "x" });
        var e2 = probeError(reg, "ns probe\nmapp dbg2\n  in str csv\n  out int n\n  got = validate_cards(csv)\n  n = 0\n  ret\n", { csv: "x" });
        var m1 = e1 ? (e1.message + " | " + (e1.hint || "")) : "no error";
        var m2 = e2 ? (e2.message + " | " + (e2.hint || "")) : "no error";
        var ok = m1.indexOf("Did you mean 'result'?") >= 0 && m2.indexOf("cards.validate_cards") >= 0;
        return { pass: ok, actual: "typo: " + m1 + " · other ns: " + m2 };
      }
    },
    {
      name: "Debug messages: a wrong argument count lists the overloads, and a host-method call names its sys.* replacement",
      expected: "too many values for sys.str.format lists its overloads in type-first form; calling .format() on a string (the old host-method shape) names sys.str.format as the replacement",
      run: function (reg) {
        var e1 = probeError(reg, "ns demo\nmapp dbg3\n  in str v\n  out str r\n  r = sys.str.format(\"{0}{1}{2}{3}\", v, v, v, v)\n  ret\n", { v: "x" });
        var e2 = probeError(reg, "ns demo\nmapp dbg4\n  in str v\n  out str r\n  r = v.format()\n  ret\n", { v: "3" });
        var m1 = e1 ? e1.message : "no error";
        var m2 = e2 ? (e2.message + " | " + (e2.hint || "")) : "no error";
        var ok = m1.indexOf("overloads") >= 0 && m1.indexOf("(any v0, any v1)") >= 0 && m2.indexOf("sys.str.format") >= 0;
        return { pass: ok, actual: "argc: " + m1 + " · host: " + m2 };
      }
    },
    {
      name: "Port lines accumulate: each in / out line adds its ports — the two-port TipCalc runs",
      expected: "two separate in lines give the ports bill, percent in that order (not just the last line's); TipCalc with bill 50 and percent 15 returns $7.5; two separate out lines give both outs",
      run: function (reg) {
        var src = "mapp TipCalc\n  in dbl bill\n  in dbl percent\n  out str result\n  Dbl tip as q bill dv 100 p mu percent\n  result as sys.str.format(\"${0}\", tip)\n  ret\n";
        var entry = parseFile(src);
        var ins = entry.inPorts.map(function (p) { return p.name; }).join(",");
        var b = runProbe(reg, src, { bill: 50, percent: 15 }).bundle;
        var two = runProbe(reg,
          "ns demo\nmapp port_lines2\n  in int v\n  out int a\n  out str b\n  a = v * 2\n  b = \"done\"\n  ret\n",
          { v: 3 }).bundle;
        var pass = ins === "bill,percent" && b.result === "$7.5" && two.a === 6 && two.b === "done";
        return { pass: pass, actual: "in ports: " + ins + " · TipCalc " + JSON.stringify(b) + " · two outs " + JSON.stringify(two) };
      }
    },
    {
      name: "UI streamline: the autosave status is one short line on a tappable card header that shows and hides the workspace details",
      expected: "no separate show/hide button and no inside status line; the outer status is a button (aria-expanded, aria-controls wsCacheBody) whose text is one line with no 'storage layer' tail and still says 'Saved locally' when saved; tapping it toggles the details; a failed save auto-opens the details",
      run: function (reg) {
        var fails = [];
        var badge = document.getElementById("wsCacheBadge");
        var body = document.getElementById("wsCacheBody");
        if (!badge || !body) return { pass: false, actual: "status header or details body is missing" };
        if (document.getElementById("wsCacheToggle")) fails.push("the old #wsCacheToggle button is still on the page");
        if (document.getElementById("saveState")) fails.push("the inside #saveState line is still on the page");
        if (badge.tagName !== "BUTTON") fails.push("status header is a " + badge.tagName + ", not a button");
        if (badge.getAttribute("aria-controls") !== "wsCacheBody") fails.push("header does not control wsCacheBody");
        var savedState = autosaveState, savedTime = autosaveLastTime, savedHidden = body.hidden;
        try {
          autosaveState = "saved"; autosaveLastTime = "09:41"; renderSaveState();
          var txt = badge.textContent || "";
          if (txt.indexOf("Saved locally") < 0) fails.push("saved status does not say 'Saved locally': " + txt);
          if (txt.indexOf("storage layer") >= 0) fails.push("saved status still carries the 'storage layer' tail: " + txt);
          if (txt.indexOf("\n") >= 0) fails.push("status text is more than one line");
          body.hidden = true; badge.setAttribute("aria-expanded", "false");
          badge.click();
          if (body.hidden || badge.getAttribute("aria-expanded") !== "true") fails.push("tapping the header did not open the details");
          badge.click();
          if (!body.hidden || badge.getAttribute("aria-expanded") !== "false") fails.push("tapping the header again did not close the details");
          autosaveState = "failed"; renderSaveState();
          if (body.hidden) fails.push("a failed save did not auto-open the details");
          if ((badge.textContent || "").indexOf("Autosave failed") < 0) fails.push("failed status text: " + badge.textContent);
        } finally {
          autosaveState = savedState; autosaveLastTime = savedTime; renderSaveState();
          body.hidden = savedHidden;
          badge.setAttribute("aria-expanded", body.hidden ? "false" : "true");
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join(" · ") : "header is a button; saved line is one line with 'Saved locally'; tap opens/closes; failed auto-opens" };
      }
    },
    {
      name: "UI streamline: library cards start collapsed to one line — Open shown, the rest behind a tap",
      expected: "each card shows only its name row and Open while collapsed; its description, version, Status line, and Run now / Share / Rename / Delete / Insert sit in a hidden details block; tapping the name row expands it (aria-expanded true) and tapping again collapses it",
      run: function (reg) {
        var fails = [];
        /* Establish the precondition instead of depending on the
           UI state the user left behind (Dec 12, 2026: expanding
           Library cards / switching subtab / searching, then
           running the tests without a reload, failed this at
           90/91): the mapp subtab, no search filter, freshly
           rendered — cards start collapsed. Restored after. */
        var savedSubtab = (typeof librarySubtab !== "undefined") ? librarySubtab : "mapp";
        var searchEl = document.getElementById("libSearch");
        var savedSearch = searchEl ? searchEl.value : "";
        function restoreLibState() {
          if (typeof librarySubtab !== "undefined") librarySubtab = savedSubtab;
          if (searchEl) searchEl.value = savedSearch;
          renderLibrary();
        }
        if (typeof librarySubtab !== "undefined") librarySubtab = "mapp";
        if (searchEl) searchEl.value = "";
        renderLibrary();
        var items = document.querySelectorAll(".lib-item");
        if (!items.length) { restoreLibState(); return { pass: false, actual: "no library cards rendered" }; }
        var target = null;
        items.forEach(function (it) { if (!target && (it.textContent || "").indexOf("count_words") >= 0) target = it; });
        if (!target) { restoreLibState(); return { pass: false, actual: "demo.count_words card not found" }; }
        var head = target.querySelector(".lib-head");
        var det = target.querySelector(".lib-details");
        if (!head || !det) { restoreLibState(); return { pass: false, actual: "card has no .lib-head / .lib-details" }; }
        if (head.tagName !== "BUTTON") fails.push("card header is a " + head.tagName + ", not a button");
        var openBtn = target.querySelector(".lib-actions-open button");
        if (!openBtn || openBtn.textContent !== "Open") fails.push("Open button is not beside the collapsed header");
        if (openBtn && det.contains(openBtn)) fails.push("Open button sits inside the hidden details");
        if ((det.textContent || "").indexOf("Run now") < 0) fails.push("Run now is not in the details block");
        if ((det.textContent || "").indexOf("Status:") < 0) fails.push("Status line is not in the details block");
        if (!det.hidden) fails.push("card starts expanded");
        if (head.getAttribute("aria-expanded") !== "false") fails.push("header aria-expanded is not false while collapsed");
        head.click();
        if (det.hidden || head.getAttribute("aria-expanded") !== "true") fails.push("tap did not expand the card");
        head.click();
        if (!det.hidden || head.getAttribute("aria-expanded") !== "false") fails.push("second tap did not collapse the card");
        restoreLibState();
        return { pass: fails.length === 0, actual: fails.length ? fails.join(" · ") : "demo.count_words starts collapsed (Open only); tap expands (Run now, Status visible); tap collapses" };
      }
    },
    {
      name: "UI streamline: the remaining explanation lines dismiss to Docs and restore — including the shared Autostyle note",
      expected: "Dismiss buttons exist for workbench, artifacts, parmHint, autostyle (Workbench note and Settings intro), syntaxForm, libExportNs, libExportWs, shareWs, shareFile, shareCode, newNameHint, newClsHint, qrIntro; dismissing syntaxForm hides it, stores it under app.dismissedExplanations.v1, and lists it in Docs; Restore brings it back; dismissing Autostyle from the Workbench hides the Settings intro too and lists once; the large-import duplicate note is gone and the Workbench autostyle note no longer duplicates the Settings intro",
      run: function (reg) {
        var fails = [];
        var keys = ["workbench", "artifacts", "parmHint", "autostyle", "syntaxForm", "libExportNs", "libExportWs", "shareWs", "shareFile", "shareCode", "newNameHint", "newClsHint", "qrIntro"];
        keys.forEach(function (k) {
          if (!document.querySelector('[data-dismiss-expl="' + k + '"]')) fails.push("no Dismiss button for " + k);
        });
        if ((document.body.textContent || "").indexOf("Pick a .csv file, check it, then run the deck check") >= 0) fails.push("the large-import duplicate view-note is still on the page");
        var asNote = document.getElementById("asNote");
        if (asNote && (asNote.textContent || "").indexOf("Pressing Apply autostyle restyles") >= 0) fails.push("the Workbench autostyle note still duplicates the Settings intro");
        var syn = document.querySelector('[data-dismiss-block="syntaxForm"]');
        var synBtn = document.querySelector('[data-dismiss-expl="syntaxForm"]');
        var settingsIntro = document.getElementById("settingsAutostyleIntro");
        var asBtn = asNote ? asNote.querySelector('[data-dismiss-expl="autostyle"]') : null;
        if (!syn || !synBtn || !settingsIntro || !asBtn) {
          fails.push("dismiss sweep targets missing (syntaxForm block/button, settings intro, or autostyle button)");
          return { pass: false, actual: fails.join(" · ") };
        }
        function storedList() {
          try { return JSON.parse(localStorage.getItem("app.dismissedExplanations.v1") || "[]"); } catch (e) { return []; }
        }
        var startStored = storedList();
        try {
          synBtn.click();
          if (!syn.hidden) fails.push("dismissing syntaxForm did not hide it");
          if (storedList().indexOf("syntaxForm") < 0) fails.push("syntaxForm not in app.dismissedExplanations.v1 after dismiss");
          var listed = document.querySelector('[data-restore-expl="syntaxForm"]');
          if (!listed) fails.push("syntaxForm not listed in Docs after dismiss");
          else {
            listed.click();
            if (syn.hidden) fails.push("Restore did not bring syntaxForm back");
            if (storedList().indexOf("syntaxForm") >= 0) fails.push("syntaxForm still stored after restore");
          }
          asBtn.click();
          if (!asNote.hidden) fails.push("dismissing Autostyle did not hide the Workbench note");
          if (!settingsIntro.hidden) fails.push("dismissing Autostyle from the Workbench did not hide the Settings intro");
          if (document.querySelectorAll('[data-restore-expl="autostyle"]').length !== 1) fails.push("autostyle is not listed exactly once in Docs after dismiss");
          var autoRestore = document.querySelector('[data-restore-expl="autostyle"]');
          if (!autoRestore) fails.push("autostyle not listed in Docs after dismiss");
          else {
            autoRestore.click();
            if (settingsIntro.hidden || asNote.hidden) fails.push("Restore did not bring both Autostyle blocks back");
          }
        } finally {
          /* Leave the app exactly as found: restore the stored list
             to what it was before this test, show the blocks, then
             let the dismissed-explanations list re-hide just the
             ones that were already dismissed. */
          try { localStorage.setItem("app.dismissedExplanations.v1", JSON.stringify(startStored)); } catch (e) { /* best-effort cleanup */ }
          [syn, settingsIntro, asNote].forEach(function (el) { if (el) el.hidden = false; });
          try { document.dispatchEvent(new CustomEvent("tlrm:dismissed-changed")); } catch (e) { /* no listener */ }
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join(" · ") : "13 new dismiss keys present; syntaxForm dismiss/store/list/restore works; autostyle dismisses both blocks, lists once, restores both" };
      }
    },
    {
      name: "UI streamline: the download bar has a per-download Dismiss — it hides this bar and returns on the next download",
      expected: "offerDownload shows the bar with a Dismiss button; Dismiss hides it; a later download shows it again; Save again is still there",
      run: function (reg) {
        var fails = [];
        var bar = document.getElementById("downloadBar");
        var dis = document.getElementById("downloadDismissBtn");
        if (!bar || !dis) return { pass: false, actual: "download bar or its Dismiss button is missing" };
        if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return { pass: false, actual: "URL.createObjectURL is not available in this browser" };
        var prevDl = (typeof lastDownload !== "undefined") ? lastDownload : null;
        var prevHidden = bar.hidden;
        /* A real offerDownload performs a real anchor download — and the
           golden tests auto-run on page load, so calling it here used to
           download probe.txt / probe2.txt on every refresh. Stub the
           anchor step for the duration of this test only: the bar, the
           Dismiss button, and Save again are still exercised for real,
           and the stub count proves offerDownload still attempts the
           download step. Restored in finally. */
        var prevAnchorClick = window.downloadAnchorClick;
        var anchorCalls = [];
        window.downloadAnchorClick = function (url, filename) { anchorCalls.push(filename); };
        try {
          offerDownload(new Blob(["probe"], { type: "text/plain;charset=utf-8" }), "probe.txt");
          if (bar.hidden) fails.push("bar did not appear after a download");
          if (anchorCalls.length !== 1 || anchorCalls[0] !== "probe.txt") fails.push("offerDownload did not attempt the probe.txt download step");
          dis.click();
          if (!bar.hidden) fails.push("Dismiss did not hide the bar");
          offerDownload(new Blob(["probe2"], { type: "text/plain;charset=utf-8" }), "probe2.txt");
          if (bar.hidden) fails.push("bar did not return on the next download");
          if (anchorCalls.length !== 2 || anchorCalls[1] !== "probe2.txt") fails.push("offerDownload did not attempt the probe2.txt download step");
          if (!document.getElementById("downloadSaveAgainBtn")) fails.push("Save again button is gone");
        } finally {
          if (typeof prevAnchorClick === "function") window.downloadAnchorClick = prevAnchorClick;
          try { if (typeof revokeLastDownloadUrl === "function") revokeLastDownloadUrl(); } catch (e) { /* best-effort */ }
          lastDownload = prevDl;
          downloadBarDismissed = false;
          bar.hidden = prevHidden;
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join(" · ") : "bar shows on download, Dismiss hides it, next download shows it again, Save again intact" };
      }
    },
    {
      name: "UI streamline: main tabs show an icon with the name on wide views, keep the full name for assistive tech, and still switch views",
      expected: "five tabs, each with an icon, a label span with the full view name, and an aria-label with the full name; the Settings tab uses a gear; switching to Docs and back to Library shows the right panel",
      run: function (reg) {
        var fails = [];
        var want = { library: "Library", workbench: "Workbench", artifacts: "Artifacts", docs: "Docs", settings: "Settings" };
        var tabs = document.querySelectorAll(".view-tab");
        if (tabs.length !== 5) fails.push("found " + tabs.length + " tabs, want 5");
        tabs.forEach(function (b) {
          var v = b.getAttribute("data-view");
          var icon = b.querySelector(".tab-icon");
          var label = b.querySelector(".tab-label");
          if (!icon || !(icon.textContent || "").trim()) fails.push(v + ": no tab icon");
          if (!label || (label.textContent || "").trim() !== want[v]) fails.push(v + ": label is '" + (label ? label.textContent : "") + "'");
          if (b.getAttribute("aria-label") !== want[v]) fails.push(v + ": aria-label is '" + b.getAttribute("aria-label") + "'");
        });
        var settingsIcon = document.querySelector('[data-view="settings"] .tab-icon');
        if (!settingsIcon || (settingsIcon.textContent || "").indexOf("⚙") < 0) fails.push("Settings tab icon is not a gear");
        var startBtn = document.querySelector(".view-tab.active");
        var startView = startBtn ? startBtn.getAttribute("data-view") : "library";
        var docsBtn = document.querySelector('[data-view="docs"]');
        var libBtn = document.querySelector('[data-view="library"]');
        if (docsBtn && libBtn) {
          docsBtn.click();
          if (document.getElementById("view-docs").hidden || !document.getElementById("view-library").hidden) fails.push("switching to Docs did not show the Docs panel");
          libBtn.click();
          if (document.getElementById("view-library").hidden || !document.getElementById("view-docs").hidden) fails.push("switching back to Library did not restore it");
          var backBtn = document.querySelector('[data-view="' + startView + '"]');
          if (backBtn) backBtn.click();
        } else fails.push("Docs/Library tab buttons missing");
        return { pass: fails.length === 0, actual: fails.length ? fails.join(" · ") : "5 tabs with icons, labels, and aria-labels; gear on Settings; Docs ↔ Library switching works" };
      }
    },
    {
      name: "Decision 22: block calls — multi-line call, list, and row, arguments and items one per line, same AST as the single-line form",
      expected: "a call, a list, and a row each spread over lines (with a blank line and a comment inside the list, and brackets inside a string literal) give count 3, nums [3, 4, 3], total 6, label \"({[\"; the parsed body is identical to the single-line spelling once line numbers are stripped; the probe transpiles to C#, Python, Java, and JavaScript; a choice line inside the argument list still errors (Decision 18b restriction unchanged)",
      run: function (reg) {
        var fails = [];
        var multi = "ns demo\nmapp d22_calls\n  in str txt\n  out int count, lst int nums, int total, str label\n" +
          "  got = demo.count_words(\n    txt: txt\n  )\n  count = got.count\n" +
          "  nums = [\n    count,\n\n    # one more\n    count + 1,\n    3\n  ]\n" +
          "  row1 = new d\n    a as nums[0]\n    b2 as nums[2]\n  b\n  total = row1.a + row1.b2\n" +
          "  label = \"({[\"\n  ret\n";
        var single = "ns demo\nmapp d22_calls\n  in str txt\n  out int count, lst int nums, int total, str label\n" +
          "  got = demo.count_words(txt: txt)\n  count = got.count\n  nums = [count, count + 1, 3]\n" +
          "  row1 = new d a as nums[0] b2 as nums[2] b\n  total = row1.a + row1.b2\n  label = \"({[\"\n  ret\n";
        try {
          var b = runProbe(reg, multi, { txt: "one two three" }).bundle;
          if (b.count !== 3 || !eq(b.nums, [3, 4, 3]) || b.total !== 6 || b.label !== "({[")
            fails.push("bundle: " + JSON.stringify(b));
        } catch (e) { fails.push("multi-line probe threw: " + e.message); }
        function stripLines(v) {
          if (Array.isArray(v)) return v.map(stripLines);
          if (v && typeof v === "object") {
            var o = {};
            Object.keys(v).forEach(function (k) { if (k !== "line") o[k] = stripLines(v[k]); });
            return o;
          }
          return v;
        }
        try {
          var a1 = stripLines(parseFile(multi).body), a2 = stripLines(parseFile(single).body);
          if (!eq(a1, a2)) fails.push("AST differs from the single-line form");
        } catch (e) { fails.push("AST compare threw: " + e.message); }
        try {
          var entry = parseFile(multi);
          ["cs", "py", "java", "js"].forEach(function (lang) {
            var code = transpileFile(entry, lang, reg).code;
            if (!code || !code.trim().length) fails.push(lang + " output empty");
          });
        } catch (e) { fails.push("transpile threw: " + e.message); }
        var choiceErr = probeError(reg, "ns demo\nmapp d22_choice\n  in str txt\n  out int r\n  got = demo.count_words(\n    txt: txt,\n    choice \"a\"\n  )\n  r = got.count\n  ret\n", { txt: "one" });
        if (!choiceErr) fails.push("a choice line inside a call did not error");
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "count 3 · nums [3, 4, 3] · total 6 · label \"({[\" untouched · AST identical to single-line · all four targets emit · choice inside a call still errors" };
      }
    },
    {
      name: "Decision 22: alpha block calls — q/p call, u/n list, and d/b row across lines; single-letter ports n / d / b still work",
      expected: "the alpha spelling of the block-call probe gives count 3, nums [3, 4, 3], total 6; a probe with ports named n and d and an out named b, a row field named n read back as row1.n, gives b = 7",
      run: function (reg) {
        var fails = [];
        var alpha = "ns demo\nmapp d22_alpha_calls\n  in str txt\n  out int count, lst int nums, int total\n" +
          "  got as demo dt count_words q\n    txt to txt\n  p\n  count as got dt count\n" +
          "  nums as u\n    count cm\n    count ad 1 cm\n    3\n  n\n" +
          "  row1 as new d\n    a as nums at 0\n    b2 as nums at 2\n  b\n  total as row1 dt a ad row1 dt b2\n  ret\n";
        try {
          var b = runProbe(reg, alpha, { txt: "one two three" }).bundle;
          if (b.count !== 3 || !eq(b.nums, [3, 4, 3]) || b.total !== 6) fails.push("alpha bundle: " + JSON.stringify(b));
        } catch (e) { fails.push("alpha probe threw: " + e.message); }
        try {
          var nb = runProbe(reg, "ns demo\nmapp d22_names\n  in int n, int d\n  out int b\n  row1 = new d n as n cost as d b\n  b = row1.n + row1.cost\n  ret\n", { n: 3, d: 4 }).bundle;
          if (nb.b !== 7) fails.push("n/d/b bundle: " + JSON.stringify(nb));
        } catch (e) { fails.push("n/d/b probe threw: " + e.message); }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "alpha q/p · u/n · d/b across lines: count 3, nums [3, 4, 3], total 6 · ports n / d, out b, field row1.n: b = 7" };
      }
    },
    {
      name: "Decision 22: bracket blocks for if / els, whl, feh, for, try / cth / fin, and swi / cas / def",
      expected: "one probe using a bracket block for every construct gives r = 11130 for x = 1 (feh +6, for +20, whl to 30, cas 1 +100, cth +1000, fin +10000) and r = 11230 for x = 9 (def +200 instead); an if / els if / els chain in brackets picks the middle arm for x = 3",
      run: function (reg) {
        var fails = [];
        var src = "ns demo\nmapp d22_blocks\n  in int x\n  out int r\n  r = 0\n" +
          "  feh i in [1, 2, 3] {\n    r = r + i\n  }\n" +
          "  for j as 0, j lt 2, j inc {\n    r = r + 10\n  }\n" +
          "  whl r lt 30 {\n    r = r + 1\n  }\n" +
          "  swi x {\n    cas 1 {\n      r = r + 100\n    }\n    def {\n      r = r + 200\n    }\n  }\n" +
          "  try {\n    thr \"boom\"\n  } cth err {\n    r = r + 1000\n  } fin {\n    r = r + 10000\n  }\n  ret\n";
        try {
          var b1 = runProbe(reg, src, { x: 1 }).bundle;
          if (b1.r !== 11130) fails.push("x=1: r=" + b1.r + ", want 11130");
          var b9 = runProbe(reg, src, { x: 9 }).bundle;
          if (b9.r !== 11230) fails.push("x=9: r=" + b9.r + ", want 11230");
        } catch (e) { fails.push("bracket-block probe threw: " + e.message); }
        try {
          var chain = runProbe(reg, "ns demo\nmapp d22_chain\n  in int x\n  out int r\n  if x gt 5 {\n    r = 1\n  } els if x gt 0 {\n    r = 2\n  } els {\n    r = 3\n  }\n  ret\n", { x: 3 }).bundle;
          if (chain.r !== 2) fails.push("els if chain: r=" + chain.r + ", want 2");
        } catch (e) { fails.push("els if probe threw: " + e.message); }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "feh / for / whl / swi+cas+def / try+cth+fin bracket blocks: r = 11130 (x=1), 11230 (x=9) · if / els if / els brackets pick arm 2" };
      }
    },
    {
      name: "Decision 22: alpha bracket blocks d … b for every construct, and bracket get bodies in a class file",
      expected: "the alpha spelling of the every-construct probe gives r = 11130 for x = 1; a class with get expensive { ret … } and get cheap d ret … b reads expensive = true and cheap = false at cost 150",
      run: function (reg) {
        var fails = [];
        var src = "ns demo\nmapp d22_alpha_blocks\n  in int x\n  out int r\n  r as 0\n" +
          "  feh i in u 1 cm 2 cm 3 n d\n    r as r ad i\n  b\n" +
          "  for j as 0 cm j lt 2 cm j inc d\n    r as r ad 10\n  b\n" +
          "  whl r lt 30 d\n    r as r ad 1\n  b\n" +
          "  swi x d\n    cas 1 d\n      r as r ad 100\n    b\n    def d\n      r as r ad 200\n    b\n  b\n" +
          "  try d\n    thr qu boom qu\n  b cth err d\n    r as r ad 1000\n  b fin d\n    r as r ad 10000\n  b\n  ret\n";
        try {
          var b = runProbe(reg, src, { x: 1 }).bundle;
          if (b.r !== 11130) fails.push("alpha blocks: r=" + b.r + ", want 11130");
        } catch (e) { fails.push("alpha blocks threw: " + e.message); }
        var reg2 = {};
        Object.keys(reg).forEach(function (k) { reg2[k] = reg[k]; });
        try {
          var cls = parseFile("ns demo\ncls D22Thing\n  in int cost\n  get expensive {\n    ret cost gte 100\n  }\n  get cheap d\n    ret cost lt 10\n  b\n");
          reg2[cls.id] = cls;
          var gb = runProbe(reg2, "ns demo\nmapp d22_get\n  in int c\n  out bln e, bln ch\n  thing = new demo.D22Thing(cost: c)\n  e = thing.expensive\n  ch = thing.cheap\n  ret\n", { c: 150 }).bundle;
          if (gb.e !== true || gb.ch !== false) fails.push("get bundle: " + JSON.stringify(gb));
        } catch (e) { fails.push("get probe threw: " + e.message); }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "alpha d…b feh / for / whl / swi+cas+def / try+cth+fin: r = 11130 · get { } and get d…b: expensive true, cheap false at cost 150" };
      }
    },
    {
      name: "Decision 22: nested bracket blocks, mixed indentation and brackets, empty blocks, opener on its own line, no indentation inside brackets",
      expected: "nested if/whl/if brackets give r = 12 for x = 3; a bracket block holding an indented if/els and an indented if holding bracket arms both give r = 2 for x = 3; empty { } / d b arms leave r = 5; an opener alone on the line after its header and statements with no indentation inside brackets both pick the els arm r = 2 for x = 0",
      run: function (reg) {
        var fails = [];
        function check(label, src, args, want) {
          try {
            var b = runProbe(reg, src, args).bundle;
            if (b.r !== want) fails.push(label + ": r=" + b.r + ", want " + want);
          } catch (e) { fails.push(label + " threw: " + e.message); }
        }
        var H = "ns demo\nmapp d22_mix\n  in int x\n  out int r\n";
        check("nested", H + "  r = 0\n  if x gt 0 {\n    whl r lt x {\n      if r eq 2 {\n        r = r + 10\n      } els {\n        r = r + 1\n      }\n    }\n  }\n  ret\n", { x: 3 }, 12);
        check("bracket outer, indented inner", H + "  if x gt 0 {\n    if x gt 5\n      r = 1\n    els\n      r = 2\n  }\n  ret\n", { x: 3 }, 2);
        check("indented outer, bracket inner", H + "  if x gt 0\n    if x gt 5 {\n      r = 1\n    } els {\n      r = 2\n    }\n  els\n    r = 3\n  ret\n", { x: 3 }, 2);
        check("empty blocks", H + "  r = 5\n  if x gt 0 {} els {}\n  if x gt 0 d b els d b\n  ret\n", { x: 1 }, 5);
        check("opener on its own line", H + "  if x gt 0\n  {\n    r = 1\n  }\n  els\n  d\n    r as 2\n  b\n  ret\n", { x: 0 }, 2);
        check("no indentation inside", H + "  if x gt 0 {\nr = 1\n} els {\nr = 2\n}\n  ret\n", { x: 0 }, 2);
        check("swi indented, cas bracket", H + "  swi x\n    cas 1 {\n      r = 10\n    }\n    def\n      r = 30\n  ret\n", { x: 9 }, 30);
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "nested brackets r = 12 · mixed both ways r = 2 · empty { } and d b leave r = 5 · opener on its own line and unindented bracket body pick r = 2 · indented swi with bracket cas picks def r = 30" };
      }
    },
    {
      name: "Decision 22: an unbalanced bracket errors naming the line where it opened; autostyle syntax form converts bracket blocks alpha ↔ symbol",
      expected: "a missing ) errors at the call's opening line (stage parse, token '('), a missing } at the if line, a missing alpha n at the u line, a mismatched ] names the '(' line, and a stray } errors at its own line; syntax form symbol turns if x d … b els d … b into { … } els { … } and alpha converts it back byte-for-byte, and the converted source parses and runs",
      run: function (reg) {
        var fails = [];
        var H = "ns demo\nmapp d22_err\n  in int x\n  out int r\n";
        function errOf(src) { try { parseFile(src); return null; } catch (e) { return e; } }
        var cases = [
          ["missing )", H + "  got = demo.count_words(\n    txt: \"one\"\n  r = got.count\n  ret\n", 5, "("],
          ["missing }", H + "  if x gt 0 {\n    r = 1\n  ret\n", 5, "{"],
          ["missing alpha n", H + "  nums as u\n    1 cm\n    2\n  r as nums dt len\n  ret\n", 5, "u"],
          ["mismatched ]", H + "  r = demo.count_words(txt: \"one\"]\n  ret\n", 5, "("],
          ["stray }", H + "  r = 1\n  }\n  ret\n", 6, "}"]
        ];
        cases.forEach(function (c) {
          var e = errOf(c[1]);
          if (!e) { fails.push(c[0] + ": no error"); return; }
          if (e.csLine !== c[2]) fails.push(c[0] + ": csLine " + e.csLine + ", want " + c[2] + " (" + e.message + ")");
          if (e.stage !== "parse") fails.push(c[0] + ": stage " + e.stage + ", want parse");
          if (e.csToken !== c[3]) fails.push(c[0] + ": token " + JSON.stringify(e.csToken) + ", want " + JSON.stringify(c[3]));
          if (c[0] !== "stray }" && e.message.indexOf("opened on line " + c[2]) < 0)
            fails.push(c[0] + ": message does not name the opening line: " + e.message);
        });
        var alphaSrc = "ns demo\nmapp d22_form\n  in int x\n  out int r\n  if x gt 0 d\n    r as 1\n  b els d\n    r as 2\n  b\n  ret\n";
        var sym = applyAutostyleToSource(alphaSrc, { ns: "off", mapp: "off", pipp: "off", cls: "off", variable: "off", syntax: "off", syntaxForm: "symbol" });
        var wantSym = "ns demo\nmapp d22_form\n  in int x\n  out int r\n  if x > 0 {\n    r as 1\n  } els {\n    r as 2\n  }\n  ret\n";
        if (sym !== wantSym) fails.push("alpha → symbol: " + JSON.stringify(sym));
        var back = applyAutostyleToSource(sym, { ns: "off", mapp: "off", pipp: "off", cls: "off", variable: "off", syntax: "off", syntaxForm: "alpha" });
        if (back !== alphaSrc) fails.push("symbol → alpha round trip: " + JSON.stringify(back));
        try {
          var b = runProbe(reg, sym, { x: 0 }).bundle;
          if (b.r !== 2) fails.push("converted source runs r=" + b.r + ", want 2");
        } catch (e) { fails.push("converted source threw: " + e.message); }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "missing ) / } / n and mismatched ] error at the opening line, stage parse, naming the opener · stray } errors at its line · autostyle d…b ↔ { } round-trips byte-for-byte and the converted source runs r = 2" };
      }
    },
    {
      name: "Decision 20: inferred constructors — parameterless fills defaults, full takes every field",
      expected: "new demo.Counter() gives count 0 (explicit default), label \"\", active fal, tags [], meta {}, ratio 0 (primitive defaults); new cards.Card() gives name \"\" / cost 0; the full constructor works named and positional; a partial construction errors naming the missing required field and both constructors; a class-typed field fills from its class's parameterless constructor; the Counter cls file transpiles to all four targets with real constructors (C# / Java), a dispatching __init__ (Python), and a dispatching constructor (JavaScript), and no standalone sys",
      run: function (reg) {
        var fails = [];
        var reg2 = {};
        Object.keys(reg).forEach(function (k) { reg2[k] = reg[k]; });
        var counter = parseFile("ns demo\ncls Counter\n  in int count = 0\n  in str label\n  in bln active\n  in lst str tags\n  in row meta\n  in dbl ratio\n");
        reg2[counter.id] = counter;
        var holder = parseFile("ns demo\ncls Holder\n  in demo.Counter counter\n  in str name\n");
        reg2[holder.id] = holder;
        function probe(body) { return "ns demo\nmapp d20_probe\n  out any c\n" + body + "  ret\n"; }
        try {
          var b0 = runProbe(reg2, probe("  c = new demo.Counter()\n"), {}).bundle;
          var want0 = { __cls: "demo.Counter", __v: 1, count: 0, label: "", active: false, tags: [], meta: {}, ratio: 0 };
          if (!eq(b0.c, want0)) fails.push("Counter() = " + JSON.stringify(b0.c));
          var bCard = runProbe(reg2, probe("  c = new cards.Card()\n"), {}).bundle;
          if (!eq(bCard.c, { __cls: "cards.Card", __v: 1, name: "", cost: 0 })) fails.push("Card() = " + JSON.stringify(bCard.c));
          var bFull = runProbe(reg2, probe("  c = new demo.Counter(count: 3, label: \"x\", active: tru, tags: [\"a\"], meta: new d k as 1 b, ratio: 1.5)\n"), {}).bundle;
          if (!(bFull.c.count === 3 && bFull.c.label === "x" && bFull.c.active === true && eq(bFull.c.tags, ["a"]) && bFull.c.meta.k === 1 && bFull.c.ratio === 1.5))
            fails.push("Counter full named = " + JSON.stringify(bFull.c));
          var bPos = runProbe(reg2, probe("  c = new cards.Card(\"Relic\", 9)\n"), {}).bundle;
          if (!(bPos.c.name === "Relic" && bPos.c.cost === 9)) fails.push("Card positional = " + JSON.stringify(bPos.c));
          var bHolder = runProbe(reg2, probe("  c = new demo.Holder()\n"), {}).bundle;
          if (!(bHolder.c.counter && bHolder.c.counter.__cls === "demo.Counter" && bHolder.c.counter.count === 0 && bHolder.c.name === ""))
            fails.push("Holder() = " + JSON.stringify(bHolder.c));
          /* Two parameterless instances never share a default list. */
          var bShare = runProbe(reg2, "ns demo\nmapp d20_share\n  out int n\n  a = new demo.Counter()\n  tags = a.tags\n  tags app \"x\"\n  b = new demo.Counter()\n  n = b.tags.len\n  ret\n", {}).bundle;
          if (bShare.n !== 0) fails.push("default tags shared between instances: second Counter has " + bShare.n + " tags");
        } catch (e) { fails.push("inferred probe threw: " + e.message); }
        var partial = probeError(reg2, probe("  c = new demo.Counter(label: \"x\")\n"), {});
        if (!partial) fails.push("partial construction did not error");
        else if (partial.message.indexOf("missing the required field 'count'") < 0 && partial.message.indexOf("missing the required field") < 0)
          fails.push("partial error does not name the missing field: " + partial.message);
        else if (partial.message.indexOf("new demo.Counter()") < 0 || partial.message.indexOf("new demo.Counter(int count") < 0)
          fails.push("partial error does not name both constructors: " + partial.message);
        var scan = sysScan(reg2, "demo.Counter");
        if (scan) fails.push("Counter transpile/sys scan: " + scan);
        try {
          var cs = transpileFile(counter, "cs", reg2).code;
          var java = transpileFile(counter, "java", reg2).code;
          var py = transpileFile(counter, "py", reg2).code;
          var js = transpileFile(counter, "js", reg2).code;
          if (cs.indexOf("public Counter()") < 0 || cs.indexOf("public Counter(int count, string label, bool active") < 0)
            fails.push("C# real constructors missing");
          if (java.indexOf("public Counter()") < 0 || java.indexOf("public Counter(int count, String label, boolean active") < 0)
            fails.push("Java real constructors missing");
          if (py.indexOf("class demo_Counter:") < 0 || py.indexOf("def __init__(self, *args, **kwargs):") < 0)
            fails.push("Python __init__ dispatch missing");
          if (js.indexOf("class demo_Counter {") < 0 || js.indexOf("constructor(...args)") < 0)
            fails.push("JavaScript constructor dispatch missing");
          if (cs.indexOf("CounterMake(") < 0 || py.indexOf("def demo_Counter_make(") < 0 || js.indexOf("function demo_Counter_make(") < 0)
            fails.push("full-constructor factory missing in a target");
        } catch (e) { fails.push("Counter transpile threw: " + e.message); }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "Counter() defaults (explicit + primitive) · Card() name \"\" cost 0 · full named + positional · Holder() nested parameterless · default lists unshared · partial errors naming field + both constructors · real C#/Java constructors, Python __init__ and JS constructor dispatch, factories, no standalone sys" };
      }
    },
    {
      name: "Decision 20: declared signatures replace both inferred constructors",
      expected: "Thing declaring new Thing(int a) and new Thing(int a, str b) constructs by subset with omitted fields defaulting (b \"\", c 7); new demo.Thing() and the full three-field construction are check errors naming the constructors that exist, in the interpreter and the transpiler; a declared parameterless signature alongside a subset both work; Pair's new Pair(int a) / new Pair(int b) is ambiguous positionally and picked by name; a signature naming a non-field, a wrong type, a duplicate, or the wrong class name is a check error; alpha signature lines parse; the Thing cls file transpiles to all four targets with no standalone sys",
      run: function (reg) {
        var fails = [];
        var reg2 = {};
        Object.keys(reg).forEach(function (k) { reg2[k] = reg[k]; });
        var thing = parseFile("ns demo\ncls Thing\n  in int a\n  in str b\n  in int c = 7\n  new Thing(int a)\n  new Thing(int a, str b)\n");
        reg2[thing.id] = thing;
        var pair = parseFile("ns demo\ncls Pair\n  in int a\n  in int b\n  new Pair(int a)\n  new Pair(int b)\n");
        reg2[pair.id] = pair;
        var both = parseFile("ns demo\ncls Both\n  in int a\n  in str b\n  new Both()\n  new Both(int a)\n");
        reg2[both.id] = both;
        function probe(body) { return "ns demo\nmapp d20_decl_probe\n  out any t\n" + body + "  ret\n"; }
        try {
          var b1 = runProbe(reg2, probe("  t = new demo.Thing(5)\n"), {}).bundle;
          if (!eq(b1.t, { __cls: "demo.Thing", __v: 1, a: 5, b: "", c: 7 })) fails.push("Thing(5) = " + JSON.stringify(b1.t));
          var b2 = runProbe(reg2, probe("  t = new demo.Thing(b: \"x\", a: 2)\n"), {}).bundle;
          if (!(b2.t.a === 2 && b2.t.b === "x" && b2.t.c === 7)) fails.push("Thing named = " + JSON.stringify(b2.t));
          var b3 = runProbe(reg2, probe("  t = new demo.Both()\n"), {}).bundle;
          if (!(b3.t.a === 0 && b3.t.b === "")) fails.push("Both() = " + JSON.stringify(b3.t));
          var b4 = runProbe(reg2, probe("  t = new demo.Both(4)\n"), {}).bundle;
          if (!(b4.t.a === 4 && b4.t.b === "")) fails.push("Both(4) = " + JSON.stringify(b4.t));
          var b5 = runProbe(reg2, probe("  t = new demo.Pair(b: 5)\n"), {}).bundle;
          if (!(b5.t.a === 0 && b5.t.b === 5)) fails.push("Pair(b: 5) = " + JSON.stringify(b5.t));
        } catch (e) { fails.push("declared probe threw: " + e.message); }
        var noParamless = probeError(reg2, probe("  t = new demo.Thing()\n"), {});
        if (!noParamless) fails.push("Thing() did not error");
        else if (noParamless.message.indexOf("no parameterless constructor") < 0 || noParamless.message.indexOf("new demo.Thing(int a)") < 0 || noParamless.message.indexOf("new demo.Thing(int a, str b)") < 0)
          fails.push("Thing() error does not name the constructors that exist: " + noParamless.message);
        var full = probeError(reg2, probe("  t = new demo.Thing(a: 1, b: \"x\", c: 9)\n"), {});
        if (!full) fails.push("Thing full construction did not error");
        else if (full.message.indexOf("does not match any constructor") < 0 || full.message.indexOf("new demo.Thing(int a)") < 0)
          fails.push("Thing full error does not name the constructors: " + full.message);
        var amb = probeError(reg2, probe("  t = new demo.Pair(5)\n"), {});
        if (!amb) fails.push("Pair(5) did not error as ambiguous");
        else if (amb.message.indexOf("ambiguous") < 0 || amb.message.indexOf("new demo.Pair(int a)") < 0 || amb.message.indexOf("new demo.Pair(int b)") < 0)
          fails.push("Pair(5) error is not the ambiguity error naming both: " + amb.message);
        /* The transpiler refuses the same constructions. */
        ["  t = new demo.Thing()\n", "  t = new demo.Pair(5)\n"].forEach(function (body) {
          try { transpileFile(parseFile(probe(body)), "js", reg2); fails.push("transpiler accepted: " + body.trim()); }
          catch (e) { if (e.message.indexOf("constructor") < 0) fails.push("transpiler error does not mention constructors: " + e.message); }
        });
        /* Signature declaration errors. */
        function parseErr(src) { try { parseFile(src); return null; } catch (e) { return e; } }
        var eField = parseErr("ns demo\ncls Bad1\n  in int a\n  new Bad1(int z)\n");
        if (!eField || eField.message.indexOf("no field named 'z'") < 0) fails.push("non-field parameter: " + (eField ? eField.message : "no error"));
        var eType = parseErr("ns demo\ncls Bad2\n  in int a\n  new Bad2(str a)\n");
        if (!eType || eType.message.indexOf("field is int a") < 0) fails.push("wrong-type parameter: " + (eType ? eType.message : "no error"));
        var eDup = parseErr("ns demo\ncls Bad3\n  in int a\n  new Bad3(int a)\n  new Bad3(int a)\n");
        if (!eDup || eDup.message.indexOf("twice") < 0) fails.push("duplicate signature: " + (eDup ? eDup.message : "no error"));
        var eName = parseErr("ns demo\ncls Bad4\n  in int a\n  new Other(int a)\n");
        if (!eName || eName.message.indexOf("new Bad4") < 0) fails.push("wrong class name: " + (eName ? eName.message : "no error"));
        try {
          var alpha = parseFile("ns demo\ncls Alpha\n  in int a\n  in str b\n  new Alpha q int a p\n");
          if (!alpha.ctors || alpha.ctors.length !== 1 || alpha.ctors[0].params[0].name !== "a")
            fails.push("alpha signature did not parse: " + JSON.stringify(alpha.ctors));
        } catch (e) { fails.push("alpha signature threw: " + e.message); }
        /* Renaming the class renames it in its signatures too, and
           autostyle takes the signature's class name as a cls name
           (not a mapp name) and converts the parentheses in alpha
           form. */
        var renamed = rewriteHeader("ns demo\ncls Thing\n  in int a\n  new Thing(int a)\n  new Thing q p\n", "cls", "demo.Gadget");
        if (renamed.indexOf("cls Gadget") < 0 || renamed.indexOf("new Gadget(int a)") < 0 || renamed.indexOf("new Gadget q p") < 0)
          fails.push("rename did not carry into signatures: " + JSON.stringify(renamed));
        var styled = applyAutostyleToSource("ns demo\ncls thing\n  in int a\n  new thing(int a)\n",
          { ns: "off", mapp: "off", pipp: "off", cls: "pascal", variable: "off", syntax: "off", syntaxForm: "asis" });
        if (styled.indexOf("cls Thing") < 0 || styled.indexOf("new Thing(int a)") < 0)
          fails.push("autostyle cls style did not reach the signature: " + JSON.stringify(styled));
        var alphaForm = applyAutostyleToSource("ns demo\ncls Thing\n  in int a\n  in str b\n  new Thing(int a, str b)\n",
          { ns: "off", mapp: "off", pipp: "off", cls: "off", variable: "off", syntax: "off", syntaxForm: "alpha" });
        if (alphaForm.indexOf("new Thing q int a cm str b p") < 0)
          fails.push("autostyle alpha form signature: " + JSON.stringify(alphaForm));
        var scan = sysScan(reg2, "demo.Thing");
        if (scan) fails.push("Thing transpile/sys scan: " + scan);
        try {
          var cs = transpileFile(thing, "cs", reg2).code;
          if (cs.indexOf("public Thing(int a)") < 0 || cs.indexOf("public Thing()") >= 0)
            fails.push("C# declared constructors wrong (subset present, parameterless absent expected)");
          var pairCs = transpileFile(pair, "cs", reg2).code;
          if (pairCs.indexOf("PairMake") < 0 || pairCs.indexOf("private Pair()") < 0)
            fails.push("C# colliding signatures should fall back to factories with the implicit constructor suppressed");
        } catch (e) { fails.push("Thing/Pair transpile threw: " + e.message); }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "subset construction defaults omitted fields · parameterless and full unoffered errors naming both signatures (interpreter + transpiler) · declared parameterless + subset both work · Pair ambiguous positionally, picked by name · declaration errors name the problem · alpha signature parses · four targets, no standalone sys, colliding C# signatures via factories" };
      }
    },
    {
      name: "Decision 20: a class-typed field with no parameterless constructor and no default is a check error",
      expected: "Inner declares only new Inner(int x); OuterBad declaring new OuterBad() while omitting its demo.Inner field errors naming the field and demo.Inner when constructed and when its cls file is transpiled; inferred Outer's parameterless construction errors the same way while its full construction works; an explicit default on the field covers it; transpiling Outer's cls file emits no parameterless factory and says why",
      run: function (reg) {
        var fails = [];
        var reg2 = {};
        Object.keys(reg).forEach(function (k) { reg2[k] = reg[k]; });
        var inner = parseFile("ns demo\ncls Inner\n  in int x\n  new Inner(int x)\n");
        reg2[inner.id] = inner;
        var outerBad = parseFile("ns demo\ncls OuterBad\n  in demo.Inner inner\n  in str name\n  new OuterBad()\n");
        reg2[outerBad.id] = outerBad;
        var outer = parseFile("ns demo\ncls Outer\n  in demo.Inner inner\n  in str name\n");
        reg2[outer.id] = outer;
        function probe(body) { return "ns demo\nmapp d20_outer_probe\n  out any t\n" + body + "  ret\n"; }
        var eBad = probeError(reg2, probe("  t = new demo.OuterBad()\n"), {});
        if (!eBad) fails.push("OuterBad() did not error");
        else if (eBad.message.indexOf("'inner'") < 0 || eBad.message.indexOf("demo.Inner") < 0 || eBad.message.indexOf("no parameterless constructor") < 0)
          fails.push("OuterBad() error does not name field and class: " + eBad.message);
        try { transpileFile(outerBad, "js", reg2); fails.push("transpiling OuterBad cls did not error"); }
        catch (e) { if (e.message.indexOf("'inner'") < 0 || e.message.indexOf("demo.Inner") < 0) fails.push("transpile OuterBad error: " + e.message); }
        var eOuter = probeError(reg2, probe("  t = new demo.Outer()\n"), {});
        if (!eOuter) fails.push("Outer() did not error");
        else if (eOuter.message.indexOf("'inner'") < 0 || eOuter.message.indexOf("demo.Inner") < 0)
          fails.push("Outer() error does not name field and class: " + eOuter.message);
        try {
          var bFull = runProbe(reg2, probe("  t = new demo.Outer(inner: new demo.Inner(x: 4), name: \"n\")\n"), {}).bundle;
          if (!(bFull.t.inner.x === 4 && bFull.t.name === "n")) fails.push("Outer full = " + JSON.stringify(bFull.t));
          var withDefault = parseFile("ns demo\ncls OuterDef\n  in demo.Inner inner = new demo.Inner(x: 1)\n  in str name\n  new OuterDef()\n");
          reg2[withDefault.id] = withDefault;
          var bDef = runProbe(reg2, probe("  t = new demo.OuterDef()\n"), {}).bundle;
          if (!(bDef.t.inner.x === 1 && bDef.t.name === "")) fails.push("OuterDef() = " + JSON.stringify(bDef.t));
          var outerJs = transpileFile(outer, "js", reg2).code;
          if (outerJs.indexOf("No parameterless constructor is emitted") < 0)
            fails.push("Outer cls transpile does not explain the missing parameterless constructor");
          if (outerJs.indexOf("function demo_Outer_make(inner, name)") < 0)
            fails.push("Outer full factory missing");
          ["cs", "java", "py", "js"].forEach(function (lang) {
            var code = transpileFile(outer, lang, reg2).code;
            if (!code.trim()) fails.push("Outer " + lang + " output empty");
          });
        } catch (e) { fails.push("outer probe threw: " + e.message); }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "declared signature omitting an uncoverable class field errors naming 'inner' + demo.Inner (construct + transpile) · inferred parameterless same error · full construction works · explicit field default covers it · Outer cls emits full factory only, with the reason" };
      }
    }    ,
    {
      name: "prev. fallback: demo.play advances turn by turn, Fresh run restarts, Clear history forgets",
      expected: "step 3 → total 3/turns 1, step 4 → total 7/turns 2 (prev.next), Fresh run step 9 → total 9/turns 1 with history intact, cleared store step 1 → total 1/turns 1",
      run: function (reg) {
        var fails = [];
        function ctx(store, extra) {
          var c = gtCtx(reg); c.warnings = []; c.workbenchId = "wb-test"; c.workbenchName = "Test bench";
          c.getPrev = store.get; c.putPrev = store.put; c.instances = []; c.instancePath = []; c.loopAllowance = {};
          if (extra) Object.keys(extra).forEach(function (k) { c[k] = extra[k]; });
          return c;
        }
        var store = makeMemoryPrevStore();
        var b1 = invoke(reg["demo.play"], named({ step: 3 }), ctx(store), 1);
        if (!(b1.next.total === 3 && b1.next.turns === 1)) fails.push("run1 " + JSON.stringify(b1.next));
        var b2 = invoke(reg["demo.play"], named({ step: 4 }), ctx(store), 1);
        if (!(b2.next.total === 7 && b2.next.turns === 2)) fails.push("run2 " + JSON.stringify(b2.next));
        var bf = invoke(reg["demo.play"], named({ step: 9 }), ctx(store, { freshPrev: true }), 1);
        if (!(bf.next.total === 9 && bf.next.turns === 1)) fails.push("fresh " + JSON.stringify(bf.next));
        var keys = Object.keys(store.data);
        if (keys.length !== 1 || keys[0] !== "wb-test|demo.play") fails.push("instance keys " + keys.join(","));
        if (!store.data[keys[0]] || store.data[keys[0]].label !== "Test bench · demo.play") fails.push("instance label " + JSON.stringify(store.data[keys[0]] && store.data[keys[0]].label));
        store.clear(keys[0]);
        var b3 = invoke(reg["demo.play"], named({ step: 1 }), ctx(store), 1);
        if (!(b3.next.total === 1 && b3.next.turns === 1)) fails.push("after clear " + JSON.stringify(b3.next));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "3/1 → 7/2 via prev.next ?? new demo.Counter() · Fresh run 9/1 · instance wb-test|demo.play labelled 'Test bench · demo.play' · clear → 1/1" };
      }
    },
    {
      name: "prev. snapshot is frozen at run start (prev.checked.bad vs this run's checked.bad)",
      expected: "run 1: prev bad = -1 (nul fallback), this run bad = 2; run 2 with a clean deck: prev bad = 2 (frozen), this run bad = 0",
      run: function (reg) {
        var fails = [];
        var reg2 = {}; Object.keys(reg).forEach(function (k) { reg2[k] = reg[k]; });
        reg2["demo.frozen_probe"] = parseFile(
          "ns demo\npipp frozen_probe\n  in str deck\n  out int prev_bad, int bad_now\n" +
          "  prev_bad = prev.checked.bad.len ?? 0 - 1\n" +
          "  checked = cards.validate_cards(csv: deck)\n" +
          "  bad_now = checked.bad.len\n  ret\n");
        function ctx(store) {
          var c = gtCtx(reg2); c.warnings = []; c.workbenchId = "wb-test"; c.workbenchName = "Test bench";
          c.getPrev = store.get; c.putPrev = store.put; c.instances = []; c.instancePath = []; c.loopAllowance = {};
          return c;
        }
        var store = makeMemoryPrevStore();
        var b1 = invoke(reg2["demo.frozen_probe"], named({ deck: SAMPLE_CSV }), ctx(store), 1);
        if (!(b1.prev_bad === -1 && b1.bad_now === 2)) fails.push("run1 " + JSON.stringify(b1));
        var b2 = invoke(reg2["demo.frozen_probe"], named({ deck: "name,cost,text,art\nEmber,3,x,e.png\n" }), ctx(store), 1);
        if (!(b2.prev_bad === 2 && b2.bad_now === 0)) fails.push("run2 " + JSON.stringify(b2));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "prev.checked.bad.len ?? -1: -1 then frozen 2 while checked.bad reruns to 0" };
      }
    },
    {
      name: "instance separation: two steps calling demo.play, and two workbenches, keep separate prev.",
      expected: "parent run 1: a total 3, b total 4; run 2: a total 6, b total 8; same pipp in another workbench starts at total 3",
      run: function (reg) {
        var fails = [];
        var reg2 = {}; Object.keys(reg).forEach(function (k) { reg2[k] = reg[k]; });
        reg2["demo.two_games"] = parseFile(
          "ns demo\npipp two_games\n  out int a_total, int b_total\n" +
          "  a = demo.play(step: 3)\n  b = demo.play(step: 4)\n" +
          "  a_total = a.next.total\n  b_total = b.next.total\n  ret\n");
        function ctx(store, wb) {
          var c = gtCtx(reg2); c.warnings = []; c.workbenchId = wb; c.workbenchName = wb;
          c.getPrev = store.get; c.putPrev = store.put; c.instances = []; c.instancePath = []; c.loopAllowance = {};
          return c;
        }
        var store = makeMemoryPrevStore();
        var b1 = invoke(reg2["demo.two_games"], [], ctx(store, "wb1"), 1);
        if (!(b1.a_total === 3 && b1.b_total === 4)) fails.push("run1 " + JSON.stringify(b1));
        var b2 = invoke(reg2["demo.two_games"], [], ctx(store, "wb1"), 1);
        if (!(b2.a_total === 6 && b2.b_total === 8)) fails.push("run2 " + JSON.stringify(b2));
        var b3 = invoke(reg2["demo.play"], named({ step: 3 }), ctx(store, "wb2"), 1);
        if (!(b3.next.total === 3 && b3.next.turns === 1)) fails.push("wb2 play " + JSON.stringify(b3.next));
        var keys = Object.keys(store.data).sort();
        ["wb1|demo.two_games", "wb1|demo.two_games/a/demo.play", "wb1|demo.two_games/b/demo.play", "wb2|demo.play"].forEach(function (k) {
          if (keys.indexOf(k) < 0) fails.push("missing instance " + k + " in " + keys.join(","));
        });
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "a 3→6, b 4→8 (call path a/b separates instances) · wb2 demo.play fresh 3/1 · keys " + keys.join(", ") };
      }
    },
    {
      name: "prev. checker: nonexistent, ambiguous, forward reference, prev. in a mapp, positional loop reference",
      expected: "each is a check error naming the problem; the unnamed-loop reference tells the user to name the loop",
      run: function (reg) {
        var fails = [];
        function err(src) {
          try {
            var c = gtCtx(reg); c.warnings = [];
            invoke(parseFile(src), src.indexOf("lst int moves") >= 0 ? named({ moves: [1] }) : [], c, 1);
            return null;
          } catch (e) { return e; }
        }
        var cases = [
          ["ns demo\npipp p1\n  out int x\n  x = prev.nope ?? 0\n  ret\n", "prev.nope does not exist"],
          ["ns demo\npipp p2\n  out int x\n  checked = cards.validate_cards(csv: \"a\")\n  x = prev.checked.nope ?? 0\n  ret\n", "prev.checked.nope does not exist"],
          ["ns demo\npipp p3\n  out any next, int x\n  next = demo.count_words(txt: \"a b\")\n  x = prev.next ?? 0\n  ret\n", "ambiguous"],
          ["ns demo\npipp p4\n  out int x\n  x = checked.bad.len\n  checked = cards.validate_cards(csv: \"a\")\n  ret\n", "not produced yet"],
          ["ns demo\nmapp p5\n  out int x\n  x = prev.x ?? 0\n  ret\n", "only available in a pipp"],
          ["ns demo\npipp p6\n  out int x\n  x = prev[0] ?? 0\n  ret\n", "name the loop"],
          ["ns demo\npipp p7\n  in lst int moves\n  out int x\n  feh(move in moves)\n    y = move\n  x = prev.y ?? 0\n  ret\n", "name the loop"]
        ];
        cases.forEach(function (cs, i) {
          var e = err(cs[0]);
          if (!e) fails.push("case " + (i + 1) + " did not error");
          else if (e.message.indexOf(cs[1]) < 0 && e.message.indexOf("must be named") < 0 && e.message.indexOf("Name the loop") < 0)
            fails.push("case " + (i + 1) + ": " + e.message);
          else if (e.stage !== "check") fails.push("case " + (i + 1) + " stage " + e.stage + ": " + e.message);
        });
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "7 check errors: nonexistent out/step artifact, ambiguous prev.next, forward reference, prev. in mapp, positional prev[0], unnamed-loop body reference" };
      }
    },
    {
      name: "pipp loops: whl / feh / for, named and unnamed, bracket and indented and alpha bodies, nesting",
      expected: "whl until is_done: total 12 in 4 turns; feh moves: 12; for sum 0..4 = 10; bracket + alpha forms agree; nested loops count 6",
      run: function (reg) {
        var fails = [];
        function ctx(store) {
          var c = gtCtx(reg); c.warnings = []; c.workbenchId = "wb-test"; c.workbenchName = "Test bench";
          c.getPrev = store.get; c.putPrev = store.put; c.instances = []; c.instancePath = []; c.loopAllowance = {};
          return c;
        }
        function run(src, args) {
          return invoke(parseFile(src), named(args || {}), ctx(makeMemoryPrevStore()), 1);
        }
        try {
          var bWhl = run("ns demo\npipp g1\n  out int total, int played\n  demo.Counter s as new demo.Counter()\n  turns = whl(s.is_done eq fal)\n    s = s.add(step: 3).next\n  total = s.total\n  played = turns.len\n  ret\n");
          if (!(bWhl.total === 12 && bWhl.played === 4)) fails.push("whl " + JSON.stringify(bWhl));
          var bFeh = run("ns demo\npipp g2\n  in lst int moves\n  out int total\n  demo.Counter s as new demo.Counter()\n  feh(move in moves) {\n    s = s.add(step: move).next\n  }\n  total = s.total\n  ret\n", { moves: [3, 4, 5] });
          if (bFeh.total !== 12) fails.push("feh bracket " + JSON.stringify(bFeh));
          var bFor = run("ns demo\npipp g3\n  out int total\n  int total2 as 0\n  turns = for(i as 0, i lt 5, i inc)\n    total2 = total2 + i\n  total = total2\n  ret\n");
          if (bFor.total !== 10) fails.push("for " + JSON.stringify(bFor));
          var bAlpha = run("ns demo\npipp g4\n  out int total\n  int acc as 0\n  turns as for q i as 0 cm i lt 5 cm i inc p d\n    acc as acc ad i\n  b\n  total as acc\n  ret\n");
          if (bAlpha.total !== 10) fails.push("alpha for " + JSON.stringify(bAlpha));
          var bNest = run("ns demo\npipp g5\n  out int total\n  int acc as 0\n  outer = for(i as 0, i lt 3, i inc)\n    inner = for(j as 0, j lt 2, j inc)\n      acc = acc + 1\n  total = acc\n  ret\n");
          if (bNest.total !== 6) fails.push("nested " + JSON.stringify(bNest));
          var bGame = invoke(reg["demo.play_game"], named({ moves: [3, 4, 5] }), ctx(makeMemoryPrevStore()), 1);
          if (!(bGame.final.total === 12 && bGame.turns_played === 3)) fails.push("play_game " + JSON.stringify(bGame));
        } catch (e) { fails.push("threw: " + e.message); }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "whl 12/4 turns · feh bracket 12 · for 10 · alpha for d…b 10 · nested 6 · demo.play_game 12/3" };
      }
    },
    {
      name: "loop body scope: reuse inside/outside, body-only name after loop, brk, ask. in a loop",
      expected: "outer x survives a typed shadow inside the body; body-only reference, brk, and ask. in a loop are check errors",
      run: function (reg) {
        var fails = [];
        function ctx() {
          var c = gtCtx(reg); c.warnings = []; c.workbenchId = "wb-test"; c.workbenchName = "Test bench";
          var store = makeMemoryPrevStore(); c.getPrev = store.get; c.putPrev = store.put;
          c.instances = []; c.instancePath = []; c.loopAllowance = {}; c.ask = { who: "Ada" };
          return c;
        }
        try {
          var b = invoke(parseFile(
            "ns demo\npipp scope_probe\n  out int x, int seen\n  int x2 as 7\n  int seen2 as 0\n" +
            "  turns = for(i as 0, i lt 2, i inc)\n    int x2 as 99\n    seen2 = x2\n" +
            "  x = x2\n  seen = seen2\n  ret\n"), [], ctx(), 1);
          if (!(b.x === 7 && b.seen === 99)) fails.push("shadow " + JSON.stringify(b));
        } catch (e) { fails.push("shadow threw: " + e.message); }
        var cases = [
          ["ns demo\npipp s1\n  out int x\n  turns = for(i as 0, i lt 2, i inc)\n    y = i\n  x = y\n  ret\n", "only inside the loop body"],
          ["ns demo\npipp s2\n  out int x\n  int x2 as 0\n  turns = whl(x2 lt 3)\n    x2 = x2 + 1\n    brk\n  x = x2\n  ret\n", "only exit"],
          ["ns demo\npipp s3\n  in lst int moves\n  out int x\n  int x2 as 0\n  turns = feh(move in moves)\n    x2 = move\n    y = ask.who\n  x = x2\n  ret\n", "fresh prompt per iteration"]
        ];
        cases.forEach(function (cs, i) {
          try {
            invoke(parseFile(cs[0]), i === 2 ? named({ moves: [1] }) : [], ctx(), 1);
            fails.push("case " + (i + 1) + " did not error");
          } catch (e) {
            if (e.message.indexOf(cs[1]) < 0) fails.push("case " + (i + 1) + ": " + e.message);
          }
        });
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "typed shadow inside body leaves outer x = 7, seen = 99 · body-only / brk / ask-in-loop check errors" };
      }
    },
    {
      name: "per-iteration recording: trace iterations with vars and steps, failed iteration named",
      expected: "play_game trace: loop turns, 3 iterations, s totals 3/7/12; a failing body step errors naming loop, iteration 1, step, and state",
      run: function (reg) {
        var fails = [];
        function ctx(reg2, store) {
          var c = gtCtx(reg2); c.warnings = []; c.workbenchId = "wb-test"; c.workbenchName = "Test bench";
          c.getPrev = store.get; c.putPrev = store.put; c.instances = []; c.instancePath = []; c.loopAllowance = {};
          return c;
        }
        var c1 = ctx(reg, makeMemoryPrevStore());
        invoke(reg["demo.play_game"], named({ moves: [3, 4, 5] }), c1, 1);
        var loopRec = c1.trace.filter(function (r) { return r.target === "loop"; })[0];
        if (!loopRec) fails.push("no loop trace record");
        else {
          if (loopRec.loopName !== "turns" || loopRec.iterations.length !== 3) fails.push("loop rec " + loopRec.loopName + "/" + (loopRec.iterations || []).length);
          var totals = loopRec.iterations.map(function (it) { return it.vars.s && it.vars.s.total; });
          if (!eq(totals, [3, 7, 12])) fails.push("iteration totals " + JSON.stringify(totals));
          if (!loopRec.iterations[0].steps.length) fails.push("iteration 0 has no body steps");
        }
        var reg2 = {}; Object.keys(reg).forEach(function (k) { reg2[k] = reg[k]; });
        reg2["demo.boom"] = parseFile("ns demo\nmapp boom\n  in int x\n  out int y\n  y = 10 / x\n  ret\n");
        try {
          invoke(parseFile(
            "ns demo\npipp fail_probe\n  in lst int moves\n  out int total\n  int acc as 0\n" +
            "  turns = feh(move in moves)\n    step = demo.boom(x: move)\n    acc = acc + step.y\n" +
            "  total = acc\n  ret\n"), named({ moves: [2, 0, 5] }), ctx(reg2, makeMemoryPrevStore()), 1);
          fails.push("failing loop did not error");
        } catch (e) {
          if (e.loopIteration !== 1) fails.push("loopIteration " + e.loopIteration);
          if (e.message.indexOf("iteration 1") < 0 || e.message.indexOf("step step") < 0) fails.push("error text: " + e.message);
          var fr = (e.trace || []).filter(function (r) { return r.target === "loop"; })[0];
          if (!fr || fr.iterations[1].status !== "failed") fails.push("failed iteration not recorded");
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "turns trace 3 iterations, s totals 3/7/12 with body steps · failure at iteration 1, step step, state in the error" };
      }
    },
    {
      name: "prev.turns[3].move.step next run, missing iteration is nul",
      expected: "run 1 records 4 turns; run 2 reads prev.turns[3].move.step = 6 and prev.turns[9].move.step ?? -1 = -1",
      run: function (reg) {
        var fails = [];
        var reg2 = {}; Object.keys(reg).forEach(function (k) { reg2[k] = reg[k]; });
        reg2["demo.next_move"] = parseFile("ns demo\nmapp next_move\n  in int move\n  out int step\n  step = move\n  ret\n");
        reg2["demo.turn_probe"] = parseFile(
          "ns demo\npipp turn_probe\n  in lst int moves\n  out int third, int missing, int played\n" +
          "  demo.Counter s as prev.final ?? new demo.Counter()\n" +
          "  third = prev.turns[3].move.step ?? 0 - 1\n" +
          "  missing = prev.turns[9].move.step ?? 0 - 1\n" +
          "  turns = feh(m in moves)\n    move = demo.next_move(move: m)\n    s = s.add(step: move.step).next\n" +
          "  final2 = s\n  played = turns.len\n  ret\n");
        /* final is read via prev.final, so it must be an out port */
        reg2["demo.turn_probe"] = parseFile(
          "ns demo\npipp turn_probe\n  in lst int moves\n  out demo.Counter final, int third, int missing, int played\n" +
          "  demo.Counter s as prev.final ?? new demo.Counter()\n" +
          "  third = prev.turns[3].move.step ?? 0 - 1\n" +
          "  missing = prev.turns[9].move.step ?? 0 - 1\n" +
          "  turns = feh(m in moves)\n    move = demo.next_move(move: m)\n    s = s.add(step: move.step).next\n" +
          "  final = s\n  played = turns.len\n  ret\n");
        function ctx(store) {
          var c = gtCtx(reg2); c.warnings = []; c.workbenchId = "wb-test"; c.workbenchName = "Test bench";
          c.getPrev = store.get; c.putPrev = store.put; c.instances = []; c.instancePath = []; c.loopAllowance = {};
          return c;
        }
        var store = makeMemoryPrevStore();
        var b1 = invoke(reg2["demo.turn_probe"], named({ moves: [3, 4, 5, 6] }), ctx(store), 1);
        if (!(b1.third === -1 && b1.missing === -1 && b1.played === 4 && b1.final.total === 18)) fails.push("run1 " + JSON.stringify(b1));
        var b2 = invoke(reg2["demo.turn_probe"], named({ moves: [1] }), ctx(store), 1);
        if (!(b2.third === 6 && b2.missing === -1 && b2.final.total === 19)) fails.push("run2 " + JSON.stringify(b2));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "prev.turns[3].move.step = 6 next run · prev.turns[9]… ?? -1 = -1 · final carries 18 → 19" };
      }
    },
    {
      name: "loop threshold pause and continue (small max)",
      expected: "max 3 pauses after 3 iterations; Continue allowance completes 5; a second pause is possible at the next threshold",
      run: function (reg) {
        var fails = [];
        var src = "ns demo\npipp thresh_probe\n  out int total\n  int acc as 0\n" +
          "  turns = for(i as 0, i lt 5, i inc, max 3)\n    acc = acc + 1\n  total = acc\n  ret\n";
        function ctx(allowance) {
          var c = gtCtx(reg); c.warnings = []; c.workbenchId = "wb-test"; c.workbenchName = "Test bench";
          var store = makeMemoryPrevStore(); c.getPrev = store.get; c.putPrev = store.put;
          c.instances = []; c.instancePath = []; c.loopAllowance = allowance || {};
          return c;
        }
        var pause = null;
        try { invoke(parseFile(src), [], ctx(), 1); fails.push("did not pause"); }
        catch (e) { pause = e; }
        if (pause) {
          if (!pause.isLoopThreshold) fails.push("not a threshold pause: " + pause.message);
          if (pause.threshold !== 3 || pause.iterationsDone !== 3) fails.push("pause fields " + pause.threshold + "/" + pause.iterationsDone);
          var allowance = {}; allowance[pause.loopAllowanceKey] = 1;
          try {
            var b = invoke(parseFile(src), [], ctx(allowance), 1);
            if (b.total !== 5) fails.push("after continue total " + b.total);
          } catch (e2) { fails.push("continue threw: " + e2.message); }
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "paused at threshold 3 (3 done) · Continue allowance → total 5" };
      }
    },
    {
      name: "transpiled prev. host and loops: host only when used, loop spellings, no standalone sys",
      expected: "demo.play / demo.play_game carry the native prev host in all four targets; cards.check_deck carries none; while/for-each/for spellings present; sys scan clean",
      run: function (reg) {
        var fails = [];
        ["demo.play", "demo.play_game", "demo.Counter", "demo.Counter.add"].forEach(function (id) {
          var scanFail = sysScan(reg, id);
          if (scanFail) fails.push(scanFail);
        });
        var hostNeedle = { js: "prevHostEnter", py: "prev_host_enter", java: "class PrevHost", cs: "class PrevHost" };
        ["demo.play", "demo.play_game"].forEach(function (id) {
          ["js", "py", "java", "cs"].forEach(function (lang) {
            var code = transpileFile(reg[id], lang, reg).code;
            if (code.indexOf(hostNeedle[lang]) < 0) fails.push(id + " " + lang + " has no prev host");
          });
        });
        ["js", "py", "java", "cs"].forEach(function (lang) {
          var code = transpileFile(reg["cards.check_deck"], lang, reg).code;
          if (/PrevHost|prevHost|prev_host/.test(code)) fails.push("cards.check_deck " + lang + " gained a prev host");
        });
        var gameJs = transpileFile(reg["demo.play_game"], "js", reg).code;
        if (gameJs.indexOf("for (const move of moves)") < 0) fails.push("js feh spelling missing");
        if (gameJs.indexOf("turns.push(") < 0) fails.push("js iteration recording missing");
        var gamePy = transpileFile(reg["demo.play_game"], "py", reg).code;
        if (gamePy.indexOf("for move in moves:") < 0) fails.push("py feh spelling missing");
        if (gamePy.indexOf("_cs_nco := cs_copy_in(prev_host_get") < 0) fails.push("py prev ?? walrus (single evaluation, copy-in of the frozen snapshot) missing");
        var gameJava = transpileFile(reg["demo.play_game"], "java", reg).code;
        if (gameJava.indexOf("for (var move : moves)") < 0) fails.push("java feh spelling missing");
        var gameCs = transpileFile(reg["demo.play_game"], "cs", reg).code;
        if (gameCs.indexOf("foreach (var move in moves)") < 0) fails.push("cs feh spelling missing");
        var whlSrc = parseFile("ns demo\npipp whl_probe\n  out int total\n  demo.Counter s as prev.final ?? new demo.Counter()\n  turns = whl(s.is_done eq fal, max 5000)\n    s = s.add(step: 3).next\n  total = s.total\n  ret\n");
        /* whl_probe reads prev.final but final is not an out — fix the probe to a real out */
        whlSrc = parseFile("ns demo\npipp whl_probe\n  out demo.Counter final, int total\n  demo.Counter s as prev.final ?? new demo.Counter()\n  turns = whl(s.is_done eq fal, max 5000)\n    s = s.add(step: 3).next\n  final = s\n  total = s.total\n  ret\n");
        var reg2 = {}; Object.keys(reg).forEach(function (k) { reg2[k] = reg[k]; }); reg2[whlSrc.id] = whlSrc;
        ["js", "py", "java", "cs"].forEach(function (lang) {
          var code = transpileFile(whlSrc, lang, reg2).code;
          if (code.indexOf("while") < 0) fails.push("whl " + lang + " spelling missing");
          if (code.indexOf("5000") < 0) fails.push("whl " + lang + " threshold missing");
          if (/\bsys\b/.test(code.split("\n").filter(function (l) { return l.indexOf("Transpiled from CShort:") < 0; }).join("\n")))
            fails.push("whl " + lang + " standalone sys");
        });
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "prev host in demo.play/play_game ×4 targets, none in cards.check_deck · feh/whl spellings + threshold guard · sys scan clean (incl. demo.Counter)" };
      }
    },
    {
      name: "manifest round-trip: pipp instance history rides the workspace manifest; shipped seed has the new files",
      expected: "buildAutosaveManifest carries pippInstances; applyAutosaveManifest restores it; Clear history removes the labelled instance; seed includes demo.Counter/play/play_game",
      run: function (reg) {
        var fails = [];
        var savedInstances = (typeof pippInstances !== "undefined") ? pippInstances : null;
        try {
          pippInstances = {};
          putPrevSnapshot("wb-test|demo.play", {
            key: "wb-test|demo.play", workbenchId: "wb-test", workbenchName: "Test bench",
            path: ["demo.play"], pippId: "demo.play", label: "Test bench · demo.play",
            snapshot: { next: { __cls: "demo.Counter", __v: 1, total: 3, turns: 1 } }
          });
          var manifest = buildAutosaveManifest().manifest;
          if (!manifest.pippInstances || !manifest.pippInstances["wb-test|demo.play"])
            fails.push("manifest has no pippInstances entry");
          pippInstances = {};
          applyAutosaveManifest(JSON.parse(JSON.stringify(manifest)));
          var restored = getPrevSnapshot("wb-test|demo.play");
          if (!restored || !restored.next || restored.next.total !== 3)
            fails.push("restored snapshot " + JSON.stringify(restored));
          if (!clearPippHistory("wb-test|demo.play")) fails.push("clearPippHistory returned false");
          if (getPrevSnapshot("wb-test|demo.play") !== null) fails.push("history still present after clear");
        } catch (e) { fails.push("threw: " + e.message); }
        if (savedInstances) pippInstances = savedInstances;
        if (typeof renderArtifacts === "function") renderArtifacts();
        if (typeof renderManifest === "function") renderManifest();
        ["demo.Counter", "demo.Counter.add", "demo.play", "demo.play_game"].forEach(function (id) {
          if (typeof shippedLibrarySeed !== "undefined" && !shippedLibrarySeed.some(function (x) { return x.id === id; }))
            fails.push(id + " not in shipped seed (re-import would miss it)");
        });
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "manifest.pippInstances round-trips · Clear history removes the labelled instance · shipped seed carries demo.Counter/add/play/play_game for re-import" };
      }
    },
    {
      name: "shipped-seed auto-merge: older saved library gains new seeds; modified/trashed/user files untouched",
      expected: "mergeNewShippedSeeds adds never-had demo.Counter/add/play/play_game and cards.auto_review/check_deck_review, does not overwrite a user-modified shipped file, does not resurrect a trashed or previously-seen (deleted) shipped file, leaves user-only files alone; second merge adds nothing",
      run: function (reg) {
        var fails = [];
        var savedLib = LIBRARY, savedTrash = LIBRARY_TRASH, savedSeen = shippedSeenIds, savedAuto = shippedAutoAdded;
        try {
          var newIds = ["demo.Counter", "demo.Counter.add", "demo.play", "demo.play_game", "cards.auto_review", "cards.check_deck_review"];
          LIBRARY = shippedLibrarySeed.filter(function (s) { return newIds.indexOf(s.id) < 0 && s.id !== "demo.pick"; })
            .map(function (s) { return { id: s.id, kind: s.kind, group: s.group, desc: s.desc,
              source: s.id === "demo.greet" ? s.source + "\n// user edit\n" : s.source,
              originalSource: s.source, version: s.id === "demo.greet" ? 3 : 1, lastModified: null, status: null }; });
          LIBRARY.push({ id: "user.mine", kind: "mapp", group: "Mine", desc: "", source: "mapp mine\n  out int r\n  r = 1\n  ret\n", originalSource: "", version: 2, lastModified: null, status: null });
          var pick = shippedLibrarySeed.filter(function (s) { return s.id === "demo.pick"; })[0];
          LIBRARY_TRASH = [{ id: "demo.pick", kind: pick.kind, group: pick.group, desc: pick.desc, source: pick.source, originalSource: pick.source, version: 1, deletedAt: null, restoreBy: null, status: null }];
          var seenBefore = LIBRARY.map(function (e) { return e.id; }).concat(["demo.pick", "demo.batch_counts"]);
          LIBRARY = LIBRARY.filter(function (e) { return e.id !== "demo.batch_counts"; }); /* permanently deleted: in seen, absent, untrashed */
          var added = mergeNewShippedSeeds(seenBefore);
          newIds.forEach(function (id) { if (added.indexOf(id) < 0 || !libraryEntry(id)) fails.push(id + " not auto-added"); });
          var greet = libraryEntry("demo.greet");
          if (!greet || greet.version !== 3 || greet.source.indexOf("// user edit") < 0) fails.push("user-modified demo.greet overwritten");
          if (libraryEntry("demo.pick")) fails.push("trashed demo.pick resurrected");
          if (libraryEntry("demo.batch_counts")) fails.push("previously-seen deleted demo.batch_counts resurrected");
          var mine = libraryEntry("user.mine");
          if (!mine || mine.version !== 2) fails.push("user-only file touched");
          var added2 = mergeNewShippedSeeds(shippedSeenIds);
          if (added2.length) fails.push("second merge added " + added2.join(","));
        } catch (e) { fails.push("threw: " + e.message); }
        LIBRARY = savedLib; LIBRARY_TRASH = savedTrash; shippedSeenIds = savedSeen; shippedAutoAdded = savedAuto;
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "new seeds auto-added · modified kept v3 · trashed/seen-deleted stay deleted · user file untouched · idempotent" };
      }
    }
,
    {
      name: "ask connector (18b): check_deck_review auto-decides a clean deck, pauses with choices on a bad deck, resumes with the answer recorded",
      expected: "clean deck: decision keep, no pause, no ask logged; sample deck: isAskPause at step decision, str prompt, choices keep/fix/stop with labels; resuming with fix returns decision fix, valid 3 / bad 2 / total 5, askLog records the connector answer; a bogus choice answer is refused",
      run: function (reg) {
        var fails = [];
        var clean = "name,cost,text,art\nEmber Drake,3,Deal 2 damage.,ember.png\nGlass Knight,4,Shimmers.,glass.png";
        function parmFor(deck) { return "parm review_run\n  deck = " + JSON.stringify(deck) + "\n  run cards.check_deck_review(deck: deck)\n"; }
        var auto = gtInvoke(reg, "cards.auto_review", named({ bad: [] }));
        if (auto.decision !== "keep") fails.push("auto_review([]) = " + JSON.stringify(auto.decision));
        var autoBad = gtInvoke(reg, "cards.auto_review", named({ bad: [{ name: "x" }] }));
        if (autoBad.decision !== null) fails.push("auto_review([bad]) = " + JSON.stringify(autoBad.decision) + ", want nul");
        var cleanOut = runParmSource(parmFor(clean), {}, reg);
        var cb = cleanOut.results[0].bundle;
        if (cb.decision !== "keep" || cb.total !== 2) fails.push("clean deck decision " + cb.decision + " total " + cb.total);
        if ((cleanOut.askLog || []).length) fails.push("clean deck logged an ask: " + JSON.stringify(cleanOut.askLog));
        var pause = null;
        try { runParmSource(parmFor(SAMPLE_CSV), {}, reg); } catch (e) { pause = e; }
        if (!pause || !pause.isAskPause) fails.push("bad deck did not pause: " + (pause && pause.message));
        else {
          if (pause.ask.name !== "review" || pause.ask.type !== "str" || pause.ask.step !== "decision")
            fails.push("pause ask " + JSON.stringify(pause.ask));
          var names = (pause.ask.choices || []).map(function (c) { return c.name; }).join(",");
          if (names !== "keep,fix,stop") fails.push("choices " + names);
          if (!pause.ask.choices[0] || pause.ask.choices[0].label !== "Keep valid only") fails.push("choice label missing");
          var answers = {}; answers[pause.ask.key] = "fix";
          var out = runParmSource(parmFor(SAMPLE_CSV), { askAnswers: answers }, reg);
          var b = out.results[0].bundle;
          if (b.decision !== "fix" || b.valid.length !== 3 || b.bad.length !== 2 || b.total !== 5)
            fails.push("resumed bundle decision " + b.decision + " valid " + (b.valid || []).length + " bad " + (b.bad || []).length + " total " + b.total);
          var log = (out.askLog || [])[0];
          if (!log || log.name !== "review" || log.answer !== "fix" || log.source !== "connector")
            fails.push("askLog " + JSON.stringify(out.askLog));
          var bogus = {}; bogus[pause.ask.key] = "maybe";
          var bogusErr = null;
          try { runParmSource(parmFor(SAMPLE_CSV), { askAnswers: bogus }, reg); } catch (e) { bogusErr = e; }
          if (!bogusErr || bogusErr.message.indexOf("does not fit") < 0) fails.push("bogus choice not refused: " + (bogusErr && bogusErr.message));
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "auto keep / nul · clean deck unattended · bad deck pauses keep/fix/stop · resume fix recorded · bogus refused" };
      }
    },
    {
      name: "ask connector (18b): free typed prompt takes its type from the declaration; in-call ask is port-typed; choice-in-call and choices on an int are check errors",
      expected: "int iterationCount = count ?? ask.iterationCount: count 5 runs unattended, count absent pauses for an int, answer \"7\" resumes as 7, \"abc\" does not fit; step = demo.greet(name: ask.who) pauses str-typed by the port; choice lines under an in-call ask error naming the pull-out fix; choices under an int declaration error",
      run: function (reg) {
        var fails = [];
        var reg2 = {}; Object.keys(reg).forEach(function (k) { reg2[k] = reg[k]; });
        reg2["demo.ask_count"] = parseFile("ns demo\npipp ask_count\n  in int count opt\n  out int iterationCount\n  int iterationCount = count ?? ask.iterationCount\n  ret\n");
        reg2["demo.ask_greet"] = parseFile("ns demo\npipp ask_greet\n  in str dummy\n  out str greeting\n  greeted = demo.greet(name: ask.who)\n  greeting = greeted.greeting\n  ret\n");
        function run(id, args, overrides) {
          var parm = "parm t\n  run " + id + "(" + args + ")\n";
          return runParmSource(parm, overrides || {}, reg2);
        }
        var supplied = run("demo.ask_count", "count: 5");
        if (supplied.results[0].bundle.iterationCount !== 5 || (supplied.askLog || []).length)
          fails.push("supplied count prompted or wrong: " + JSON.stringify(supplied.results[0].bundle));
        var pause = null;
        try { run("demo.ask_count", ""); } catch (e) { pause = e; }
        if (!pause || !pause.isAskPause || pause.ask.type !== "int" || pause.ask.choices)
          fails.push("free prompt pause " + JSON.stringify(pause && pause.ask));
        else {
          var ans = {}; ans[pause.ask.key] = "7";
          var out = run("demo.ask_count", "", { askAnswers: ans });
          if (out.results[0].bundle.iterationCount !== 7) fails.push("int answer " + JSON.stringify(out.results[0].bundle));
          var badAns = {}; badAns[pause.ask.key] = "abc";
          var badErr = null;
          try { run("demo.ask_count", "", { askAnswers: badAns }); } catch (e) { badErr = e; }
          if (!badErr || badErr.message.indexOf("does not fit int") < 0) fails.push("abc for int not refused: " + (badErr && badErr.message));
        }
        var callPause = null;
        try { run("demo.ask_greet", "dummy: \"x\""); } catch (e) { callPause = e; }
        if (!callPause || !callPause.isAskPause || callPause.ask.name !== "who" || callPause.ask.type !== "str")
          fails.push("in-call ask pause " + JSON.stringify(callPause && callPause.ask));
        else {
          var ans2 = {}; ans2[callPause.ask.key] = "Ada";
          var out2 = run("demo.ask_greet", "dummy: \"x\"", { askAnswers: ans2 });
          if (out2.results[0].bundle.greeting !== "Hello, Ada") fails.push("in-call greeting " + out2.results[0].bundle.greeting);
        }
        var cicErr = null;
        try {
          parseFile("ns demo\npipp bad_choices\n  in str dummy\n  out str greeting\n  greeted = demo.greet(name: ask.who)\n    choice ada \"Ada\"\n  greeting = greeted.greeting\n  ret\n");
        } catch (e) { cicErr = e; }
        if (!cicErr || cicErr.message.indexOf("Pull the ask out") < 0) fails.push("choice-in-call not refused: " + (cicErr && cicErr.message));
        var intChoiceErr = null;
        try {
          var e2 = parseFile("ns demo\npipp int_choices\n  in int count opt\n  out int n\n  int n = count ?? ask.n\n    choice one \"One\"\n  ret\n");
          checkDeclaredTypes(e2, reg2);
        } catch (e) { intChoiceErr = e; }
        if (!intChoiceErr || intChoiceErr.message.indexOf("declared int") < 0) fails.push("choices on int not refused: " + (intChoiceErr && intChoiceErr.message));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "typed int prompt · in-call str prompt · choice-in-call and int-choices check errors" };
      }
    },
    {
      name: "pause-on-exception (18a): a throwing step pauses; skip gives nul artifacts downstream ?? handles; retry after a fix completes",
      expected: "step auto throws -> isStepPause naming the step; skipping it makes auto.decision nul so the connector asks, and answering keep finishes with the skip in exceptionLog; re-running without the skip pauses again (retry of a deterministic failure); fixing the mapp and retrying completes unattended",
      run: function (reg) {
        var fails = [];
        var reg2 = {}; Object.keys(reg).forEach(function (k) { reg2[k] = reg[k]; });
        reg2["demo.boom"] = parseFile("ns demo\nmapp boom\n  in str dummy\n  out str decision\n  thr \"boom went off\"\n  ret\n");
        reg2["demo.ask_skip"] = parseFile("ns demo\npipp ask_skip\n  in str dummy\n  out str decision\n  auto = demo.boom(dummy: dummy)\n  decision = auto.decision ?? ask.review\n    choice keep \"Keep\"\n    choice stop \"Stop\"\n  ret\n");
        var parm = "parm t\n  run demo.ask_skip(dummy: \"x\")\n";
        var pause = null;
        try { runParmSource(parm, {}, reg2); } catch (e) { pause = e; }
        if (!pause || !pause.isStepPause || pause.stepName !== "auto") fails.push("no step pause: " + (pause && pause.message));
        else {
          var retryPause = null;
          try { runParmSource(parm, {}, reg2); } catch (e) { retryPause = e; }
          if (!retryPause || !retryPause.isStepPause) fails.push("retry of deterministic failure did not pause again");
          var skips = {}; skips[pause.stepKey] = { error: pause.message };
          var askPause = null;
          try { runParmSource(parm, { stepSkips: skips }, reg2); } catch (e) { askPause = e; }
          if (!askPause || !askPause.isAskPause) fails.push("skip did not reach the connector ask: " + (askPause && askPause.message));
          else {
            var ans = {}; ans[askPause.ask.key] = "keep";
            var out = runParmSource(parm, { stepSkips: skips, askAnswers: ans }, reg2);
            if (out.results[0].bundle.decision !== "keep") fails.push("skip+answer decision " + out.results[0].bundle.decision);
            var xl = (out.exceptionLog || [])[0];
            if (!xl || xl.step !== "auto" || xl.action !== "skip" || xl.error.indexOf("boom") < 0)
              fails.push("exceptionLog " + JSON.stringify(out.exceptionLog));
            var skippedRec = (out.trace || []).filter(function (r) { return r.step === "auto"; })[0];
            if (!skippedRec || skippedRec.status !== "skipped" || !skippedRec.outputs || skippedRec.outputs.decision !== null)
              fails.push("skipped trace record " + JSON.stringify(skippedRec && { status: skippedRec.status, outputs: skippedRec.outputs }));
          }
          reg2["demo.boom"] = parseFile("ns demo\nmapp boom\n  in str dummy\n  out str decision\n  decision = \"keep\"\n  ret\n");
          var fixed = runParmSource(parm, {}, reg2);
          if (fixed.results[0].bundle.decision !== "keep" || (fixed.askLog || []).length)
            fails.push("retry after fix: " + JSON.stringify(fixed.results[0].bundle));
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "step pause · retry re-pauses · skip nul -> ask -> keep, logged · fix + retry unattended" };
      }
    },
    {
      name: "ask host (Decision 23): transpiled connector emits the native prompt per target, plain files unchanged, no standalone sys",
      expected: "check_deck_review: C# AskHost.AskStr + Console.WriteLine/ReadLine, Java AskHost.askStr + System.out.println/Scanner, Python ask_host + print/input, JS askHost + prompt/readline-fs; int ask emits AskInt/askInt; cards.check_deck has no ask host; Decision 2 scan clean for check_deck_review and auto_review",
      run: function (reg) {
        var fails = [];
        var entry = reg["cards.check_deck_review"];
        var want = {
          cs: ["AskHost.AskStr", "Console.WriteLine", "Console.ReadLine", "Keep valid only"],
          java: ["AskHost.askStr", "System.out.println", "java.util.Scanner", "Keep valid only"],
          py: ["ask_host(", "def ask_host", "print(", "input()"],
          js: ["askHost(", "function askHost", "prompt(", "readFileSync(0"]
        };
        Object.keys(want).forEach(function (lang) {
          var code = transpileFile(entry, lang, reg).code;
          want[lang].forEach(function (frag) {
            if (code.indexOf(frag) < 0) fails.push(lang + " missing " + frag);
          });
        });
        var plain = reg["cards.check_deck"];
        ["cs", "py", "java", "js"].forEach(function (lang) {
          var code = transpileFile(plain, lang, reg).code;
          if (/AskHost|askHost|ask_host/.test(code)) fails.push("plain check_deck to " + lang + " gained an ask host");
        });
        var intAsk = parseFile("ns demo\npipp ask_count\n  in int count opt\n  out int iterationCount\n  int iterationCount = count ?? ask.iterationCount\n  ret\n");
        if (transpileFile(intAsk, "cs", reg).code.indexOf("AskHost.AskInt") < 0) fails.push("cs int ask not AskInt");
        if (transpileFile(intAsk, "java", reg).code.indexOf("AskHost.askInt") < 0) fails.push("java int ask not askInt");
        ["cards.check_deck_review", "cards.auto_review"].forEach(function (id) {
          var scan = sysScan(reg, id);
          if (scan) fails.push("Decision 2 scan: " + scan);
          if (typeof shippedLibrarySeed !== "undefined" && !shippedLibrarySeed.some(function (x) { return x.id === id; }))
            fails.push(id + " not in shipped seed (auto-merge would miss it)");
        });
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "native ask host in C#/Java/Python/JS · plain file unchanged · int ask typed · scan clean · seeds shipped" };
      }
    },
    {
      name: "ask up front (18b): parm choice lines parse, the supplied answer is validated, and the same ask. reads it without pausing",
      expected: "parm review = ask \"Review?\" with keep/fix choices: supplied fix runs the pipp unattended with decision fix; supplied maybe is refused naming the choices; the run form renders choice buttons for the parm",
      run: function (reg) {
        var fails = [];
        var parmSrc = "parm review_upfront\n  deck = " + JSON.stringify(SAMPLE_CSV) + "\n  review = ask \"Review?\"\n    choice keep \"Keep valid only\"\n    choice fix \"Fix bad cards first\"\n  run cards.check_deck_review(deck: deck)\n";
        var parsed = parseFile(parmSrc);
        if (!parsed.asks[0] || !parsed.asks[0].choices || parsed.asks[0].choices.length !== 2)
          fails.push("parm choices not parsed: " + JSON.stringify(parsed.asks));
        var out = runParmSource(parmSrc, { asks: { review: "fix" } }, reg);
        if (out.results[0].bundle.decision !== "fix") fails.push("up-front decision " + out.results[0].bundle.decision);
        var log = (out.askLog || [])[0];
        if (!log || log.source !== "up-front" || log.answer !== "fix") fails.push("up-front askLog " + JSON.stringify(out.askLog));
        var badErr = null;
        try { runParmSource(parmSrc, { asks: { review: "maybe" } }, reg); } catch (e) { badErr = e; }
        if (!badErr || badErr.message.indexOf("does not fit") < 0) fails.push("bogus up-front choice not refused: " + (badErr && badErr.message));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "parm choices parse · up-front fix, no pause · bogus refused" };
      }
    },
    {
      name: "paused-step card (18b UI): check_deck_review pauses in the Workbench, choice + Resume finishes, answer lands in the run record; a fresh run pauses again (reload restarts)",
      expected: "Run shows .ask-pause card with keep/fix/stop buttons and artifacts so far, Resume disabled until a choice is picked; picking fix enables Resume; resuming shows decision fix and runRecords[0].pauses.asks holds review=fix; running again from scratch pauses again — no persisted paused state resumes it",
      run: function (reg) {
        var fails = [];
        var savedId = currentId;
        try {
          openEntry("cards.check_deck_review", "run");
          doRun(false);
          var card = document.querySelector(".ask-pause");
          if (!card) fails.push("no paused-step card after Run");
          else {
            var btns = card.querySelectorAll(".choice-btn");
            if (btns.length !== 3) fails.push("choice buttons " + btns.length);
            if (!card.querySelector(".pause-artifacts")) fails.push("artifacts-so-far missing");
            var resume = null;
            card.querySelectorAll("button").forEach(function (b) { if (b.textContent === "Resume") resume = b; });
            if (!resume || !resume.disabled) fails.push("Resume not gated before a choice");
            btns.forEach(function (b) { if (b.dataset.choiceName === "fix") b.click(); });
            if (resume && resume.disabled) fails.push("Resume still disabled after picking fix");
            if (resume) resume.click();
            var outText = document.getElementById("runOutput").textContent || "";
            if (outText.indexOf("Run finished") < 0) fails.push("run did not finish after Resume");
            if (outText.indexOf("ask.review = fix") < 0) fails.push("answer line missing from output");
            var rec = runRecords[0];
            var asks = rec && rec.pauses && rec.pauses.asks;
            if (!asks || !asks.length || asks[0].name !== "review" || asks[0].answer !== "fix")
              fails.push("run record pauses " + JSON.stringify(rec && rec.pauses));
            /* Reload restarts: nothing persisted can resume the
               pause — a fresh Run pauses at the same ask again. */
            doRun(false);
            if (!document.querySelector(".ask-pause")) fails.push("fresh run did not pause again (paused state leaked)");
            var stopBtn = null;
            document.querySelectorAll(".ask-pause button").forEach(function (b) { if (b.textContent === "Stop run") stopBtn = b; });
            if (stopBtn) stopBtn.click();
            var stopRec = runRecords[0];
            if (!stopRec || stopRec.status !== "stopped" || !stopRec.pauses.dialog.length || stopRec.pauses.dialog[0].action !== "stop")
              fails.push("stop not recorded: " + JSON.stringify(stopRec && { status: stopRec.status, pauses: stopRec.pauses }));
          }
        } catch (e) { fails.push("threw: " + e.message); }
        if (savedId) openEntry(savedId);
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "pause card + gated Resume · fix recorded · fresh run re-pauses · stop recorded" };
      }
    }
    ,
    {
      name: "Nested namespaces: declaration forms — dt joins segments, the space word is a method's class, sys stays single-level",
      expected: "ns a dt b + mapp foo is plain a.b.foo (not a method on b); ns a.b and ns a dt b dt c parse to the same dotted ids; ns a dt b + cls Card is a.b.Card; ns a dt b Card + mapp label is method a.b.Card.label; mixed-case segments keep case while NS/DT syntax is case-insensitive; trailing dt, extra space words, a class word on a cls file, and ns sys dt x / sys cls error naming the rule; a plain sys mapp (ns sys + mapp foo, the sys.random shape) parses as sys.foo",
      run: function (reg) {
        var fails = [];
        function idOf(src) { try { return parseFile(src).id; } catch (e) { return "ERR: " + e.message; } }
        var body = "  out str r\n  r = \"x\"\n  ret\n";
        if (idOf("ns a dt b\nmapp foo\n" + body) !== "a.b.foo") fails.push("plain dt: " + idOf("ns a dt b\nmapp foo\n" + body));
        var plain = parseFile("ns a dt b\nmapp foo\n" + body);
        if (plain.className) fails.push("plain a.b.foo gained className " + plain.className);
        if (idOf("ns a.b\nmapp foo\n" + body) !== "a.b.foo") fails.push("dotted ns form");
        if (idOf("ns a dt b dt c\nmapp foo\n" + body) !== "a.b.c.foo") fails.push("deep dt form");
        if (idOf("ns a dt b\ncls Card\n  in str name\n") !== "a.b.Card") fails.push("nested cls");
        var meth = parseFile("ns a dt b Card\nmapp label\n" + body);
        if (meth.id !== "a.b.Card.label" || meth.ns !== "a.b" || meth.className !== "Card") fails.push("method: " + meth.id + " ns " + meth.ns + " class " + meth.className);
        if (idOf("NS MyApp DT Sub\nMAPP HelloWorld\n" + body) !== "MyApp.Sub.HelloWorld") fails.push("case: " + idOf("NS MyApp DT Sub\nMAPP HelloWorld\n" + body));
        [["ns a dt\nmapp foo\n" + body, "dt"],
         ["ns a b c\nmapp foo\n" + body, "dt"],
         ["ns a Card\ncls Card\n  in str name\n", "dt"],
         ["ns sys dt str\nmapp split\n" + body, "single-level"],
         ["ns sys\ncls Thing\n  in str name\n", "framework namespace"]].forEach(function (pair) {
          var got = idOf(pair[0]);
          if (got.indexOf("ERR:") !== 0 || got.indexOf(pair[1]) < 0) fails.push("should error naming " + pair[1] + ": " + JSON.stringify(pair[0].split("\n")[0]) + " -> " + got);
        });
        if (idOf("ns sys\nmapp foo\n" + body) !== "sys.foo") fails.push("plain sys mapp: " + idOf("ns sys\nmapp foo\n" + body));
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "a.b.foo plain · a.b.c.foo deep · a.b.Card cls · a.b.Card.label method · sys.foo plain framework mapp · case kept, syntax insensitive · bad forms + sys nesting refused" };
      }
    },
    {
      name: "Nested namespaces: unqualified resolution walks own, then parents, then user last (Tom, Dec 12)",
      expected: "from a.b.c, helper() picks a.b.c.helper over a.b.helper, a.helper, and user.helper; without the own one it picks a.b.helper (parent shadows grandparent and user); without parent it picks a.helper; without any ancestor it picks user.helper; a name existing only elsewhere errors naming the candidates and the namespaces checked; b.helper() inside a reaches a.b.helper relatively while an exact b.helper wins; x.a.b.helper() never suffix-matches a.b.helper",
      run: function (reg) {
        var fails = [];
        function helper(nsLine, tag) { return (nsLine ? nsLine + "\n" : "") + "mapp helper\n  out str r\n  r = \"" + tag + "\"\n  ret\n"; }
        var caller = "ns a dt b dt c\nmapp caller\n  out str r\n  h = helper()\n  r = h.r\n  ret\n";
        function runWith(srcs) {
          var r2 = {};
          srcs.forEach(function (src) { var f = parseFile(src); r2[f.id] = f; });
          return invoke(r2["a.b.c.caller"], [], gtCtx(r2), 1).r;
        }
        var all = [helper("ns a dt b dt c", "own"), helper("ns a dt b", "parent"), helper("ns a", "grand"), helper(null, "user"), caller];
        if (runWith(all) !== "own") fails.push("own did not shadow: " + runWith(all));
        if (runWith(all.slice(1)) !== "parent") fails.push("parent did not shadow grandparent/user: " + runWith(all.slice(1)));
        if (runWith(all.slice(2)) !== "grand") fails.push("grandparent not reached: " + runWith(all.slice(2)));
        if (runWith([helper(null, "user"), caller]) !== "user") fails.push("user not last fallback");
        var err = null;
        try { runWith([helper("ns z dt y", "elsewhere"), caller]); } catch (e) { err = e; }
        if (!err || err.message.indexOf("z.y.helper") < 0 || err.message.indexOf("a.b.c") < 0 || err.message.indexOf("user") < 0)
          fails.push("elsewhere-only error: " + (err && err.message));
        /* Partially qualified: b.helper() inside a means a.b.helper
           when no top-level b.helper exists; an exact b.helper
           still wins, keeping the pre-nesting meaning. */
        var relCaller = "ns a\nmapp rel_caller\n  out str r\n  h = b.helper()\n  r = h.r\n  ret\n";
        var r4 = {};
        [helper("ns a dt b", "nested"), relCaller].forEach(function (src) { var f = parseFile(src); r4[f.id] = f; });
        if (invoke(r4["a.rel_caller"], [], gtCtx(r4), 1).r !== "nested") fails.push("relative b.helper() did not reach a.b.helper");
        var r5 = {};
        [helper("ns a dt b", "nested"), helper("ns b", "exact"), relCaller].forEach(function (src) { var f = parseFile(src); r5[f.id] = f; });
        if (invoke(r5["a.rel_caller"], [], gtCtx(r5), 1).r !== "exact") fails.push("exact b.helper did not win over relative a.b.helper");
        var suffixCaller = "ns q\nmapp caller\n  out str r\n  h = x.a.b.helper()\n  r = h.r\n  ret\n";
        var r3 = {};
        [helper("ns a dt b", "ab"), suffixCaller].forEach(function (src) { var f = parseFile(src); r3[f.id] = f; });
        var err2 = null;
        try { invoke(r3["q.caller"], [], gtCtx(r3), 1); } catch (e) { err2 = e; }
        if (!err2) fails.push("suffix guess not refused: x.a.b.helper() resolved to a.b.helper");
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "own > parent > grandparent > user · relative partial qualification, exact wins · elsewhere-only names candidates + checked chain · no suffix guessing" };
      }
    },
    {
      name: "Nested namespaces: class, method, constructor, shorthand, overloads, and pri gate all work nested",
      expected: "new a.b.Card(name:, cost:) plus card.label() shorthand and a.b.Card.label(card) plain form agree; a.b.Card port type and parameterless new a.b.Card() defaults work; an overloaded a.b.pick resolves by signature; a pri nested class refuses its undeclared method in both spellings while the declared one passes",
      run: function (reg) {
        var fails = [];
        var srcs = [
          "ns a dt b\ncls Card\n  in str name\n  in int cost = 0\n  use mapp label\n",
          "ns a dt b Card\nmapp label\n  out str r\n  r = ths.name + \"!\"\n  ret\n",
          "ns a dt b\nmapp pick\n  in int x\n  out str r\n  r = \"int \" + x\n  ret\nmapp pick\n  in str x\n  out str r\n  r = \"str \" + x\n  ret\n",
          "ns x\nmapp main\n  in str txt\n  out str r, str s, str t, str u, str blank\n  a.b.Card card = new a.b.Card(name: txt, cost: 150)\n  r = card.label().r\n  s = a.b.Card.label(card).r\n  t = a.b.pick(5).r\n  u = a.b.pick(\"hi\").r\n  e = new a.b.Card()\n  blank = e.name\n  ret\n"
        ];
        var r2 = {};
        srcs.forEach(function (src) { var f = parseFile(src); r2[f.id] = f; });
        var out = invoke(r2["x.main"], named({ txt: "Ember" }), gtCtx(r2), 1);
        if (out.r !== "Ember!" || out.s !== "Ember!") fails.push("shorthand/plain: " + JSON.stringify(out));
        if (out.t !== "int 5" || out.u !== "str hi") fails.push("nested overloads: " + JSON.stringify(out));
        if (out.blank !== "") fails.push("parameterless nested ctor default: " + JSON.stringify(out.blank));
        var priSrcs = [
          "ns a dt b\npri cls Vault\n  in str code\n  use mapp open\n",
          "ns a dt b Vault\nmapp open\n  out str r\n  r = ths.code\n  ret\n",
          "ns a dt b Vault\nmapp peek\n  out str r\n  r = ths.code\n  ret\n",
          "ns x\nmapp sneak\n  out str r\n  v = new a.b.Vault(code: \"42\")\n  r = v.peek().r\n  ret\n",
          "ns x\nmapp sneak2\n  out str r\n  v = new a.b.Vault(code: \"42\")\n  r = a.b.Vault.peek(v).r\n  ret\n",
          "ns x\nmapp legit\n  out str r\n  v = new a.b.Vault(code: \"42\")\n  r = v.open().r\n  ret\n"
        ];
        var r3 = {};
        priSrcs.forEach(function (src) { var f = parseFile(src); r3[f.id] = f; });
        ["x.sneak", "x.sneak2"].forEach(function (id) {
          var err = null;
          try { invoke(r3[id], [], gtCtx(r3), 1); } catch (e) { err = e; }
          if (!err || err.message.indexOf("pri class a.b.Vault") < 0) fails.push(id + " pri gate: " + (err && err.message));
        });
        if (invoke(r3["x.legit"], [], gtCtx(r3), 1).r !== "42") fails.push("declared pri method refused");
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "ctor + shorthand + plain form agree · nested overloads by signature · pri gate both spellings, declared passes" };
      }
    },
    {
      name: "Nested namespaces: auto-rename, collision refusal, rewriteHeader, and + New templates",
      expected: "editing the ns line to ns a dt b plans a rename to a.b.foo, and to a taken a.b.foo it conflicts naming that full id; rewriteHeader keeps a plain file plain (a.b.foo -> x.y.bar), a method a method (a.Card.label -> x.y.Card.label, ns x dt y Card), and a cls a cls (a.b.Card -> x.y.Card); the + New form accepts a.b.my_mapp and a.b.Card and creates files whose headers read ns a dt b",
      run: function (reg) {
        var fails = [];
        var edited = "ns a dt b\nmapp foo\n  out str r\n  r = \"x\"\n  ret\n";
        var plan = planHeaderRename("demo.foo", "mapp", edited, ["demo.foo"]);
        if (plan.newId !== "a.b.foo") fails.push("auto-rename plan: " + JSON.stringify(plan));
        var clash = planHeaderRename("demo.foo", "mapp", edited, ["demo.foo", "a.b.foo"]);
        if (clash.conflict !== "a.b.foo") fails.push("collision plan: " + JSON.stringify(clash));
        var plain = rewriteHeader(edited, "mapp", "x.y.bar");
        if (plain.indexOf("ns x dt y\n") !== 0 || parseFile(plain).id !== "x.y.bar" || parseFile(plain).className) fails.push("plain rewrite: " + JSON.stringify(plain.split("\n")[0]));
        var methSrc = "ns a Card\nmapp label\n  out str r\n  r = ths.name\n  ret\n";
        var meth = rewriteHeader(methSrc, "mapp", "x.y.Card.label");
        var methParsed = parseFile(meth);
        if (meth.indexOf("ns x dt y Card\n") !== 0 || methParsed.id !== "x.y.Card.label" || methParsed.className !== "Card") fails.push("method rewrite: " + JSON.stringify(meth.split("\n")[0]));
        var clsSrc = "ns a dt b\ncls Card\n  in str name\n";
        var cls = rewriteHeader(clsSrc, "cls", "x.y.Card");
        if (cls.indexOf("ns x dt y\n") !== 0 || parseFile(cls).id !== "x.y.Card") fails.push("cls rewrite: " + JSON.stringify(cls.split("\n")[0]));
        /* + New through the real form, cleaned up after. */
        var nameInput = document.getElementById("newName");
        var kindSel = document.getElementById("newKind");
        var createBtn = document.getElementById("createBtn");
        if (nameInput && kindSel && createBtn) {
          var before = LIBRARY.length;
          var preProbe = LIBRARY.filter(function (x) { return x.id === "a.b.zz_nested_probe" || x.id === "a.b.ZzProbe"; });
          try {
            kindSel.value = "mapp"; nameInput.value = "a.b.zz_nested_probe";
            createBtn.click();
            var made = LIBRARY.filter(function (x) { return x.id === "a.b.zz_nested_probe"; })[0];
            if (!made) fails.push("+ New a.b.zz_nested_probe not created");
            else if (made.source.indexOf("ns a dt b\n") !== 0) fails.push("+ New template header: " + JSON.stringify(made.source.split("\n")[0]));
            kindSel.value = "cls"; nameInput.value = "a.b.ZzProbe";
            createBtn.click();
            var madeCls = LIBRARY.filter(function (x) { return x.id === "a.b.ZzProbe"; })[0];
            if (!madeCls) fails.push("+ New a.b.ZzProbe not created");
            else if (madeCls.source.indexOf("ns a dt b\n") !== 0) fails.push("+ New cls template header: " + JSON.stringify(madeCls.source.split("\n")[0]));
          } finally {
            /* Non-destructive cleanup (Dec 12, 2026 data-loss bug):
               only remove probe files this test created. A file the
               user already had with a probe name is theirs — keep it. */
            LIBRARY = LIBRARY.filter(function (x) {
              return !((x.id === "a.b.zz_nested_probe" || x.id === "a.b.ZzProbe") && preProbe.indexOf(x) < 0);
            });
            preProbe.forEach(function (x) { if (LIBRARY.indexOf(x) < 0) LIBRARY.push(x); });
            if (LIBRARY.length !== before) fails.push("probe cleanup left library changed");
            if (typeof commitLibraryChange === "function") commitLibraryChange();
            if (typeof renderLibrary === "function") renderLibrary();
          }
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "ns edit renames · collision names a.b.foo · plain/method/cls nature preserved · + New nested templates ns a dt b" };
      }
    },
    {
      name: "Nested namespaces: + New Games.PotatoDance.Setup (mixed-case, three segments) end to end",
      expected: "the real + New form with Kind mapp creates Games.PotatoDance.Setup with header ns Games dt PotatoDance, case preserved; spaces after dots from a mobile keyboard (Games. PotatoDance. Setup) are dropped; a dotted name under Kind parm is refused with a hint to set Kind to mapp; library search finds it by full name with the Games.PotatoDance badge",
      run: function (reg) {
        var fails = [];
        var nameInput = document.getElementById("newName");
        var kindSel = document.getElementById("newKind");
        var createBtn = document.getElementById("createBtn");
        var msg = document.getElementById("newFormMsg");
        if (!nameInput || !kindSel || !createBtn) return { pass: false, actual: "+ New form missing" };
        var before = LIBRARY.length;
        var preSetup = LIBRARY.filter(function (x) { return x.id === "Games.PotatoDance.Setup"; })[0] || null;
        var preSetupSource = preSetup ? preSetup.source : null;
        var preSetupVersion = preSetup ? preSetup.version : null;
        var search = document.getElementById("libSearch");
        var prevSearch = search ? search.value : "";
        try {
          kindSel.value = "mapp"; nameInput.value = "Games.PotatoDance.Setup";
          createBtn.click();
          var made = LIBRARY.filter(function (x) { return x.id === "Games.PotatoDance.Setup"; })[0];
          if (!made) fails.push("not created: " + (msg ? msg.textContent : ""));
          else if (!preSetup) {
            if (made.kind !== "mapp") fails.push("kind " + made.kind);
            if (made.source.indexOf("ns Games dt PotatoDance\nmapp Setup\n") !== 0) fails.push("header: " + JSON.stringify(made.source.split("\n").slice(0, 2)));
            var parsed = parseFile(made.source);
            if (parsed.id !== "Games.PotatoDance.Setup" || parsed.ns !== "Games.PotatoDance" || parsed.className) fails.push("parsed " + parsed.id + " ns " + parsed.ns);
          }
          if (search) {
            search.value = "Games.PotatoDance.Setup";
            search.dispatchEvent(new Event("input", { bubbles: true }));
            var libText = document.getElementById("library").textContent;
            if (libText.indexOf("Setup") < 0 || libText.indexOf("Games.PotatoDance") < 0) fails.push("search/badge missing: " + libText.slice(0, 200));
            search.value = prevSearch;
            search.dispatchEvent(new Event("input", { bubbles: true }));
          }
          /* Mobile-keyboard spaces after dots, same name: collision
             refusal proves it normalized to the same id. */
          kindSel.value = "mapp"; nameInput.value = "Games. PotatoDance. Setup";
          createBtn.click();
          if (!msg || msg.textContent.indexOf("Games.PotatoDance.Setup is already in the library") < 0)
            fails.push("spaced name not normalized: " + (msg ? msg.textContent : ""));
          /* Parm kind trap: dotted name refused, hint names Kind. */
          kindSel.value = "parm"; nameInput.value = "Games.PotatoDance.Setup";
          createBtn.click();
          if (!msg || msg.textContent.indexOf("set Kind to mapp") < 0)
            fails.push("parm hint missing: " + (msg ? msg.textContent : ""));
        } finally {
          /* Non-destructive cleanup (Dec 12, 2026 data-loss bug):
             this test auto-runs on every load. If the user already
             has Games.PotatoDance.Setup it is THEIRS — never delete
             it; only remove the copy this test created. */
          if (!preSetup) LIBRARY = LIBRARY.filter(function (x) { return x.id !== "Games.PotatoDance.Setup"; });
          else if (LIBRARY.indexOf(preSetup) < 0) LIBRARY.push(preSetup);
          if (preSetup && (preSetup.source !== preSetupSource || preSetup.version !== preSetupVersion))
            fails.push("pre-existing user Setup was modified by the test");
          if (LIBRARY.length !== before) fails.push("cleanup left library changed");
          if (typeof commitLibraryChange === "function") commitLibraryChange();
          if (typeof renderLibrary === "function") renderLibrary();
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "Games.PotatoDance.Setup created via + New, header ns Games dt PotatoDance, search/badge found, spaced dots normalized, parm trap hints Kind mapp" };
      }
    },
    {
      name: "Nested namespaces: transpiled spellings in all four targets, no sys leak, single-level unchanged",
      expected: "a.b.foo becomes namespace a { class b } in C#, package a + class b in Java, a_b_foo in Python/JS; a caller spells a.b.foo / a.b.Cardlabel (C#) / a.b.Card_label (Java) / a_b_Card_label (Python/JS); a.b.Card sits in the same wrapper; no generated code carries a standalone sys; demo.greet still emits class demo with no namespace/package line",
      run: function (reg) {
        var fails = [];
        var srcs = [
          "ns a dt b\nmapp foo\n  in str txt\n  out str r\n  r = txt\n  ret\n",
          "ns a dt b\ncls Card\n  in str name\n  use mapp label\n",
          "ns a dt b Card\nmapp label\n  out str r\n  r = ths.name\n  ret\n",
          "ns x\nmapp main\n  in str txt\n  out str r, str s\n  card = new a.b.Card(name: txt)\n  r = card.label().r\n  s = a.b.foo(txt).r\n  ret\n"
        ];
        var r2 = {};
        Object.keys(reg).forEach(function (k) { r2[k] = reg[k]; });
        srcs.forEach(function (src) { var f = parseFile(src); r2[f.id] = f; });
        function code(id, lang) { return transpileFile(r2[id], lang, r2).code; }
        var csFoo = code("a.b.foo", "cs"), javaFoo = code("a.b.foo", "java");
        if (csFoo.indexOf("namespace a {") < 0 || csFoo.indexOf("public static class b {") < 0) fails.push("cs wrapper");
        if (javaFoo.indexOf("package a;") < 0 || javaFoo.indexOf("public class b {") < 0) fails.push("java wrapper");
        if (code("a.b.foo", "py").indexOf("def a_b_foo(") < 0) fails.push("py def");
        if (code("a.b.foo", "js").indexOf("function a_b_foo(") < 0) fails.push("js def");
        if (code("x.main", "cs").indexOf("a.b.foo(txt)") < 0 || code("x.main", "cs").indexOf("a.b.Cardlabel(card)") < 0) fails.push("cs calls");
        if (code("x.main", "java").indexOf("a.b.foo(txt)") < 0 || code("x.main", "java").indexOf("a.b.Card_label(card)") < 0) fails.push("java calls");
        if (code("x.main", "py").indexOf("a_b_foo(txt=txt)") < 0 || code("x.main", "py").indexOf("a_b_Card_label(card)") < 0) fails.push("py calls");
        if (code("x.main", "js").indexOf("a_b_foo(txt)") < 0 || code("x.main", "js").indexOf("a_b_Card_label(card)") < 0) fails.push("js calls");
        if (code("a.b.Card", "cs").indexOf("namespace a {") < 0 || code("a.b.Card", "java").indexOf("package a;") < 0) fails.push("cls wrapper");
        if (code("a.b.Card", "js").indexOf("a_b_Card_make") < 0) fails.push("js factory name");
        ["cs", "java", "py", "js"].forEach(function (lang) {
          ["a.b.foo", "a.b.Card", "x.main"].forEach(function (id) {
            if (/\bsys\b/.test(code(id, lang))) fails.push("sys leak in " + lang + " " + id);
          });
        });
        var greetCs = transpileFile(reg["demo.greet"], "cs", reg).code;
        var greetJava = transpileFile(reg["demo.greet"], "java", reg).code;
        if (greetCs.indexOf("namespace ") >= 0 || greetCs.indexOf("public static class demo {") < 0) fails.push("single-level cs changed");
        if (greetJava.indexOf("package ") >= 0 || greetJava.indexOf("public class demo {") < 0) fails.push("single-level java changed");
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "C# namespace a/class b · Java package a/class b · py/js a_b_foo · calls qualified · no sys · single-level byte-shape kept" };
      }
    },
    {
      name: "Nested namespaces: autostyle per segment, syntax form, paths, and dependency scan",
      expected: "namespace style lower restyles every segment of ns MyApp dt Sub and a.b.Card port types / new a.b.Card() / a.b.foo() chains keep class vs namespace roles; syntax form converts ns a dt b Card to ns a.b Card and back; file paths nest (a/b/foo.mapp under library/, a/b/Card/label.mapp); the dependency scan resolves a.b.foo() and new a.b.Card() instead of reporting them missing, and names a truly missing a.b.ghost in full",
      run: function (reg) {
        var fails = [];
        var styled = applyAutostyleToSource("ns MyApp dt Sub\nmapp Hello\n  in str txt\n  out str r\n  r = txt\n  ret\n",
          { ns: "lower", mapp: "off", pipp: "off", cls: "off", variable: "off", syntax: "off" });
        if (styled.indexOf("ns myapp dt sub\n") !== 0) fails.push("ns segments styled: " + JSON.stringify(styled.split("\n")[0]));
        var chainSrc = "ns x\nmapp main\n  in a.b.Card card\n  out str r\n  c2 = new a.b.Card(name: \"n\")\n  r = a.b.foo(card.name).r\n  ret\n";
        var chainStyled = applyAutostyleToSource(chainSrc,
          { ns: "lower", mapp: "off", pipp: "off", cls: "pascal", variable: "off", syntax: "off" });
        if (chainStyled.indexOf("in a.b.Card card") < 0) fails.push("port type roles: " + JSON.stringify(chainStyled));
        if (chainStyled.indexOf("new a.b.Card(") < 0) fails.push("new roles: " + JSON.stringify(chainStyled));
        if (chainStyled.indexOf("a.b.foo(") < 0) fails.push("call roles: " + JSON.stringify(chainStyled));
        var sym = applyAutostyleToSource("ns a dt b Card\nmapp label\n  out str r\n  r = ths.name\n  ret\n",
          { ns: "off", mapp: "off", pipp: "off", cls: "off", variable: "off", syntax: "off", syntaxForm: "symbol" });
        if (sym.indexOf("ns a.b Card\n") !== 0 || parseFile(sym).id !== "a.b.Card.label") fails.push("alpha->symbol ns: " + JSON.stringify(sym.split("\n")[0]));
        var alpha = applyAutostyleToSource(sym,
          { ns: "off", mapp: "off", pipp: "off", cls: "off", variable: "off", syntax: "off", syntaxForm: "alpha" });
        if (alpha.indexOf("ns a dt b Card\n") !== 0 || parseFile(alpha).id !== "a.b.Card.label") fails.push("symbol->alpha ns: " + JSON.stringify(alpha.split("\n")[0]));
        if (filePathFor("a.b.foo", "mapp") !== "a/b/foo.mapp") fails.push("plain path " + filePathFor("a.b.foo", "mapp"));
        if (filePathFor("a.b.Card", "cls") !== "a/b/Card.cls") fails.push("cls path " + filePathFor("a.b.Card", "cls"));
        if (filePathFor("a.b.Card.label", "mapp") !== "a/b/Card/label.mapp") fails.push("method path " + filePathFor("a.b.Card.label", "mapp"));
        var depEntry = { id: "x.main", kind: "mapp", source: chainSrc };
        var depFiles = [
          { id: "a.b.foo", kind: "mapp", group: "Mine", desc: "", source: "ns a dt b\nmapp foo\n  in str txt\n  out str r\n  r = txt\n  ret\n", version: 1 },
          { id: "a.b.Card", kind: "cls", group: "Mine", desc: "", source: "ns a dt b\ncls Card\n  in str name\n", version: 1 }
        ];
        depFiles.forEach(function (x) { LIBRARY.push(x); });
        try {
          var issues = dependencyIssues(depEntry, chainSrc, false);
          if (issues.length) fails.push("dep scan false missing: " + issues.join(", "));
          var ghostSrc = "ns x\nmapp main\n  out str r\n  r = a.b.ghost().r\n  ret\n";
          var ghost = dependencyIssues({ id: "x.main", kind: "mapp", source: ghostSrc }, ghostSrc, false);
          if (!ghost.some(function (g) { return g.indexOf("a.b.ghost") >= 0; })) fails.push("ghost not named in full: " + ghost.join(", "));
        } finally {
          LIBRARY = LIBRARY.filter(function (x) { return depFiles.indexOf(x) < 0; });
        }
        if (libraryNamespaceOf({ id: "a.b.foo", kind: "mapp", source: "ns a dt b\nmapp foo\n  out str r\n  r = \"x\"\n  ret\n" }) !== "a.b") fails.push("library namespace not full");
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "segments styled · chain roles kept · dt<->dot ns line · nested paths · dep scan exact" };
      }
    }    ,
    {
      name: "Bare class types: lst Player / lst lst Player fields, ports, locals (GamesState)",
      expected: "ns Games GamesState with in lst Player players and in lst lst str cardSets parses (Tom's exact class, cmt lines included); lst lst Player, plain Player field/port, lst Player and Player typed locals, and new Player() all resolve against the Games namespace; parameterless GamesState defaults both lists to []; lst str into lst Player is a check mismatch; lst parts still means type lst name parts and the name-first traps still error; all four targets emit nested list types with no sys",
      run: function (reg) {
        var fails = [];
        var srcs = [
          "ns Games\npub cls Player\n  in str name\n  in int score = 0\n",
          "ns Games\npub cls GamesState\n  in lst Player players\n  in lst lst str cardSets\n  cmt in str name\n  cmt use mapp label\n",
          "ns Games\nmapp Setup\n  in lst str names\n  out GamesState state, int total, str first\n  lst Player team = []\n  feh n in names\n    team app new Player(name: n, score: 2)\n  lst lst Player piles = [team]\n  Player leader = piles[0][0]\n  first = leader.name\n  state = new GamesState(players: team, cardSets: [[\"a\", \"b\"], [\"c\"]])\n  total = state.players.len + state.cardSets[0].len\n  ret\n",
          "ns Games\nmapp Roster\n  in lst Player players\n  in lst lst Player piles\n  in Player leader\n  out int n\n  n = players.len + piles[0].len + leader.score\n  ret\n"
        ];
        var r2 = {};
        Object.keys(reg).forEach(function (k) { r2[k] = reg[k]; });
        srcs.forEach(function (src) { var f = parseFile(src); r2[f.id] = f; });
        var gs = r2["Games.GamesState"];
        if (!gs || gs.fields.map(function (f) { return f.type + " " + f.name; }).join(",") !== "lst Player players,lst lst str cardSets")
          fails.push("GamesState fields: " + (gs && JSON.stringify(gs.fields)));
        var b = invoke(r2["Games.Setup"], named({ names: ["Ada", "Bo"] }), gtCtx(r2), 1);
        if (b.total !== 4 || b.first !== "Ada") fails.push("Setup total/first: " + b.total + "/" + b.first);
        if (!b.state || b.state.__cls !== "Games.GamesState" || b.state.players.length !== 2 ||
            b.state.players[0].__cls !== "Games.Player" || b.state.players[1].name !== "Bo")
          fails.push("Setup state: " + JSON.stringify(b.state));
        var empty = runProbe(r2, "ns Games\nmapp Empty\n  out int n\n  GamesState s = new GamesState()\n  n = s.players.len + s.cardSets.len\n  ret\n", {}).bundle;
        if (empty.n !== 0) fails.push("parameterless defaults: n=" + empty.n);
        var badErr = probeError(r2, "ns Games\nmapp Bad\n  in lst str names\n  out int n\n  lst Player team = names\n  n = team.len\n  ret\n", { names: ["x"] });
        if (!badErr || badErr.message.indexOf("lst Player") < 0) fails.push("mismatch not a check error: " + (badErr && badErr.message));
        var noElem = parseFile("ns Games\nmapp M\n  in lst parts\n  out int n\n  n = parts.len\n  ret\n");
        if (noElem.inPorts[0].type !== "lst" || noElem.inPorts[0].name !== "parts") fails.push("lst parts reading changed");
        var trapErr = null;
        try { parseFile("ns Games\nmapp M\n  in bill dbl\n  out dbl r\n  r = bill\n  ret\n"); } catch (e) { trapErr = e; }
        if (!trapErr || trapErr.message.indexOf("type-first") < 0) fails.push("name-first port trap lost");
        var cs = transpileFile(r2["Games.Roster"], "cs", r2).code;
        var java = transpileFile(r2["Games.Roster"], "java", r2).code;
        var py = transpileFile(r2["Games.Roster"], "py", r2).code;
        if (cs.indexOf("List<dynamic> players") < 0 || cs.indexOf("List<List<dynamic>> piles") < 0) fails.push("cs list types");
        if (java.indexOf("List<Map<String, Object>> players") < 0 || java.indexOf("List<List<Map<String, Object>>> piles") < 0) fails.push("java list types");
        if (py.indexOf("players: list[dict]") < 0 || py.indexOf("piles: list[list[dict]]") < 0) fails.push("py list types");
        ["cs", "java", "py", "js"].forEach(function (lang) {
          ["Games.Setup", "Games.Roster", "Games.GamesState"].forEach(function (id) {
            var body = transpileFile(r2[id], lang, r2).code.split("\n").filter(function (l) { return l.indexOf("Transpiled from CShort:") < 0; }).join("\n");
            if (/\bsys\b/.test(body)) fails.push("sys leak in " + lang + " " + id);
          });
        });
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "GamesState parses · Setup total 4 first Ada · defaults [] · mismatch checked · traps kept · List<List<…>> all targets, no sys" };
      }
    }    ,
    {
      name: "Member list ops + new str[] + cmd hint + editor error (Tom's PotatoDance Setup, Dec 12 2026)",
      expected: "Tom's exact Games.PotatoDance.Setup (cmd corrected to cmt) runs: out port assigned new GameState(), gameState.cardSets app new str[] gives [[]], capital For(int i = 0, i < playerCount, i inc){ } appends 3 Players; the cmd spelling errors suggesting cmt at its line; member prp/pop/pul, index app/pop, and desktop gameState.players[] += work in place (an alias sees the append, a wth copy with a fresh list does not); new str[3] errors naming new str[]; all four targets emit the member append with no sys; the editor-error element sits below the editor",
      run: function (reg) {
        var fails = [];
        var r2 = {};
        Object.keys(reg).forEach(function (k) { r2[k] = reg[k]; });
        ["ns Games\npub cls Player\n  in str name = \"\"\n",
         "ns Games\npub cls GameState\n  in lst Player players\n  in lst lst str cardSets\n"
        ].forEach(function (src) { var f = parseFile(src); r2[f.id] = f; });
        var setup = "ns Games dt PotatoDance\nmapp Setup\n  In int playerCount\n  out GameState gameState\n  gameState as new GameState()\n\n  cmt Create and shuffle deck\n  gameState.cardSets app new str[]\n\n  cmt Add players and deal cards\n  For(int i = 0, i < playerCount, i inc){\n    gameState.players app new Player()\n  }\n  ret\n";
        var fSetup = parseFile(setup); r2[fSetup.id] = fSetup;
        var b = invoke(fSetup, named({ playerCount: 3 }), gtCtx(r2), 1);
        if (!b.gameState || b.gameState.__cls !== "Games.GameState" || b.gameState.players.length !== 3 ||
            b.gameState.players[0].__cls !== "Games.Player" || JSON.stringify(b.gameState.cardSets) !== "[[]]")
          fails.push("Setup bundle: " + JSON.stringify(b));
        var cmdErr = probeError(r2, setup.replace("cmt Add players", "cmd Add players"), { playerCount: 3 });
        if (!cmdErr || cmdErr.message.indexOf("did you mean 'cmt'") < 0 || !cmdErr.hint || cmdErr.hint.indexOf("cmt Add players") < 0)
          fails.push("cmd hint: " + (cmdErr && cmdErr.message));
        var ops = runProbe(r2, "ns Games dt PotatoDance\nmapp Ops\n  out int n, int sets, int gridN, int aliasN, int copyN\n  GameState gameState as new GameState()\n  gameState.players app new Player(name: \"Bo\")\n  gameState.players prp new Player(name: \"Ada\")\n  gameState.players[] += new Player(name: \"Cy\")\n  Player last as gameState.players pop\n  Player first as gameState.players pul\n  gameState.cardSets app new lst str[]\n  grid as [[1]]\n  grid[0] app 2\n  int g as grid[0] pop\n  GameState alias as gameState\n  gameState.players app new Player(name: \"Di\")\n  GameState copy as gameState wth players as []\n  copy.players app new Player(name: \"Ed\")\n  n = gameState.players.len + first.name.len + last.name.len + g\n  sets = gameState.cardSets.len\n  gridN = grid[0].len\n  aliasN = alias.players.len\n  copyN = copy.players.len\n  ret\n", {}).bundle;
        if (!(ops.n === 2 + 3 + 2 + 2 && ops.sets === 1 && ops.gridN === 1 && ops.aliasN === 2 && ops.copyN === 1))
          fails.push("member ops: " + JSON.stringify(ops));
        var sizedErr = probeError(r2, "ns demo\nmapp probe\n  out lst str xs\n  xs as new str[3]\n  ret\n", {});
        if (!sizedErr || sizedErr.message.indexOf("new str[]") < 0) fails.push("new str[3] hint: " + (sizedErr && sizedErr.message));
        var spell = { js: ".players.push(", py: ".append(", cs: ".Add(", java: ".add(" };
        ["js", "py", "cs", "java"].forEach(function (lang) {
          var code = transpileFile(fSetup, lang, r2).code;
          if (code.indexOf(spell[lang]) < 0) fails.push(lang + " member append spelling");
          var body = code.split("\n").filter(function (l) { return l.indexOf("Transpiled from CShort:") < 0; }).join("\n");
          if (/\bsys\b/.test(body)) fails.push("sys leak in " + lang + " Setup");
        });
        if (transpileFile(fSetup, "cs", r2).code.indexOf("new List<string>()") < 0) fails.push("cs new str[] type");
        if (transpileFile(fSetup, "java", r2).code.indexOf("new ArrayList<String>()") < 0) fails.push("java new str[] type");
        /* Editor error display element: below the editor in the
           DOM (live display on input is harness-verified — the
           golden suite auto-runs during page load, so it must not
           mutate the editor Tom is about to use). */
        var ed = document.getElementById("editor"), ee = document.getElementById("editorError");
        if (!ed || !ee) fails.push("editorError element missing");
        else if (!(ed.compareDocumentPosition(ee) & Node.DOCUMENT_POSITION_FOLLOWING)) fails.push("editorError is not below the editor");
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "Setup 3 players + [[]] · cmd→cmt hint · member/index app/prp/pop/pul + [] += in place, wth copy separate · new str[3] hinted · 4-target member append, no sys · editor-error element below editor" };
      }
    },
    {
      name: "Index assignment: list elements in place, every spelling and target (Dec 12, 2026)",
      expected: "items[i] as v / items[i] = v / items u i n as v / items at i as v (computed index grouped) set one element in place on a bare list, a member list (state.players[0]), a nested list (grid[0][1], state.cardSets[0][0]), lst Player / lst lst Player / lst lst str / lst row / lst any; an alias sees the set, a wth copy with a fresh list does not (a wth copy sharing the list does); r[name] as v still creates a row field and r[0] as v replaces an existing positional field, including rows[0][name]; all four targets emit list[i] = / list.set(i, v) / row put with no sys, and an any container routes through the setIdx helper",
      run: function (reg) {
        var fails = [];
        var r2 = {};
        Object.keys(reg).forEach(function (k) { r2[k] = reg[k]; });
        ["ns Games\npub cls Player\n  in str name = \"\"\n",
         "ns Games\npub cls GameState\n  in lst Player players\n  in lst lst str cardSets\n"
        ].forEach(function (src) { var f = parseFile(src); r2[f.id] = f; });
        var forms = runProbe(r2, "ns demo\nmapp forms\n  in lst str items, int i\n  out lst str r, lst str alias\n  alias = items\n  items[0] as \"z\"\n  items u 1 n = \"y\"\n  items at 2 as \"x\"\n  items at q i ad 1 p as \"w\"\n  items at (i + 2) = \"v\"\n  r = items\n  ret\n", { items: ["a", "b", "c", "d", "e"], i: 2 }).bundle;
        if (!eq(forms.r, ["z", "y", "x", "w", "v"]) || !eq(forms.alias, forms.r))
          fails.push("spellings/alias: " + JSON.stringify(forms));
        var targets = runProbe(r2, "ns Games\nmapp targets\n  out lst lst str grid, str first, str set0, lst any mixed, lst row rows\n  grid = [[\"a\", \"b\"], [\"c\", \"d\"]]\n  grid[0][1] as \"z\"\n  grid at 1 at 0 as \"y\"\n  GameState state as new GameState()\n  state.players app new Player(name: \"Ada\")\n  state dt players u 0 n as new Player(name: \"Bo\")\n  state.cardSets app [\"x\"]\n  state.cardSets[0][0] as \"q\"\n  lst lst Player piles = [[new Player(name: \"Cy\")]]\n  piles[0][0] as new Player(name: \"Di\")\n  first = state.players[0].name + piles[0][0].name\n  set0 = state.cardSets[0][0]\n  mixed = [1, \"a\"]\n  mixed[0] as \"s\"\n  mixed[1] as 7\n  rows = [new d name as \"Ember\" cost as 3 b, new d \"Moss\" 1 b]\n  rows[0][\"cost\"] as 5\n  rows[1][0] as \"Fern\"\n  ret\n", {}).bundle;
        if (!eq(targets.grid, [["a", "z"], ["y", "d"]]) || targets.first !== "BoDi" || targets.set0 !== "q" ||
            !eq(targets.mixed, ["s", 7]) || targets.rows[0].cost !== 5 || targets.rows[1]["0"] !== "Fern")
          fails.push("targets: " + JSON.stringify(targets));
        var wthProbe = runProbe(r2, "ns Games\nmapp wth_probe\n  out str seen, str fresh, str shared\n  GameState state as new GameState()\n  state.players app new Player(name: \"Ada\")\n  GameState alias as state\n  GameState freshCopy as state wth players as []\n  GameState sharedCopy as state wth cardSets as []\n  state.players[0] as new Player(name: \"Bo\")\n  seen = alias.players[0].name\n  fresh = freshCopy.players.len as str\n  shared = sharedCopy.players[0].name\n  ret\n", {}).bundle;
        if (wthProbe.seen !== "Bo" || wthProbe.fresh !== "0" || wthProbe.shared !== "Bo")
          fails.push("alias/wth: " + JSON.stringify(wthProbe));
        var rowProbe = runProbe(r2, "ns demo\nmapp row_probe\n  out row r\n  r = new d \"Ember\" 3 b\n  r[0] as \"Moss\"\n  r[\"cost\"] as 5\n  str nm as \"art\"\n  r[nm] as \"fern.png\"\n  ret\n", {}).bundle;
        if (rowProbe.r["0"] !== "Moss" || rowProbe.r.cost !== 5 || rowProbe.r.art !== "fern.png")
          fails.push("row forms: " + JSON.stringify(rowProbe.r));
        var spellSrc = "ns Games\nmapp spell_probe\n  in lst str items, any box, int i\n  out lst str r, any boxOut, row rowOut\n  items[i] as \"z\"\n  box[i] as \"y\"\n  rowOut = new d name as \"Ember\" b\n  rowOut[\"name\"] as \"Moss\"\n  r = items\n  boxOut = box\n  ret\n";
        var spellEntry = parseFile(spellSrc); r2[spellEntry.id] = spellEntry;
        var spell = { js: ["items[i] = ", "csSetIdx(box, i,"], py: ["items[i] = ", "cs_set_idx(box, i,"],
                      java: ["items.set(i,", "Cs.setIdx(box, i,", ".put(\"name\""], cs: ["items[i] = ", "Cs.SetIdx(box, i,"] };
        ["js", "py", "java", "cs"].forEach(function (lang) {
          var code = transpileFile(spellEntry, lang, r2).code;
          spell[lang].forEach(function (frag) { if (code.indexOf(frag) < 0) fails.push(lang + " spelling missing " + frag); });
          var body = code.split("\n").filter(function (l) { return l.indexOf("Transpiled from CShort:") < 0; }).join("\n");
          if (/\bsys\b/.test(body)) fails.push("sys leak in " + lang + " spell_probe");
        });
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "as / = / u…n / at (grouped computed) · bare/member/nested/class/lst/row/any targets · alias sees it, wth fresh list does not, wth shared list does · r[name] creates, r[0] replaces · list[i] = / set(i, v) / put / setIdx helper, no sys" };
      }
    },
    {
      name: "Index assignment: bounds, types, prev. refusal, and a Fisher-Yates shuffle in pure CShort",
      expected: "out-of-range (negative, == length, empty), fractional, and non-int indexes error naming index/length/line; a str / scalar / class-instance target errors naming the form that works, and items[i] += v compounds in place (Dec 14, 2026 — see the compound test); lst Player element assigned a str and lst lst str inner assigned an int are check mismatches naming the types; prev.r[0] as v refuses the frozen snapshot; a test-fixture shuffle (not a shipped sys.shuffle — none is in the shipped seed) swapping with sys.random(seed:, min:, max:) threading shuffles [a..h] with seed 42 to exactly [b, f, e, d, h, a, g, c], next seed 1027135860, leaving the input list untouched",
      run: function (reg) {
        var fails = [];
        function expectErr(src, args, frag, label) {
          var e = probeError(reg, src, args);
          if (!e || e.message.indexOf(frag) < 0 || !e.csLine) fails.push(label + ": " + (e ? e.message : "no error"));
        }
        var base = function (body, ports) {
          return "ns demo\nmapp probe\n  " + (ports || "in lst str items\n  out lst str r") + "\n" + body + "\n  ret\n";
        };
        expectErr(base("  int i as 0 - 1\n  items[i] as \"z\"\n  r = items"), { items: ["a"] }, "Index -1 is outside the list", "negative");
        expectErr(base("  items[1] as \"z\"\n  r = items"), { items: ["a"] }, "length 1 (positions 0 to 0)", "== length");
        expectErr(base("  items[0] as \"z\"\n  r = items"), { items: [] }, "length 0", "empty");
        expectErr(base("  items[1.5] as \"z\"\n  r = items"), { items: ["a", "b"] }, "must be an int", "fractional");
        expectErr(base("  str nm as \"a\"\n  items[nm] as \"z\"\n  r = items"), { items: ["a"] }, "must be an int — this index is str", "non-int check");
        expectErr(base("  items[idx] as \"z\"\n  r = items", "in lst str items, any idx\n  out lst str r"), { items: ["a"], idx: "a" }, "must be an int — got", "non-int run");
        expectErr(base("  txt[0] as \"z\"\n  r = txt", "in str txt\n  out str r"), { txt: "abc" }, "strings do not change in place", "str target");
        expectErr(base("  n[0] as 1\n  r = n", "in int n\n  out int r"), { n: 3 }, "not a list or a row", "scalar target");
        expectErr("ns demo\nmapp probe\n  out row r\n  r = new d \"Ember\" b\n  r[4] as \"x\"\n  ret\n", {}, "Row position 4 is out of range", "row position");
        var compB = runProbe(reg, base("  items[0] += \"z\"\n  r = items"), { items: ["a"] }).bundle;
        if (!eq(compB.r, ["az"])) fails.push("compound element r=" + JSON.stringify(compB.r));
        var r2 = {};
        Object.keys(reg).forEach(function (k) { r2[k] = reg[k]; });
        ["ns Games\npub cls Player\n  in str name = \"\"\n",
         "ns Games\npub cls GameState\n  in lst Player players\n  in lst lst str cardSets\n"
        ].forEach(function (src) { var f = parseFile(src); r2[f.id] = f; });
        function expectErr2(src, args, frag, label) {
          var e = probeError(r2, src, args);
          if (!e || e.message.indexOf(frag) < 0 || !e.csLine) fails.push(label + ": " + (e ? e.message : "no error"));
        }
        expectErr2("ns Games\nmapp probe\n  in lst Player team\n  out lst Player r\n  team[0] as \"Ada\"\n  r = team\n  ret\n", { team: [] }, "declared Player", "lst Player mismatch");
        expectErr2("ns demo\nmapp probe\n  in lst lst str grid\n  out lst lst str r\n  grid[0][0] as 1\n  r = grid\n  ret\n", { grid: [["a"]] }, "declared str", "lst lst str inner mismatch");
        expectErr2("ns Games\nmapp probe\n  out str r\n  GameState state as new GameState()\n  state[0] as \"x\"\n  r = \"\"\n  ret\n", {}, "instance, not a list or a row", "instance target");
        var faB = runProbe(r2, "ns Games\nmapp probe\n  out str r\n  Player p as new Player(name: \"Ada\")\n  p.name as \"Bo\"\n  r = p.name\n  ret\n", {}).bundle;
        if (faB.r !== "Bo") fails.push("member field assignment r=" + faB.r);
        expectErr("ns demo\npipp prev_probe\n  in lst str items\n  out lst str r\n  prev.r[0] as \"z\"\n  r = prev.r ?? items\n  ret\n", { items: ["a"] }, "frozen previous-run snapshot", "prev refusal");
        if (typeof shippedLibrarySeed !== "undefined" &&
            shippedLibrarySeed.some(function (x) { return x.id === "sys.shuffle" || x.id === "sys.pick" || x.id === "sys.weighted"; }))
          fails.push("a sys shuffle/pick/weighted shipped — Tom held those off Dec 12, 2026");
        var shuffleSrc = "ns fixture\nmapp shuffle\n  in lst str items, int seed\n  out lst str r, int next\n  r = []\n  feh x in items\n    r app x\n  int i as r.len - 1\n  whl i gte 1\n    roll = sys.random(seed: seed, min: 0, max: i + 1)\n    seed = roll.seed\n    int j as roll.value\n    tmp = r[i]\n    r[i] as r[j]\n    r[j] as tmp\n    i dec\n  next = seed\n  ret\n";
        var shuf = parseFile(shuffleSrc); r2[shuf.id] = shuf;
        var input = ["a", "b", "c", "d", "e", "f", "g", "h"];
        var b = invoke(shuf, named({ items: input, seed: 42 }), gtCtx(r2), 1);
        if (!eq(b.r, ["b", "f", "e", "d", "h", "a", "g", "c"]) || b.next !== 1027135860)
          fails.push("shuffle seed 42: " + JSON.stringify(b));
        if (!eq(input, ["a", "b", "c", "d", "e", "f", "g", "h"])) fails.push("shuffle mutated its input list");
        ["js", "py", "java", "cs"].forEach(function (lang) {
          var code = transpileFile(shuf, lang, r2).code;
          var frag = lang === "java" ? "r.set(i," : "r[i] = ";
          if (code.indexOf(frag) < 0) fails.push(lang + " shuffle spelling missing " + frag);
          var body = code.split("\n").filter(function (l) { return l.indexOf("Transpiled from CShort:") < 0; }).join("\n");
          if (/\bsys\b/.test(body)) fails.push("sys leak in " + lang + " fixture.shuffle");
        });
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "bounds/fractional/non-int/non-list errors name index, length, line · compound element += in place · member field assignment sets in place · element mismatches checked · prev. frozen refused · no shipped sys.shuffle · fixture shuffle seed 42 = [b, f, e, d, h, a, g, c], next 1027135860, input untouched" };
      }
    },
    {
      name: "Field assignment + copy-in purity: mutate in scope, caller untouched (Dec 13, 2026)",
      expected: "obj.field as v / = v / alpha dt set declared fields in place, nested gameState.players[i].name as sys.str.format(...) included (single-out call is already the bare string — no .formatted); unknown field, get field, wrong type, prev./ask./parm. roots error naming the fields/form; every invocation deep-copies mutable in ports + receiver (nested instance/list/row), so callee field-assign/app/index-assign never reaches caller, artifact, prev. snapshot, ask/parm value; wth still explicit shallow copy; sharing preserved inside one call, cycles copy to cycles; transpiled copy-in + field-set spellings in all four targets, helper only when needed, no sys",
      run: function (reg) {
        var fails = [];
        var r2 = {};
        Object.keys(reg).forEach(function (k) { r2[k] = reg[k]; });
        ["ns probeFA\npub cls Player\n  in str name = \"\"\n  in lst str cardSets\n  get shout\n    ret name + \"!\"\n",
         "ns probeFA\npub cls GameState\n  in lst Player players\n  in lst lst str cardSets\n",
         "ns probeFA\nmapp mutate\n  in GameState state, lst str items, row r\n  out str changedName, int changedItems, str changedRow, int changedTags\n  state.players[0].name as \"Changed\"\n  state.cardSets app [\"z\"]\n  items app \"z\"\n  items[0] as \"z\"\n  r.name as \"Changed\"\n  r.tags app \"z\"\n  changedName = state.players[0].name\n  changedItems = items.len\n  changedRow = r.name\n  changedTags = r.tags.len\n  ret\n",
         "ns probeFA Player\nmapp rename\n  in str newName\n  out Player r, str was\n  was = ths.name\n  ths.name as newName\n  r = ths\n  ret\n"
        ].forEach(function (src) { var f = parseFile(src); r2[f.id] = f; });
        function expectErr(src, args, frag, label) {
          var e = probeError(r2, src, args);
          if (!e || e.message.indexOf(frag) < 0 || !e.csLine) fails.push(label + ": " + (e ? e.message : "no error"));
        }
        /* Tom's exact line shape (probe names): nested field
           assignment from sys.str.format. The call is single-out,
           so it is already the bare formatted string — writing
           .formatted on it errors ("No member .formatted on a
           string"), which is why the line has no bundle dot. */
        var setup = runProbe(r2,
          "ns probeFA\nmapp setup\n  in int playerCount\n  out GameState gameState\n" +
          "  gameState as new GameState()\n  gameState.cardSets app new str[]\n" +
          "  for(int i as 0, i < playerCount, i inc) d\n" +
          "    gameState.players app new Player()\n" +
          "    gameState.players[i].name as sys.str.format(\"player{0}\", i)\n  b\n  ret\n",
          { playerCount: 3 }).bundle;
        if (!eq(setup.gameState.players.map(function (x) { return x.name; }), ["player0", "player1", "player2"]))
          fails.push("setup names " + JSON.stringify(setup.gameState.players));
        /* = form, alpha dt form, row field set/create, cast read
           still a cast (obj.field as str is not an assignment). */
        var forms = runProbe(r2,
          "ns probeFA\nmapp forms\n  out str a, str b, str c, str d\n" +
          "  Player p as new Player(name: \"Ada\", cardSets: [])\n  p.name = \"Bo\"\n  a = p.name\n" +
          "  p dt name as \"Cy\"\n  b = p.name\n" +
          "  row r as new d name as \"Ember\" b\n  r.name as \"Moss\"\n  r.extra as \"new\"\n  c = r.name + \"/\" + r.extra\n" +
          "  d = p.name as str\n  ret\n", {}).bundle;
        if (!eq([forms.a, forms.b, forms.c, forms.d], ["Bo", "Cy", "Moss/new", "Cy"]))
          fails.push("forms " + JSON.stringify(forms));
        /* Errors: unknown / get / type / roots / len / scalar. */
        expectErr("ns probeFA\nmapp probe\n  out str r\n  Player p as new Player()\n  p.nope as \"x\"\n  r = \"\"\n  ret\n", {}, "is not a field of probeFA.Player", "unknown field");
        expectErr("ns probeFA\nmapp probe\n  out str r\n  Player p as new Player()\n  p.nope as \"x\"\n  r = \"\"\n  ret\n", {}, "The fields of probeFA.Player are: name, cardSets", "unknown names fields");
        expectErr("ns probeFA\nmapp probe\n  out str r\n  Player p as new Player()\n  p.shout as \"x\"\n  r = \"\"\n  ret\n", {}, "get field on probeFA.Player", "get read-only");
        expectErr("ns probeFA\nmapp probe\n  out str r\n  Player p as new Player()\n  p.name as 3\n  r = \"\"\n  ret\n", {}, "declared str", "field type mismatch");
        expectErr("ns probeFA\npipp probe\n  out str r\n  prev.state.name as \"x\"\n  r = \"\"\n  ret\n", {}, "frozen previous-run snapshot", "prev root");
        expectErr("ns probeFA\nmapp probe\n  out str r\n  ask.card.name as \"x\"\n  r = \"\"\n  ret\n", {}, "sets a field on an input", "ask root");
        expectErr("ns probeFA\nmapp probe\n  out str r\n  parm.card.name as \"x\"\n  r = \"\"\n  ret\n", {}, "sets a field on an input", "parm root");
        expectErr("ns probeFA\nmapp probe\n  in lst str items\n  out str r\n  items.len as 3\n  r = \"\"\n  ret\n", { items: [] }, "len is the length read", "len read-only");
        expectErr("ns probeFA\nmapp probe\n  in int n\n  out str r\n  n.name as \"x\"\n  r = \"\"\n  ret\n", { n: 3 }, "not a class instance or a row", "scalar container");
        var compF = runProbe(r2, "ns probeFA\nmapp probe\n  out str r\n  Player p as new Player(name: \"Ada\", cardSets: [])\n  p.name += \"x\"\n  r = p.name\n  ret\n", {}).bundle;
        if (compF.r !== "Adax") fails.push("compound field r=" + compF.r);
        /* Copy-in isolation, direct: nested instance, nested
           list, row + nested list all mutated by the callee;
           the caller's objects are byte-identical afterwards. */
        var stateIn = { __cls: "probeFA.GameState", __v: 1,
          players: [{ __cls: "probeFA.Player", __v: 1, name: "Ada", cardSets: ["a"] }],
          cardSets: [["x"]] };
        var itemsIn = ["a", "b"];
        var rowIn = { name: "Ember", tags: ["t"] };
        var before = JSON.stringify([stateIn, itemsIn, rowIn]);
        var mut = invoke(r2["probeFA.mutate"], named({ state: stateIn, items: itemsIn, r: rowIn }), gtCtx(r2), 1);
        if (JSON.stringify([stateIn, itemsIn, rowIn]) !== before)
          fails.push("copy-in leaked: " + JSON.stringify([stateIn, itemsIn, rowIn]));
        if (!eq([mut.changedName, mut.changedItems, mut.changedRow, mut.changedTags], ["Changed", 3, "Changed", 2]))
          fails.push("mutate bundle " + JSON.stringify(mut));
        /* Caller-scope view: originals read back unchanged after
           the call, changed values arrive only via out ports. */
        var caller = runProbe(r2,
          "ns probeFA\nmapp caller\n  out str origName, str newName, int origItems\n" +
          "  GameState state as new GameState()\n  state.players app new Player(name: \"Ada\", cardSets: [])\n" +
          "  lst str items = [\"a\"]\n  row r as new d name as \"Ember\" tags as [\"t\"] b\n" +
          "  m = mutate(state: state, items: items, r: r)\n" +
          "  origName = state.players[0].name\n  newName = m.changedName\n  origItems = items.len\n  ret\n", {}).bundle;
        if (!eq([caller.origName, caller.newName, caller.origItems], ["Ada", "Changed", 1]))
          fails.push("caller " + JSON.stringify(caller));
        /* Receiver copy-in: rename mutates ths, caller's p keeps
           its name; the renamed instance comes back as an out. */
        var ren = runProbe(r2,
          "ns probeFA\nmapp ren_probe\n  out str orig, str renamed, str was\n" +
          "  Player p as new Player(name: \"Ada\", cardSets: [])\n  m = p.rename(newName: \"Bo\")\n" +
          "  orig = p.name\n  renamed = m.r.name\n  was = m.was\n  ret\n", {}).bundle;
        if (!eq([ren.orig, ren.renamed, ren.was], ["Ada", "Bo", "Ada"]))
          fails.push("rename " + JSON.stringify(ren));
        /* wth unchanged: explicit shallow copy — top field
           replaced on the copy only, nested list shared. */
        var wthB = runProbe(r2,
          "ns probeFA\nmapp wth_probe\n  out str orig, str copy, int sharedLen\n" +
          "  Player p as new Player(name: \"Ada\", cardSets: [])\n  p.cardSets app \"a\"\n" +
          "  Player copyP as p wth name as \"Bo\"\n  copyP.cardSets app \"z\"\n" +
          "  orig = p.name\n  copy = copyP.name\n  sharedLen = p.cardSets.len\n  ret\n", {}).bundle;
        if (!eq([wthB.orig, wthB.copy, wthB.sharedLen], ["Ada", "Bo", 2]))
          fails.push("wth " + JSON.stringify(wthB));
        /* Sharing inside one call + cycles: the same list in two
           ports arrives as one copy; a self-referencing row
           copies to a cycle and the caller is untouched. */
        var sharedList = ["x"];
        var shareB = invoke(parseFile("ns probeFA\nmapp share_probe\n  in lst str a, lst str b\n  out int n\n  a app \"z\"\n  n = b.len\n  ret\n"),
          named({ a: sharedList, b: sharedList }), gtCtx(r2), 1);
        if (shareB.n !== 2 || sharedList.length !== 1) fails.push("shared ports n=" + shareB.n + " caller len=" + sharedList.length);
        var cyc = { name: "a" }; cyc.self = cyc;
        var cycB = invoke(parseFile("ns probeFA\nmapp cyc_probe\n  in any box\n  out any r\n  box.name as \"z\"\n  r = box\n  ret\n"),
          named({ box: cyc }), gtCtx(r2), 1);
        if (cyc.name !== "a" || cycB.r.name !== "z" || cycB.r.self !== cycB.r)
          fails.push("cycle copy-in failed");
        /* prev. indirect: s = prev.state, mutate s — the stored
           snapshot and a second prev. read stay frozen. */
        var store = makeMemoryPrevStore();
        store.put("k", { snapshot: { state: { __cls: "probeFA.GameState", __v: 1,
          players: [{ __cls: "probeFA.Player", __v: 1, name: "Ada", cardSets: [] }], cardSets: [] } } });
        var prevCtx = gtCtx(r2); prevCtx.getPrev = function () { return store.get("k"); };
        var prevPipp = parseFile("ns probeFA\npipp prev_probe\n  out GameState state, str again\n" +
          "  state = prev.state\n  state.players[0].name as \"Changed\"\n" +
          "  again = prev.state.players[0].name\n  ret\n");
        r2[prevPipp.id] = prevPipp;
        var prevB = invoke(prevPipp, [], prevCtx, 1);
        if (!eq([prevB.state.players[0].name, prevB.again], ["Changed", "Ada"]))
          fails.push("prev indirect " + JSON.stringify(prevB));
        if (store.data.k.snapshot.state.players[0].name !== "Ada")
          fails.push("prev store mutated");
        /* ask / parm values copy in the same way. */
        var askObj = { name: "Ada" }, parmObj = { name: "Ada" };
        var apCtx = gtCtx(r2); apCtx.ask = { card: askObj }; apCtx.parm = { card: parmObj };
        var apB = invoke(parseFile("ns probeFA\nmapp ap_probe\n  out str a, str p\n" +
          "  c1 = ask.card\n  c1.name as \"z\"\n  a = ask.card.name\n" +
          "  c2 = parm.card\n  c2.name as \"z\"\n  p = parm.card.name\n  ret\n"), [], apCtx, 1);
        if (!eq([apB.a, apB.p], ["Ada", "Ada"]) || askObj.name !== "Ada" || parmObj.name !== "Ada")
          fails.push("ask/parm copy-in " + JSON.stringify(apB));
        /* Pipp artifact: a later step mutating the step variable
           does not rewrite the recorded artifact. */
        var artCtx = gtCtx(r2);
        var artPipp = parseFile("ns probeFA\npipp art_probe\n  out str now\n" +
          "  a = probeFA.setup(playerCount: 1)\n  a.gameState.players[0].name as \"Later\"\n" +
          "  now = a.gameState.players[0].name\n  ret\n");
        r2[artPipp.id] = artPipp;
        var setupEntry = parseFile("ns probeFA\nmapp setup\n  in int playerCount\n  out GameState gameState\n" +
          "  gameState as new GameState()\n  gameState.players app new Player(name: \"player0\", cardSets: [])\n  ret\n");
        r2[setupEntry.id] = setupEntry;
        var artB = invoke(artPipp, [], artCtx, 1);
        var artRec = artCtx.trace.filter(function (x) { return x.step === "a"; })[0];
        if (artB.now !== "Later" || !artRec || artRec.outputs.gameState.players[0].name !== "player0")
          fails.push("artifact record rewritten: " + JSON.stringify(artRec && artRec.outputs));
        /* Transpiled spellings: copy-in at the top, field set in
           place, helper only when a file copies, no sys leak. */
        var spell = {
          js: ["state = csCopyIn(state, _csSeen);", "items = csCopyIn(items, _csSeen);", "csIdx(state.players, 0).name = \"Changed\";", "function csCopyIn"],
          py: ["state = cs_copy_in(state, _cs_seen)", "state[\"players\"][0][\"name\"] = \"Changed\"", "def cs_copy_in"],
          java: ["CsCopy.copyIn(state, _csSeen)", "((Map) (Cs.idx((List) state.get(\"players\"), 0))).put(\"name\"", "class CsCopy"],
          cs: ["state = CsCopy.CopyIn(state, _csSeen);", "state[\"players\"]", "[\"name\"] = (string) \"Changed\";", "static class CsCopy"]
        };
        ["js", "py", "java", "cs"].forEach(function (lang) {
          var code = transpileFile(r2["probeFA.mutate"], lang, r2).code;
          spell[lang].forEach(function (frag) { if (code.indexOf(frag) < 0) fails.push(lang + " spelling missing " + frag); });
          var body = code.split("\n").filter(function (l) { return l.indexOf("Transpiled from CShort:") < 0; }).join("\n");
          if (/\bsys\b/.test(body)) fails.push("sys leak in " + lang + " probeFA.mutate");
          var scalar = transpileFile(parseFile("ns probeFA\nmapp scalar_only\n  in int n\n  out int r\n  r = n + 1\n  ret\n"), lang, r2).code;
          if (/CsCopy|csCopyIn|cs_copy_in/.test(scalar)) fails.push(lang + " scalar-only file gained the copy helper");
        });
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "exact nested line player0..2 · =/dt/row/cast forms · unknown/get/type/root errors named · deep copy-in isolation (instance/list/row/receiver/ask/parm/prev/artifact) · wth shallow explicit · shared ports one copy, cycle copies · copy-in + field-set spellings ×4, helper only when needed, no sys" };
      }
    },
    {
      name: "Typed feh loop variable: feh Player player in players (Dec 13, 2026)",
      expected: "Decision 10 type-first applies to the loop variable: feh Player player in gameState.players (bare class, nested namespace, alpha d…b), feh str name, feh lst str row with a nested feh str cell, dotted feh probeFeh.Player player, and pipp turns = feh(Player player in players) all run; untyped feh x in xs unchanged (feh n / feh row names still accepted); element mismatch both ways and an unknown class are check errors naming both types / the class; the variable is scoped to the body; a malformed header names both forms; Java/C# declare the typed variable (String/string, List<String>, Map/dynamic), JS const, Python plain, no sys",
      run: function (reg) {
        var fails = [];
        var r2 = {};
        Object.keys(reg).forEach(function (k) { r2[k] = reg[k]; });
        ["ns probeFeh\npub cls Player\n  in str name = \"\"\n  in dbl skill = 0\n",
         "ns probeFeh\npub cls GameState\n  in lst Player players\n  in lst lst str cardSets\n"
        ].forEach(function (src) { var f = parseFile(src); r2[f.id] = f; });
        function expectErr(src, args, frag, label) {
          var e = probeError(r2, src, args);
          if (!e || e.message.indexOf(frag) < 0 || !e.csLine) fails.push(label + ": " + (e ? e.message : "no error"));
        }
        /* Tom's shape (probe names): nested namespace, bare class
           type resolved up the chain, member list, alpha block. */
        var tom = runProbe(r2,
          "ns probeFeh dt Play\nmapp Play\n  in GameState gameStateIn\n  out dbl total\n  total as 0\n" +
          "  feh Player player in gameStateIn.players d\n    total = total + player.skill\n  b\n  ret\n",
          { gameStateIn: { __cls: "probeFeh.GameState", __v: 1, cardSets: [],
              players: [{ __cls: "probeFeh.Player", __v: 1, name: "a", skill: 1.5 },
                        { __cls: "probeFeh.Player", __v: 1, name: "b", skill: 2.5 }] } }).bundle;
        if (tom.total !== 4) fails.push("tom shape total " + tom.total);
        var forms = runProbe(r2,
          "ns probeFeh\nmapp forms\n  in lst str names, lst lst str sets, lst int xs\n  out str joined, int cells, int sum\n" +
          "  joined as \"\"\n  feh str name in names {\n    joined = joined + name\n  }\n" +
          "  cells as 0\n  feh lst str row in sets\n    feh str cell in row\n      cells = cells + cell.len\n" +
          "  sum as 0\n  feh x in xs\n    sum = sum + x\n  ret\n",
          { names: ["a", "b"], sets: [["ab", "c"], ["d"]], xs: [1, 2, 3] }).bundle;
        if (!eq([forms.joined, forms.cells, forms.sum], ["ab", 4, 6])) fails.push("forms " + JSON.stringify(forms));
        var dotted = runProbe(r2,
          "ns other\nmapp d\n  in lst probeFeh.Player players\n  out str r\n  r as \"\"\n" +
          "  feh probeFeh.Player player in players\n    r = r + player.name\n  ret\n",
          { players: [{ __cls: "probeFeh.Player", __v: 1, name: "Ada", skill: 0 }] }).bundle;
        if (dotted.r !== "Ada") fails.push("dotted " + JSON.stringify(dotted));
        var pipp = runProbe(r2,
          "ns probeFeh\npipp pp\n  in lst Player players\n  out dbl total\n  dbl acc as 0\n" +
          "  turns = feh(Player player in players)\n    acc = acc + player.skill\n  total = acc\n  ret\n",
          { players: [{ __cls: "probeFeh.Player", __v: 1, name: "a", skill: 3 }] }).bundle;
        if (pipp.total !== 3) fails.push("pipp feh " + JSON.stringify(pipp));
        /* Mismatch both ways, unknown class, scope, bad header. */
        expectErr("ns probeFeh\nmapp mm\n  in lst Player players\n  out str r\n  r as \"\"\n  feh str name in players\n    r = name\n  ret\n",
          { players: [] }, "declared str, but the list's elements are Player", "str over lst Player");
        expectErr("ns probeFeh\nmapp mm2\n  in lst str names\n  out int n\n  n as 0\n  feh Player player in names\n    n = n + 1\n  ret\n",
          { names: [] }, "declared Player, but the list's elements are str", "Player over lst str");
        expectErr("ns probeFeh\nmapp uc\n  in lst any xs\n  out int n\n  n as 0\n  feh Nope item in xs\n    n = n + 1\n  ret\n",
          { xs: [] }, "'Nope' is not a class in the library", "unknown class");
        expectErr("ns probeFeh\nmapp sc\n  in lst str names\n  out str r\n  feh str name in names\n    r = name\n  r = name\n  ret\n",
          { names: ["a"] }, "Unknown name 'name'", "loop var scoped to body");
        expectErr("ns probeFeh\nmapp bf\n  in lst str names\n  out int n\n  n as 0\n  feh names\n    n = n + 1\n  ret\n",
          { names: [] }, "feh item in list or feh Player player in players", "bad header names both forms");
        /* Transpiled spellings: typed declaration in Java/C#. */
        var spellEntry = parseFile(
          "ns probeFeh\nmapp spell\n  in lst str names, lst lst str sets, lst Player players\n  out str r\n  r as \"\"\n" +
          "  feh str name in names\n    r = r + name\n  feh lst str row in sets\n    r = r + row[0]\n" +
          "  feh Player player in players\n    r = r + player.name\n  ret\n");
        var spell = {
          js: ["for (const name of names)", "for (const row of sets)", "for (const player of players)"],
          py: ["for name in names:", "for row in sets:", "for player in players:"],
          java: ["for (String name : names)", "for (List<String> row : sets)", "for (Map<String, Object> player : players)"],
          cs: ["foreach (string name in names)", "foreach (List<string> row in sets)", "foreach (dynamic player in players)"]
        };
        ["js", "py", "java", "cs"].forEach(function (lang) {
          var code = transpileFile(spellEntry, lang, r2).code;
          spell[lang].forEach(function (frag) { if (code.indexOf(frag) < 0) fails.push(lang + " spelling missing " + frag); });
          var body = code.split("\n").filter(function (l) { return l.indexOf("Transpiled from CShort:") < 0; }).join("\n");
          if (/\bsys\b/.test(body)) fails.push("sys leak in " + lang + " typed feh");
        });
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "bare/dotted class + str + lst str row + nested + pipp typed feh run · untyped unchanged · mismatch/unknown/scope/header errors named · typed declarations Java/C#, const JS, plain Python, no sys" };
      }
    },
    {
      name: "Silent failures: string-time records, Run/close always surface errors (Dec 13, 2026)",
      expected: "run/artifact records whose time is an ISO string (JSON round trip) render in manifest/artifacts and survive doLibrarySave without throwing; a pre-run throw (generateParm) shows in the Run card instead of aborting the click; a close-time flush throw keeps the tab open and shows under the editor; closing the last tab explains itself visibly",
      run: function (reg) {
        var fails = [];
        var savedRecords = runRecords, savedBench = benchArtifacts, savedTabs = openTabs;
        var savedFile = currentFile, savedId = currentId;
        currentFile = parseFile("ns probe\nmapp zz_silent\n  out int r\n  r = 1\n  ret\n");
        currentId = "probe.zz_silent";
        var ee = document.getElementById("editorError"), ro = document.getElementById("runOutput");
        var savedEE = ee ? ee.innerHTML : "", savedRO = ro ? ro.innerHTML : "";
        try {
          runRecords = [{ n: 99, time: "2026-12-13T12:00:00.000Z", file: "probe.zz_silent", status: "done", note: "", warnings: [], libraryVersions: [], pauses: { asks: [], exceptions: [], dialog: [] } }];
          benchArtifacts = [{ key: "probe|zz", producer: "probe", name: "zz", value: 1, runN: 99, time: "2026-12-13T12:00:00.000Z" }];
          try { renderManifest(); renderArtifacts(); if (typeof doLibrarySave === "function") doLibrarySave(); }
          catch (e1) { fails.push("string-time render/save threw: " + e1.message); }
          var man = document.getElementById("manifest");
          if (man && man.textContent.indexOf("probe.zz_silent") < 0) fails.push("manifest missing probe record");
          /* Pre-run throw surfaces in the Run card. */
          var origGen = generateParm;
          generateParm = function () { throw new Error("probe pre-run boom"); };
          try { doRun(false); } catch (e2) { fails.push("doRun threw instead of surfacing: " + e2.message); }
          generateParm = origGen;
          if (!ro || ro.textContent.indexOf("probe pre-run boom") < 0) fails.push("run card did not show pre-run error: " + (ro ? ro.textContent : "no runOutput"));
          /* Close-time flush throw: tab stays, error visible. */
          openTabs = ["probe.zz_a", "probe.zz_b"];
          var origCommit = commitLibraryChange;
          commitLibraryChange = function () { throw new Error("probe flush boom"); };
          try { closeTab("probe.zz_b"); } catch (e3) { fails.push("closeTab threw instead of surfacing: " + e3.message); }
          commitLibraryChange = origCommit;
          if (openTabs.indexOf("probe.zz_b") < 0) fails.push("tab closed despite flush failure");
          if (!ee || ee.textContent.indexOf("probe flush boom") < 0) fails.push("editor error did not show flush failure: " + (ee ? ee.textContent : "no editorError"));
          /* Last tab explains itself. */
          openTabs = ["probe.zz_a"];
          closeTab("probe.zz_a");
          if (!ee || ee.textContent.indexOf("Last open tab") < 0) fails.push("last-tab close gave no visible explanation");
        } finally {
          runRecords = savedRecords; benchArtifacts = savedBench; openTabs = savedTabs;
          currentFile = savedFile; currentId = savedId;
          if (ee) ee.innerHTML = savedEE;
          if (ro) ro.innerHTML = savedRO;
          try { renderManifest(); renderArtifacts(); if (typeof renderTabs === "function") renderTabs(); } catch (e4) { /* guard restores too */ }
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "string-time records render + save · pre-run throw shown in Run card · flush throw keeps tab + shows under editor · last-tab close explains itself" };
      }
    },
    {
      name: "Bare class port in Run form: blank = nul, ?? fallback runs (Dec 14, 2026)",
      expected: "in GameState gameStateIn = nul (bare class type, nested namespace) gets class fields in the Run form, not a plain text field; left blank, the generated parm omits it so it arrives nul and gameStateIn ?? Setup(playerCount: 2).gameState falls back, feh (Player player in gameState.players) runs over the dealt players; a supplied state is used as-is; a string passed to the class port errors naming the port/type instead of '.players on a string'; Setup() with no playerCount errors naming the missing port and the fix",
      run: function (reg) {
        var fails = [];
        var srcs = [
          "ns probePlay\npub cls Player\n  in str name = \"\"\n  in lst lst str cardSets\n  in dbl skill = 0\n",
          "ns probePlay\npub cls GameState\n  in lst Player players\n  in lst lst str cardSets\n",
          "ns probePlay dt PotatoDance\nmapp Setup\n  in int playerCount\n  out GameState gameState\n  gameState as new GameState()\n  For(int i = 0, i < playerCount, i inc){\n    gameState.players app new Player()\n    gameState.players[i].name as sys.str.format(\"player{0}\", i)\n    gameState.players[i].skill as i\n  }\n  ret\n",
          "ns probePlay dt PotatoDance\nmapp Play\n  in GameState gameStateIn = nul\n  out GameState gameState, dbl total\n  total as 0\n  gameState as gameStateIn ?? probePlay.PotatoDance.Setup(playerCount: 2).gameState\n  r = sys.random(seed: 42)\n  feh (Player player in gameState.players) d\n    r = sys.random(r.seed)\n    dbl stumble = r.value + player.skill\n    total = total + stumble\n  b\n  ret\n"
        ];
        var r2 = {};
        Object.keys(reg).forEach(function (k) { r2[k] = reg[k]; });
        var addedIds = [];
        srcs.forEach(function (src) { var f = parseFile(src); r2[f.id] = f; addedIds.push(f.id); });
        /* Supplied state used as-is; omitted/nul falls back. */
        var supplied = gtInvoke(r2, "probePlay.PotatoDance.Setup", named({ playerCount: 3 })).gameState;
        var played = gtInvoke(r2, "probePlay.PotatoDance.Play", named({ gameStateIn: supplied }));
        if (!played.gameState || played.gameState.players.length !== 3) fails.push("supplied state not used: " + JSON.stringify(played));
        var fresh = gtInvoke(r2, "probePlay.PotatoDance.Play", named({}));
        if (!fresh.gameState || fresh.gameState.players.length !== 2 ||
            fresh.gameState.players[1].name !== "player1") fails.push("nul fallback did not run Setup: " + JSON.stringify(fresh));
        /* String into a class port: named error, no silent string. */
        var strErr = null;
        try { gtInvoke(r2, "probePlay.PotatoDance.Play", named({ gameStateIn: "" })); } catch (e) { strErr = e; }
        if (!strErr || strErr.message.indexOf("Port 'gameStateIn'") < 0 ||
            strErr.message.indexOf("is GameState — got a string") < 0)
          fails.push("string port error: " + (strErr ? strErr.message : "no error"));
        /* Missing required Setup arg names the port + fix. */
        var missErr = probeError(r2,
          "ns probePlay dt PotatoDance\nmapp CallSetup\n  out GameState gameState\n  gameState as probePlay.PotatoDance.Setup().gameState\n  ret\n", {});
        if (!missErr || missErr.message.indexOf("No value for port 'playerCount'") < 0 ||
            !missErr.hint || missErr.hint.indexOf("playerCount:") < 0)
          fails.push("missing playerCount error: " + (missErr ? missErr.message + " / " + missErr.hint : "no error"));
        /* Run form (DOM): bare class port gets class fields; blank
           generates a parm omitting it, and that parm runs. Probe
           entries join LIBRARY only for this form build and are
           removed in finally (suite guard restores regardless). */
        var savedFile = currentFile, savedId = currentId, pushed = [];
        try {
          srcs.forEach(function (src) {
            var f = parseFile(src);
            if (!LIBRARY.some(function (x) { return x.id === f.id; })) {
              var item = { id: f.id, kind: f.kind, group: "Mine", desc: "probe", source: src, originalSource: src, version: 1, modified: null, status: null };
              LIBRARY.push(item); pushed.push(item);
            }
          });
          currentFile = r2["probePlay.PotatoDance.Play"]; currentId = currentFile.id;
          buildForm();
          var plain = formEl.querySelector("input[data-port-name='gameStateIn'], textarea[data-port-name='gameStateIn']");
          var sub = formEl.querySelector("[data-port-name='gameStateIn__cls__players']");
          if (plain) fails.push("bare class port rendered as plain text field");
          if (!sub) fails.push("no class subfield for gameStateIn.players");
          if (formEl.textContent.indexOf("leave every field blank") < 0) fails.push("no leave-blank hint on optional class port");
          var parm = generateParm();
          if (!parm || parm.indexOf("gameStateIn = \"\"") >= 0 || parm.indexOf("Play()") < 0)
            fails.push("blank class port parm: " + JSON.stringify(parm));
          var ran = runParmSource(parm, {}, buildRegistry());
          var outState = ran && ran.results && ran.results[0] && ran.results[0].bundle && ran.results[0].bundle.gameState;
          if (!outState || !outState.players || outState.players.length !== 2)
            fails.push("generated parm did not fall back to Setup: " + JSON.stringify(ran && ran.results));
        } catch (e2) {
          fails.push("Run form probe threw: " + (e2 && e2.message || e2));
        } finally {
          LIBRARY = LIBRARY.filter(function (x) { return pushed.indexOf(x) < 0; });
          currentFile = savedFile; currentId = savedId;
          try { buildForm(); } catch (e3) { /* guard restores too */ }
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "bare class port = class fields + leave-blank hint · blank parm omits it, ?? Setup fallback runs, feh parens form over players · supplied state used · string port + missing playerCount errors named" };
      }
    },
    {
      name: "Compound assignment generally: variable, field, element, row — += -= *= /= %= and alpha ada…mda (Dec 14, 2026)",
      expected: "Tom's gameState.trackers[0] += 1 shape (probe names) compounds in place; bare variable all five ops + string += concat, obj.field, nested players[i].skill, grid[i][j], row field and r[name], alpha ada/mda; items[] += x append unchanged and bare list += still errors naming app; list element/field +=, str -=, get +=, prev. +=, missing row field, and int field += text are check/run errors naming the form; transpiled spellings in all four targets, no sys",
      run: function (reg) {
        var fails = [];
        var r2 = {};
        Object.keys(reg).forEach(function (k) { r2[k] = reg[k]; });
        ["ns probeCA\npub cls Player\n  in str name = \"\"\n  in int skill = 0\n  get shout\n    ret name + \"!\"\n",
         "ns probeCA\npub cls GameState\n  in lst Player players\n  in lst int trackers\n  in lst lst int grid\n"
        ].forEach(function (src) { var f = parseFile(src); r2[f.id] = f; });
        function expectErr(src, args, frag, label) {
          var e = probeError(r2, src, args);
          if (!e || e.message.indexOf(frag) < 0 || !e.csLine) fails.push(label + ": " + (e ? e.message : "no error"));
        }
        var b = runProbe(r2,
          "ns probeCA\nmapp probe\n  out int total, str label, int tracker, int skill, int cell, int rowCost, int rowIdx, lst str items\n" +
          "  int n as 10\n  n += 5\n  n -= 3\n  n *= 2\n  n /= 4\n  n %= 4\n  total = n\n" +
          "  str s as \"player\"\n  s += 1\n  label = s\n" +
          "  GameState gameState as new GameState()\n  gameState.trackers app 1\n  gameState.trackers[0] += 1\n  tracker = gameState.trackers[0]\n" +
          "  gameState.players app new Player(name: \"Ada\", skill: 3)\n  gameState.players[0].skill += 2\n  gameState.players[0].name ada \"!\"\n  skill = gameState.players[0].skill\n" +
          "  gameState.grid app [2, 3]\n  gameState.grid[0][1] *= 4\n  cell = gameState.grid[0][1]\n" +
          "  row r as new d cost as 5 b\n  r.cost += 2\n  r[\"cost\"] mda 4\n  rowCost = r.cost\n" +
          "  row qq as new d 10 b\n  qq[0] += 5\n  rowIdx = qq[0]\n" +
          "  items = [\"a\"]\n  items[] += \"b\"\n  items app \"c\"\n  ret\n", {}).bundle;
        if (!eq([b.total, b.label, b.tracker, b.skill, b.cell, b.rowCost, b.rowIdx, b.items],
                [2, "player1", 2, 5, 12, 3, 15, ["a", "b", "c"]]))
          fails.push("compound bundle " + JSON.stringify(b));
        /* Errors: bare list trap, list element/field, str -=,
           get, prev., missing row field, type mismatch. */
        expectErr("ns probeCA\nmapp probe\n  in lst str items\n  out lst str r\n  items += \"z\"\n  r = items\n  ret\n", { items: ["a"] }, "does not append", "bare list trap");
        expectErr("ns probeCA\nmapp probe\n  out int r\n  GameState g as new GameState()\n  g.grid app [1]\n  g.grid[0] += 1\n  r = 0\n  ret\n", {}, "is a list", "list element compound");
        expectErr("ns probeCA\nmapp probe\n  out int r\n  GameState g as new GameState()\n  g.trackers += 1\n  r = 0\n  ret\n", {}, "does not append", "list field compound");
        expectErr("ns probeCA\nmapp probe\n  out str r\n  str s as \"a\"\n  s -= \"b\"\n  r = s\n  ret\n", {}, "only += ", "str minus");
        expectErr("ns probeCA\nmapp probe\n  out str r\n  Player p as new Player(name: \"Ada\")\n  p.shout += \"x\"\n  r = \"\"\n  ret\n", {}, "get field on probeCA.Player", "get compound");
        expectErr("ns probeCA\npipp probe\n  out int r\n  prev.r += 1\n  r = prev.r ?? 0\n  ret\n", {}, "frozen previous-run snapshot", "prev compound");
        expectErr("ns probeCA\nmapp probe\n  out int r\n  row qq as new d b\n  qq.cost += 1\n  r = 0\n  ret\n", {}, "reads the current value first", "missing row field");
        expectErr("ns probeCA\nmapp probe\n  out int r\n  Player p as new Player(skill: 3)\n  p.skill += \"x\"\n  r = p.skill\n  ret\n", {}, "declared int", "int field += text");
        /* Autostyle syntax form converts compound both ways,
           append included. */
        if (typeof convertSyntaxForm === "function") {
          var alpha = convertSyntaxForm("  gameState.trackers[0] += 1\n  items[] += \"b\"\n", "alpha", "lower");
          if (alpha.indexOf("ada") < 0 || alpha.indexOf("+=") >= 0) fails.push("autostyle alpha: " + alpha);
          var sym = convertSyntaxForm("  gameState.trackers[0] ada 1\n", "symbol", "lower");
          if (sym.indexOf("+=") < 0) fails.push("autostyle symbol: " + sym);
        }
        /* Transpiled spellings, no sys. */
        var spellEntry = parseFile(
          "ns probeCA\nmapp spell_probe\n  in GameState gameState, any box, int i\n  out int r\n" +
          "  gameState.trackers[0] += 1\n  gameState.players[i].skill += 2\n  box[i] += 3\n  r = gameState.trackers[0]\n  ret\n");
        r2[spellEntry.id] = spellEntry;
        ["js", "py", "java", "cs"].forEach(function (lang) {
          var code = transpileFile(spellEntry, lang, r2).code;
          if (code.indexOf("compound") < 0 && code.indexOf("Compound") < 0 && code.indexOf("+ 1") < 0)
            fails.push(lang + " compound spelling missing");
          if (code.indexOf("box") < 0) fails.push(lang + " box missing");
          var body = code.split("\n").filter(function (l) { return l.indexOf("Transpiled from CShort:") < 0; }).join("\n");
          if (/\bsys\b/.test(body)) fails.push("sys leak in " + lang + " compound spell_probe");
        });
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "trackers[0] += 1 · bare all ops + string concat · field/nested/grid/row/alpha · append unchanged, bare list trap kept · list/str/get/prev/missing/type errors named · autostyle both ways · 4-target spellings, no sys" };
      }
    },
    {
      name: "Formatted value viewer: indented foldable coloured tree for class results and artifacts (Dec 14, 2026)",
      expected: "nested GameState-like value renders indented tree with class badge, coloured key/string/number/boolean/nul, chevron fold toggles aria-expanded and hides children, Expand/Collapse all work, Raw toggle shows the previous view and persists preference, Copy text is indented with class header, large list caps rendered nodes behind Show more, scalar renders unchanged",
      run: function (reg) {
        var fails = [];
        var prevPref = null;
        try { prevPref = localStorage.getItem("app.valueView.v1"); } catch (e) {}
        try {
          var v = { __cls: "probeVV.GameState", __v: 1,
            players: [{ __cls: "probeVV.Player", __v: 1, name: "Ada", skill: 3, alive: true, note: null, cardSets: [["gold", "red"], []] }],
            trackers: [2, 0], label: "stanza" };
          var raw = document.createElement("div"); raw.className = "probe-raw"; raw.textContent = "raw-view";
          var el = valueViewer(v, raw);
          document.body.appendChild(el);
          function q(sel) { return el.querySelectorAll(sel); }
          if (!q(".vv-tree .vv-cls").length || el.textContent.indexOf("probeVV.GameState") < 0) fails.push("class badge missing");
          if (!q(".vv-key").length || !q(".vv-str").length || !q(".vv-num").length || !q(".vv-bool").length || !q(".vv-nul").length)
            fails.push("colour classes missing");
          if (!q(".vv-kids .vv-kids").length) fails.push("indent nesting missing");
          if (el.textContent.indexOf("__cls") >= 0) fails.push("__cls leaked");
          var tog = q(".vv-toggle")[0];
          if (!tog || tog.getAttribute("aria-expanded") !== "true") fails.push("root toggle not expanded");
          tog.click();
          if (tog.getAttribute("aria-expanded") !== "false") fails.push("fold aria");
          var kids = el.querySelector(".vv-node > .vv-kids");
          if (!kids || !kids.hidden) fails.push("fold hides children");
          var btns = Array.prototype.slice.call(q(".vv-bar .btn"));
          function byText(t) { return btns.filter(function (b) { return b.textContent === t; })[0]; }
          byText("Expand all").click();
          if (tog.getAttribute("aria-expanded") !== "true") fails.push("expand all");
          byText("Collapse all").click();
          var openCount = Array.prototype.filter.call(q(".vv-toggle"), function (t) { return t.getAttribute("aria-expanded") === "true"; }).length;
          if (openCount !== 1) fails.push("collapse all leaves root only, got " + openCount);
          byText("Raw").click();
          if (!el.querySelector(".vv-raw") || el.querySelector(".vv-raw").hidden) fails.push("raw toggle shows raw");
          if (!el.querySelector(".vv-tree").hidden) fails.push("raw toggle hides tree");
          if (valueViewMode() !== "raw") fails.push("preference persists raw");
          byText("Formatted").click();
          if (valueViewMode() !== "formatted") fails.push("preference persists formatted");
          var text = formattedValueText(v);
          if (text.indexOf("probeVV.GameState {") !== 0 || text.indexOf("\n  players: [") < 0 ||
              text.indexOf('name: "Ada"') < 0 || text.indexOf("alive: tru") < 0 || text.indexOf("note: nul") < 0)
            fails.push("copy text shape: " + text.slice(0, 120));
          /* Large value caps rendered nodes. */
          var big = { items: [] };
          for (var i = 0; i < 600; i++) big.items.push({ n: i });
          var el2 = valueViewer(big, document.createElement("div"));
          document.body.appendChild(el2);
          var rendered = el2.querySelectorAll(".vv-node").length;
          if (rendered > 260) fails.push("large cap rendered " + rendered);
          if (!el2.querySelector(".vv-more")) fails.push("show more missing");
          el2.remove();
          el.remove();
          if (typeof renderValue === "function") {
            var scalar = renderValue(42);
            if (scalar.textContent !== "42" || scalar.querySelector(".vv-tree")) fails.push("scalar unchanged");
          }
        } finally {
          try {
            if (prevPref === null) localStorage.removeItem("app.valueView.v1");
            else localStorage.setItem("app.valueView.v1", prevPref);
          } catch (e) {}
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "tree+badge+colours+indent · fold/expand/collapse · raw toggle+persist · copy text · large cap · scalar unchanged" };
      }
    },
    {
      name: "Artifacts sort + inline expand: newest default, six orders, View as file inline (Dec 14, 2026)",
      expected: "sort control offers newest/oldest/name A-Z/Z-A/fully-qualified A-Z/Z-A and persists choice, default newest puts latest run first, each order correct with stable ties, Expand renders the shared formatted viewer inline in the card, View as file expands inline (not below the list), download/view errors surface in the card",
      run: function (reg) {
        var fails = [];
        var prevSort = null, prevBench = benchArtifacts;
        try { prevSort = localStorage.getItem("app.artifactSort.v1"); } catch (e) {}
        try {
          var t0 = new Date("2026-12-14T10:00:00");
          benchArtifacts = [
            { key: "p1|probeArt.Zeta.out", producer: "probeArt.Zeta", name: "probeArt.Zeta.out", runN: 1, time: t0, value: { __cls: "probeArt.State", __v: 1, label: "old" } },
            { key: "p2|probeArt.Alpha.out", producer: "probeArt.Alpha", name: "probeArt.Alpha.out", runN: 3, time: new Date(t0.getTime() + 2000), value: { __cls: "probeArt.State", __v: 1, label: "new", players: [{ name: "Ada" }] } },
            { key: "p3|probeArt.Mid.aaa", producer: "probeArt.Mid", name: "probeArt.Mid.aaa", runN: 2, time: new Date(t0.getTime() + 1000), value: 42 }
          ];
          try { localStorage.removeItem("app.artifactSort.v1"); } catch (e) {}
          renderArtifacts();
          var sel = document.getElementById("artSort");
          if (!sel) fails.push("sort control missing");
          else {
            var vals = Array.prototype.map.call(sel.options, function (o) { return o.value; }).join(",");
            if (vals !== "newest,oldest,name-asc,name-desc,fq-asc,fq-desc") fails.push("sort options " + vals);
            if (sel.value !== "newest") fails.push("default not newest: " + sel.value);
          }
          function names() {
            return Array.prototype.map.call(document.querySelectorAll("#artifacts .art-item[data-artifact-name]"),
              function (el) { return el.getAttribute("data-artifact-name"); }).join(",");
          }
          if (names() !== "probeArt.Alpha.out,probeArt.Mid.aaa,probeArt.Zeta.out") fails.push("newest order " + names());
          var expect = {
            "oldest": "probeArt.Zeta.out,probeArt.Mid.aaa,probeArt.Alpha.out",
            "name-asc": "probeArt.Mid.aaa,probeArt.Alpha.out,probeArt.Zeta.out",
            "name-desc": "probeArt.Alpha.out,probeArt.Zeta.out,probeArt.Mid.aaa",
            "fq-asc": "probeArt.Alpha.out,probeArt.Mid.aaa,probeArt.Zeta.out",
            "fq-desc": "probeArt.Zeta.out,probeArt.Mid.aaa,probeArt.Alpha.out"
          };
          Object.keys(expect).forEach(function (mode) {
            sel.value = mode;
            sel.dispatchEvent(new Event("change", { bubbles: true }));
            if (names() !== expect[mode]) fails.push(mode + " order " + names());
            if (artifactSortMode() !== mode) fails.push(mode + " not persisted");
          });
          sel.value = "newest";
          sel.dispatchEvent(new Event("change", { bubbles: true }));
          var first = document.querySelector("#artifacts .art-item[data-artifact-name]");
          var btns = Array.prototype.slice.call(first.querySelectorAll("button"));
          function byText(t) { return btns.filter(function (b) { return b.textContent === t; })[0]; }
          if (!byText("Expand") || !byText("View as file") || !byText("Download")) fails.push("card buttons missing");
          byText("View as file").click();
          var panel = first.querySelector(".art-expand");
          if (!panel || panel.hidden) fails.push("view as file did not expand inline");
          if (!panel.querySelector(".value-viewer .vv-tree")) fails.push("shared formatted viewer missing inline");
          if (panel.textContent.indexOf("probeArt.State") < 0) fails.push("class badge missing inline");
          if (byText("Collapse") && byText("Collapse").getAttribute("aria-expanded") !== "true") fails.push("expand aria");
          byText("Collapse").click();
          if (!panel.hidden) fails.push("collapse hides panel");
          /* Error surface: cyclic value breaks artifactText JSON. */
          var cyc = {}; cyc.self = cyc;
          benchArtifacts = [{ key: "p9|probeArt.Cyc.out", producer: "probeArt.Cyc", name: "probeArt.Cyc.out", runN: 9, time: new Date(), value: cyc }];
          renderArtifacts();
          var cycItem = document.querySelector("#artifacts .art-item[data-artifact-name]");
          var cycBtns = Array.prototype.slice.call(cycItem.querySelectorAll("button"));
          cycBtns.filter(function (b) { return b.textContent === "View as file"; })[0].click();
          if (!cycItem.querySelector(".art-error")) fails.push("view error not surfaced in card");
        } finally {
          benchArtifacts = prevBench;
          try {
            if (prevSort === null) localStorage.removeItem("app.artifactSort.v1");
            else localStorage.setItem("app.artifactSort.v1", prevSort);
          } catch (e) {}
          renderArtifacts();
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "six sort orders + persist + newest default · inline expand shared viewer · view-as-file inline · error in card" };
      }
    }    ,
    {
      name: "Namespace badge consistency: single, nested, and default namespaces all show short name + badge in Library, tabs, Trash, editor header, and Run target (Dec 14, 2026)",
      expected: "demo/Games single-namespace, Games.PotatoDance nested, and user default files render short name with namespace badge (method keeps Class.name, badge is the namespace); full name in tooltip/aria-label; search by full name finds them; tabs/header/Run target agree; Trash agrees",
      run: function (reg) {
        var fails = [];
        var prevLib = LIBRARY, prevTrash = LIBRARY_TRASH, prevTabs = openTabs, prevId = currentId;
        var search = document.getElementById("libSearch");
        var prevSearch = search ? search.value : "";
        var prevSub = (typeof librarySubtab !== "undefined") ? librarySubtab : "mapp";
        function entry(id, kind, src) { return { id: id, kind: kind, group: "Mine", desc: "probe", source: src, version: 1 }; }
        try {
          LIBRARY = [
            entry("probeNs.Single", "mapp", "ns probeNs\nmapp Single\n  out int r\n  r = 1\n  ret\n"),
            entry("probeNs.DeepNs.Deep", "mapp", "ns probeNs dt DeepNs\nmapp Deep\n  out int r\n  r = 2\n  ret\n"),
            entry("user.probeMine", "mapp", "mapp probeMine\n  out int r\n  r = 3\n  ret\n"),
            entry("probeNs.Widget.label", "mapp", "ns probeNs Widget\nmapp label\n  out str r\n  r = \"x\"\n  ret\n"),
            entry("probeNs.Widget", "cls", "ns probeNs\ncls Widget\n  in str name\n  use mapp label\n")
          ];
          if (typeof librarySubtab !== "undefined") librarySubtab = "mapp";
          if (search) search.value = "";
          renderLibrary();
          function cardFor(full) {
            var heads = document.querySelectorAll("#library .lib-head");
            for (var i = 0; i < heads.length; i++)
              if ((heads[i].getAttribute("aria-label") || "").indexOf(full) === 0) return heads[i];
            return null;
          }
          [["probeNs.Single", "Single", "probeNs"], ["probeNs.DeepNs.Deep", "Deep", "probeNs.DeepNs"],
           ["user.probeMine", "probeMine", "user"], ["probeNs.Widget.label", "Widget.label", "probeNs"]].forEach(function (c) {
            var h = cardFor(c[0]);
            if (!h) { fails.push("card missing " + c[0]); return; }
            var badge = h.querySelector(".chip.ns-user");
            if (!badge || badge.textContent !== c[2]) fails.push(c[0] + " badge " + (badge && badge.textContent));
            if (h.textContent.indexOf(c[1]) < 0) fails.push(c[0] + " short name missing: " + h.textContent);
            if (h.textContent.indexOf(c[0]) >= 0) fails.push(c[0] + " full name still in card text: " + h.textContent);
          });
          /* Search by full name still finds single + nested. */
          if (search) {
            search.value = "probeNs.DeepNs.Deep"; renderLibrary();
            if (!cardFor("probeNs.DeepNs.Deep")) fails.push("search full nested name failed");
            search.value = "probeNs.Single"; renderLibrary();
            if (!cardFor("probeNs.Single")) fails.push("search full single name failed");
            search.value = "";
          }
          /* Classes subtab: short class name + badge. */
          if (typeof librarySubtab !== "undefined") librarySubtab = "cls";
          renderLibrary();
          var clsCard = cardFor("probeNs.Widget");
          if (!clsCard || !clsCard.querySelector(".chip.ns-user") || clsCard.querySelector(".chip.ns-user").textContent !== "probeNs")
            fails.push("cls badge missing");
          if (typeof librarySubtab !== "undefined") librarySubtab = "mapp";
          /* Tabs + editor header + Run target. */
          openTabs = ["probeNs.Single", "probeNs.DeepNs.Deep", "user.probeMine"];
          currentId = "probeNs.Single";
          renderTabs();
          var tabText = Array.prototype.map.call(document.querySelectorAll("#tabs .tab"), function (t) { return t.textContent; }).join("|");
          if (tabText.indexOf("Single · probeNs") < 0 || tabText.indexOf("Deep · probeNs.DeepNs") < 0 || tabText.indexOf("probeMine · user") < 0)
            fails.push("tabs: " + tabText);
          openEntry("probeNs.Single");
          if (document.getElementById("fileName").textContent !== "Single") fails.push("header name " + document.getElementById("fileName").textContent);
          var fnNs = document.getElementById("fileNs");
          if (!fnNs || fnNs.hidden || fnNs.textContent !== "probeNs") fails.push("header badge " + (fnNs && fnNs.textContent));
          if (document.getElementById("runTargetName").textContent !== "Single · probeNs")
            fails.push("run target " + document.getElementById("runTargetName").textContent);
          /* Trash agrees. */
          LIBRARY_TRASH = [{ id: "probeNs.Single", kind: "mapp", source: LIBRARY[0].source, version: 1, deletedAt: new Date().toISOString(), restoreBy: new Date().toISOString() }];
          renderTrash();
          var trashEl = document.getElementById("libraryTrash");
          if (!trashEl || trashEl.textContent.indexOf("Single") < 0 || trashEl.textContent.indexOf("probeNs.Single") >= 0
              || !trashEl.querySelector(".chip.ns-user"))
            fails.push("trash display: " + (trashEl && trashEl.textContent));
        } finally {
          LIBRARY = prevLib; LIBRARY_TRASH = prevTrash; openTabs = prevTabs; currentId = prevId;
          if (typeof librarySubtab !== "undefined") librarySubtab = prevSub;
          if (search) search.value = prevSearch;
          renderLibrary(); renderTrash(); renderTabs();
          if (prevId && LIBRARY.filter(function (x) { return x.id === prevId; })[0]) openEntry(prevId);
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "single/nested/user/method/cls short+badge · search full name · tabs/header/Run/Trash agree" };
      }
    }

    ,
    {
      name: "Parm creation + New parm button: valid template, visible errors, prefilled parm per mapp/pipp (Dec 16, 2026)",
      expected: "+ New parm creates a parseable parm, opens it, lands on Parameter sets; bad parm name shows alert error; expanded mapp/pipp card New parm creates collision-safe prefilled parm and opens it",
      run: function (reg) {
        var fails = [];
        var prevLib = LIBRARY, prevTrash = LIBRARY_TRASH, prevTabs = openTabs, prevId = currentId;
        var prevSub = (typeof librarySubtab !== "undefined") ? librarySubtab : "mapp";
        var search = document.getElementById("libSearch");
        var prevSearch = search ? search.value : "";
        function entry(id, kind, src) { return { id: id, kind: kind, group: "Mine", desc: "probe", source: src, version: 1 }; }
        try {
          LIBRARY = [
            entry("probeParm.greet2", "mapp", "ns probeParm\nmapp greet2\n  in str name\n  in int count = 2\n  out str r\n  r = name\n  ret\n"),
            entry("probeParm.flow", "pipp", "ns probeParm\npipp flow\n  in str txt\n  out str r\n  r = txt\n  ret\n"),
            entry("demo.greet", "mapp", "ns demo\nmapp greet\n  in str name\n  out str r\n  r = name\n  ret\n"),
            entry("greet2_parm", "parm", "parm greet2_parm\n  run probeParm.greet2(name: \"x\")\n")
          ];
          LIBRARY_TRASH = [];
          if (search) search.value = "";
          if (typeof librarySubtab !== "undefined") librarySubtab = "mapp";
          renderLibrary();
          /* + New parm: valid template, opens, subtab switches. */
          var form = document.getElementById("newForm");
          form.hidden = false;
          document.getElementById("newKind").value = "parm";
          document.getElementById("newName").value = "probe_new_parm";
          document.getElementById("createBtn").click();
          var created = LIBRARY.filter(function (x) { return x.id === "probe_new_parm" && x.kind === "parm"; })[0];
          if (!created) fails.push("parm not created");
          else {
            try { parseFile(created.source); } catch (e) { fails.push("parm template does not parse: " + e.message); }
            if (created.source.indexOf("run demo.greet") < 0) fails.push("template run target missing: " + created.source);
          }
          if (currentId !== "probe_new_parm") fails.push("created parm not open: " + currentId);
          if (typeof librarySubtab !== "undefined" && librarySubtab !== "parm") fails.push("subtab not parm: " + librarySubtab);
          /* Bad name: visible alert, nothing created. */
          form.hidden = false;
          document.getElementById("newKind").value = "parm";
          document.getElementById("newName").value = "bad.name";
          document.getElementById("createBtn").click();
          var msg = document.getElementById("newFormMsg");
          if (!msg || msg.hidden || msg.getAttribute("role") !== "alert" || msg.textContent.indexOf("plain word") < 0)
            fails.push("bad-name error not visible alert: " + (msg && msg.textContent) + " hidden=" + (msg && msg.hidden));
          if (LIBRARY.some(function (x) { return x.id === "bad.name"; })) fails.push("bad parm created");
          form.hidden = true;
          /* New parm button on expanded mapp card: collision-safe. */
          if (typeof librarySubtab !== "undefined") librarySubtab = "mapp";
          renderLibrary();
          function cardButton(full, label) {
            var heads = document.querySelectorAll("#library .lib-head");
            for (var i = 0; i < heads.length; i++) {
              if ((heads[i].getAttribute("aria-label") || "").indexOf(full) === 0) {
                var wrap = heads[i].closest(".lib-item");
                var btns = wrap.querySelectorAll(".lib-details button");
                for (var j = 0; j < btns.length; j++) if (btns[j].textContent === label) return btns[j];
              }
            }
            return null;
          }
          var btn = cardButton("probeParm.greet2", "New parm");
          if (!btn) fails.push("New parm button missing on mapp card");
          else {
            btn.click();
            var made = LIBRARY.filter(function (x) { return x.id === "greet2_parm2" && x.kind === "parm"; })[0];
            if (!made) fails.push("collision-safe parm greet2_parm2 not created: " + LIBRARY.map(function (x) { return x.id; }).join(","));
            else {
              if (made.source.indexOf("run probeParm.greet2(name: name)") < 0) fails.push("prefill run line: " + made.source);
              if (made.source.indexOf("count") >= 0) fails.push("defaulted port should be omitted: " + made.source);
              try { parseFile(made.source); } catch (e) { fails.push("prefilled parm does not parse: " + e.message); }
            }
            if (currentId !== "greet2_parm2") fails.push("prefilled parm not open: " + currentId);
          }
          /* Pipp card too. */
          if (typeof librarySubtab !== "undefined") librarySubtab = "pipp";
          renderLibrary();
          var pbtn = cardButton("probeParm.flow", "New parm");
          if (!pbtn) fails.push("New parm button missing on pipp card");
          else {
            pbtn.click();
            if (!LIBRARY.some(function (x) { return x.id === "flow_parm" && x.kind === "parm"; })) fails.push("pipp parm not created");
            if (currentId !== "flow_parm") fails.push("pipp parm not open: " + currentId);
          }
        } finally {
          LIBRARY = prevLib; LIBRARY_TRASH = prevTrash; openTabs = prevTabs; currentId = prevId;
          if (typeof librarySubtab !== "undefined") librarySubtab = prevSub;
          if (search) search.value = prevSearch;
          var f2 = document.getElementById("newForm"); if (f2) f2.hidden = true;
          renderLibrary();
          if (prevId && LIBRARY.filter(function (x) { return x.id === prevId; })[0]) openEntry(prevId);
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "parm create valid+opens+subtab · bad name alert · New parm mapp collision-safe prefill · pipp too" };
      }
    },
    {
      name: "Multiline typed list literal: new str[ one per line ] with leading commas (Tom's Setup deck, Dec 17, 2026)",
      expected: "state.cardSets app new str[ ... ] across 72 lines (leading commas, blank line, comment line) runs and the next statement parses; plain/alpha/nested/class typed literals in app/assignment/argument, trailing commas, empty new str[] unchanged; item type mismatch and unclosed bracket error clearly; all four targets emit the typed list, no sys",
      run: function (reg) {
        var fails = [];
        var r2 = {};
        Object.keys(reg).forEach(function (k) { r2[k] = reg[k]; });
        ["ns probeDeck\npub cls Widget\n  in str name = \"\"\n",
         "ns probeDeck\npub cls State\n  in lst lst str cardSets\n  in lst Widget widgets\n",
         "ns probeDeck\nmapp Count\n  in lst str xs\n  out int n\n  n = xs.len\n  ret\n"
        ].forEach(function (src) { var f = parseFile(src); r2[f.id] = f; });
        var items = [];
        for (var i = 0; i < 72; i++) items.push("\"card-" + i + "\"");
        var deck = "ns probeDeck dt deep\nmapp Setup\n  out State state, int n, str first, str last\n" +
          "  state as new State()\n  state.cardSets app new str[\n  " + items[0] + "\n" +
          items.slice(1, 36).map(function (x) { return "  , " + x; }).join("\n") + "\n\n  cmt second half\n" +
          items.slice(36).map(function (x) { return "  , " + x; }).join("\n") +
          "\n  ]\n  n = state.cardSets[0].len\n  first = state.cardSets[0][0]\n  last = state.cardSets[0][71]\n  ret\n";
        var fDeck = parseFile(deck); r2[fDeck.id] = fDeck;
        var b = invoke(fDeck, named({}), gtCtx(r2), 1);
        if (!(b.n === 72 && b.first === "card-0" && b.last === "card-71" && b.state.cardSets.length === 1))
          fails.push("72 deck: " + JSON.stringify({ n: b.n, first: b.first, last: b.last }));
        var ctx2 = runProbe(r2, "ns probeDeck\nmapp M\n  out lst str a, lst lst str g, int c, lst Widget ws, str idx, int rowN\n" +
          "  a as new str[\n    \"x\",\n    \"y\",\n  ]\n" +
          "  g as new lst lst str[\n    new str[\"p\"],\n    [\"q\", \"r\"],\n  ]\n" +
          "  c = Count(new str[\n    \"1\",\n    \"2\",\n  ]).n\n" +
          "  ws as new Widget[\n    new Widget(name: \"Ada\"),\n    new Widget(name: \"Bo\")\n  ]\n" +
          "  idx = a[1]\n  r as new d name as \"z\" b\n  rowN = r.name.len\n  ret\n", {}).bundle;
        if (!(JSON.stringify(ctx2.a) === '["x","y"]' && JSON.stringify(ctx2.g) === '[["p"],["q","r"]]' &&
              ctx2.c === 2 && ctx2.ws.length === 2 && ctx2.ws[1].name === "Bo" && ctx2.idx === "y" && ctx2.rowN === 1))
          fails.push("contexts: " + JSON.stringify(ctx2));
        var misc = runProbe(r2, "ns probeDeck\nmapp M2\n  out lst str a, lst str c, lst lst str g, lst int one\n" +
          "  a as u cm \"x\" cm \"y\" cm n\n" +
          "  c as [\n    cmt hi\n    , \"p\"\n    , \"q\",\n  ]\n" +
          "  g as []\n  g app new str[]\n  g app new lst str[]\n  g app []\n" +
          "  one as new int[3,]\n  ret\n", {}).bundle;
        if (!(JSON.stringify(misc.a) === '["x","y"]' && JSON.stringify(misc.c) === '["p","q"]' &&
              JSON.stringify(misc.g) === "[[],[],[]]" && JSON.stringify(misc.one) === "[3]"))
          fails.push("misc: " + JSON.stringify(misc));
        var mm = probeError(r2, "ns probeDeck\nmapp Bad\n  out lst str xs\n  xs as new str[1, 2]\n  ret\n", {});
        if (!mm || mm.message.indexOf("every item must be a str") < 0) fails.push("mismatch: " + (mm && mm.message));
        var un = probeError(r2, "ns probeDeck\nmapp Bad2\n  out lst str xs\n  xs as new str[\n    \"a\"\n  ret\n", {});
        if (!un || un.csLine !== 4 || un.message.indexOf("never closed") < 0) fails.push("unclosed: " + (un && un.message + " @" + un.csLine));
        ["js", "py", "cs", "java"].forEach(function (lang) {
          var code = transpileFile(fDeck, lang, r2).code;
          if (code.indexOf("card-71") < 0) fails.push(lang + " deck emit");
          var body = code.split("\n").filter(function (l) { return l.indexOf("Transpiled from CShort:") < 0; }).join("\n");
          if (/\bsys\b/.test(body)) fails.push("sys leak in " + lang);
        });
        if (transpileFile(fDeck, "cs", r2).code.indexOf('new List<string> { "card-0"') < 0) fails.push("cs typed emit");
        if (transpileFile(fDeck, "java", r2).code.indexOf('new ArrayList<String>(List.of("card-0"') < 0) fails.push("java typed emit");
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "72-line deck app + next stmt · assign/arg/nested/class typed · alpha/plain leading+trailing commas, comments · empty intact · mismatch + unclosed errors · 4-target typed emit, no sys" };
      }
    },
    {
      name: "Paused step error detail: inner mapp line, jump, Open mapp, nested chain, retry after fix (Dec 18, 2026)",
      expected: "pipp-in-pipp step calling a mapp that pops an empty list pauses showing Cannot pop, probe.PopEmpty line 6 tap-to-jump, Details code line, step breadcrumb Outer -> Inner -> PopEmpty, Open mapp button; jumping opens PopEmpty at line 6 and the pause card survives; fixing in the editor and Retry re-runs the original pipp to Run finished; a loop-iteration failure pauses with the same line detail",
      run: function (reg) {
        var fails = [];
        var prevLib = LIBRARY, prevTabs = openTabs, prevId = currentId;
        var prevOverrides = (typeof sessionOverrides !== "undefined") ? sessionOverrides : {};
        function entry(id, kind, src) { return { id: id, kind: kind, group: "Mine", desc: "probe", source: src, version: 1 }; }
        var popSrc = "ns probe\nmapp PopEmpty\n  out str r\n  lst str xs as new str[]\n  cmt take one\n  r = xs pop\n  ret\n";
        try {
          LIBRARY = [
            entry("probe.PopEmpty", "mapp", popSrc),
            entry("probe.Inner", "pipp", "ns probe\npipp Inner\n  out str r\n  stepPlay = probe.PopEmpty()\n  r = stepPlay.r\n  ret\n"),
            entry("probe.Outer", "pipp", "ns probe\npipp Outer\n  out str r\n  innerStep = probe.Inner()\n  r = innerStep.r\n  ret\n"),
            entry("probe.LoopFlow", "pipp", "ns probe\npipp LoopFlow\n  out str r\n  r = \"\"\n  feh int i in [1]\n    got = probe.PopEmpty()\n    r = got.r\n  ret\n")
          ];
          if (typeof sessionOverrides !== "undefined") sessionOverrides = {};
          openEntry("probe.Outer", "run");
          doRun(false);
          var card = document.querySelector(".step-pause");
          if (!card) fails.push("no step-pause card");
          else {
            var txt = card.textContent || "";
            if (txt.indexOf("Cannot pop") < 0) fails.push("pop message missing: " + txt);
            if (txt.indexOf("probe.PopEmpty \u00b7 line 6 \u2014 tap to jump there") < 0)
              fails.push("where/jump line missing: " + txt);
            var crumb = card.querySelector(".pause-chain");
            if (!crumb || crumb.textContent.indexOf("probe.Outer step innerStep (probe.Inner)") < 0 ||
                crumb.textContent.indexOf("probe.Inner step stepPlay (probe.PopEmpty)") < 0 ||
                crumb.textContent.indexOf("probe.PopEmpty line 6") < 0)
              fails.push("breadcrumb: " + (crumb && crumb.textContent));
            var det = card.querySelector(".inner-error .edetails");
            if (!det || det.textContent.indexOf("r = xs pop") < 0)
              fails.push("Details code line missing: " + (det && det.textContent));
            var openBtn = null, retryBtn = null;
            card.querySelectorAll("button").forEach(function (b) {
              if (b.textContent === "Open mapp") openBtn = b;
              if (b.textContent === "Retry step") retryBtn = b;
            });
            if (!openBtn) fails.push("Open mapp button missing");
            if (!retryBtn) fails.push("Retry step button missing");
            var where = card.querySelector(".ewhere.ejump");
            if (!where) fails.push("jump element missing");
            else {
              where.click();
              if (currentId !== "probe.PopEmpty") fails.push("jump did not open PopEmpty: " + currentId);
              var sel = editorEl.value.slice(editorEl.selectionStart, editorEl.selectionEnd);
              if (sel.indexOf("xs pop") < 0) fails.push("jump selection not line 6: " + JSON.stringify(sel));
              if (!document.contains(card)) fails.push("pause card did not survive jump");
              if (openBtn) { openBtn.click(); if (currentId !== "probe.PopEmpty") fails.push("Open mapp: " + currentId); }
              /* Fix in the editor, then Retry from the surviving
                 card — it must re-run Outer, not the open mapp. */
              editorEl.value = "ns probe\nmapp PopEmpty\n  out str r\n  r = \"ok\"\n  ret\n";
              editorEl.dispatchEvent(new Event("input", { bubbles: true }));
              if (retryBtn) retryBtn.click();
              var outText = document.getElementById("runOutput").textContent || "";
              if (outText.indexOf("Run finished") < 0 || outText.indexOf("probe.Outer") < 0 || outText.indexOf("ok") < 0)
                fails.push("retry after fix output: " + outText);
            }
          }
          /* Loop iteration failure: same detail via the loop step. */
          LIBRARY.filter(function (x) { return x.id === "probe.PopEmpty"; })[0].source = popSrc;
          if (typeof sessionOverrides !== "undefined") sessionOverrides = {};
          openEntry("probe.LoopFlow", "run");
          doRun(false);
          var loopCard = document.querySelector(".step-pause");
          if (!loopCard) fails.push("no loop step-pause card");
          else {
            var ltxt = loopCard.textContent || "";
            if (ltxt.indexOf("iteration 0") < 0 || ltxt.indexOf("probe.PopEmpty \u00b7 line 6") < 0)
              fails.push("loop pause detail: " + ltxt);
            var stopBtn = null;
            loopCard.querySelectorAll("button").forEach(function (b) { if (b.textContent === "Stop run") stopBtn = b; });
            if (stopBtn) stopBtn.click(); else fails.push("loop Stop run missing");
          }
        } catch (e) { fails.push("threw: " + (e && e.message || e)); }
        finally {
          LIBRARY = prevLib; openTabs = prevTabs;
          if (typeof sessionOverrides !== "undefined") sessionOverrides = prevOverrides;
          renderLibrary();
          if (prevId && LIBRARY.filter(function (x) { return x.id === prevId; })[0]) openEntry(prevId);
          else currentId = prevId;
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "pop-empty pause: line 6 jump + Details + breadcrumb + Open mapp · jump selects line, pause survives · fix + Retry re-runs Outer finished · loop iteration pause same detail" };
      }
    },
    {
      name: "Mobile overflow + golden isolation: steps fit screen width, probe runs never become Last run (Dec 18, 2026)",
      expected: "stylesheet wraps step rows, puts loop iterations on their own full-width row, clips page horizontal overflow, scrolls wide tables in-card; snapshot/restore around a probe.LoopFlow run leaves runSeq, run records, bench artifacts, Last-run text, run output, and stored autosave exactly as before; purge removes exact probe records/artifacts/files but keeps user records",
      run: function (reg) {
        var fails = [];
        /* CSS containment rules present in the loaded sheet.
           Per-sheet guard: cross-origin sheets (Google Fonts)
           throw on cssRules in real Chrome and must not abort
           reading our own same-origin sheet — that was the
           live 121/122 failure; jsdom never loads the font
           sheet, so the harness could not see it. If our own
           sheet's cssRules is blocked anyway, fall back to
           the prefetched stylesheet text and assert on that;
           if that text is unavailable it is reported
           distinctly, and computed-style containment below
           still asserts regardless. */
        var css = "";
        var ownSheetSeen = false;
        for (var si = 0; si < document.styleSheets.length; si++) {
          var sheet = document.styleSheets[si];
          var href = sheet.href || "";
          var crossOrigin = false;
          try { crossOrigin = !!href && new URL(href).origin !== location.origin; }
          catch (e) { crossOrigin = false; }
          if (crossOrigin) continue;
          ownSheetSeen = true;
          try {
            var rules = sheet.cssRules;
            for (var ri = 0; ri < rules.length; ri++) css += rules[ri].cssText + "\n";
          } catch (e) {
            if (ownCssTextCache) css += ownCssTextCache + "\n";
            else fails.push("stylesheet cssRules blocked and prefetched text unavailable: " + href);
          }
        }
        if (!ownSheetSeen) fails.push("no same-origin stylesheet found");
        /* Computed containment, independent of sheet readability:
           the page itself must clip horizontal overflow. */
        try {
          var rootOverflow = getComputedStyle(document.documentElement).overflowX;
          var bodyOverflow = getComputedStyle(document.body).overflowX;
          if (rootOverflow !== "clip" && rootOverflow !== "hidden")
            fails.push("computed html overflow-x: " + rootOverflow);
          if (bodyOverflow !== "clip" && bodyOverflow !== "hidden")
            fails.push("computed body overflow-x: " + bodyOverflow);
        } catch (e) { fails.push("computed overflow check threw: " + e.message); }
        if (css.indexOf("overflow-x: clip") < 0) fails.push("page overflow-x clip missing");
        if (!/\.step-list li \{[^}]*flex-wrap: wrap/.test(css)) fails.push("step row wrap missing");
        if (!/\.step-list li > details \{[^}]*flex: 1 1 100%/.test(css)) fails.push("iterations full-width row missing");
        if (!/table\.rows \{[^}]*overflow-x: auto/.test(css)) fails.push("table in-card scroll missing");
        if (css.indexOf("overflow-wrap: anywhere") < 0) fails.push("overflow-wrap anywhere missing");
        if (!/\.step-list li \{[^}]*display: grid/.test(css)) fails.push("mobile step stacking grid missing");
        if (css.indexOf("grid-column: 1 / -1") < 0) fails.push("details full-row stacking missing");
        /* Isolation: pollute exactly like the Dec 18 screenshot,
           then restore and compare everything visible/stored. */
        var beforeSeq = runSeq;
        var beforeRecords = runRecords.length;
        var beforeBench = benchArtifacts.length;
        var beforeLast = document.getElementById("lastRunSummary").textContent;
        var beforeOut = document.getElementById("runOutput").textContent;
        var beforeCurrent = currentId;
        var beforeRunTarget = document.getElementById("runTargetName").textContent;
        var beforeFileName = document.getElementById("fileName").textContent;
        var beforeEditor = document.getElementById("editor").value;
        var beforeWorkspace = typeof activeWorkspaceId !== "undefined" ? activeWorkspaceId : null;
        var beforeRaw = null;
        beforeRaw = (typeof storeGet === "function") ? storeGet("app.workspace.autosave.v1") : null;
        var snap = snapshotUserState();
        try {
          function entry(id, kind, src) { return { id: id, kind: kind, group: "Mine", desc: "probe", source: src, version: 1 }; }
          LIBRARY = LIBRARY.concat([
            entry("probe.PopEmpty", "mapp", "ns probe\nmapp PopEmpty\n  out str r\n  lst str xs as new str[]\n  r = xs pop\n  ret\n"),
            entry("probe.LoopFlow", "pipp", "ns probe\npipp LoopFlow\n  out str r\n  r = \"\"\n  feh int i in [1]\n    got = probe.PopEmpty()\n    r = got.r\n  ret\n")
          ]);
          openEntry("probe.LoopFlow", "run");
          doRun(false);
          var stopBtn = null;
          document.querySelectorAll(".step-pause button").forEach(function (b) { if (b.textContent === "Stop run") stopBtn = b; });
          if (stopBtn) stopBtn.click();
          if (runSeq === beforeSeq) fails.push("probe run did not advance runSeq (test is vacuous)");
          /* Purge: exact probe ids go, user records stay, and
             Last run surfaces the newest user record even when
             stored order puts an older one ahead of it (the
             Dec 18 demo.pick-behind-#109 revert). */
          runRecords.push({ n: 999002, time: new Date(), file: "demo.pick", status: "done", note: "" });
          runRecords.unshift({ n: 999001, time: new Date(), file: "cards.check_deck_review", status: "failed", note: "old" });
          runRecords.unshift({ n: 999003, time: new Date(), file: "probe.LoopFlow", status: "failed", note: "x" });
          benchArtifacts.push({ key: "probe.LoopFlow|r", producer: "probe.LoopFlow", name: "probe.LoopFlow.r", value: 1, runN: 999001, time: new Date() });
          if (typeof purgeTestProbeState !== "function") fails.push("purgeTestProbeState missing");
          else {
            purgeTestProbeState();
            if (runRecords.some(function (r) { return r.file === "probe.LoopFlow"; })) fails.push("purge left probe record");
            if (!runRecords.some(function (r) { return r.file === "demo.pick"; })) fails.push("purge removed user record");
            if (runSeq !== 999002) fails.push("purge runSeq " + runSeq + ", want 999002");
            var purgeLast = document.getElementById("lastRunSummary").textContent;
            if (purgeLast.indexOf("#999002") < 0 || purgeLast.indexOf("demo.pick") < 0)
              fails.push("purge Last run reverted: " + purgeLast);
            if (currentId === "probe.LoopFlow" ||
                document.getElementById("runTargetName").textContent.indexOf("probe") >= 0 ||
                document.getElementById("fileName").textContent.indexOf("LoopFlow") >= 0)
              fails.push("purge left probe in targets: " + currentId + " / " +
                document.getElementById("runTargetName").textContent);
            if (benchArtifacts.some(function (a) { return a.producer === "probe.LoopFlow"; })) fails.push("purge left probe artifact");
            if (LIBRARY.some(function (e) { return e.id === "probe.LoopFlow"; })) fails.push("purge left probe file");
          }
        } catch (e) { fails.push("threw: " + (e && e.message || e)); }
        finally { restoreUserState(snap); }
        if (runSeq !== beforeSeq) fails.push("runSeq " + beforeSeq + " -> " + runSeq);
        if (runRecords.length !== beforeRecords) fails.push("records " + beforeRecords + " -> " + runRecords.length);
        if (benchArtifacts.length !== beforeBench) fails.push("bench " + beforeBench + " -> " + benchArtifacts.length);
        var afterLast = document.getElementById("lastRunSummary").textContent;
        if (afterLast !== beforeLast) fails.push("Last run changed: " + JSON.stringify(afterLast));
        var afterOut = document.getElementById("runOutput").textContent;
        if (afterOut !== beforeOut) fails.push("run output changed");
        var afterRaw = null;
        afterRaw = (typeof storeGet === "function") ? storeGet("app.workspace.autosave.v1") : null;
        if (afterRaw !== beforeRaw) fails.push("stored autosave changed by probe run");
        if (typeof autosaveTimer !== "undefined" && autosaveTimer && !snap.autosavePending)
          fails.push("probe autosave timer still pending after restore");
        if (typeof libraryTimer !== "undefined" && libraryTimer && !snap.libraryPending)
          fails.push("probe library timer still pending after restore");
        if (currentId !== beforeCurrent) fails.push("currentId " + beforeCurrent + " -> " + currentId);
        if (document.getElementById("runTargetName").textContent !== beforeRunTarget)
          fails.push("Run target changed: " + document.getElementById("runTargetName").textContent);
        if (document.getElementById("fileName").textContent !== beforeFileName)
          fails.push("editor target changed: " + document.getElementById("fileName").textContent);
        if (document.getElementById("editor").value !== beforeEditor) fails.push("editor content changed");
        if ((typeof activeWorkspaceId !== "undefined" ? activeWorkspaceId : null) !== beforeWorkspace)
          fails.push("active workspace changed");
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "step wrap + iterations full row + page clip + table scroll · probe run restored: runSeq/records/bench/Last run/output/autosave unchanged, no timer leak · purge exact-id only" };
      }
    },
    {
      name: "Storage: IndexedDB migration plan, history retention pruning, compact autosave (Dec 20, 2026)",
      expected: "migration plan: local wins pre-migration and is copied to IndexedDB, IndexedDB wins after migration and local copy is dropped, newer emergency local copy wins; retention keeps last 100 runs + latest + prev. artifact, instance prev. snapshots capped at 10, emergency levels prune to 25 then 5; stored autosave JSON is compact (no pretty-print)",
      run: function (reg) {
        var fails = [];
        if (typeof TLRMStore === "undefined") return { pass: false, actual: "TLRMStore missing" };
        var A = "app.workspace.autosave.v1";
        var plan1 = TLRMStore.planMigration({ "app.workspace.autosave.v1": "local" }, {}, null);
        if (plan1.use[A] !== "local" || plan1.writeIdb.indexOf(A) < 0) fails.push("pre-migration plan wrong");
        var plan2 = TLRMStore.planMigration({ "app.workspace.autosave.v1": "stale-local" },
          { "app.workspace.autosave.v1": { savedAt: "2026-12-20T00:00:00Z", value: "idb" } }, { backend: "idb" });
        if (plan2.use[A] !== "idb" || plan2.removeLocal.indexOf(A) < 0) fails.push("post-migration plan wrong");
        var plan3 = TLRMStore.planMigration({ "app.workspace.autosave.v1": "emergency" },
          { "app.workspace.autosave.v1": { savedAt: "2026-12-20T00:00:00Z", value: "idb" } },
          { backend: "idb", emergencyAt: "2026-12-20T01:00:00Z" });
        if (plan3.use[A] !== "emergency" || plan3.writeIdb.indexOf(A) < 0) fails.push("emergency plan wrong");
        var savedRecords = runRecords, savedBench = benchArtifacts,
            savedInstances = pippInstances, savedRetention = historyRetention,
            savedNotice = storageNoticeMsg;
        try {
          historyRetention = 100;
          runRecords = [];
          for (var i = 1; i <= 150; i++)
            runRecords.unshift({ n: i, time: new Date(), file: "probe.zz_storage", status: "done", note: "" });
          benchArtifacts = [{ key: "k|prev.x", producer: "k", name: "prev.x", value: 1, runN: 1, time: new Date() }];
          pippInstances = { "wb|probe.zz_storage": { key: "wb|probe.zz_storage", label: "probe.zz_storage",
            snapshot: { x: 1 }, runs: Array.from({ length: 15 }, function (_, j) { return { time: "t" + j, snapshot: { x: j } }; }) } };
          var pruned = pruneHistory(0);
          if (runRecords.length !== 100 || pruned.runs !== 50) fails.push("retention kept " + runRecords.length);
          if (!runRecords.some(function (r) { return r.n === 150; })) fails.push("latest run pruned");
          if (runRecords.some(function (r) { return r.n === 50; })) fails.push("old run kept");
          if (benchArtifacts.length !== 1) fails.push("prev. artifact pruned");
          if (pippInstances["wb|probe.zz_storage"].runs.length !== 10) fails.push("instance runs " + pippInstances["wb|probe.zz_storage"].runs.length);
          if (!storageNoticeMsg) fails.push("no prune warning");
          pruneHistory(1);
          if (runRecords.length !== 25) fails.push("emergency L1 kept " + runRecords.length);
          pruneHistory(2);
          if (runRecords.length !== 5) fails.push("emergency L2 kept " + runRecords.length);
          if (pippInstances["wb|probe.zz_storage"].runs.length !== 1) fails.push("emergency instance runs");
          if (!pippInstances["wb|probe.zz_storage"].snapshot) fails.push("prev. snapshot pruned");
          var built = buildAutosaveManifest();
          if (built.json.indexOf("\n  \"") >= 0) fails.push("autosave JSON pretty-printed");
          JSON.parse(built.json);
        } catch (e) { fails.push("threw: " + (e && e.message || e)); }
        finally {
          runRecords = savedRecords; benchArtifacts = savedBench;
          pippInstances = savedInstances; historyRetention = savedRetention;
          storageNoticeMsg = savedNotice;
        }
        return { pass: fails.length === 0, actual: fails.length ? fails.join("; ") : "migration plan local->idb, idb wins, emergency wins · retention 150->100, emergency 25/5, prev. kept, instance snapshots capped · compact JSON" };
      }
    }

  ];

  /* Golden tests auto-run on every load, in the user's real
     profile. They must be non-destructive by construction
     (Dec 12, 2026 data-loss bug: a + New test's cleanup deleted
     the user's own Games.PotatoDance.Setup and committed the
     deletion, on every load). Snapshot all user state the suite
     could touch and restore it exactly afterwards, whatever
     individual tests do. */
  function snapshotUserState() {
    function clone(v) { try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; } }
    function detach(id) {
      var el = document.getElementById(id);
      if (!el) return null;
      var frag = document.createDocumentFragment();
      while (el.firstChild) frag.appendChild(el.firstChild);
      return frag;
    }
    var ed = document.getElementById("editor");
    var search = document.getElementById("libSearch");
    var parm = document.getElementById("parmBox");
    /* Every localStorage key, not a named few: tests touch
       workspaces/sync/shares/autostyle/sort/value-view too, and
       a missed key is a silent write into the user's profile. */
    var storage = {};
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        /* Large records live in the store cache / IndexedDB;
           snapshotting them through localStorage and writing
           them back is exactly what quota-fails on a full
           profile (live golden 121/122, Dec 20). */
        if (k !== null && !(typeof TLRMStore !== "undefined" && TLRMStore.BIG_KEYS.indexOf(k) >= 0))
          storage[k] = localStorage.getItem(k);
      }
    } catch (e) { /* storage unavailable: nothing to snapshot */ }
    /* Header / Run-target DOM: restore used to set currentId,
       currentFile and editor text directly without re-rendering
       these, so the last probe test's file (probe.LoopFlow,
       cards.validate_cards) stayed in both targets (Dec 18). */
    var headerDom = {};
    ["fileName", "fileNs", "fileKind", "editorFoot", "runTargetName", "crumbFile", "crumbKind"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) headerDom[id] = {
        text: el.textContent, title: el.title || "", cls: el.className,
        hidden: !!el.hidden, aria: el.getAttribute && el.getAttribute("aria-label")
      };
    });
    var panels = [];
    document.querySelectorAll("[id^='view-'], .view-tab, .lib-subtab").forEach(function (el) {
      panels.push({
        hidden: !!el.hidden, cls: el.className,
        sel: el.getAttribute && el.getAttribute("aria-selected")
      });
    });
    return {
      library: clone(typeof LIBRARY !== "undefined" ? LIBRARY : []),
      trash: clone(typeof LIBRARY_TRASH !== "undefined" ? LIBRARY_TRASH : []),
      seen: clone(typeof shippedSeenIds !== "undefined" ? shippedSeenIds : []),
      autoAdded: clone(typeof shippedAutoAdded !== "undefined" ? shippedAutoAdded : []),
      instances: clone(typeof pippInstances !== "undefined" ? pippInstances : {}),
      records: clone(typeof runRecords !== "undefined" ? runRecords : []),
      /* runSeq was the Dec 18 leak: records restored but the
         counter kept probe increments, inflating the next real
         run number; and Last-run/artifacts/run-output DOM was
         never re-rendered, so probe.LoopFlow stayed on screen
         as "Last run #248" with its Steps trace. */
      runSeq: typeof runSeq !== "undefined" ? runSeq : 0,
      bench: clone(typeof benchArtifacts !== "undefined" ? benchArtifacts : null),
      workspaces: clone(typeof workspaces !== "undefined" ? workspaces : []),
      activeWorkspaceId: typeof activeWorkspaceId !== "undefined" ? activeWorkspaceId : null,
      workspaceName: typeof workspaceName !== "undefined" ? workspaceName : "",
      exportLang: typeof exportLang !== "undefined" ? exportLang : "cs",
      lastExport: clone(typeof lastExport !== "undefined" ? lastExport : null),
      viewingTranspiled: typeof viewingTranspiled !== "undefined" ? viewingTranspiled : false,
      runNowSample: typeof runNowSample !== "undefined" ? runNowSample : false,
      autosave: {
        state: typeof autosaveState !== "undefined" ? autosaveState : "idle",
        lastTime: typeof autosaveLastTime !== "undefined" ? autosaveLastTime : null,
        size: typeof autosaveSizeBytes !== "undefined" ? autosaveSizeBytes : 0,
        error: typeof autosaveErrorMessage !== "undefined" ? autosaveErrorMessage : "",
        preserved: clone(typeof preservedManifest !== "undefined" ? preservedManifest : null),
        lastSaved: clone(typeof lastSavedContents !== "undefined" ? lastSavedContents : {}),
        cursors: clone(typeof tabCursors !== "undefined" ? tabCursors : {}),
        cleared: typeof clearedFingerprint !== "undefined" ? clearedFingerprint : null,
        wsId: typeof autosaveWorkspaceId !== "undefined" ? autosaveWorkspaceId : null,
        wsCreated: typeof autosaveWorkspaceCreated !== "undefined" ? autosaveWorkspaceCreated : null
      },
      librarySavePending: typeof librarySavePending !== "undefined" ? librarySavePending : false,
      pendingLibraryCommit: typeof pendingLibraryCommit !== "undefined" ? pendingLibraryCommit : false,
      shares: clone(typeof SHARES !== "undefined" ? SHARES : []),
      autostyle: clone(typeof autostyleSettings !== "undefined" ? autostyleSettings : null),
      /* Pending debounced saves: a timer scheduled by a probe
         must not fire after restore and persist probe state;
         one pending before the suite is rescheduled. */
      autosavePending: typeof autosaveTimer !== "undefined" && !!autosaveTimer,
      libraryPending: typeof libraryTimer !== "undefined" && !!libraryTimer,
      currentId: typeof currentId !== "undefined" ? currentId : null,
      currentFile: clone(typeof currentFile !== "undefined" ? currentFile : null),
      notice: typeof libraryNoticeMsg !== "undefined" ? libraryNoticeMsg : "",
      openTabs: clone(typeof openTabs !== "undefined" ? openTabs : []),
      overrides: clone(typeof sessionOverrides !== "undefined" ? sessionOverrides : {}),
      editor: ed ? ed.value : null,
      editorReadOnly: ed ? !!ed.readOnly : false,
      editorSel: ed ? [ed.selectionStart, ed.selectionEnd, ed.scrollTop] : null,
      headerDom: headerDom,
      lastEditorError: typeof lastEditorError !== "undefined" ? lastEditorError : null,
      currentView: typeof currentView !== "undefined" ? currentView : null,
      librarySubtab: typeof librarySubtab !== "undefined" ? librarySubtab : null,
      search: search ? search.value : null,
      parm: parm ? parm.value : null,
      /* Live DOM children detached (not innerHTML) so the user's
         run output / pause card / form keep their listeners. */
      domRunOutput: detach("runOutput"),
      domEditorError: detach("editorError"),
      domInputForm: detach("inputForm"),
      panels: panels,
      storage: storage,
      storeCache: (typeof TLRMStore !== "undefined") ? TLRMStore.snapshotCache() : null,
      historyRetention: (typeof historyRetention !== "undefined") ? historyRetention : null,
      storageNotice: (typeof storageNoticeMsg !== "undefined") ? storageNoticeMsg : ""
    };
  }
  function restoreUserState(snap) {
    if (!snap) return;
    try {
      /* Cancel probe-scheduled debounced saves first. */
      if (typeof autosaveTimer !== "undefined" && autosaveTimer) { clearTimeout(autosaveTimer); autosaveTimer = null; }
      if (typeof libraryTimer !== "undefined" && libraryTimer) { clearTimeout(libraryTimer); libraryTimer = null; }
      if (typeof LIBRARY !== "undefined") LIBRARY = snap.library;
      if (typeof LIBRARY_TRASH !== "undefined") LIBRARY_TRASH = snap.trash;
      if (typeof shippedSeenIds !== "undefined") shippedSeenIds = snap.seen;
      if (typeof shippedAutoAdded !== "undefined") shippedAutoAdded = snap.autoAdded;
      if (typeof pippInstances !== "undefined") pippInstances = snap.instances;
      if (typeof runRecords !== "undefined") {
        runRecords = snap.records;
        runRecords.forEach(function (r) { if (r && !(r.time instanceof Date)) r.time = new Date(r.time); });
      }
      if (typeof runSeq !== "undefined") runSeq = snap.runSeq;
      if (typeof benchArtifacts !== "undefined" && snap.bench !== null) {
        benchArtifacts = snap.bench;
        /* JSON clone turned Date times into ISO strings; revive
           them, or renderManifest/renderArtifacts threw on
           .toLocaleTimeString inside doLibrarySave and silently
           killed Run and tab-close after every load with run
           history (Dec 13, 2026). */
        benchArtifacts.forEach(function (a) { if (a && !(a.time instanceof Date)) a.time = new Date(a.time); });
      }
      if (typeof workspaces !== "undefined") workspaces = snap.workspaces;
      if (typeof activeWorkspaceId !== "undefined") activeWorkspaceId = snap.activeWorkspaceId;
      if (typeof workspaceName !== "undefined") workspaceName = snap.workspaceName;
      if (typeof exportLang !== "undefined") exportLang = snap.exportLang;
      if (typeof lastExport !== "undefined") lastExport = snap.lastExport;
      if (typeof viewingTranspiled !== "undefined") viewingTranspiled = snap.viewingTranspiled;
      if (typeof runNowSample !== "undefined") runNowSample = snap.runNowSample;
      if (snap.autosave) {
        if (typeof autosaveState !== "undefined") autosaveState = snap.autosave.state;
        if (typeof autosaveLastTime !== "undefined") autosaveLastTime = snap.autosave.lastTime;
        if (typeof autosaveSizeBytes !== "undefined") autosaveSizeBytes = snap.autosave.size;
        if (typeof autosaveErrorMessage !== "undefined") autosaveErrorMessage = snap.autosave.error;
        if (typeof preservedManifest !== "undefined") preservedManifest = snap.autosave.preserved;
        if (typeof lastSavedContents !== "undefined") lastSavedContents = snap.autosave.lastSaved;
        if (typeof tabCursors !== "undefined") tabCursors = snap.autosave.cursors;
        if (typeof clearedFingerprint !== "undefined") clearedFingerprint = snap.autosave.cleared;
        if (typeof autosaveWorkspaceId !== "undefined") autosaveWorkspaceId = snap.autosave.wsId;
        if (typeof autosaveWorkspaceCreated !== "undefined") autosaveWorkspaceCreated = snap.autosave.wsCreated;
      }
      if (typeof librarySavePending !== "undefined") librarySavePending = snap.librarySavePending;
      if (typeof pendingLibraryCommit !== "undefined") pendingLibraryCommit = snap.pendingLibraryCommit;
      if (typeof SHARES !== "undefined") SHARES = snap.shares;
      if (typeof autostyleSettings !== "undefined" && snap.autostyle) autostyleSettings = snap.autostyle;
      if (typeof currentId !== "undefined") currentId = snap.currentId;
      if (typeof currentFile !== "undefined") currentFile = snap.currentFile;
      if (typeof libraryNoticeMsg !== "undefined") libraryNoticeMsg = snap.notice;
      if (typeof openTabs !== "undefined") openTabs = snap.openTabs;
      if (typeof sessionOverrides !== "undefined") sessionOverrides = snap.overrides;
      /* Restore every storage key exactly; delete keys the
         suite created. */
      try {
        var nowKeys = [];
        for (var i = 0; i < localStorage.length; i++) nowKeys.push(localStorage.key(i));
        nowKeys.forEach(function (k) {
          if (k !== null && !(k in snap.storage) &&
              !(typeof TLRMStore !== "undefined" && TLRMStore.BIG_KEYS.indexOf(k) >= 0)) {
            try { localStorage.removeItem(k); } catch (e) { /* per-key: quota must not abort restore */ }
          }
        });
        Object.keys(snap.storage).forEach(function (k) {
          try {
            if (localStorage.getItem(k) !== snap.storage[k]) localStorage.setItem(k, snap.storage[k]);
          } catch (e) { /* one full key must not abort the rest of restore */ }
        });
      } catch (e) { /* storage unavailable */ }
      if (snap.storeCache && typeof TLRMStore !== "undefined") TLRMStore.restoreCache(snap.storeCache);
      if (snap.historyRetention !== null && typeof historyRetention !== "undefined") historyRetention = snap.historyRetention;
      if (typeof storageNoticeMsg !== "undefined") storageNoticeMsg = snap.storageNotice || "";
      if (typeof lastEditorError !== "undefined") lastEditorError = snap.lastEditorError;
      if (typeof librarySubtab !== "undefined" && snap.librarySubtab !== null) librarySubtab = snap.librarySubtab;
      var ed = document.getElementById("editor");
      if (ed && snap.editor !== null && ed.value !== snap.editor) ed.value = snap.editor;
      if (ed) ed.readOnly = !!snap.editorReadOnly;
      /* Header / Run-target / crumb DOM exactly as before. */
      if (snap.headerDom) Object.keys(snap.headerDom).forEach(function (id) {
        var el = document.getElementById(id), rec = snap.headerDom[id];
        if (!el || !rec) return;
        el.textContent = rec.text; el.title = rec.title; el.className = rec.cls; el.hidden = rec.hidden;
        if (rec.aria !== null && el.setAttribute) el.setAttribute("aria-label", rec.aria);
        else if (el.removeAttribute) el.removeAttribute("aria-label");
      });
      if (ed && snap.editorSel) {
        try { ed.setSelectionRange(snap.editorSel[0], snap.editorSel[1]); ed.scrollTop = snap.editorSel[2] || 0; } catch (e) {}
      }
      var search = document.getElementById("libSearch");
      if (search && snap.search !== null && search.value !== snap.search) search.value = snap.search;
      var parm = document.getElementById("parmBox");
      if (parm && snap.parm !== null && parm.value !== snap.parm) parm.value = snap.parm;
      function reattach(id, frag) {
        var el = document.getElementById(id);
        if (!el || !frag) return;
        el.innerHTML = "";
        el.appendChild(frag);
      }
      reattach("runOutput", snap.domRunOutput);
      reattach("editorError", snap.domEditorError);
      reattach("inputForm", snap.domInputForm);
      document.querySelectorAll("[id^='view-'], .view-tab, .lib-subtab").forEach(function (el, idx) {
        var rec = snap.panels[idx];
        if (!rec) return;
        el.hidden = rec.hidden;
        el.className = rec.cls;
        if (rec.sel !== null && el.setAttribute) el.setAttribute("aria-selected", rec.sel);
      });
      if (typeof renderLibrary === "function") renderLibrary();
      if (typeof renderTrash === "function") renderTrash();
      if (typeof renderTabs === "function") renderTabs();
      if (typeof renderLibraryStoreNote === "function") renderLibraryStoreNote();
      if (typeof renderFileMeta === "function") renderFileMeta();
      /* The Dec 18 screenshot: these three were never
         re-rendered, so probe Last run / artifacts / manifest
         stayed on screen after the in-memory restore. */
      if (typeof renderArtifacts === "function") renderArtifacts();
      if (typeof renderManifest === "function") renderManifest();
      if (typeof renderLastRun === "function") renderLastRun();
      if (typeof renderWorkspaces === "function") renderWorkspaces();
      if (typeof renderSaveState === "function") renderSaveState();
      /* View variable + panels agree (tests switch views). */
      if (snap.currentView && typeof switchView === "function") switchView(snap.currentView);
      /* Renders above may have scheduled debounced saves of
         restored state; only a save pending before the suite
         may remain pending after it. Async setTimeout(0)
         callbacks tests queued can only re-schedule saves of
         this restored state, never probe state. */
      if (typeof autosaveTimer !== "undefined" && autosaveTimer) { clearTimeout(autosaveTimer); autosaveTimer = null; }
      if (typeof libraryTimer !== "undefined" && libraryTimer) { clearTimeout(libraryTimer); libraryTimer = null; }
      if (snap.autosavePending && typeof scheduleAutosave === "function") scheduleAutosave();
      if (snap.libraryPending && typeof scheduleLibrarySave === "function") scheduleLibrarySave();
    } catch (e) { /* restore is best-effort; individual tests are also non-destructive */ }
  }

  function runGoldenTests() {
    var userSnap = snapshotUserState();
    try { runGoldenTestsInner(); }
    finally { restoreUserState(userSnap); }
  }
  function runGoldenTestsInner() {
    var reg = seedFilledRegistry(buildRegistry());
    resultsEl.innerHTML = "";
    var passed = 0;
    var list = document.createElement("ul");
    list.className = "golden-list";
    TESTS.forEach(function (t) {
      var r;
      try { r = t.run(reg); }
      catch (e) { r = { pass: false, actual: "threw: " + (e && e.message ? e.message : String(e)) + (e && e.csLine ? " (CShort line " + e.csLine + ")" : "") }; }
      if (r.pass) passed++;
      var li = document.createElement("li");
      li.className = "golden-item";
      var dot = document.createElement("span");
      dot.className = "gdot " + (r.pass ? "pass" : "fail");
      dot.setAttribute("aria-hidden", "true");
      var body = document.createElement("div");
      var head = document.createElement("div");
      var nm = document.createElement("span");
      nm.className = "golden-name";
      nm.textContent = t.name;
      var st = document.createElement("span");
      st.className = "golden-status " + (r.pass ? "pass" : "fail");
      st.textContent = r.pass ? "Pass" : "Fail";
      head.appendChild(nm);
      head.appendChild(st);
      var det = document.createElement("div");
      det.className = "golden-detail";
      det.textContent = "expected: " + t.expected + " · actual: " + r.actual;
      body.appendChild(head);
      body.appendChild(det);
      if (r.note) {
        var nt = document.createElement("div");
        nt.className = "golden-note";
        nt.textContent = r.note;
        body.appendChild(nt);
      }
      li.appendChild(dot);
      li.appendChild(body);
      list.appendChild(li);
    });
    var sum = document.createElement("p");
    sum.className = "status-line" + (passed === TESTS.length ? " ok" : "");
    sum.textContent = passed + " of " + TESTS.length + " golden tests passed.";
    resultsEl.appendChild(sum);
    resultsEl.appendChild(list);
    if (summaryEl) summaryEl.textContent = passed + " / " + TESTS.length + " passed";
  }

  runBtn.addEventListener("click", runGoldenTests);
  /* Suite snapshots user state: it must run after storage init
     has loaded that state, not on starter defaults while
     IndexedDB is still loading (Dec 20). */
  if (typeof storageInitDone !== "undefined" && !storageInitDone) {
    document.addEventListener("tlrm-init-done", function () { runGoldenTests(); });
  } else {
    runGoldenTests();
  }
})();
