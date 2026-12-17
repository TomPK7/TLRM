
"use strict";
/* ============================================================
   LAYER 2 — EXECUTION (transpiler back end)
   Responsibility: the second back end off the same Layer 1 AST —
   emitters for C#, Python, Java, and JavaScript, each producing
   code plus a line map back to CShort source lines.
   Boundary: no DOM, no storage, no UI. Member calls resolve
   through the registry (§5b shorthand switch, in emitCall /
   emitE here and their interpreter twins) or are pure syntax
   (.len, via lenEmit) — there are no built-in methods any more
   (host removal, §5e / Step 12): a call with no library entry
   is a transpile-time error naming its sys.* replacement (or
   the append syntax, for add). It reads the registry and
   session sources assembled by Layer 3 and is called by
   Layer 3 — it never reaches into the UI itself.
   ============================================================ */
var LANGS = {
  cs: { label: "C#", ext: "cs" },
  py: { label: "Python", ext: "py" },
  java: { label: "Java", ext: "java" },
  js: { label: "JavaScript", ext: "js" }
};
/* (The tPascal / tCamel case converters are gone: Decision 8 —
   generated names are emitted exactly as typed, below.) */
function tBase(w, lang) {
  var m = {
    cs: { str: "string", int: "int", lng: "long", dbl: "double", flt: "float", dec: "decimal", bln: "bool", chr: "char", row: "dynamic", any: "dynamic", num: "double", obj: "dynamic" },
    py: { str: "str", int: "int", lng: "int", dbl: "float", flt: "float", dec: "Decimal", bln: "bool", chr: "str", row: "dict", any: "Any", num: "float", obj: "Any" },
    java: { str: "String", int: "int", lng: "long", dbl: "double", flt: "float", dec: "double", bln: "boolean", chr: "char", row: "Map<String, Object>", any: "Object", num: "double", obj: "Object" },
    js: { str: "string", int: "number", lng: "number", dbl: "number", flt: "number", dec: "number", bln: "boolean", chr: "string", row: "object", any: "*", num: "number", obj: "*" }
  };
  return (m[lang] && m[lang][w]) || (lang === "py" ? "Any" : lang === "cs" ? "dynamic" : lang === "java" ? "Object" : "*");
}
function tBoxed(t) { return { int: "Integer", long: "Long", double: "Double", float: "Float", boolean: "Boolean", char: "Character" }[t] || t; }
function tType(typeStr, lang) {
  var parts = String(typeStr || "any").split(" ");
  /* A class type (cards.Card) is carried in every target the way a
     row is: a field map / dictionary / dynamic object, with the
     __cls type tag and __v version inside it. No CShort namespace
     name is emitted as an identifier (emitter non-leak rule). */
  if (parts[0].indexOf(".") > 0) return lang === "java" ? "Map<String, Object>" : lang === "cs" ? "dynamic" : lang === "py" ? "dict" : "object";
  /* A bare class type (Player, lst Player) carries exactly as
     its qualified form does above. */
  if (/^[A-Z]/.test(parts[0])) return lang === "java" ? "Map<String, Object>" : lang === "cs" ? "dynamic" : lang === "py" ? "dict" : "object";
  if (parts[0] === "lst") {
    var el = tType(parts.slice(1).join(" ") || "any", lang);
    if (lang === "cs") return "List<" + el + ">";
    if (lang === "py") return "list[" + el + "]";
    if (lang === "java") return "List<" + tBoxed(el) + ">";
    return "Array";
  }
  if (parts[0] === "dct") { return lang === "cs" ? "Dictionary<string, dynamic>" : lang === "py" ? "dict" : lang === "java" ? "Map<String, Object>" : "object"; }
  return tBase(parts[0], lang);
}
/* An opt primitive port can be nul (count ?? ask.iterationCount,
   Decision 18b), so its Java/C# parameter is boxed/nullable —
   a plain int parameter could never be nul and the ask on the
   right of ?? would be dead code. Callers pass a value (boxed
   implicitly) or null for an omitted opt argument. */
function paramType(p, lang) {
  var t = tType(p.type, lang);
  var base = String(p.type || "").split(" ")[0];
  if (p.opt && !p.def && NCO_PRIM_TYPES[base]) {
    if (lang === "java") return tBoxed(t);
    if (lang === "cs") return t + "?";
  }
  return t;
}
function isOptPrimIdent(node, ctx) {
  if (!node || node.t !== "ident" || !ctx.file) return false;
  var p = (ctx.file.inPorts || []).filter(function (x) { return x.name === node.name; })[0];
  return !!(p && p.opt && !p.def && NCO_PRIM_TYPES[String(p.type).split(" ")[0]]);
}
function portKind(p) {
  if (!p) return { kind: "scalar" };
  if (p.type.indexOf("lst") === 0) { var e = p.type.split(" ")[1] || "any"; return { kind: "lst", elemKind: e === "row" ? "row" : "scalar" }; }
  if (p.type === "row") return { kind: "row" };
  if (p.type === "str") return { kind: "str" };
  /* A class-typed port is an instance (the map/dict/dynamic
     representation), not a scalar: member reads/writes on it
     emit as field access, exactly as on ths. */
  if (p.type.indexOf(".") > 0 || /^[A-Z]/.test(p.type)) return { kind: "cls", clsId: p.type };
  return { kind: "scalar" };
}
/* Copy-in purity (Dec 13, 2026): a mutable in-port type — list,
   row, dict, any/obj, or a class type (dotted or bare) — is
   deep-copied at the top of the generated function, exactly as
   the interpreter copies it in invoke, so generated code may
   mutate instances/lists/rows in scope without touching the
   caller's value. Scalars are not copied. The COPY_HELP helper
   is emitted only when a file actually copies something (a
   mutable in port / receiver, a mutable ask. answer, a parm.
   read, or a prev. read), like PREV_HELP / ASK_HELP. */
function mutablePortType(type) {
  var base = String(type || "any").split(" ")[0];
  if (base === "lst" || base === "row" || base === "dct" || base === "any" || base === "obj" || base === "var" || base === "dyn") return true;
  if (base.indexOf(".") > 0) return true;
  if (/^[A-Z]/.test(base)) return true;
  return false;
}
function copyInWrap(expr, type, lang) {
  if (lang === "py") return "cs_copy_in(" + expr + ")";
  if (lang === "js") return "csCopyIn(" + expr + ")";
  if (lang === "java") return "(" + tType(type || "any", "java") + ") CsCopy.copyIn(" + expr + ")";
  return "CsCopy.CopyIn(" + expr + ")";
}
function Em(lang) { this.lang = lang; this.lines = []; }
Em.prototype.add = function (text, csLine, ind) {
  var pad = "", unit = this.lang === "py" ? "    " : "  ";
  for (var i = 0; i < (ind || 0); i++) pad += unit;
  this.lines.push({ text: pad + text, cs: csLine || null });
};
Em.prototype.result = function () {
  var map = {}, lines = this.lines;
  lines.forEach(function (l, i) { if (l.cs) { (map[l.cs] = map[l.cs] || []).push(i + 1); } });
  return { code: lines.map(function (l) { return l.text; }).join("\n") + "\n", map: map };
};
function findEntry(parts, ctx) {
  if (!parts) return null;
  /* The transpiler twin of evalCall's rule (resolveCallParts):
     a bare name walks the file's own namespace, then parents,
     then "user" last; a dotted name is the full name as
     written, then relative to the caller's chain. If a bare
     name exists only elsewhere, transpiling stops with an error
     naming the candidates, exactly as the interpreter refuses
     to guess. */
  var callerNs = ctx.file ? ctx.file.ns : null;
  var resolved = resolveCallParts(ctx.registry, parts, callerNs);
  if (resolved.entry) return resolved.entry;
  if (parts.length === 1 && resolved.candidates.length)
    throw CSError("Transpiler: " + unqualifiedProblemText(parts[0], callerNs, resolved.candidates), null);
  return null;
}
/* Overloads of one mapp share a base generated name; overloads
   after the first get a numeric suffix (Label2, label_2, ...),
   since Python and JavaScript cannot overload by signature. */
function ovSuffix(entry, lang) {
  var idx = entry && typeof entry._ovIdx === "number" ? entry._ovIdx : 0;
  if (idx <= 0) return "";
  return (lang === "py" ? "_" : "") + (idx + 1);
}
/* sys.* primitive methods (sys migration Step 2, Decision 2):
   a method on a primitive type (ns sys str → class str) emits
   with the sys namespace dropped from every generated name — the
   method lives in a class named after the type only (str), and
   Python / JavaScript use str_split. No sys identifier
   is ever emitted into generated code. primClassOf returns the
   primitive class name for any primitive-receiver method;
   isSysPrim narrows that to sys.* methods, whose names drop the
   namespace. */
var PRIM_CLASS_TYPES = { str: true, chr: true, int: true, num: true, dbl: true, flt: true, lng: true, dec: true, bool: true, bln: true, lst: true, row: true };
function primClassOf(entry) { return entry && entry.className && PRIM_CLASS_TYPES[entry.className] ? entry.className : null; }
function isSysPrim(entry) { return !!(entry && entry.ns === "sys" && primClassOf(entry)); }
/* A plain sys mapp with no class (sys.random, Dec 12, 2026) drops
   the sys namespace the same way sys.* primitive methods do
   (Decision 2: no sys identifier in generated code). Its generated
   name is the mapp name alone — random / random_2 in Python and
   JavaScript, and in C# / Java a wrapper class named after the
   mapp holding the method of the same name (random.random),
   paralleling sys.str.split's class str. */
function isSysPlain(entry) { return !!(entry && entry.ns === "sys" && !entry.className); }
/* The C# wrapper class for a plain sys mapp capitalises the mapp
   name (Random.random): C# forbids a member with the same name as
   its enclosing type, so random.random would not compile there.
   Java allows it and keeps the name as typed. A name already
   capitalised takes a Class suffix in C# for the same reason. */
function sysPlainWrapper(entry, lang) {
  if (lang !== "cs") return entry.name;
  var w = entry.name.charAt(0).toUpperCase() + entry.name.slice(1);
  return w === entry.name ? w + "Class" : w;
}
/* Decision 8: generated names carry the CShort name exactly as
   typed, in every target — no PascalCase / camelCase / lowercase
   conversion. Names are case-sensitive, so a case-converting
   scheme would collapse two different mapps (Test.HelloWorld and
   test.helloworld) onto one generated name and break the second;
   as-typed emission keeps them distinct and keeps a mixed-case
   name working transpiled exactly as it works interpreted. The
   per-target shapes are the old ones minus the case folding:
   C# / Java qualify with the namespace as the wrapper class,
   Python / JavaScript join the parts with underscores. */
/* Nested namespaces (Dec 12, 2026): the namespace path is the
   qualifier path. C# puts all but the last segment in a real
   namespace declaration and the last segment is the wrapper
   class (ns a dt b + mapp foo -> namespace a { static class b
   { foo } }, called a.b.foo; ns a dt b dt c -> namespace a.b {
   static class c }). Java is the same shape with a package
   (package a; public class b; package a.b; public class c).
   A single-segment namespace emits exactly as before (no
   namespace/package line, wrapper class = the segment), so
   existing generated code is unchanged. Python / JavaScript
   join every segment with underscores, as they always joined
   the one segment (a_b_foo). sys.* primitive methods keep
   dropping sys entirely (Decision 2). */
function flatNs(ns) { return String(ns || "").split(".").join("_"); }
function wrapperClassOf(file) {
  if (isSysPrim(file)) return file.className;
  if (isSysPlain(file)) return file.name;
  var parts = String(file.ns || "").split(".");
  return parts[parts.length - 1];
}
function qualifierOf(file) {
  /* The dotted prefix a call writes before the generated name:
     the full namespace path, the primitive type for sys.* methods,
     or the mapp name itself for a plain sys mapp. */
  if (isSysPrim(file)) return file.className;
  if (isSysPlain(file)) return file.name;
  return file.ns;
}
function callName(entry, lang) {
  var sfx = ovSuffix(entry, lang);
  if (entry.className) {
    if (isSysPrim(entry)) {
      if (lang === "cs") return entry.className + "." + entry.className + entry.name + sfx;
      if (lang === "java") return entry.className + "." + entry.className + "_" + entry.name + sfx;
      if (lang === "py") return entry.className + "_" + entry.name + sfx;
      return entry.className + "_" + entry.name + sfx;
    }
    if (lang === "cs") return entry.ns + "." + entry.className + entry.name + sfx;
    if (lang === "java") return entry.ns + "." + entry.className + "_" + entry.name + sfx;
    if (lang === "py") return flatNs(entry.ns) + "_" + entry.className + "_" + entry.name + sfx;
    return flatNs(entry.ns) + "_" + entry.className + "_" + entry.name + sfx;
  }
  if (isSysPlain(entry)) {
    if (lang === "cs" || lang === "java") return sysPlainWrapper(entry, lang) + "." + entry.name + sfx;
    return entry.name + sfx;
  }
  if (lang === "cs") return entry.ns + "." + entry.name + sfx;
  if (lang === "java") return entry.ns + "." + entry.name + sfx;
  if (lang === "py") return flatNs(entry.ns) + "_" + entry.name + sfx;
  return flatNs(entry.ns) + "_" + entry.name + sfx;
}
function defName(entry, lang) {
  var sfx = ovSuffix(entry, lang);
  if (entry.className) {
    if (isSysPrim(entry)) {
      /* C# / Java definition names never carried the namespace
         (the method in the type's class) — only Python and
         JavaScript prefixed it, so only they differ here. */
      if (lang === "py") return entry.className + "_" + entry.name + sfx;
      if (lang === "js") return entry.className + "_" + entry.name + sfx;
    }
    if (lang === "cs") return entry.className + entry.name + sfx;
    if (lang === "java") return entry.className + "_" + entry.name + sfx;
    if (lang === "py") return flatNs(entry.ns) + "_" + entry.className + "_" + entry.name + sfx;
    return flatNs(entry.ns) + "_" + entry.className + "_" + entry.name + sfx;
  }
  if (isSysPlain(entry)) return entry.name + sfx;
  if (lang === "cs") return entry.name + sfx;
  if (lang === "java") return entry.name + sfx;
  if (lang === "py") return flatNs(entry.ns) + "_" + entry.name + sfx;
  return flatNs(entry.ns) + "_" + entry.name + sfx;
}
/* Open the C# namespace / Java package + wrapper class for a
   file, returning { ind, close } — ind is the indent level the
   file's members sit at, close(em) writes the closing braces.
   Single-segment namespaces (and sys.* primitive methods) emit
   no namespace/package line and indent exactly as before. */
function openWrapper(em, file, lang, csLine) {
  var parts = isSysPrim(file) ? [file.className] : isSysPlain(file) ? [sysPlainWrapper(file, lang)] : String(file.ns || "").split(".");
  var wrapper = parts[parts.length - 1];
  var parent = parts.slice(0, -1).join(".");
  if (lang === "cs") {
    if (parent) em.add("namespace " + parent + " {", csLine, 0);
    em.add("public static class " + wrapper + " {", csLine, parent ? 1 : 0);
    return { ind: parent ? 2 : 1, close: function () {
      em.add("}", null, parent ? 1 : 0);
      if (parent) em.add("}", null, 0);
    } };
  }
  /* Java: package must be the first line after the header
     comment, so the caller emits it before imports/HELP via
     javaPackageLine; here only the wrapper class opens. */
  em.add("public class " + wrapper + " {", csLine, 0);
  return { ind: 1, close: function () { em.add("}", null, 0); } };
}
function javaPackageLine(file) {
  var parts = isSysPrim(file) ? [file.className] : isSysPlain(file) ? [file.name] : String(file.ns || "").split(".");
  var parent = parts.slice(0, -1).join(".");
  return parent ? "package " + parent + ";" : null;
}
/* Codepoint strings (§5a.7): .len counts codepoints in every
   target. Python's len() already counts codepoints (a Python str
   IS a codepoint sequence), so it is emitted as-is. JavaScript,
   C#, and Java store strings as UTF-16, where .length / .Length /
   .length() count code units — a bug under this rule — so those
   targets route through their HELP helper (csLen / Cs.Len /
   Cs.len), which counts codepoints for a string (JS [...v],
   C# string.EnumerateRunes(), Java codePointCount) and keeps the
   plain count for a list. */
function lenEmit(objE, lang) {
  if (lang === "py") return "len(" + objE + ")";
  if (lang === "js") return "csLen(" + objE + ")";
  if (lang === "cs") return "Cs.Len(" + objE + ")";
  return "Cs.len(" + objE + ")";
}
/* (No built-in CSV emission any more: csv.parse was the host's
   built-in read, deleted with the host in §5e / Step 12. The
   member read now emits the sys.str.parse library call — see
   emitE's member case — and errors naming sys.str.parse when
   that file is not in the registry. lenEmit above stays:
   .len is syntax.) */
/* Phase 3, piece 2: a field read off a row (Map<String, Object> in
   Java, dynamic ExpandoObject in C#) has no static type, so using
   it bare as a boolean (`r.name and ...`) or in a numeric
   comparison (`r.cost >= 0`) does not compile in Java and throws
   at runtime in C#. In exactly those two contexts — the operands
   of and / or / not, and the operands of < > <= >= — a row-member
   operand is wrapped in Cs.truthy / Cs.Truthy (interpreter
   truthiness: null false, empty string false, zero false) or
   Cs.num (numeric value, NaN when not numeric, as in JS).
   Nothing else is wrapped: typed values keep their old emission,
   and == / != on a row field is left alone (out of scope here). */
function isRowMember(node, ctx) {
  return node && node.t === "member" && node.obj && memberRowish(node, ctx);
}
/* Step 16 fix (four-target gate, §6.3): a member read whose
   receiver is a row value pulled out of a container — a list
   element (rows[0].name), a nested row field (nest.stats.hp), a
   positional field of a row, a wth copy, a row literal, a new
   instance — has no env entry of its own, so the member case's
   ident-only kind lookup missed it and emitted .name on a Map /
   Dictionary / dict, which does not compile in Java or C# and
   raises AttributeError in Python. exprRowish decides whether an
   expression's value is a row (or a class instance — the same
   field map in every target), so those reads emit the same key
   access as a read on a known row variable. */
function typeWordRowish(t) { var k = kindFromTypeStr(t).kind; return k === "row" || k === "cls"; }
function exprRowish(o, ctx) {
  if (!o) return false;
  if (o.t === "rowlit" || o.t === "new") return true;
  if (o.t === "ident") { var e = ctx.env[o.name]; return !!e && (e.kind === "row" || e.kind === "cls"); }
  if (o.t === "wth") return exprRowish(o.obj, ctx);
  if (o.t === "index") return indexRowish(o, ctx);
  if (o.t === "member") {
    /* A bundle artifact of class type (a.next, where next is a
       demo.Counter out) is a field map too — its type, not its
       receiver's kind, decides. */
    if (typeWordRowish(typeOfExpr(o, ctx))) return true;
    return exprRowish(o.obj, ctx);
  }
  if (o.t === "call") return typeWordRowish(typeOfExpr(o, ctx));
  return false;
}
function indexRowish(idx, ctx) {
  var o = idx.obj;
  if (o.t === "ident") {
    var vt = (ctx.varTypes || {})[o.name];
    if (vt && vt.indexOf("lst ") === 0) return typeWordRowish(vt.slice(4));
    if (vt === "row") return true;
    var e = ctx.env[o.name];
    if (e && e.kind === "lst") return e.elemKind === "row" || (e.elemType ? typeWordRowish(e.elemType) : false);
    return !!(e && e.kind === "row");
  }
  if (o.t === "rowlit") return true;
  return exprRowish(o, ctx);
}
function memberRowish(node, ctx) { return exprRowish(node.obj, ctx); }
/* Java row read: .get("name") when the receiver expression is
   statically a Map (a row variable, a row literal, a wth copy, an
   element of a list of rows); a receiver that is only Object
   statically (a nested row field read, a positional field read)
   goes through the Cs.fld helper, which casts to a Map first. */
function javaRowGet(objNode, objE, name, ctx) {
  var fld = "Cs.fld(" + objE + ", " + JSON.stringify(name) + ")";
  if (objNode.t === "member") return fld;
  if (objNode.t === "index") {
    var io = objNode.obj, lstRow = false;
    if (io.t === "ident") {
      var vt = (ctx.varTypes || {})[io.name], ie = ctx.env[io.name];
      if (vt && vt.indexOf("lst ") === 0) lstRow = typeWordRowish(vt.slice(4));
      else if (ie && ie.kind === "lst") lstRow = ie.elemKind === "row" || (ie.elemType ? typeWordRowish(ie.elemType) : false);
    }
    if (!lstRow) return fld;
  }
  return objE + ".get(" + JSON.stringify(name) + ")";
}
/* Step 16 fix: a < / > comparison with a statically-string
   operand is a string comparison in the interpreter (code unit
   order, as in JavaScript). Java has no < on String or Object,
   and C#'s dynamic binder has no < on string either, so those
   two targets route through the Cs.cmp / Cs.Cmp helpers; every
   other comparison keeps the plain operator (with the row-member
   Cs.num wrap in Java, as before). */
function strCmpE(node, l, r, sym, ctx) {
  var lang = ctx.lang;
  if ((lang === "java" || lang === "cs") && !isRowMember(node.l, ctx) && !isRowMember(node.r, ctx) &&
      (pyStrKind(node.l, ctx) === "str" || pyStrKind(node.r, ctx) === "str"))
    return "(" + (lang === "java" ? "Cs.cmp(" : "Cs.Cmp(") + l + ", " + r + ") " + sym + " 0)";
  return "(" + rowNumOperand(node.l, l, lang, ctx) + " " + sym + " " + rowNumOperand(node.r, r, lang, ctx) + ")";
}
/* An expression whose value is a row (or a class instance, which
   travels as a field map in every target): a row literal, a wth
   copy of one, or a variable the env tracks as row / cls. eq on
   such a value is field-by-field (§5a.2), which the plain
   operators do not give in JavaScript (=== is identity) or C#
   (== on a Dictionary is identity) — those two targets route
   through the csEq / Cs.Eq helpers. Python's == on dicts and
   Java's Cs.eq (Map.equals) are already field-by-field. */
function rowishE(node, ctx) {
  if (!node) return false;
  if (node.t === "rowlit") return true;
  if (node.t === "wth") return rowishE(node.obj, ctx);
  if (node.t === "ident") { var k = ctx.env[node.name]; return !!k && (k.kind === "row" || k.kind === "cls"); }
  return false;
}
/* Replace bare field idents (and ths) in a class get expression
   with member reads on a given object node — the transpiled form
   of a get, inlined at each read site, mirroring the interpreter,
   which evaluates the same expression with the fields in scope. */
function substFields(expr, objNode, clsFile) {
  if (!expr || typeof expr !== "object") return expr;
  if (Array.isArray(expr)) return expr.map(function (e) { return substFields(e, objNode, clsFile); });
  if (expr.t === "ident") {
    if (expr.name === "ths") return objNode;
    if (clsFile.fields.some(function (f) { return f.name === expr.name; }))
      return { t: "member", obj: objNode, name: expr.name, line: expr.line };
    return expr;
  }
  var out = {};
  Object.keys(expr).forEach(function (k) { out[k] = substFields(expr[k], objNode, clsFile); });
  return out;
}
function clsOfEnv(envEntry) { return envEntry && envEntry.kind === "cls" ? envEntry.clsId : null; }
function rowBoolOperand(node, emitted, lang, ctx) {
  if (!isRowMember(node, ctx)) return emitted;
  if (lang === "java") return "Cs.truthy(" + emitted + ")";
  if (lang === "cs") return "Cs.Truthy(" + emitted + ")";
  return emitted;
}
function rowNumOperand(node, emitted, lang, ctx) {
  if (lang === "java" && isRowMember(node, ctx)) return "Cs.num(" + emitted + ")";
  return emitted;
}
/* Sys migration Step 6 (§5a.6): Python string + coercion. The
   interpreter's ad coerces: if either side is a string, both
   sides render in display form and concatenate, so "Count " + 5
   is "Count 5". JavaScript, Java, and C# do the same for string
   + natively; Python raises TypeError instead. So in the Python
   emitter only, a + where one side is statically a string and
   the other is not emits str(...) around the other side:
   formatted + v0 becomes formatted + str(v0), and "Count " + 5
   becomes "Count " + str(5).
   Exact scope: binary ad nodes in emitE — every string
   concatenation in a mapp body goes through that one case,
   including the pure sys.str.format scan's + v0 / + v1 / + v2
   lines (formatted is str, v0..v2 are any) and sys.lst.join's
   joined + ths[i] (on lst str items str() is the identity, so
   join's ordinary output is unchanged). Host join's Python
   sep.join emission is a different mechanism and is untouched,
   as is every numeric add: a + where neither side is statically
   a string emits exactly as before, in every target.
   pyStrKind is an expression's static string-ness: "str"
   (definitely a string), "non" (definitely not), or "any"
   (unknown — an any port, a row or bundle field read, a list
   element of undeclared type). Wrapping an "any" side is safe
   when the other side is known str: str() on a string is the
   identity, and on anything else it is the display coercion
   the interpreter performs. A + where neither side is known
   str is left alone — if an any value turns out to be a string
   at run time, Python still raises, as it did before this
   step; no static information decides that case. */
function pyTypeStrKind(typeStr) {
  var t = String(typeStr || "any").split(" ")[0];
  if (t === "str" || t === "chr") return "str";
  if (t === "any") return "any";
  return "non";
}
function pyStrKind(node, ctx) {
  if (!node) return "any";
  switch (node.t) {
    case "str": return "str";
    case "num": case "bool": case "nul": case "list": case "rowlit": case "new": case "where": return "non";
    case "cast": return pyTypeStrKind(node.target);
    case "ident": {
      if (node.name === "ths" && ctx.file && ctx.file.className) return pyTypeStrKind(primClassOf(ctx.file) || ctx.file.className);
      /* Declared ports win over ctx.env: emitStmt records the
         kind of an assignment's right-hand side in env before
         emitting it, so on a self-assignment (formatted =
         formatted + v0) env already holds the new expression's
         kind, not the variable's current one. An accumulator
         declared as an out port (formatted str) keeps its
         declared kind here. */
      var ports = ((ctx.file && ctx.file.inPorts) || []).concat((ctx.file && ctx.file.outPorts) || []);
      for (var i = 0; i < ports.length; i++) if (ports[i].name === node.name) return pyTypeStrKind(ports[i].type);
      var env = ctx.env[node.name];
      if (!env) return "any";
      if (env.kind === "str") return "str";
      if (env.kind === "scalar") return "any";
      return "non";
    }
    case "member": {
      if (isAskNode(node)) return pyTypeStrKind(node.askType || "any");
      if (node.name === "len" || node.name === "parse") return "non";
      var oEnv = node.obj.t === "ident" ? ctx.env[node.obj.name] : null;
      if (oEnv && oEnv.kind === "bundle" && oEnv.ports) {
        var bp = null;
        oEnv.ports.forEach(function (p) { if (p.name === node.name) bp = p; });
        return bp ? pyTypeStrKind(bp.type) : "any";
      }
      var mCls = clsOfEnv(oEnv);
      if (mCls) {
        var cf = ctx.registry[mCls];
        if (cf && cf.kind === "cls") {
          var fld = null;
          cf.fields.forEach(function (f) { if (f.name === node.name) fld = f; });
          if (fld) return pyTypeStrKind(fld.type);
        }
        return "any";
      }
      return "any";
    }
    case "index": {
      if (pyStrKind(node.obj, ctx) === "str") return "str";
      if (node.obj.t === "ident") {
        var ip = ((ctx.file && ctx.file.inPorts) || []).filter(function (p) { return p.name === node.obj.name; })[0];
        if (ip && ip.type.indexOf("lst ") === 0) return pyTypeStrKind(ip.type.slice(4));
        var bEnv = ctx.env[node.obj.name];
        if (bEnv && bEnv.kind === "lst") return bEnv.elemKind === "row" ? "non" : "any";
      }
      return "any";
    }
    case "bin": {
      if (node.op === "ad") {
        var lk = pyStrKind(node.l, ctx), rk = pyStrKind(node.r, ctx);
        if (lk === "str" || rk === "str") return "str";
        if (lk === "non" && rk === "non") return "non";
        return "any";
      }
      if (node.op === "nco") {
        var nk = pyStrKind(node.l, ctx);
        return nk === pyStrKind(node.r, ctx) ? nk : "any";
      }
      return "non";
    }
    case "listpop": {
      if (node.obj.t === "ident") {
        var lp = ((ctx.file && ctx.file.inPorts) || []).filter(function (p) { return p.name === node.obj.name; })[0];
        if (lp && lp.type.indexOf("lst ") === 0) return pyTypeStrKind(lp.type.slice(4));
      }
      return "any";
    }
    case "wth": return pyStrKind(node.obj, ctx);
    case "call": {
      var parts = flattenCallee(node.callee);
      var entry = findEntry(parts, ctx);
      if (!entry && node.callee.t === "member") {
        var cEnv = node.callee.obj.t === "ident" ? ctx.env[node.callee.obj.name] : null;
        var cCls = clsOfEnv(cEnv);
        if (cCls) entry = ctx.registry[cCls + "." + node.callee.name] || null;
        if (!entry) {
          var hm = { split: "non", parse: "non", len: "non", contains: "non", trim: "str", upper: "str", lower: "str", replace: "str", format: "str", join: "str", substring: "str" }[node.callee.name];
          return hm || "any";
        }
      }
      if (entry) return entry.outPorts.length === 1 ? pyTypeStrKind(entry.outPorts[0].type) : "non";
      return "any";
    }
  }
  return "any";
}
/* Decision 14: ?? (nco) is short-circuiting in all contexts — the
   right side is evaluated only when the left is nul, exactly as
   the interpreter does. JavaScript and C# emit ?? itself, which
   short-circuits. Java has no ??, and the old Cs.nco(l, r) helper
   call evaluated BOTH arguments before the call, so a right side
   that would error (or, later, an ask.) ran even when the left
   had a value: Java now emits the ternary (l != null ? l : r),
   whose else branch is lazy, and the Cs.nco helper is gone.
   Two typing wrinkles the plain ternary needs in Java:
   - a statically primitive left side (an int port, a .len, a
     comparison) cannot be compared to null, so its condition
     boxes it — ((Object)(l) != null ? l : r) — which is always
     true, as a primitive is never nul; the branch values and
     their type are unchanged. C# ?? has the same primitive
     restriction, so a primitive left side takes the same boxed
     ternary there instead of ??.
   - a side that is Object in Java (an any port, a pop / pul, a
     row field, a cast) would widen the ternary to Object and
     refuse a typed assignment, so it is cast to the other
     side's known reference type when there is one:
     (word != null ? word : (String)(Cs.pop(items))), and
     (v != null ? (String)(v) : "dflt") for an any v. When both
     sides share a known type the plain ternary stands.
   Python's old conditional expression short-circuited the right
   side but wrote the left expression twice, evaluating a call
   on the left twice; it now binds the left once with a walrus —
   (_cs_nco if (_cs_nco := l) is not None else r) — the walrus
   sits in the condition, which Python evaluates first, so the
   left runs once and the right still runs only when it is None.
   Nested ?? reuses the one temp safely: an inner ?? on the left
   finishes before the outer binding overwrites it, and an inner
   ?? on the right runs only after the outer test. safeName
   renames a user variable called _cs_nco in Python output so
   the temp can never clobber it. */
var NCO_PRIM_TYPES = { int: 1, lng: 1, sht: 1, byt: 1, sbt: 1, ush: 1, uin: 1, ulg: 1, num: 1, dbl: 1, flt: 1, dec: 1, bln: 1, chr: 1 };
function ncoPrimExpr(node, ctx) {
  if (!node) return false;
  if (node.t === "num" || node.t === "bool" || node.t === "not" || node.t === "neg" || node.t === "postinc") return true;
  if (node.t === "member" && node.name === "len") return true;
  if (node.t === "bin" && ["and", "or", "eq", "neq", "lt", "gt", "lte", "gte", "sb", "mu", "dv", "mod"].indexOf(node.op) >= 0) return true;
  if (node.t === "cast") return false; /* Cs.cast / Cs.Cast return Object / dynamic */
  return !!NCO_PRIM_TYPES[typeOfExpr(node, ctx)];
}
/* An expression whose Java emission is statically Object,
   whatever its CShort type: a pop / pul, a cast, an any
   variable, a row field, an ask. / parm. / in. read, an index
   that routes through Cs.idx. A list element read (List.get),
   a string index (cast to String at the read site), a bundle
   record accessor, and a call's typed return are not Object. */
function javaObjectExpr(node, ctx) {
  if (!node) return false;
  if (node.t === "listpop" || node.t === "cast") return true;
  if (node.t === "ident") return typeOfExpr(node, ctx) === "any";
  if (node.t === "index") {
    if (node.obj.t === "ident" && (ctx.env[node.obj.name] || {}).kind === "lst") return false;
    return pyStrKind(node.obj, ctx) !== "str";
  }
  if (node.t === "member") {
    if (node.name === "len" || node.name === "parse") return false;
    if (isAskNode(node)) return !node.askType || node.askType === "any";
    if (node.obj.t === "ident" && (node.obj.name === "ask" || node.obj.name === "parm" || node.obj.name === "in")) return true;
    if (node.obj.t === "ident" && (ctx.env[node.obj.name] || {}).kind === "bundle") return false;
    return memberRowish(node, ctx);
  }
  return false;
}
function ncoRefType(t) {
  return t === "str" || t === "row" || (t.indexOf("lst ") === 0 && t !== "lst any") || (t.indexOf(".") > 0 && t.indexOf(" ") < 0);
}
function javaNcoEmit(node, l, r, ctx) {
  if (isOptPrimIdent(node.l, ctx)) return "(" + l + " != null ? " + l + " : " + r + ")";
  if (ncoPrimExpr(node.l, ctx)) return "((Object)(" + l + ") != null ? " + l + " : " + r + ")";
  var lt = typeOfExpr(node.l, ctx), rt = typeOfExpr(node.r, ctx);
  /* An empty-list side (the prev.x ?? [] shape): the diamond in
     new ArrayList<>() infers Object inside a cast, so spell the
     other side's element type out instead of casting. */
  if (node.r.t === "list" && node.r.items.length === 0 && lt.indexOf("lst ") === 0 && lt !== "lst any")
    return "(" + l + " != null ? " + l + " : new ArrayList<" + tBoxed(tType(lt.slice(4), "java")) + ">())";
  if (node.l.t === "list" && node.l.items.length === 0 && rt.indexOf("lst ") === 0 && rt !== "lst any") {
    var emptyL = "new ArrayList<" + tBoxed(tType(rt.slice(4), "java")) + ">()";
    return "(" + emptyL + " != null ? " + emptyL + " : " + r + ")";
  }
  if (ncoRefType(lt) && !ncoPrimExpr(node.r, ctx) && (rt !== lt || javaObjectExpr(node.r, ctx)))
    return "(" + l + " != null ? " + l + " : (" + tType(lt, "java") + ")(" + r + "))";
  if (ncoRefType(rt) && !ncoPrimExpr(node.l, ctx) && (lt === "any" || javaObjectExpr(node.l, ctx)))
    return "(" + l + " != null ? (" + tType(rt, "java") + ")(" + l + ") : " + r + ")";
  return "(" + l + " != null ? " + l + " : " + r + ")";
}
function emitE(node, ctx) {
  var lang = ctx.lang;
  /* Decision 14/23: a prev. chain reads the frozen snapshot
     through the host getter — missing step / artifact /
     iteration is null in every target, and the getter is a pure
     read of the snapshot variable, so a ?? left side evaluates
     it once (Java ternary / Python walrus short-circuit). */
  if ((node.t === "member" || node.t === "index") && prevChainParts(node)) return prevGetEmit(node, ctx);
  switch (node.t) {
    case "num": return String(node.value);
    case "str": return JSON.stringify(node.value);
    case "bool": return lang === "py" ? (node.value ? "True" : "False") : String(node.value);
    case "nul": return lang === "py" ? "None" : "null";
    case "list": {
      var items = node.items.map(function (e) { return emitE(e, ctx); });
      /* Typed list literal (Dec 12 + 17, 2026): new str[] and
         new str["a", "b"] emit the stated element type in the
         typed targets, so they append into a lst lst str field
         without a conversion. */
      if (node.elemType) {
        if (lang === "cs") return "new List<" + tType(node.elemType, "cs") + ">" +
          (items.length ? " { " + items.join(", ") + " }" : "()");
        if (lang === "java") return items.length
          ? "new ArrayList<" + tBoxed(tType(node.elemType, "java")) + ">(List.of(" + items.join(", ") + "))"
          : "new ArrayList<" + tBoxed(tType(node.elemType, "java")) + ">()";
        return "[" + items.join(", ") + "]";
      }
      if (lang === "cs") return items.length ? "new List<dynamic> { " + items.join(", ") + " }" : "new List<dynamic>()";
      if (lang === "java") return items.length ? "new ArrayList<>(List.of(" + items.join(", ") + "))" : "new ArrayList<>()";
      return "[" + items.join(", ") + "]";
    }
    case "ident": return safeName(node.name, lang);
    case "member": {
      var name = node.name;
      var objEnv = node.obj.t === "ident" ? ctx.env[node.obj.name] : null;
      var objKind = node.obj.t === "ident" ? (objEnv || {}).kind : (node.obj.t === "call" ? "bundle" : node.obj.t === "rowlit" ? "row" : null);
      var objE = emitE(node.obj, ctx);
      /* Decision 23: ask.name emits the native host prompt —
         only reached when evaluation reaches it, so a ?? right
         side prompts only when the left was nul. parm. / in.
         keep their up-front bag reads. */
      if (isAskNode(node)) {
        var askE = askEmit(node, ctx);
        /* Copy-in: a mutable ask. answer is deep-copied into
           scope, like an in port (Dec 13, 2026). */
        return mutablePortType(node.askType || "any") ? copyInWrap(askE, node.askType || "any", lang) : askE;
      }
      if (node.obj.t === "ident" && (node.obj.name === "ask" || node.obj.name === "parm" || node.obj.name === "in")) {
        var bagE = lang === "py" ? node.obj.name + "[" + JSON.stringify(name) + "]"
          : lang === "java" ? node.obj.name + ".get(" + JSON.stringify(name) + ")"
          : objE + "." + name;
        /* Copy-in: parm. / in. values are deep-copied into scope
           (their type is not declared here, so the copy helper
           passes scalars through unchanged). */
        return (node.obj.name === "parm" || node.obj.name === "in") ? copyInWrap(bagE, "any", lang) : bagE;
      }
      /* A single-out call returns the bare value, so reading its
         sole out port off the call itself (s.add(step: m).next)
         is the value — same collapse as the bundle-variable form
         below. */
      if (node.obj.t === "call") {
        var callEn = callEntryFor(node.obj, ctx);
        if (callEn && callEn.outPorts.length === 1 && callEn.outPorts[0].name === name) return objE;
      }
      if (name === "len") return lenEmit(objE, lang);
      if (name === "parse") {
        /* §5b: csv.parse (a member read, no call) resolves to the
           sys.str.parse library entry — emit the plain-form call
           with the receiver first. There is no built-in parse to
           fall back to any more (§5e / Step 12): with no library
           entry the read is a transpile-time error naming
           sys.str.parse. */
        var pEntry3 = ctx.registry ? ctx.registry["sys.str.parse"] : null;
        if (pEntry3 && pEntry3.kind !== "cls") {
          var ovp3 = pickOverloadEmit(pEntry3, [], node);
          return callName(ovp3, lang) + "(" + objE + ")";
        }
        throw CSError("Transpiler: " + formerHostUseText("csv", "parse") + " — and the sys.str.parse library file is not in the library", node.line);
      }
      /* §5b: a bare method read on a statically-string receiver
         (txt.trim with no ()) is a transpile-time error naming the
         sys.* method — emitting objE.trim would hand back the
         target's function object, not a result. */
      if (objKind === "str") {
        var bmEntry = primShorthandEmitEntry(ctx, "str", name, node);
        if (bmEntry) throw CSError("Transpiler: '" + name + "' is a method (" + bmEntry.id + ") — a member read does not call it. Call it with (): value." + name + "()", node.line);
        if (name === "trim" || name === "upper" || name === "lower" || name === "split" || name === "contains" || name === "replace" || name === "format" || name === "substring")
          throw CSError("Transpiler: '" + name + "' is a method (sys.str." + name + ") — a member read does not call it. Call it with (): value." + name + "()", node.line);
      }
      /* Reading the sole out port of a single-out call result is
         the value itself: transpiled single-out functions return
         the bare value (spec §13), so lab.label where lab came
         from a one-out mapp is just lab. */
      if (objEnv && objEnv.kind === "bundle" && objEnv.single && objEnv.single === name) return objE;
      var memberClsId = clsOfEnv(objEnv);
      if (!memberClsId || !(ctx.registry || {})[memberClsId]) {
        /* A bare class type (in GameState state) or a nested
           container (state.players[0].name): resolve the
           container's declared type through the namespace chain
           so the field read emits as map/dict access in every
           target, not a .field the representation does not have. */
        var objClsEntry = resolveClassEntry(ctx.registry || {}, typeOfExpr(node.obj, ctx), ctx.file ? ctx.file.ns : null);
        if (objClsEntry) memberClsId = objClsEntry.id;
      }
      if (memberClsId) {
        var clsFile = ctx.registry[memberClsId];
        if (clsFile && clsFile.kind === "cls") {
          var getDef = null;
          clsFile.gets.forEach(function (g) { if (g.name === name) getDef = g; });
          if (getDef) return emitE(substFields(getDef.expr, node.obj, clsFile), ctx);
          if (lang === "py") return objE + "[" + JSON.stringify(name) + "]";
          if (lang === "cs") return objE + "[" + JSON.stringify(name) + "]";
          if (lang === "java") {
            var fld = null;
            clsFile.fields.forEach(function (f) { if (f.name === name) fld = f; });
            var raw = (node.obj.t === "ident" ? objE : "((Map) (" + objE + "))") + ".get(" + JSON.stringify(name) + ")";
            if (fld && fld.type === "str") return "(String) " + raw;
            if (fld && (fld.type === "int" || fld.type === "lng")) return "((Number) " + raw + ").intValue()";
            if (fld && (fld.type === "num" || fld.type === "dbl" || fld.type === "flt")) return "((Number) " + raw + ").doubleValue()";
            if (fld && fld.type === "bln") return "(Boolean) " + raw;
            if (fld && fld.type.indexOf("lst") === 0) return "(List) " + raw;
            return raw;
          }
          return objE + "." + name;
        }
      }
      if (objKind === "row" || memberRowish(node, ctx)) {
        /* A row field read is key access in every target whose row
           is a map / dict: Python dict[key], C# Dictionary[key],
           Java Map.get(key) (or Cs.fld when the receiver is only
           Object statically). JavaScript keeps .name on its object.
           C# used to fall through to .name here, which a Dictionary
           does not have — that was one of the Step 16 failures. */
        if (lang === "py") return objE + "[" + JSON.stringify(name) + "]";
        if (lang === "cs") {
          var rawCs = objE + "[" + JSON.stringify(name) + "]";
          var fldTCs = typeOfExpr(node, ctx);
          /* A typed field read converts: a value restored from
             prev. history JSON is a long where the field is int,
             and dynamic long does not implicitly become int. */
          if (fldTCs === "int" || fldTCs === "sht" || fldTCs === "byt" || fldTCs === "sbt" || fldTCs === "ush" || fldTCs === "uin") return "Convert.ToInt32(" + rawCs + ")";
          if (fldTCs === "lng" || fldTCs === "ulg") return "Convert.ToInt64(" + rawCs + ")";
          if (fldTCs === "num" || fldTCs === "dbl" || fldTCs === "flt" || fldTCs === "dec") return "Convert.ToDouble(" + rawCs + ")";
          if (fldTCs === "str" || fldTCs === "chr") return "Convert.ToString(" + rawCs + ")";
          if (fldTCs === "bln") return "Convert.ToBoolean(" + rawCs + ")";
          return rawCs;
        }
        if (lang === "java") {
          var rawRow = javaRowGet(node.obj, objE, name, ctx);
          var fldT = typeOfExpr(node, ctx);
          if (fldT === "str" || fldT === "chr") return "(String) " + rawRow;
          if (fldT === "int" || fldT === "lng" || fldT === "sht" || fldT === "byt" || fldT === "sbt" || fldT === "ush" || fldT === "uin") return "((Number) " + rawRow + ").intValue()";
          if (fldT === "num" || fldT === "dbl" || fldT === "flt" || fldT === "dec") return "((Number) " + rawRow + ").doubleValue()";
          if (fldT === "bln") return "(Boolean) " + rawRow;
          return rawRow;
        }
        return objE + "." + name;
      }
      if (objKind === "bundle" && lang === "cs" && node.obj.t === "ident" && (ctx.env[node.obj.name] || {}).bareAll) return objE;
      if (objKind === "bundle" && lang === "java") return objE + "." + safeName(name, lang) + "()";
      return objE + "." + name;
    }
    case "index": {
      var o = emitE(node.obj, ctx), ix = emitE(node.idx, ctx);
      var ik = node.obj.t === "ident" ? (ctx.env[node.obj.name] || {}).kind : null;
      /* A positional field read on a row (r.0, r at 0): the field
         is stored under its position as a string key in every
         target, so Python and C# index with the string form.
         Java's Cs.idx already stringifies, and JavaScript reads
         the numeric key on the object directly. */
      if ((ik === "row" || node.obj.t === "rowlit") && node.idx.t === "num" && (lang === "py" || lang === "cs"))
        return o + "[" + JSON.stringify(String(node.idx.value)) + "]";
      if (lang === "java") {
        if (ik === "lst") return o + ".get(" + ix + ")";
        /* §5a.7: Cs.idx returns the codepoint as a String for a
           string receiver; a statically string receiver casts it
           back to String so a character can be returned as a str
           port, not just compared or concatenated as an Object. */
        if (pyStrKind(node.obj, ctx) === "str") return "(String) Cs.idx(" + o + ", " + ix + ")";
        return "Cs.idx(" + o + ", " + ix + ")";
      }
      /* Codepoint strings (§5a.7): a string index must return one
         full codepoint in the UTF-16 targets. JavaScript routes
         every index through csIdx ([...o][i] for a string, o[i]
         otherwise — lists and rows are unchanged). C# routes a
         statically string-or-unknown receiver through Cs.Idx
         (EnumerateRunes for a string, list/dictionary indexing
         otherwise); a statically non-string receiver keeps the
         direct typed o[i]. Python indexes codepoints natively —
         s[i] IS the full character — so it keeps o[i] as-is.
         Together with lenEmit, this is what makes the transpiled
         character scans (sys.str.split's ths[i + j] / sep[j],
         format's ths[i], parse's scan, the upper/lower loops)
         read codepoints in every target. */
      if (lang === "js") return "csIdx(" + o + ", " + ix + ")";
      if (lang === "cs" && pyStrKind(node.obj, ctx) !== "non") return "Cs.Idx(" + o + ", " + ix + ")";
      return o + "[" + ix + "]";
    }
    case "not": return lang === "py" ? "(not " + emitE(node.e, ctx) + ")" : "!(" + rowBoolOperand(node.e, emitE(node.e, ctx), lang, ctx) + ")";
    case "neg": return "-(" + emitE(node.e, ctx) + ")";
    case "postinc": return node.obj.t === "ident" ? safeName(node.obj.name, lang) + (lang === "py" ? "" : (node.delta > 0 ? "++" : "--")) : "0";
    case "listpop": {
      /* Decision 6: items pop / items pul as an expression. Emitted
         through the per-target Cs/cs helper (HELP below), which
         throws on an empty list exactly as the interpreter does;
         a statically known non-list receiver is a transpile-time
         error naming the CShort line. */
      var po = emitE(node.obj, ctx);
      var pk = node.obj.t === "ident" ? (ctx.env[node.obj.name] || {}).kind : null;
      if (pk && pk !== "lst") throw CSError("Transpiler: " + node.op + " needs a list — the value here is not a list (" + node.op + " takes " + (node.op === "pop" ? "the last" : "the first") + " item of a list)", node.line);
      if (lang === "py") return (node.op === "pop" ? "cs_pop(" : "cs_pul(") + po + ")";
      if (lang === "cs") return (node.op === "pop" ? "Cs.Pop(" : "Cs.Pul(") + po + ")";
      if (lang === "java") return node.obj.t === "ident"
        ? (node.op === "pop" ? "Cs.pop(" : "Cs.pul(") + po + ")"
        : (node.op === "pop" ? "Cs.pop((List) (" : "Cs.pul((List) (") + po + "))";
      return (node.op === "pop" ? "csPop(" : "csPul(") + po + ")";
    }
    case "cast": {
      /* Decision 7: every cast routes through the target's cast
         helper (Cs.Cast / cs_cast / Cs.cast / csCast in HELP),
         which implements the same cast table as the interpreter —
         decimal parse for str as num, the empty rule for str as
         bln, truncation toward zero with a warning for int, and
         a run-time error naming the value and target type for a
         failed cast or an int overflow. A native target cast
         would silently clamp, wrap, or coerce instead. */
      var castFn = lang === "cs" ? "Cs.Cast" : lang === "py" ? "cs_cast" : lang === "java" ? "Cs.cast" : "csCast";
      return castFn + "(" + emitE(node.expr, ctx) + ", " + JSON.stringify(node.target) + ")";
    }
    case "bin": {
      var l = emitE(node.l, ctx), r = emitE(node.r, ctx);
      switch (node.op) {
        case "and": return "(" + rowBoolOperand(node.l, l, lang, ctx) + (lang === "py" ? " and " : " && ") + rowBoolOperand(node.r, r, lang, ctx) + ")";
        case "or": return "(" + rowBoolOperand(node.l, l, lang, ctx) + (lang === "py" ? " or " : " || ") + rowBoolOperand(node.r, r, lang, ctx) + ")";
        case "nco": {
          if (lang === "py") return "(_cs_nco if (_cs_nco := " + l + ") is not None else " + r + ")";
          if (lang === "java") return javaNcoEmit(node, l, r, ctx);
          if (lang === "cs") {
            /* An empty-list side (the prev.x ?? [] shape) emits as
               List<dynamic> on its own, which will not assign to
               the other side's List<T>; give it that element type. */
            var clt = typeOfExpr(node.l, ctx), crt = typeOfExpr(node.r, ctx);
            if (node.r.t === "list" && node.r.items.length === 0 && clt.indexOf("lst ") === 0 && clt !== "lst any")
              r = "new List<" + tType(clt.slice(4), "cs") + ">()";
            if (node.l.t === "list" && node.l.items.length === 0 && crt.indexOf("lst ") === 0 && crt !== "lst any")
              l = "new List<" + tType(crt.slice(4), "cs") + ">()";
            /* A prev. read emits a nullable typed getter, so the
               native ?? applies directly — single evaluation, and
               int? ?? int is int (the prim ternary below would
               stay int? and not assign). */
            if (prevChainParts(node.l) || isOptPrimIdent(node.l, ctx)) return "(" + l + " ?? " + r + ")";
            if (ncoPrimExpr(node.l, ctx)) return "((object)(" + l + ") != null ? " + l + " : " + r + ")";
          }
          return "(" + l + " ?? " + r + ")";
        }
        case "eq":
          if (lang === "java") return "Cs.eq(" + l + ", " + r + ")";
          if (rowishE(node.l, ctx) || rowishE(node.r, ctx)) {
            if (lang === "js") return "csEq(" + l + ", " + r + ")";
            if (lang === "cs") return "Cs.Eq(" + l + ", " + r + ")";
          }
          return "(" + l + (lang === "js" ? " === " : " == ") + r + ")";
        case "neq":
          if (lang === "java") return "(!Cs.eq(" + l + ", " + r + "))";
          if (rowishE(node.l, ctx) || rowishE(node.r, ctx)) {
            if (lang === "js") return "(!csEq(" + l + ", " + r + "))";
            if (lang === "cs") return "(!Cs.Eq(" + l + ", " + r + "))";
          }
          return "(" + l + (lang === "js" ? " !== " : " != ") + r + ")";
        case "lt": return strCmpE(node, l, r, "<", ctx);
        case "gt": return strCmpE(node, l, r, ">", ctx);
        case "lte": return strCmpE(node, l, r, "<=", ctx);
        case "gte": return strCmpE(node, l, r, ">=", ctx);
        case "ad": {
          /* Step 6 (§5a.6): Python only — a string + a non-string
             emits str(...) around the non-string side, matching
             the interpreter's display coercion (see pyStrKind). */
          if (lang === "py") {
            var alk = pyStrKind(node.l, ctx), ark = pyStrKind(node.r, ctx);
            if (alk === "str" && ark !== "str") return "(" + l + " + str(" + r + "))";
            if (ark === "str" && alk !== "str") return "(str(" + l + ") + " + r + ")";
          }
          return "(" + l + " + " + r + ")";
        }
        case "sb": return "(" + l + " - " + r + ")";
        case "mu": return "(" + l + " * " + r + ")";
        case "dv": return "(" + l + " / " + r + ")";
        case "mod": return "(" + l + " % " + r + ")";
        case "as": { var tn = node.r.t === "ident" ? tBase(node.r.name, lang) : "object"; return (lang === "cs" || lang === "java") ? "((" + tn + ")" + l + ")" : l; }
        case "is": { var tn2 = node.r.t === "ident" ? node.r.name : ""; if (lang === "py") return "isinstance(" + l + ", " + tBase(tn2, lang) + ")"; if (lang === "cs") return "(" + l + " is " + tBase(tn2, lang) + ")"; if (lang === "java") return "(" + l + " instanceof " + tBase(tn2, lang) + ")"; return "(" + l + " !== null)"; }
      }
      throw CSError("Transpiler: operator " + node.op + " is outside the supported subset", node.line);
    }
    case "where": {
      var src = emitE(node.obj, ctx), val = emitE(node.value, ctx);
      var sym = { lt: "<", gt: ">", lte: "<=", gte: ">=", eq: "==", neq: "!=" }[node.op] || "==";
      if (lang === "py") return "[_it for _it in " + src + " if _it[" + JSON.stringify(node.field) + "] " + sym + " " + val + "]";
      if (lang === "js") return src + ".filter(_it => _it." + node.field + " " + (node.op === "eq" ? "===" : node.op === "neq" ? "!==" : sym) + " " + val + ")";
      if (lang === "cs") return "Cs.Where(" + src + ", " + JSON.stringify(node.field) + ", " + JSON.stringify(node.op) + ", " + val + ")";
      return "Cs.where(" + src + ", " + JSON.stringify(node.field) + ", " + JSON.stringify(node.op) + ", " + val + ")";
    }
    case "new": {
      /* Decision 20: construction emits the fields-only instance
         (type tag + version + every field) in the target's
         row-like representation, exactly as before — but which
         constructor the arguments mean is now selected by the
         shared selectCtor (inferred argument types here, values
         in the interpreter, inferred types in the checker), and
         the fields that constructor omits fill from their
         defaults: explicit default, opt nul, primitive default,
         or a parameterless instance of the field's class. An
         unoffered or ambiguous construction, and an omitted field
         no default can cover, are transpile-time check errors —
         never emitted code with a silent nul. */
      var clsN = resolveClassEntry(ctx.registry, node.classId, ctx.file ? ctx.file.ns : null);
      if (!clsN) throw CSError("Transpiler: '" + node.classId + "' is not a class in the library — not transpiled", node.line);
      validateDeclaredCtors(clsN, ctx.registry);
      var pickedN = selectCtor(clsN, node.args.map(function (a) {
        return { name: a.name, type: a.value.t === "nul" ? "nul" : typeOfExpr(a.value, ctx), value: a.value };
      }), node.line);
      checkCtorOmitted(clsN, pickedN.ctor, ctx.registry, node.line);
      var pairs = clsN.fields.map(function (f) {
        return { name: f.name, text: pickedN.bound[f.name] ? emitE(pickedN.bound[f.name].value, ctx) : fieldDefaultEmit(clsN, f, ctx, false) };
      });
      if (lang === "js") return "({ __cls: " + JSON.stringify(clsN.id) + ", __v: 1" + (pairs.length ? ", " + pairs.map(function (p) { return p.name + ": " + p.text; }).join(", ") : "") + " })";
      if (lang === "py") return "({\"__cls\": " + JSON.stringify(clsN.id) + ", \"__v\": 1" + (pairs.length ? ", " + pairs.map(function (p) { return JSON.stringify(p.name) + ": " + p.text; }).join(", ") : "") + "})";
      if (lang === "cs") return "new Dictionary<string, dynamic> { [\"__cls\"] = " + JSON.stringify(clsN.id) + ", [\"__v\"] = 1" + (pairs.length ? ", " + pairs.map(function (p) { return "[\"" + p.name + "\"] = " + p.text; }).join(", ") : "") + " }";
      /* Java's Map.of stops at ten pairs; a wider class builds
         through the Cs.wth helper instead of not compiling. */
      if (pairs.length > 8)
        return "Cs.wth(new java.util.HashMap<String, Object>(), \"__cls\", " + JSON.stringify(clsN.id) + ", \"__v\", 1" + pairs.map(function (p) { return ", " + JSON.stringify(p.name) + ", " + p.text; }).join("") + ")";
      return "new java.util.HashMap<String, Object>(java.util.Map.of(\"__cls\", " + JSON.stringify(clsN.id) + ", \"__v\", 1" + (pairs.length ? ", " + pairs.map(function (p) { return JSON.stringify(p.name) + ", " + p.text; }).join(", ") : "") + "))";
    }
    case "rowlit": {
      /* Row literal (§5a.2): the target's anonymous shape, in the
         same representation every other row value uses in that
         target — a JavaScript object literal, a Python dict, a
         C# Dictionary<string, dynamic>, a Java HashMap — so a
         literal row is the same type as a parsed row in every
         target (the §5a.3 sameness rule), and member reads, wth,
         and equality work on it unchanged. Unnamed fields are
         stored under their position as a string key ("0", "1",
         …), exactly as the interpreter stores them. Field names
         keep their CShort spelling in every target. */
      var rpairs = node.fields.map(function (f, i) { return { key: f.name !== null ? f.name : String(i), text: emitE(f.value, ctx) }; });
      if (lang === "js") return "({ " + rpairs.map(function (p) { return (/^\d+$/.test(p.key) ? JSON.stringify(p.key) : p.key) + ": " + p.text; }).join(", ") + (rpairs.length ? " " : "") + "})";
      if (lang === "py") return "({ " + rpairs.map(function (p) { return JSON.stringify(p.key) + ": " + p.text; }).join(", ") + (rpairs.length ? " " : "") + "})";
      if (lang === "cs") return rpairs.length
        ? "new Dictionary<string, dynamic> { " + rpairs.map(function (p) { return "[" + JSON.stringify(p.key) + "] = " + p.text; }).join(", ") + " }"
        : "new Dictionary<string, dynamic>()";
      return rpairs.length
        ? "new java.util.HashMap<String, Object>(java.util.Map.of(" + rpairs.map(function (p) { return JSON.stringify(p.key) + ", " + p.text; }).join(", ") + "))"
        : "new java.util.HashMap<String, Object>()";
    }
    case "wth": {
      var wo = emitE(node.obj, ctx);
      var wcs = node.changes.map(function (c) { return { name: c.name, text: emitE(c.value, ctx) }; });
      if (lang === "js") return "Object.assign({}, " + wo + ", { " + wcs.map(function (c) { return c.name + ": " + c.text; }).join(", ") + " })";
      if (lang === "py") return "{**" + wo + ", " + wcs.map(function (c) { return JSON.stringify(c.name) + ": " + c.text; }).join(", ") + "}";
      if (lang === "cs") return "Cs.Wth(" + wo + wcs.map(function (c) { return ", " + JSON.stringify(c.name) + ", " + c.text; }).join("") + ")";
      return "Cs.wth(" + wo + wcs.map(function (c) { return ", " + JSON.stringify(c.name) + ", " + c.text; }).join("") + ")";
    }
    case "call": {
      if (node.all) throw CSError("Transpiler: an all multi-call must be the whole right-hand side of an assignment", node.line);
      return emitCall(node, ctx);
    }
  }
  throw CSError("Transpiler: that expression is outside the supported subset", node.line);
}
function orderArgs(entry, args, ctx) {
  var byName = {}, positional = [];
  args.forEach(function (a) { if (a.name) byName[a.name] = a.value; else positional.push(a.value); });
  var out = [], pi = 0;
  entry.inPorts.forEach(function (p) {
    var v = null;
    if (Object.prototype.hasOwnProperty.call(byName, p.name)) v = byName[p.name];
    else if (pi < positional.length) v = positional[pi++];
    else if (p.def) v = p.def;
    else if (p.opt) v = { t: "nul", line: 0 };
    else return;
    var s = emitE(v, ctx);
    out.push(ctx.lang === "py" ? safeName(p.name, "py") + "=" + s : s);
  });
  return out;
}
/* (No host emitter any more — deleted in §5e / Step 12 with the
   interpreter's host dispatch. A member call no library entry
   claims is an error in emitCall naming its replacement; the
   per-target native spellings that stay are the syntax emitters:
   lenEmit for .len, the append / pop / pul emissions, indexing,
   row construction, and the cast helper.) */
/* Pick the overload a transpiled call site means, by argument
   count and names (the transpiler has no value types; the
   interpreter's selection is the typed one). Returns a copy of
   the chosen overload entry carrying its _ovIdx for naming. */
function pickOverloadEmit(entry, args, node) {
  var cands = entry.overloads && entry.overloads.length > 1 ? entry.overloads : [entry];
  if (cands.length === 1) { var only = {}; Object.keys(cands[0]).forEach(function (k) { only[k] = cands[0][k]; }); only._ovIdx = 0; return only; }
  var namedCount = 0, posCount = 0;
  args.forEach(function (a) { if (a.name) namedCount++; else posCount++; });
  var fits = [];
  cands.forEach(function (e, idx) {
    var namedOk = args.every(function (a) { return !a.name || e.inPorts.some(function (p) { return p.name === a.name; }); });
    if (!namedOk) return;
    var uncovered = e.inPorts.filter(function (p) { return !args.some(function (a) { return a.name === p.name; }); });
    if (posCount > uncovered.length) return;
    var rest = uncovered.slice(posCount);
    if (!rest.every(function (p) { return p.def || p.opt; })) return;
    fits.push({ e: e, idx: idx });
  });
  if (!fits.length) throw CSError("Transpiler: no overload of " + entry.id + " fits this call — it has overloads: " + cands.map(function (e) { return "(" + e.inPorts.map(function (p) { return p.type + " " + p.name; }).join(", ") + ")"; }).join(" and "), node ? node.line : null);
  fits.sort(function (a, b) { return a.e.inPorts.length - b.e.inPorts.length; });
  var chosen = {};
  Object.keys(fits[0].e).forEach(function (k) { chosen[k] = fits[0].e[k]; });
  chosen._ovIdx = fits[0].idx;
  return chosen;
}
/* Generalised shorthand switch (sys-migration v2 §5b): the transpiler
   twin of the interpreter's primShorthandEntry. A member call whose
   receiver is statically a str / lst / row looks up sys.<type>.<method>
   in the registry; any other library mapp with that primitive
   receiver type is found the same way, and two of them are
   an ambiguity error naming both plain forms (§3.6). An unknown or
   scalar receiver kind returns null here — and since the host
   removal (§5e / Step 12) there is nothing to fall through to:
   emitCall turns a null into an error naming the replacement. */
function primShorthandEmitEntry(ctx, type, mName, node) {
  if (!ctx || !ctx.registry) return null;
  var exact = ctx.registry["sys." + type + "." + mName];
  if (exact && exact.kind !== "cls") return exact;
  var found = [];
  Object.keys(ctx.registry).forEach(function (id) {
    var e = ctx.registry[id];
    if (e && e.kind !== "cls" && e.className === type && e.name === mName && primClassOf(e)) found.push(e);
  });
  if (found.length > 1)
    throw CSError("Transpiler: '" + mName + "' is ambiguous as a shorthand on a " + type + " — " + found.map(function (e) { return e.id; }).join(" and ") + " both define it. Write the plain form instead: " + found.map(function (e) { return e.id + "(value, …)"; }).join(" or "), node ? node.line : null);
  return found.length ? found[0] : null;
}
/* Decision 5 access gate, transpiler twin of the interpreter's
   checkClassGate (sys-migration v2 §5f): the same class, method,
   and registry decide here as at run time, with the same wording,
   so the transpiler refuses exactly what the interpreter refuses
   and accepts what it accepts — for BOTH spellings (the plain-form
   entry branch and the shorthand member branch of emitCall below).
   pub (the default) needs no declaration; pri / pro / itl need the
   class file's use mapp line, with pro and itl keeping their own
   wording even though they act like pri for now. The gate covers
   extension only: construction (new) and field/get reads emit
   without it, exactly as in the interpreter. */
function emitClassGate(ctx, clsId, mName, node) {
  var cls = ctx && ctx.registry ? ctx.registry[clsId] : null;
  if (!cls || cls.kind !== "cls") return;
  var access = cls.access || "pub";
  if (access === "pub") return;
  if (cls.methods && cls.methods.indexOf(mName) >= 0) return;
  var extra = access === "pro"
    ? " Protected (pro) covers the class and its subclasses — there are no subclasses yet, so pro acts like pri for now."
    : access === "itl"
    ? " Internal (itl) covers the same library — that boundary is not drawn yet, so itl acts like pri for now."
    : "";
  throw CSError("Transpiler: '" + mName + "' is not declared on " + access + " class " + clsId + " — add 'use mapp " + mName + "' to the " + clsId + " class file, or change it to pub." + extra, node ? node.line : null);
}
function emitCall(node, ctx) {
  var lang = ctx.lang;
  var parts = flattenCallee(node.callee);
  if (parts && parts.length === 2 && parts[0] === "string" && parts[1] === "format") {
    /* §5e / Step 12: the static string.format spelling is retired
       with the host — a transpile-time error naming its
       replacement, sys.str.format, not generated code. */
    throw CSError("Transpiler: " + formerHostUseText("string", "format"), node.line);
  }
  var entry = findEntry(parts, ctx);
  if (entry) {
    if (entry.className) {
      /* Plain form of a class method: the first argument is the
         receiver, passed on to the generated function as ths.
         Decision 5: gated by emitClassGate exactly like the
         shorthand below (primitive-receiver methods have no cls
         file, so no gate applies to them — they are pub by
         definition). */
      if (!primClassOf(entry)) emitClassGate(ctx, entry.clsId, entry.name, node);
      if (!node.args.length) throw CSError("Transpiler: " + entry.id + " needs the instance as its first argument", node.line);
      var ovp = pickOverloadEmit(entry, node.args.slice(1), node);
      var recvE = emitE(node.args[0].value, ctx);
      return callName(ovp, lang) + "(" + [recvE].concat(orderArgs(ovp, node.args.slice(1), ctx)).join(", ") + ")";
    }
    var ov = pickOverloadEmit(entry, node.args, node);
    return callName(ov, lang) + "(" + orderArgs(ov, node.args, ctx).join(", ") + ")";
  }
  if (node.callee.t === "member") {
    /* Shorthand method call on a class instance: the receiver
       becomes the generated method function's ths argument. */
    var objEnv2 = node.callee.obj.t === "ident" ? ctx.env[node.callee.obj.name] : null;
    var shorthandCls = clsOfEnv(objEnv2);
    if (shorthandCls) {
      /* Decision 5: the shorthand is gated by the same check as
         the plain form above — no spelling is a backdoor. */
      emitClassGate(ctx, shorthandCls, node.callee.name, node);
      var mEntry = ctx.registry[shorthandCls + "." + node.callee.name];
      if (mEntry) {
        var ovm = pickOverloadEmit(mEntry, node.args, node);
        var recvE2 = emitE(node.callee.obj, ctx);
        return callName(ovm, lang) + "(" + [recvE2].concat(orderArgs(ovm, node.args, ctx)).join(", ") + ")";
      }
    }
    /* §5b generalised shorthand switch: the receiver's static kind
       picks the registry lookup (str → sys.str.*, lst → sys.lst.*,
       row → sys.row.*). Emit the plain-form call via callName with
       the receiver as the first argument, exactly as the class
       shorthand path above does — callName already drops sys from
       the emitted name for sys.* primitive methods, so no sys
       identifier is emitted. */
    var recvKind = objEnv2 ? objEnv2.kind : null;
    if (recvKind !== "str" && recvKind !== "lst" && recvKind !== "row") {
      /* A non-identifier receiver (a string/list literal, a call,
         an index) has no env entry: its static type picks the
         sys.* lookup the same way, so "abc".substring(1) and
         txt.substring(1) transpile alike (Dec 14, 2026). */
      var recvType = typeOfExpr(node.callee.obj, ctx);
      if (recvType === "str" || recvType === "row") recvKind = recvType;
      else if (recvType && recvType.indexOf("lst") === 0) recvKind = "lst";
    }
    if (recvKind === "str" || recvKind === "lst" || recvKind === "row") {
      var pEntry2 = primShorthandEmitEntry(ctx, recvKind, node.callee.name, node);
      if (pEntry2) {
        var ovp2 = pickOverloadEmit(pEntry2, node.args, node);
        var recvE3 = emitE(node.callee.obj, ctx);
        return callName(ovp2, lang) + "(" + [recvE3].concat(orderArgs(ovp2, node.args, ctx)).join(", ") + ")";
      }
    }
    /* §5e / Step 12: no built-in fall-through remains. A former
       built-in with no library entry is a transpile-time error
       naming its replacement — sys.str.split for split, the
       append syntax for add, the member read for len() — with
       the CShort line; a class shorthand with no mapp file and
       any other unknown member call keep the plain not-a-mapp /
       outside-the-subset wordings. */
    if (shorthandCls)
      throw CSError("Transpiler: '" + shorthandCls + "." + node.callee.name + "' is not a library mapp — not transpiled", node.line);
    var fhTxt = formerHostUseText(node.callee.obj.t === "ident" ? node.callee.obj.name : null, node.callee.name);
    if (fhTxt) throw CSError("Transpiler: " + fhTxt, node.line);
    throw CSError("Transpiler: member call ." + node.callee.name + " is outside the supported subset — not transpiled", node.line);
  }
  throw CSError("Transpiler: '" + (parts ? parts.join(".") : "?") + "' is not a library mapp or a known member call — not transpiled", node.line);
}
function bundleKindFor(callNode, ctx) {
  var entry = findEntry(flattenCallee(callNode.callee), ctx);
  if (!entry && callNode.callee.t === "member" && callNode.callee.obj.t === "ident") {
    var bCls = clsOfEnv(ctx.env[callNode.callee.obj.name]);
    if (bCls) entry = ctx.registry[bCls + "." + callNode.callee.name] || null;
  }
  /* Step 10 (§5d): a plain-form call to a primitive-receiver method
     (sys.str.parse(csv), sys.str.split(txt, " ")) evaluates to the
     method's single out value — in the interpreter (invokeShorthand
     unwrapping, evalCall's primitive path) and in generated code
     (the generated function returns the bare value) — so the
     variable's kind is that out port's kind, not a bundle. Without
     this, rows = sys.str.parse(csv) tracked as a bundle left a feh
     variable's kind unknown, and Python/Java emitted r.name /
     r.name instead of r["name"] / r.get("name") on the row dicts —
     the member-read form (rows = csv.parse) was already tracked
     as lst row by inferKind's parse case. Class-method and
     regular-mapp calls keep the bundle kind below: their callers
     read ports off the result (parsed.count, lab.label). */
  if (entry && !callNode.all && entry.outPorts.length === 1 && primClassOf(entry)) return portKind(entry.outPorts[0]);
  return entry ? { kind: "bundle", ports: entry.outPorts, single: entry.outPorts.length === 1 ? entry.outPorts[0].name : null } : { kind: "scalar" };
}
/* The env kind for a CShort type word (the shape portKind gives a
   port, extended to any type the var-types walk resolves): lst
   types keep their element type alongside the coarse elemKind, so
   an index into the list can recover the element's own kind. */
function kindFromTypeStr(t) {
  if (!t || t === "any" || t === "lst ?") return { kind: "scalar" };
  if (t === "row") return { kind: "row" };
  if (t === "str" || t === "chr") return { kind: "str" };
  if (t.indexOf("lst ") === 0) { var e = t.slice(4); return { kind: "lst", elemKind: e === "row" ? "row" : "scalar", elemType: e }; }
  if (t === "lst") return { kind: "lst", elemKind: "scalar" };
  if (t.indexOf(".") > 0) return { kind: "cls", clsId: t };
  /* A bare class type (GameState, Dec 12 2026) is a class
     instance too — a field map in every target, never a scalar.
     collectVarTypes resolves it to its qualified id where the
     registry allows; even unresolved, member reads must take the
     key-access path, not obj.field on a dict/Map/Dictionary. */
  if (/^[A-Z]/.test(t)) return { kind: "cls", clsId: t };
  return { kind: "scalar" };
}
/* The registry entry a call means, for type inference: the plain
   form via findEntry, or a shorthand — a class method on an
   instance variable (its class from the env or the var-types
   walk), or a primitive-receiver method via the §5b switch. */
function callEntryFor(callNode, ctx) {
  var entry = findEntry(flattenCallee(callNode.callee), ctx);
  if (!entry && callNode.callee.t === "member" && callNode.callee.obj.t === "ident") {
    var oname = callNode.callee.obj.name;
    var clsId = clsOfEnv(ctx.env[oname]);
    if (!clsId) { var vt = (ctx.varTypes || {})[oname]; if (vt && vt.indexOf(".") > 0 && vt.indexOf(" ") < 0) clsId = vt; }
    if (clsId) entry = ctx.registry[clsId + "." + callNode.callee.name] || null;
    if (!entry) {
      var rk = null, ee = ctx.env[oname];
      if (ee && (ee.kind === "str" || ee.kind === "lst" || ee.kind === "row")) rk = ee.kind;
      if (!rk) { var vt2 = (ctx.varTypes || {})[oname]; if (vt2 === "str" || vt2 === "lst" || vt2 === "row") rk = vt2; }
      if (rk) { try { entry = primShorthandEmitEntry(ctx, rk, callNode.callee.name, callNode); } catch (err) { entry = null; } }
    }
  }
  return entry;
}
/* The CShort type of an expression, for declaration typing (the
   hoisted declarations in transpileFile): literals and ports give
   their type directly, an index takes its container's element
   type, a call takes its callee's single-out type ("bundle" for a
   multi-out call), and anything unresolvable is "any". */
function typeOfExpr(e, ctx) {
  if (!e || typeof e !== "object") return "any";
  if ((e.t === "member" || e.t === "index") && ctx.prevCatalog) {
    var ppT = prevChainParts(e);
    if (ppT) return prevRefType(ppT, ctx.prevCatalog, ctx.registry);
  }
  switch (e.t) {
    case "str": return "str";
    case "num": return String(e.value).indexOf(".") >= 0 ? "dbl" : "int";
    case "bool": return "bln";
    case "list": {
      if (e.elemType) return "lst " + e.elemType;
      var ts = e.items.map(function (x) { return typeOfExpr(x, ctx); });
      if (ts.length && ts.every(function (x) { return x === ts[0] && x !== "any"; })) return "lst " + ts[0];
      return "lst any";
    }
    case "rowlit": return "row";
    case "new": return e.classId || "any";
    case "ident": {
      var vt = (ctx.varTypes || {})[e.name];
      if (vt) return vt;
      var ports = ((ctx.file && ctx.file.inPorts) || []).concat((ctx.file && ctx.file.outPorts) || []);
      for (var i = 0; i < ports.length; i++) if (ports[i].name === e.name) return ports[i].type;
      return "any";
    }
    case "index": { var ot = typeOfExpr(e.obj, ctx); if (ot === "str") return "str"; if (ot.indexOf("lst ") === 0) return ot.slice(4); if (ot.indexOf("dct ") === 0) return ot.split(" ").slice(2).join(" ") || "any"; return "any"; }
    case "member": {
      if (e.name === "len") return "int";
      if (isAskNode(e)) return e.askType || "any";
      if (e.name === "parse") return "lst row";
      var envE = e.obj.t === "ident" ? ctx.env[e.obj.name] : null;
      if (envE && envE.kind === "bundle" && envE.ports) {
        var bpE = null;
        envE.ports.forEach(function (pp) { if (pp.name === e.name) bpE = pp; });
        if (bpE) return bpE.type;
      }
      var objT = typeOfExpr(e.obj, ctx);
      if (objT && objT.indexOf(" ") < 0 && ctx.registry) {
        var clsE = resolveClassEntry(ctx.registry, objT, ctx.file ? ctx.file.ns : null), fldE = null;
        if (!clsE) return "any";
        (clsE.fields || []).forEach(function (ff) { if (ff.name === e.name) fldE = ff; });
        if (fldE) return fldE.type;
      }
      return "any";
    }
    case "cast": return e.target || "any";
    case "call": { var en = callEntryFor(e, ctx); if (en && en.outPorts.length === 1) return en.outPorts[0].type; if (en && en.outPorts.length > 1) return "bundle"; return "any"; }
    case "listpop": { var pt = typeOfExpr(e.obj, ctx); return pt.indexOf("lst ") === 0 ? pt.slice(4) : "any"; }
    case "wth": return typeOfExpr(e.obj, ctx);
    case "bin": {
      if (e.op === "ad" && (typeOfExpr(e.l, ctx) === "str" || typeOfExpr(e.r, ctx) === "str")) return "str";
      /* Decision 14: a ?? takes its left side's type (the right
         side's when the left is a nul literal) — the Java ternary
         cast and hoisted declarations key off this. */
      if (e.op === "nco") return e.l.t === "nul" ? typeOfExpr(e.r, ctx) : typeOfExpr(e.l, ctx);
      return "any";
    }
  }
  return "any";
}
function inferKind(expr, ctx) {
  if (expr.t === "listpop" && expr.obj.t === "ident") { var lok = ctx.env[expr.obj.name]; return lok && lok.elemKind ? { kind: lok.elemKind === "row" ? "row" : "scalar" } : { kind: "scalar" }; }
  if (expr.t === "index") {
    /* Step 16 fix: an element's kind comes from the container's
       resolved type (ctx.varTypes) or env entry — a character of a
       string is a str, an element of a lst row is a row, an element
       of a lst str is a str. Without this, names / vals / v / ch in
       sys.str.parse all tracked as scalar and Java emitted
       Cs.idx (Object) where a String was required. */
    var okt = expr.obj.t === "ident" ? (ctx.varTypes || {})[expr.obj.name] : null;
    if (okt === "str") return { kind: "str" };
    if (okt && okt.indexOf("lst ") === 0) return kindFromTypeStr(okt.slice(4));
    if (okt === "row") return { kind: "scalar" };
    var oke = expr.obj.t === "ident" ? ctx.env[expr.obj.name] : null;
    if (oke && oke.kind === "str") return { kind: "str" };
    if (oke && oke.kind === "lst") return oke.elemKind === "row" ? { kind: "row" } : (oke.elemType ? kindFromTypeStr(oke.elemType) : { kind: "scalar" });
    return { kind: "scalar" };
  }
  if (expr.t === "list") return { kind: "lst", elemKind: "scalar" };
  if (expr.t === "rowlit") return { kind: "row" };
  if (expr.t === "new") return { kind: "cls", clsId: expr.classId };
  if (expr.t === "wth" && expr.obj.t === "ident") return ctx.env[expr.obj.name] || { kind: "scalar" };
  if (expr.t === "cast") {
    if (expr.target === "lst") return { kind: "lst", elemKind: "scalar" };
    if (expr.target === "row") return { kind: "row" };
    if (expr.target === "str" || expr.target === "chr") return { kind: "str" };
    return { kind: "scalar" };
  }
  if (expr.t === "ident") return ctx.env[expr.name] || { kind: "scalar" };
  if (expr.t === "member" && expr.name === "parse") return { kind: "lst", elemKind: "row" };
  if (expr.t === "member") { var mkT = typeOfExpr(expr, ctx); if (mkT && mkT !== "any") return kindFromTypeStr(mkT); }
  if (expr.t === "str") return { kind: "str" };
  return { kind: "scalar" };
}
function emitBlock(stmts, em, ctx, ind) { stmts.forEach(function (s) { emitStmt(s, em, ctx, ind); }); }
/* C# reserves `checked` (a contextual keyword): a user variable
   named `checked` cannot be emitted verbatim in C# -- it breaks
   compilation (CS1002 and a cascade at each site). Rename it to
   `checked1` in C# output only; the interpreter and the other
   targets keep the source name. Applied at every place a user
   identifier is emitted; internal env/declared tracking stays
   keyed by the source name. */
var JAVA_RESERVED = { abstract: 1, assert: 1, boolean: 1, break: 1, byte: 1, case: 1, catch: 1, char: 1, class: 1, const: 1, continue: 1, default: 1, do: 1, double: 1, else: 1, enum: 1, extends: 1, final: 1, finally: 1, float: 1, for: 1, goto: 1, if: 1, implements: 1, import: 1, instanceof: 1, int: 1, interface: 1, long: 1, native: 1, new: 1, package: 1, private: 1, protected: 1, public: 1, return: 1, short: 1, static: 1, strictfp: 1, super: 1, switch: 1, synchronized: 1, this: 1, throw: 1, throws: 1, transient: 1, try: 1, void: 1, volatile: 1, while: 1, var: 1, record: 1, yield: 1 };
function safeName(name, lang) {
  /* A CShort name that is a Java keyword (the shipped
     demo.play_game out port is literally `final`) gets a
     trailing underscore in Java output only — variable, record
     component, and accessor alike; the snapshot key and the
     other targets keep the source name. */
  if (lang === "java" && JAVA_RESERVED[name]) return name + "_";
  if (lang === "cs" && name === "checked") return "checked1";
  /* Decision 14: _cs_nco is the Python ?? temp (see javaNcoEmit
     above); a user variable of that name is renamed in Python
     output only, so the walrus binding cannot clobber it. */
  if (lang === "py" && name === "_cs_nco") return "_cs_nco_user";
  /* A user/port named len (sys.str.substring's len port) would
     shadow Python's builtin len() that .len emits — rename it
     in Python output only, params, idents, and named args alike. */
  if (lang === "py" && name === "len") return "len_";
  return name;
}
function declarePrefix(name, ctx) {
  if (ctx.declared[name]) return "";
  ctx.declared[name] = true;
  if (ctx.lang === "cs" || ctx.lang === "java") return "var ";
  if (ctx.lang === "js") return "let ";
  return "";
}
/* Java all-call batch records (Phase 3, piece 1).
   An `all` call collects one value per input set into a list per out
   port, so its bundle is NOT the callee's single-call record: batching
   adds one list level per port (CShort spec §13). The batch record is
   emitted in the calling file's class by transpileFile (Java branch)
   and named here; emitAll only looks the name up. */
function collectAllCallees(stmts, ctx) {
  var seen = {}, list = [];
  (function walk(node) {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node.t === "call" && node.all) {
      var entry = findEntry(flattenCallee(node.callee), ctx);
      if (entry) { var id = entry.id; if (!seen[id]) { seen[id] = true; list.push(entry); } }
    }
    Object.keys(node).forEach(function (k) { walk(node[k]); });
  })(stmts);
  return list;
}
function emitAll(stmt, em, ctx, ind) {
  var lang = ctx.lang, node = stmt.expr;
  var entry = findEntry(flattenCallee(node.callee), ctx);
  if (!entry) throw CSError("Transpiler: all needs a library mapp call", stmt.line);
  var fanIdx = -1, fanPort = null;
  node.args.forEach(function (a, i) {
    if (fanIdx >= 0) return;
    var p = null;
    if (a.name) p = entry.inPorts.filter(function (x) { return x.name === a.name; })[0] || null;
    else { var seen = -1; for (var k = 0; k <= i; k++) if (!node.args[k].name) seen++; p = entry.inPorts[seen] || null; }
    var vk = a.value.t === "ident" ? (ctx.env[a.value.name] || {}).kind : (a.value.t === "list" ? "lst" : null);
    if (p && p.type.indexOf("lst") !== 0 && vk === "lst") { fanIdx = i; fanPort = p; }
  });
  if (fanIdx < 0) throw CSError("Transpiler: all needs one list argument feeding a single-value port", stmt.line);
  var fanExpr = emitE(node.args[fanIdx].value, ctx);
  var srcName = stmt.name, name = safeName(stmt.name, lang), coll = {};
  entry.outPorts.forEach(function (p) {
    var cn = name + "_" + p.name;
    coll[p.name] = cn;
    var ct = tType("lst " + p.type, lang);
    if (lang === "cs") em.add("var " + cn + " = new " + ct + "();", stmt.line, ind);
    else if (lang === "java") em.add(ct + " " + cn + " = new ArrayList<>();", stmt.line, ind);
    else if (lang === "js") em.add("const " + cn + " = [];", stmt.line, ind);
    else em.add(cn + " = []", stmt.line, ind);
  });
  if (lang === "py") em.add("for _item in " + fanExpr + ":", stmt.line, ind);
  else if (lang === "js") em.add("for (const _item of " + fanExpr + ") {", stmt.line, ind);
  else if (lang === "java") em.add("for (var _item : " + fanExpr + ") {", stmt.line, ind);
  else em.add("foreach (var _item in " + fanExpr + ") {", stmt.line, ind);
  var bi = lang === "py" ? ind + 1 : ind + 1;
  ctx.env["_item"] = portKind(fanPort);
  var callNode = { t: "call", callee: node.callee, args: node.args.map(function (a, i) { return { name: a.name, value: i === fanIdx ? { t: "ident", name: "_item", line: stmt.line } : a.value }; }), line: stmt.line };
  var callStr = emitCall(callNode, ctx);
  var one = name + "_one";
  if (lang === "cs" || lang === "java") em.add("var " + one + " = " + callStr + ";", stmt.line, bi);
  else if (lang === "js") em.add("const " + one + " = " + callStr + ";", stmt.line, bi);
  else em.add(one + " = " + callStr, stmt.line, bi);
  entry.outPorts.forEach(function (p) {
    /* Phase 3, piece 2: a single-out callee returns its one value
       directly (spec §13), not a bundle — there is no .<port> to
       read off it. The old code emitted `g_one.greeting()` /
       `g_one.greeting` on a bare String in every target. */
    var acc = entry.outPorts.length === 1 ? one : (lang === "java" ? one + "." + safeName(p.name, lang) + "()" : one + "." + p.name);
    if (lang === "cs") em.add(coll[p.name] + ".Add(" + acc + ");", stmt.line, bi);
    else if (lang === "py") em.add(coll[p.name] + ".append(" + acc + ")", stmt.line, bi);
    else if (lang === "js") em.add(coll[p.name] + ".push(" + acc + ");", stmt.line, bi);
    else em.add(coll[p.name] + ".add(" + acc + ");", stmt.line, bi);
  });
  if (lang !== "py") em.add("}", stmt.line, ind);
  var partsList = entry.outPorts.map(function (p) { return coll[p.name]; });
  if (lang === "cs") {
    /* A single-out `all` has no tuple to build: a one-element tuple
       is illegal in C# (CS8124). Emit the bare list (spec s13), and
       reads of `<name>.<solePort>` collapse to `<name>` in emitE. */
    if (entry.outPorts.length === 1) em.add("var " + name + " = " + coll[entry.outPorts[0].name] + ";", stmt.line, ind);
    else em.add("var " + name + " = (" + entry.outPorts.map(function (p) { return p.name + ": " + coll[p.name]; }).join(", ") + ");", stmt.line, ind);
  }
  else if (lang === "py") { var pyBatch = (ctx.batchNameById && ctx.batchNameById[entry.id]) || (entry.name + "ResultBatch");
    em.add(name + " = " + pyBatch + "(" + entry.outPorts.map(function (p) { return p.name + "=" + coll[p.name]; }).join(", ") + ")", stmt.line, ind); }
  else if (lang === "java") { var batchName = (ctx.batchNameById && ctx.batchNameById[entry.id]) || (entry.name + "ResultBatch");
    em.add("var " + name + " = new " + batchName + "(" + partsList.join(", ") + ");", stmt.line, ind); }
  else em.add("const " + name + " = { " + entry.outPorts.map(function (p) { return p.name + ": " + coll[p.name]; }).join(", ") + " };", stmt.line, ind);
  ctx.env[srcName] = { kind: "bundle", ports: entry.outPorts, bareAll: lang === "cs" && entry.outPorts.length === 1 };
  ctx.declared[srcName] = true;
}
/* Step 16 fix (four-target gate): a ret builds the result record /
   tuple from the out ports' declared types, but the values a body
   computes are often only Object (Java) or a List<dynamic> (C#)
   statically — a cast result, a pop / pul, a row field read — and
   javac / csc refuse them where String / int / List<String> are
   declared (the probe records in the Step 16 verification).
   Convert each returned value to its port's type at the ret:
   Java wraps by target type (the wrappers are no-ops on values
   already of that type — (String) on a String, ((Number) x)
   .intValue() on an int via boxing, a List cast on a List); C#
   casts scalar ports explicitly (a dynamic long does not convert
   implicitly to an int port) and converts its statically-typed
   lists element-wise. JavaScript and Python return values as-is. */
function retConvert(vE, node, port, ctx) {
  if (!port || !port.type) return vE;
  var lang = ctx.lang, t = String(port.type);
  if (lang === "java") {
    var base = t.split(" ")[0];
    if (base === "any") return vE;
    if (base === "lst" || base === "row" || base === "dct" || base.indexOf(".") > 0 || /^[A-Z]/.test(base)) return "(" + tType(t, lang) + ") " + vE;
    if (base === "str" || base === "chr") return "(String) " + vE;
    if (base === "bln") return "(Boolean) " + vE;
    if (base === "num" || base === "dbl" || base === "dec") return "((Number) " + vE + ").doubleValue()";
    if (base === "flt") return "((Number) " + vE + ").floatValue()";
    if (base === "lng" || base === "ulg") return "((Number) " + vE + ").longValue()";
    return "((Number) " + vE + ").intValue()";
  }
  if (lang === "cs") {
    if (t.indexOf("lst ") === 0) {
      var elem = t.slice(4);
      if (["str", "int", "lng", "dbl", "flt", "dec", "num", "bln"].indexOf(elem) < 0) return vE;
      if (node && node.t === "ident") { var ee = ctx.env[node.name]; if (ee && ee.elemType === elem && !ee.dynElem) return vE; }
      if (node && node.t === "list" && node.items.length === 0) return vE;
      return vE + ".ConvertAll(_cv => (" + tType(elem, lang) + ") _cv)";
    }
    /* A dynamic value converts implicitly to string / bool /
       double at a return, but NOT across a narrowing numeric step
       (a long from Cs.Cast into an int port is a
       RuntimeBinderException), so scalar ports get the explicit
       cast — a no-op on a value already of that type. */
    var csBase = t.split(" ")[0];
    if (["str", "bln", "num", "dbl", "flt", "dec", "int", "lng", "sht", "byt", "sbt", "ush", "uin", "ulg"].indexOf(csBase) >= 0)
      return "(" + tType(t, lang) + ") " + vE;
    return vE;
  }
  return vE;
}
function emitStmt(stmt, em, ctx, ind) {
  var lang = ctx.lang, term = lang === "py" ? "" : ";";
  switch (stmt.t) {
    case "assign": {
      if (ctx.prevHost && scanPrevCallees([stmt.expr], ctx).length)
        em.add(ctx.lang === "py" ? "prev_host_next(" + JSON.stringify(stmt.name) + ")" : ctx.lang === "js" ? "prevHostNext(" + JSON.stringify(stmt.name) + ");" : ctx.lang === "java" ? "PrevHost.next(" + JSON.stringify(stmt.name) + ");" : "PrevHost.Next(" + JSON.stringify(stmt.name) + ");", stmt.line, ind);
      if (stmt.expr.t === "call" && stmt.expr.all) { emitAll(stmt, em, ctx, ind); return; }
      var prevKind = ctx.env[stmt.name] || null;
      if (stmt.expr.t === "call") ctx.env[stmt.name] = bundleKindFor(stmt.expr, ctx);
      else ctx.env[stmt.name] = inferKind(stmt.expr, ctx);
      /* Step 16 fix: prefer the var-types walk's resolved type for
         a non-call assignment — it sees through containers the
         local inferKind cannot (names = allRows[0] is a lst str,
         v = vals[j] and ch = v[k] are str), which the Java / C#
         index, member, and comparison emissions key off. */
      if (stmt.expr.t !== "call") { var vtN = (ctx.varTypes || {})[stmt.name]; if (vtN && vtN !== "any" && vtN !== "bundle" && vtN !== "lst ?") ctx.env[stmt.name] = kindFromTypeStr(vtN); }
      /* Phase 3, piece 2 (Java): an empty list literal carries no
         element type. Declare it with the type inferred by
         collectJavaListElems (a later .add), falling back to a
         matching out port's element type, so the declaration
         type-checks where the list is returned or passed on. */
      if (lang === "java" && stmt.expr.t === "list" && stmt.expr.items.length === 0) {
        var je = (ctx.javaListElem && ctx.javaListElem[stmt.name]) || null;
        if (!je) { var jp = ctx.file.outPorts.filter(function (x) { return x.name === stmt.name && x.type.indexOf("lst ") === 0; })[0]; if (jp) je = jp.type.slice(4); }
        if (je && je !== "any") {
          /* Step 16 fix: a later `fields = []` reset of an already
             declared list is an assignment, not a new declaration
             — Java rejected the redeclaration inside sys.str.parse's
             scan loop. (The C# twin below already went through
             declarePrefix and was correct.) */
          if (ctx.declared[stmt.name]) em.add(stmt.name + " = new ArrayList<>();", stmt.line, ind);
          else { em.add(tType("lst " + je, lang) + " " + stmt.name + " = new ArrayList<>();", stmt.line, ind); ctx.declared[stmt.name] = true; }
          ctx.env[stmt.name] = { kind: "lst", elemKind: je === "row" ? "row" : "scalar", elemType: je };
          return;
        }
      }
      if (lang === "cs" && stmt.expr.t === "list" && stmt.expr.items.length === 0 && !stmt.op) {
        var ce = csListElemFor(stmt.name, ctx);
        if (ce && ce !== "any") {
          em.add(declarePrefix(stmt.name, ctx) + safeName(stmt.name, lang) + " = new " + tType("lst " + ce, lang) + "();", stmt.line, ind);
          ctx.env[stmt.name] = { kind: "lst", elemKind: ce === "row" ? "row" : "scalar", elemType: ce };
          return;
        }
      }
      var rhs = emitE(stmt.expr, ctx);
      if (stmt.op) {
        /* The += trap, transpile-time (sys-migration v2 §5a.1): a
           compound assignment on a statically known list must not
           be emitted — in JS it would silently stringify the list,
           in Python it would extend it character by character.
           Error naming the append syntax and the CShort line. */
        if (prevKind && prevKind.kind === "lst") {
          if (stmt.op === "ad")
            throw CSError("Transpiler: '" + stmt.name + "' is a list — '" + stmt.name + " += …' does not append to it. To add one item at the end write '" + stmt.name + " app …' or '" + stmt.name + "[] += …'; to add at the front write '" + stmt.name + " prp …'", stmt.line);
          throw CSError("Transpiler: '" + stmt.name + "' is a list — compound assignment does not work on a list. Add with '" + stmt.name + " app …' / '" + stmt.name + " prp …', remove with '" + stmt.name + " pop' / '" + stmt.name + " pul'", stmt.line);
        }
        var sym = { ad: "+=", sb: "-=", mu: "*=", dv: "/=", mod: "%=" }[stmt.op];
        /* Python str += non-str raises where the interpreter
           concatenates display forms; route that shape (and an
           any-typed current) through the compound helper. */
        if (lang === "py" && stmt.op === "ad" && (!prevKind || prevKind.kind === "scalar" || prevKind.kind === "any"))
          em.add(safeName(stmt.name, lang) + " = cs_compound(" + safeName(stmt.name, lang) + ", \"ad\", " + rhs + ")", stmt.line, ind);
        else em.add(safeName(stmt.name, lang) + " " + sym + " " + rhs + term, stmt.line, ind);
        return;
      }
      /* C#: a list literal always emits as List<dynamic>, whatever
         element type the var-types walk resolved for the variable
         — remember that on the env entry, so retConvert does not
         mistake the variable for a typed List<elem> at a ret. */
      if (lang === "cs" && stmt.expr.t === "list") { var de2 = ctx.env[stmt.name] || {}; de2.dynElem = true; ctx.env[stmt.name] = de2; }
      /* sys.random (Dec 12, 2026) exposed two emitter gaps in the
         typed targets. (1) A cast helper returns Object / dynamic,
         so assigning a cast to a declared int port or typed local
         (seed = s as int) did not compile in Java; convert the
         cast result to the target's declared type, the same
         conversion retConvert applies at a ret. (2) A typed scalar
         local (dbl s = …) was declared with var, so Java / C#
         inferred int from the first assignment and the Park–Miller
         multiply overflowed 32 bits; a declared scalar type now
         declares with that type in C# / Java. Python and
         JavaScript numbers do not overflow this way and are
         unchanged. */
      if ((lang === "java" || lang === "cs") && stmt.expr.t === "cast") {
        var castTargetType = stmt.declType || (ctx.varTypes || {})[stmt.name] || null;
        if (castTargetType && castTargetType !== "any" && castTargetType !== "bundle" && castTargetType !== "chr")
          rhs = retConvert(rhs, stmt.expr, { type: castTargetType }, ctx);
      }
      var declPrefix = null;
      if ((lang === "java" || lang === "cs") && stmt.declType && !ctx.declared[stmt.name] &&
          ["int", "lng", "sht", "byt", "sbt", "ush", "uin", "ulg", "num", "dbl", "flt", "dec", "bln", "bool", "str"].indexOf(stmt.declType) >= 0 &&
          stmt.expr.t !== "nul") {
        ctx.declared[stmt.name] = true;
        declPrefix = tType(stmt.declType, lang) + " ";
      }
      em.add((declPrefix !== null ? declPrefix : declarePrefix(stmt.name, ctx)) + safeName(stmt.name, lang) + " = " + rhs + term, stmt.line, ind);
      return;
    }
    case "listop": {
      /* Decision 6: items app x / items prp x (and the desktop
         spelling items[] += x, the same AST node) — the native
         in-place add per target (sys-migration v2 §5a.1: JS push,
         Python append, C# Add, Java add; prp is the front form). */
      var lk = stmt.name ? (ctx.env[stmt.name] || null) : null;
      if (lk && lk.kind && lk.kind !== "lst")
        throw CSError("Transpiler: '" + stmt.name + " " + stmt.op + " …' needs '" + stmt.name + "' to be a list — it is not (" + stmt.op + (stmt.op === "app" ? " adds one item at the end of a list" : " adds one item at the front of a list") + ")", stmt.line);
      /* Member / index target (gameState.players app p, grid[0]
         app 2 — Dec 12, 2026): emit the target expression and add
         in place, the same mutation the interpreter makes. Java
         casts to List (a class field read is Object statically);
         C# reads it dynamic, Python/JS hold the list directly. */
      var ltgt = stmt.target && stmt.target.t !== "ident" ? emitE(stmt.target, ctx) : safeName(stmt.name, lang);
      if (lang === "java" && stmt.target && stmt.target.t !== "ident") ltgt = "((List) (" + ltgt + "))";
      var lvalE = emitE(stmt.expr, ctx);
      if (stmt.op === "app") {
        if (lang === "py") em.add(ltgt + ".append(" + lvalE + ")", stmt.line, ind);
        else if (lang === "cs") em.add(ltgt + ".Add(" + lvalE + ");", stmt.line, ind);
        else if (lang === "java") em.add(ltgt + ".add(" + lvalE + ");", stmt.line, ind);
        else em.add(ltgt + ".push(" + lvalE + ");", stmt.line, ind);
      } else {
        if (lang === "py") em.add(ltgt + ".insert(0, " + lvalE + ")", stmt.line, ind);
        else if (lang === "cs") em.add(ltgt + ".Insert(0, " + lvalE + ");", stmt.line, ind);
        else if (lang === "java") em.add(ltgt + ".add(0, " + lvalE + ");", stmt.line, ind);
        else em.add(ltgt + ".unshift(" + lvalE + ");", stmt.line, ind);
      }
      return;
    }
    case "idxassign": {
      /* Index assignment (Dec 12, 2026): items[i] as v, in
         place in every target — JS / Python / C# list[i] = v,
         Java list.set(i, v) with the value converted to the
         element type where it is declared (a pop / cast / any
         value is Object/dynamic statically). A row target is
         the dynamic field form: r[name] = v (Java put), with a
         positional index stored under its string key, exactly
         as the row literal stores it. Where the native form
         would silently diverge from the interpreter — JS
         extending a list past its end, Python wrapping a
         negative index, a fractional index truncating — a
         guard naming the index and length runs first (pure
         container/index only, so nothing evaluates twice; an
         impure one, or an any-typed container whose list/row
         shape is a run-time fact, routes through the Cs/cs
         setIdx helper, which makes the same checks once).
         prev. refuses, matching the checker and interpreter. */
      var iaLabel2 = targetLabel(stmt.target);
      if (targetRootName(stmt.target) === "prev")
        throw CSError("Transpiler: prev. is the frozen previous-run snapshot — '" + iaLabel2 + " as …' cannot change it. Copy the list into a variable first, set the element there, and return it as this run's artifact", stmt.line);
      var iaContType = typeOfExpr(stmt.target.obj, ctx);
      var iaEnv = stmt.target.obj.t === "ident" ? (ctx.env[stmt.target.obj.name] || null) : null;
      var iaElem = iaContType === "lst" ? "any" : iaContType.indexOf("lst ") === 0 ? iaContType.slice(4)
        : iaContType.indexOf("dct ") === 0 ? (iaContType.split(" ").slice(2).join(" ") || "any") : null;
      var iaIsList = iaContType === "lst" || iaContType.indexOf("lst ") === 0 || (iaEnv && iaEnv.kind === "lst");
      var iaIsRow = iaContType === "row" || iaContType.indexOf("dct") === 0 || (iaEnv && iaEnv.kind === "row");
      if (!iaIsList && !iaIsRow && iaEnv && iaEnv.kind && iaEnv.kind !== "scalar")
        throw CSError("Transpiler: '" + iaLabel2 + " as …' sets a list element or a row field — the target here is not a list or a row (it is a " + iaEnv.kind + ")", stmt.line);
      var iaContE = emitE(stmt.target.obj, ctx);
      var iaIdxE = emitE(stmt.target.idx, ctx);
      var iaIdxType = typeOfExpr(stmt.target.idx, ctx);
      var iaValE = emitE(stmt.expr, ctx);
      if ((lang === "java" || lang === "cs") && iaElem && iaElem !== "any")
        iaValE = retConvert(iaValE, stmt.expr, { type: iaElem }, ctx);
      function iaPure(n) {
        if (!n || typeof n !== "object") return true;
        if (n.t === "call" || n.t === "listpop" || n.t === "postinc") return false;
        if (isAskNode(n)) return false;
        return Object.keys(n).every(function (k) {
          var v = n[k];
          if (Array.isArray(v)) return v.every(function (x) { return !x || typeof x !== "object" || iaPure(x.value || x); });
          return !v || typeof v !== "object" || iaPure(v);
        });
      }
      var iaPureBoth = iaPure(stmt.target.obj) && iaPure(stmt.target.idx);
      var iaIntIdx = !!CHECK_INT_TYPES[checkTypeBase(iaIdxType)];
      if (stmt.op) {
        /* Compound element assignment (Dec 14, 2026):
           gameState.trackers[0] += 1 read-modify-write. A pure
           target with a known element type expands natively
           (read op rhs, then the set paths below with their
           bounds guards); an impure or any-typed target routes
           through the compound helper, which evaluates the
           container and index exactly once. String += a
           non-string uses the value helper (display concat). */
        var iaSym = { ad: "+", sb: "-", mu: "*", dv: "/", mod: "%" }[stmt.op];
        var iaRhsType = typeOfExpr(stmt.expr, ctx);
        var iaStrMix = stmt.op === "ad" && ((iaElem === "str" || iaElem === "chr") !== (iaRhsType === "str" || iaRhsType === "chr"));
        if (!iaPureBoth || (!iaIsList && !iaIsRow) || !iaElem || iaElem === "any") {
          var iaRawVal = emitE(stmt.expr, ctx);
          if (lang === "py") em.add("cs_compound_idx(" + iaContE + ", " + iaIdxE + ", " + JSON.stringify(stmt.op) + ", " + iaRawVal + ")", stmt.line, ind);
          else if (lang === "cs") em.add("Cs.CompoundIdx(" + iaContE + ", " + iaIdxE + ", " + JSON.stringify(stmt.op) + ", " + iaRawVal + ");", stmt.line, ind);
          else if (lang === "java") em.add("Cs.compoundIdx(" + iaContE + ", " + iaIdxE + ", " + JSON.stringify(stmt.op) + ", " + iaRawVal + ");", stmt.line, ind);
          else em.add("csCompoundIdx(" + iaContE + ", " + iaIdxE + ", " + JSON.stringify(stmt.op) + ", " + iaRawVal + ");", stmt.line, ind);
          return;
        }
        var iaReadE = emitE(stmt.target, ctx);
        var iaRhsE = emitE(stmt.expr, ctx);
        if (iaStrMix || lang === "java" || (lang === "py" && stmt.op === "ad" && iaElem === "str"))
          iaValE = (lang === "py" ? "cs_compound(" : lang === "cs" ? "Cs.Compound(" : lang === "java" ? "Cs.compound(" : "csCompound(") +
            iaReadE + ", " + JSON.stringify(stmt.op) + ", " + iaRhsE + ")";
        else iaValE = "(" + iaReadE + " " + iaSym + " " + iaRhsE + ")";
        if ((lang === "java" || lang === "cs") && iaElem && iaElem !== "any")
          iaValE = retConvert(iaValE, stmt.expr, { type: iaElem }, ctx);
      }
      var iaMsg = JSON.stringify("Index assignment '" + iaLabel2 + " as …' failed");
      function iaHelper() {
        if (lang === "py") em.add("cs_set_idx(" + iaContE + ", " + iaIdxE + ", " + iaValE + ")", stmt.line, ind);
        else if (lang === "cs") em.add("Cs.SetIdx(" + iaContE + ", " + iaIdxE + ", " + iaValE + ");", stmt.line, ind);
        else if (lang === "java") em.add("Cs.setIdx(" + iaContE + ", " + iaIdxE + ", " + iaValE + ");", stmt.line, ind);
        else em.add("csSetIdx(" + iaContE + ", " + iaIdxE + ", " + iaValE + ");", stmt.line, ind);
      }
      if (iaIsList) {
        if (lang === "java") {
          if (!iaIntIdx) { iaHelper(); return; }
          var iaJavaCont = stmt.target.obj.t === "ident" && iaEnv && iaEnv.kind === "lst" ? iaContE : "((List) (" + iaContE + "))";
          em.add(iaJavaCont + ".set(" + iaIdxE + ", " + iaValE + ");", stmt.line, ind);
          return;
        }
        if (lang === "cs") {
          if (!iaIntIdx) { iaHelper(); return; }
          em.add(iaContE + "[" + iaIdxE + "] = " + iaValE + ";", stmt.line, ind);
          return;
        }
        if (!iaPureBoth) { iaHelper(); return; }
        if (lang === "js") {
          em.add("if (!(Number.isInteger(" + iaIdxE + ") && " + iaIdxE + " >= 0 && " + iaIdxE + " < " + iaContE + ".length)) throw new Error(" + JSON.stringify("Index ") + " + " + iaIdxE + " + " + JSON.stringify(" is outside the list in '" + iaLabel2 + " as …' — the list has length ") + " + " + iaContE + ".length);", stmt.line, ind);
          em.add(iaContE + "[" + iaIdxE + "] = " + iaValE + ";", stmt.line, ind);
          return;
        }
        /* Python: a negative index wraps natively and a float
           index raises — guard both, then the native set. */
        em.add("if not ((isinstance(" + iaIdxE + ", int) and not isinstance(" + iaIdxE + ", bool)) or (isinstance(" + iaIdxE + ", float) and (" + iaIdxE + ").is_integer())) or not (0 <= " + iaIdxE + " < len(" + iaContE + ")): raise Exception(" + JSON.stringify("Index ") + " + str(" + iaIdxE + ") + " + JSON.stringify(" is outside the list in '" + iaLabel2 + " as …' — the list has length ") + " + str(len(" + iaContE + ")))", stmt.line, ind);
        em.add(iaContE + "[" + (iaIntIdx ? iaIdxE : "int(" + iaIdxE + ")") + "] = " + iaValE, stmt.line, ind);
        return;
      }
      if (iaIsRow) {
        var iaStrIdx = iaIdxType === "str" || iaIdxType === "chr" || stmt.target.idx.t === "str";
        if (!iaPureBoth && !iaStrIdx) { iaHelper(); return; }
        if (lang === "java") {
          /* A non-int, non-string index (any / dbl) routes
             through the helper: instanceof on a primitive int /
             double index does not compile in Java. */
          if (!iaStrIdx && !iaIntIdx) { iaHelper(); return; }
          var iaJavaRow = stmt.target.obj.t === "ident" && iaEnv && iaEnv.kind === "row" ? iaContE : "((Map) (" + iaContE + "))";
          var iaJavaKey = iaStrIdx ? iaIdxE : "String.valueOf(" + iaIdxE + ")";
          if (!iaStrIdx)
            em.add("if (!" + iaJavaRow + ".containsKey(" + iaJavaKey + ")) throw new RuntimeException(" + JSON.stringify("Row position ") + " + " + iaIdxE + " + " + JSON.stringify(" is out of range in '" + iaLabel2 + " as …' — a positional assignment replaces an existing position; to add a field use a string name") + ");", stmt.line, ind);
          em.add(iaJavaRow + ".put(" + iaJavaKey + ", " + iaValE + ");", stmt.line, ind);
          return;
        }
        if (lang === "cs") {
          if (!iaStrIdx && !iaIntIdx) { iaHelper(); return; }
          var iaCsKey = iaStrIdx ? iaIdxE : "Convert.ToString(" + iaIdxE + ")";
          if (!iaStrIdx)
            em.add("if (!" + iaContE + ".ContainsKey(" + iaCsKey + ")) throw new Exception(" + JSON.stringify("Row position ") + " + " + iaIdxE + " + " + JSON.stringify(" is out of range in '" + iaLabel2 + " as …' — a positional assignment replaces an existing position; to add a field use a string name") + ");", stmt.line, ind);
          em.add(iaContE + "[" + iaCsKey + "] = " + iaValE + ";", stmt.line, ind);
          return;
        }
        if (lang === "js") {
          if (!iaStrIdx)
            em.add("if ((typeof " + iaIdxE + " !== \"string\" && !(typeof " + iaIdxE + " === \"number\" && Number.isInteger(" + iaIdxE + "))) || (typeof " + iaIdxE + " === \"number\" && !(String(" + iaIdxE + ") in " + iaContE + "))) throw new Error(" + JSON.stringify("Row position ") + " + " + iaIdxE + " + " + JSON.stringify(" is out of range in '" + iaLabel2 + " as …' — a positional assignment replaces an existing position; to add a field use a string name") + ");", stmt.line, ind);
          em.add(iaContE + "[" + iaIdxE + "] = " + iaValE + ";", stmt.line, ind);
          return;
        }
        if (!iaStrIdx)
          em.add("if not isinstance(" + iaIdxE + ", str) and not ((isinstance(" + iaIdxE + ", int) and not isinstance(" + iaIdxE + ", bool)) and str(" + iaIdxE + ") in " + iaContE + "): raise Exception(" + JSON.stringify("Row position ") + " + str(" + iaIdxE + ") + " + JSON.stringify(" is out of range in '" + iaLabel2 + " as …' — a positional assignment replaces an existing position; to add a field use a string name") + ")", stmt.line, ind);
        em.add(iaContE + "[" + (iaStrIdx ? iaIdxE : iaIdxE + " if isinstance(" + iaIdxE + ", str) else str(" + iaIdxE + ")") + "] = " + iaValE, stmt.line, ind);
        return;
      }
      iaHelper();
      return;
    }
    case "fieldassign": {
      /* Field assignment (Dec 13, 2026): obj.field as v sets the
         field in place on the same instance/row representation
         the member read uses — JS object .name, Python dict
         ["name"], C# Dictionary/dynamic ["name"], Java Map
         .put("name", v) — nested through indexes
         (gameState.players[i].name as v) because the container
         is just the emitted target expression. The checker has
         already validated a declared field and its type where
         the container type is known (checkDeclaredTypes runs
         before emission); the value converts to the declared
         field type in Java/C# like an index-assignment element.
         prev. / ask. / parm. / in. roots and .len refuse,
         matching the checker and interpreter. A multi-out
         bundle variable is a record/tuple in Java/Python/C# —
         immutable there — so setting a field on it is a
         transpile-time error naming the fix (read the port into
         a variable first); JS bundles are objects and set
         natively, as the interpreter's bundle row does. */
      var faLabel3 = targetLabel(stmt.target);
      var faRoot3 = targetRootName(stmt.target);
      if (faRoot3 === "prev")
        throw CSError("Transpiler: prev. is the frozen previous-run snapshot — '" + faLabel3 + " as …' cannot change it. Copy the value into a variable first, set the field there, and return it as this run's artifact", stmt.line);
      if (faRoot3 === "ask" || faRoot3 === "parm" || faRoot3 === "in")
        throw CSError("Transpiler: '" + faLabel3 + " as …' sets a field on an input — " + faRoot3 + ". values are read, not changed. Copy it into a variable first, set fields on the copy, and return that", stmt.line);
      if (stmt.target.name === "len")
        throw CSError("Transpiler: '" + faLabel3 + " as …' sets a field — len is the length read, not a field, and it is read-only", stmt.line);
      var faEnv3 = stmt.target.obj.t === "ident" ? (ctx.env[stmt.target.obj.name] || null) : null;
      if (faEnv3 && faEnv3.kind === "bundle" && lang !== "js")
        throw CSError("Transpiler: '" + faLabel3 + " as …' sets a field on a call bundle — a bundle is an immutable record in this target. Read the port into a variable first (value = bundle.<port>), then set the field on that", stmt.line);
      var faContType3 = typeOfExpr(stmt.target.obj, ctx);
      var faCls3 = resolveClassEntry(ctx.registry || {}, faContType3, ctx.file ? ctx.file.ns : null);
      var faFieldType3 = null;
      if (faCls3) faCls3.fields.forEach(function (f) { if (f.name === stmt.target.name) faFieldType3 = f.type; });
      var faContE3 = emitE(stmt.target.obj, ctx);
      var faValE3 = emitE(stmt.expr, ctx);
      if (stmt.op) {
        /* Compound field assignment (Dec 14, 2026): pure
           container expands to read op rhs then the set below;
           an impure container routes through the compound
           helper keyed by field name, evaluated once. */
        function faPure(n) {
          if (!n || typeof n !== "object") return true;
          if (n.t === "call" || n.t === "listpop" || n.t === "postinc") return false;
          if (isAskNode(n)) return false;
          return Object.keys(n).every(function (k) {
            var v = n[k];
            if (Array.isArray(v)) return v.every(function (x) { return !x || typeof x !== "object" || faPure(x.value || x); });
            return !v || typeof v !== "object" || faPure(v);
          });
        }
        if (!faPure(stmt.target.obj)) {
          if (lang === "py") em.add("cs_compound_idx(" + faContE3 + ", " + JSON.stringify(stmt.target.name) + ", " + JSON.stringify(stmt.op) + ", " + faValE3 + ")", stmt.line, ind);
          else if (lang === "cs") em.add("Cs.CompoundIdx(" + faContE3 + ", " + JSON.stringify(stmt.target.name) + ", " + JSON.stringify(stmt.op) + ", " + faValE3 + ");", stmt.line, ind);
          else if (lang === "java") em.add("Cs.compoundIdx(" + faContE3 + ", " + JSON.stringify(stmt.target.name) + ", " + JSON.stringify(stmt.op) + ", " + faValE3 + ");", stmt.line, ind);
          else em.add("csCompoundIdx(" + faContE3 + ", " + JSON.stringify(stmt.target.name) + ", " + JSON.stringify(stmt.op) + ", " + faValE3 + ");", stmt.line, ind);
          return;
        }
        var faSym = { ad: "+", sb: "-", mu: "*", dv: "/", mod: "%" }[stmt.op];
        var faReadE = emitE(stmt.target, ctx);
        var faRhsType = typeOfExpr(stmt.expr, ctx);
        var faStrMix = stmt.op === "ad" && (((faFieldType3 === "str" || faFieldType3 === "chr")) !== (faRhsType === "str" || faRhsType === "chr"));
        if (faStrMix || !faFieldType3 || lang === "java" || (lang === "py" && stmt.op === "ad" && faFieldType3 === "str"))
          faValE3 = (lang === "py" ? "cs_compound(" : lang === "cs" ? "Cs.Compound(" : lang === "java" ? "Cs.compound(" : "csCompound(") +
            faReadE + ", " + JSON.stringify(stmt.op) + ", " + faValE3 + ")";
        else faValE3 = "(" + faReadE + " " + faSym + " " + faValE3 + ")";
      }
      if ((lang === "java" || lang === "cs") && faFieldType3 && faFieldType3 !== "any")
        faValE3 = retConvert(faValE3, stmt.expr, { type: faFieldType3 }, ctx);
      if (lang === "js") em.add(faContE3 + "." + stmt.target.name + " = " + faValE3 + ";", stmt.line, ind);
      else if (lang === "py") em.add(faContE3 + "[" + JSON.stringify(stmt.target.name) + "] = " + faValE3, stmt.line, ind);
      else if (lang === "cs") em.add(faContE3 + "[" + JSON.stringify(stmt.target.name) + "] = " + faValE3 + ";", stmt.line, ind);
      else {
        var faJavaCont = stmt.target.obj.t === "ident" && faEnv3 && (faEnv3.kind === "row" || faEnv3.kind === "cls") ? faContE3 : "((Map) (" + faContE3 + "))";
        em.add(faJavaCont + ".put(" + JSON.stringify(stmt.target.name) + ", " + faValE3 + ");", stmt.line, ind);
      }
      return;
    }
    case "dynassign": {
      /* Dynamic field assignment (sys-migration v2 §5a.3):
         r[name] as val, rows only — the native field set on the
         same row representation the row literal emits (a JS
         object, a Python dict, a C# Dictionary<string, dynamic>,
         a Java HashMap), so a dynamically built row is the same
         type as a literal row in every target (§5a.3's sameness
         rule — Java sets via put, the others via []). A target
         whose kind is statically known and is not a row is a
         transpile-time error naming the CShort line, mirroring
         the interpreter; an unknown kind emits and is the
         interpreter's call at run time, as with listop. */
      var dk2 = ctx.env[stmt.name] || null;
      if (dk2 && dk2.kind && dk2.kind !== "row")
        throw CSError("Transpiler: '" + stmt.name + "[name] as …' sets a field on a row — '" + stmt.name + "' is not a row here" + (dk2.kind === "lst" ? " (it is a list; set an element by int position with '" + stmt.name + "[i] as …')" : " (it is a " + dk2.kind + ")"), stmt.line);
      var dtgt = safeName(stmt.name, lang), dnmE = emitE(stmt.idx, ctx), dvlE = emitE(stmt.expr, ctx);
      if (lang === "java") em.add(dtgt + ".put(" + dnmE + ", " + dvlE + ");", stmt.line, ind);
      else em.add(dtgt + "[" + dnmE + "] = " + dvlE + term, stmt.line, ind);
      return;
    }
    case "expr": {
      /* Python has no ++: a bare total inc statement is total += 1
         (emitE's postinc spelling is the value form, for the
         other targets' for headers). */
      if (lang === "py" && stmt.expr.t === "postinc" && stmt.expr.obj.t === "ident") {
        em.add(safeName(stmt.expr.obj.name, lang) + (stmt.expr.delta > 0 ? " += 1" : " -= 1"), stmt.line, ind);
        return;
      }
      em.add(emitE(stmt.expr, ctx) + term, stmt.line, ind); return;
    }
    case "ret": {
      /* Decision 23: this run's artifacts become the instance's
         new prev. before returning (bare ret: outs as assigned). */
      if (ctx.usesPrev) em.add(prevWriteEmit(ctx), stmt.line, ind);
      var outs = ctx.file.outPorts;
      /* Decision 11: a bare ret returns the declared outs, in
         declared order — the bundle is built from the out ports
         themselves, exactly as the interpreter builds it from
         the environment. (A ret carrying values never reaches
         here in a mapp / pipp — parseFile rejects it as a check
         error; get fields keep their value-ret, and they are
         emitted by transpileClass, not by this switch.) */
      if (stmt.values && stmt.values.length) {
        var vals = stmt.values.map(function (e, vi) {
          if (lang === "cs" && e.t === "list" && e.items.length === 0) {
            var rp = ctx.file.outPorts[vi];
            if (rp && rp.type.indexOf("lst ") === 0 && rp.type.slice(4) !== "any") return "new " + tType(rp.type, lang) + "()";
          }
          return emitE(e, ctx);
        });
        vals = vals.map(function (vE, vi) { return retConvert(vE, stmt.values[vi], outs[vi], ctx); });
        if (!vals.length) { em.add("return" + term, stmt.line, ind); return; }
        if (outs.length <= 1) { em.add("return " + vals[0] + term, stmt.line, ind); return; }
        if (lang === "cs") em.add("return (" + vals.join(", ") + ");", stmt.line, ind);
        else if (lang === "py") em.add("return " + ctx.file.name + "Result(" + vals.join(", ") + ")", stmt.line, ind);
        else if (lang === "java") em.add("return new " + ctx.file.name + "Result(" + vals.join(", ") + ");", stmt.line, ind);
        else em.add("return { " + outs.map(function (p, i) { return p.name + ": " + vals[i]; }).join(", ") + " };", stmt.line, ind);
        return;
      }
      if (!outs.length) { em.add("return" + term, stmt.line, ind); return; }
      var bvals = outs.map(function (p) { return emitE({ t: "ident", name: p.name, line: stmt.line }, ctx); });
      bvals = bvals.map(function (vE, vi) { return retConvert(vE, { t: "ident", name: outs[vi].name, line: stmt.line }, outs[vi], ctx); });
      if (outs.length === 1) { em.add("return " + bvals[0] + term, stmt.line, ind); return; }
      if (lang === "cs") em.add("return (" + bvals.join(", ") + ");", stmt.line, ind);
      else if (lang === "py") em.add("return " + ctx.file.name + "Result(" + bvals.join(", ") + ")", stmt.line, ind);
      else if (lang === "java") em.add("return new " + ctx.file.name + "Result(" + bvals.join(", ") + ");", stmt.line, ind);
      else em.add("return { " + outs.map(function (p, i) { return p.name + ": " + bvals[i]; }).join(", ") + " };", stmt.line, ind);
      return;
    }
    case "thr":
      if (lang === "cs") em.add("throw new Exception(" + emitE(stmt.expr, ctx) + ");", stmt.line, ind);
      else if (lang === "py") em.add("raise Exception(" + emitE(stmt.expr, ctx) + ")", stmt.line, ind);
      else if (lang === "java") em.add("throw new RuntimeException(String.valueOf(" + emitE(stmt.expr, ctx) + "));", stmt.line, ind);
      else em.add("throw new Error(" + emitE(stmt.expr, ctx) + ");", stmt.line, ind);
      return;
    case "brk": em.add("break" + term, stmt.line, ind); return;
    case "ctn": em.add("continue" + term, stmt.line, ind); return;
    case "if": {
      stmt.arms.forEach(function (arm, i) {
        var c = emitE(arm.cond, ctx);
        if (lang === "py") em.add((i === 0 ? "if " : "elif ") + c + ":", stmt.line, ind);
        else em.add((i === 0 ? "if (" : "} else if (") + c + ") {", stmt.line, ind);
        emitBlock(arm.block, em, ctx, ind + 1);
      });
      if (stmt.elseBlock) {
        if (lang === "py") em.add("else:", stmt.line, ind);
        else em.add("} else {", stmt.line, ind);
        emitBlock(stmt.elseBlock, em, ctx, ind + 1);
      }
      if (lang !== "py") em.add("}", stmt.line, ind);
      return;
    }
    /* Decision 21 loops in generated code: while / for-each /
       for in every target, loop variable local. A pipp loop
       carries the threshold guard (default 1,000,000, or its max
       argument) — generated code cannot pause for a person, so
       hitting it throws naming the loop and threshold. A named
       loop records each iteration (loop variable, body steps,
       rebound outer variables) into its iterations list, which
       is what prev.<loop>[i] reads next run. */
    case "feh": case "for": case "whl": {
      var isPippLoop = ctx.file && ctx.file.kind === "pipp";
      var guardName = null, thresholdE = null;
      if (isPippLoop || stmt.maxExpr) {
        ctx.loopSeq = (ctx.loopSeq || 0) + 1;
        guardName = "_loop" + ctx.loopSeq;
        thresholdE = stmt.maxExpr ? emitE(stmt.maxExpr, ctx) : "1000000";
        if (lang === "py") em.add(guardName + " = 0", stmt.line, ind);
        else if (lang === "java") em.add("int " + guardName + " = 0;", stmt.line, ind);
        else em.add((lang === "js" ? "let " : "var ") + guardName + " = 0;", stmt.line, ind);
      }
      if (stmt.loopName) {
        var ln = safeName(stmt.loopName, lang);
        if (lang === "py") em.add(ln + " = []", stmt.line, ind);
        else if (lang === "js") em.add("let " + ln + " = [];", stmt.line, ind);
        else if (lang === "java") em.add("List<Object> " + ln + " = new ArrayList<>();", stmt.line, ind);
        else em.add("var " + ln + " = new List<dynamic>();", stmt.line, ind);
        ctx.declared[stmt.loopName] = true;
        ctx.env[stmt.loopName] = { kind: "lst", elemKind: "row" };
      }
      function loopGuard() {
        if (!guardName) return;
        var label = stmt.loopName || "loop";
        var msg = JSON.stringify("Loop " + label + " hit its threshold of ");
        if (lang === "py") {
          em.add(guardName + " += 1", stmt.line, ind + 1);
          em.add("if " + guardName + " > " + thresholdE + ":", stmt.line, ind + 1);
          em.add("raise Exception(" + msg + " + str(" + thresholdE + ") + ' iterations — raise max in the loop header if this simulation legitimately needs more turns')", stmt.line, ind + 2);
        } else if (lang === "java") {
          em.add("if (++" + guardName + " > " + thresholdE + ") throw new RuntimeException(" + msg + " + " + thresholdE + " + \" iterations — raise max in the loop header if this simulation legitimately needs more turns\");", stmt.line, ind + 1);
        } else if (lang === "cs") {
          em.add("if (++" + guardName + " > " + thresholdE + ") throw new Exception(" + msg + " + " + thresholdE + " + \" iterations — raise max in the loop header if this simulation legitimately needs more turns\");", stmt.line, ind + 1);
        } else {
          em.add("if (++" + guardName + " > " + thresholdE + ") throw new Error(" + msg + " + " + thresholdE + " + \" iterations — raise max in the loop header if this simulation legitimately needs more turns\");", stmt.line, ind + 1);
        }
      }
      function loopAppend() {
        if (!stmt.loopName) return;
        var ln2 = safeName(stmt.loopName, lang);
        var iterMap = mapLiteralEmit(iterationEntriesEmit(stmt, ctx), ctx);
        if (lang === "py") em.add(ln2 + ".append(" + iterMap + ")", stmt.line, ind + 1);
        else if (lang === "js") em.add(ln2 + ".push(" + iterMap + ");", stmt.line, ind + 1);
        else if (lang === "java") em.add(ln2 + ".add(" + iterMap + ");", stmt.line, ind + 1);
        else em.add(ln2 + ".Add(" + iterMap + ");", stmt.line, ind + 1);
      }
      if (stmt.t === "feh") {
        var list = emitE(stmt.list, ctx);
        var lk = stmt.list.t === "ident" ? (ctx.env[stmt.list.name] || {}) : {};
        var fehType = (ctx.varTypes || {})[stmt.varName];
        ctx.env[stmt.varName] = fehType ? kindFromTypeStr(fehType) : { kind: lk.elemKind || "scalar", elemType: lk.elemType };
        ctx.declared[stmt.varName] = true;
        /* Typed feh (Dec 13, 2026): Java / C# declare the loop
           variable with its type (String / string, Map<String,
           Object> / dynamic for a class, List<String> for a
           lst str element) when the list's element type is known
           to match — the checker already fitted them. Over an
           any / unknown list the declaration stays var, so the
           generated code still compiles; the body still sees the
           declared kind. Python has no typed for-target and
           JavaScript none at all, so those keep the plain form. */
        var fehDecl = "var";
        if (stmt.varType && (lang === "java" || lang === "cs")) {
          var listType = typeOfExpr(stmt.list, ctx);
          var listElem = listType && listType.indexOf("lst ") === 0 ? listType.slice(4) : null;
          var wantType = fehType || stmt.varType;
          var bareEq = function (a, b) { return a === b || String(a).split(".").pop() === String(b).split(".").pop(); };
          if (listElem && (bareEq(listElem, wantType) || bareEq(listElem, stmt.varType)))
            fehDecl = tType(wantType, lang);
        }
        if (lang === "py") em.add("for " + safeName(stmt.varName, lang) + " in " + list + ":", stmt.line, ind);
        else if (lang === "js") em.add("for (const " + safeName(stmt.varName, lang) + " of " + list + ") {", stmt.line, ind);
        else if (lang === "java") em.add("for (" + fehDecl + " " + safeName(stmt.varName, lang) + " : " + list + ") {", stmt.line, ind);
        else em.add("foreach (" + fehDecl + " " + safeName(stmt.varName, lang) + " in " + list + ") {", stmt.line, ind);
        loopGuard();
        emitBlock(stmt.block, em, ctx, ind + 1);
        loopAppend();
        if (lang !== "py") em.add("}", stmt.line, ind);
        return;
      }
      if (stmt.t === "for") {
        var initStr, stepStr;
        if (stmt.init.t === "assign") { initStr = (ctx.declared[stmt.init.name] ? "" : (lang === "py" ? "" : "var ")) + safeName(stmt.init.name, lang) + " = " + emitE(stmt.init.expr, ctx); ctx.declared[stmt.init.name] = true; ctx.env[stmt.init.name] = { kind: "scalar" }; }
        else initStr = emitE(stmt.init.expr, ctx);
        if (stmt.step.t === "assign") stepStr = safeName(stmt.step.name, lang) + " = " + emitE(stmt.step.expr, ctx);
        else if (stmt.step.t === "expr" && lang === "py" && stmt.step.expr.t === "postinc" && stmt.step.expr.obj.t === "ident")
          stepStr = safeName(stmt.step.expr.obj.name, lang) + (stmt.step.expr.delta > 0 ? " += 1" : " -= 1");
        else if (stmt.step.t === "expr") stepStr = emitE(stmt.step.expr, ctx);
        else stepStr = "";
        var cond = emitE(stmt.cond, ctx);
        if (lang === "py") {
          em.add(initStr, stmt.line, ind);
          em.add("while " + cond + ":", stmt.line, ind);
          loopGuard();
          emitBlock(stmt.block, em, ctx, ind + 1);
          loopAppend();
          if (stepStr) em.add(stepStr, stmt.line, ind + 1);
        } else {
          em.add("for (" + initStr + "; " + cond + "; " + stepStr + ") {", stmt.line, ind);
          loopGuard();
          emitBlock(stmt.block, em, ctx, ind + 1);
          loopAppend();
          em.add("}", stmt.line, ind);
        }
        return;
      }
      var wc = emitE(stmt.cond, ctx);
      if (lang === "py") em.add("while " + wc + ":", stmt.line, ind);
      else em.add("while (" + wc + ") {", stmt.line, ind);
      loopGuard();
      emitBlock(stmt.block, em, ctx, ind + 1);
      loopAppend();
      if (lang !== "py") em.add("}", stmt.line, ind);
      return;
    }
    case "try": {
      var cn = stmt.catchName || "err";
      var cnE = safeName(cn, lang);
      if (lang === "py") {
        em.add("try:", stmt.line, ind);
        emitBlock(stmt.block, em, ctx, ind + 1);
        if (stmt.catchBlock) { em.add("except Exception as " + cnE + ":", stmt.line, ind); emitBlock(stmt.catchBlock, em, ctx, ind + 1); }
        if (stmt.finBlock) { em.add("finally:", stmt.line, ind); emitBlock(stmt.finBlock, em, ctx, ind + 1); }
      } else {
        em.add("try {", stmt.line, ind);
        emitBlock(stmt.block, em, ctx, ind + 1);
        if (stmt.catchBlock) {
          var csig = lang === "cs" ? "Exception " + cnE : lang === "java" ? "Exception " + cn : cnE;
          em.add("} catch (" + csig + ") {", stmt.line, ind);
          emitBlock(stmt.catchBlock, em, ctx, ind + 1);
        }
        if (stmt.finBlock) { em.add("} finally {", stmt.line, ind); emitBlock(stmt.finBlock, em, ctx, ind + 1); }
        em.add("}", stmt.line, ind);
      }
      return;
    }
    case "swi": {
      var se = emitE(stmt.expr, ctx);
      if (lang === "py") {
        em.add("match " + se + ":", stmt.line, ind);
        stmt.cases.forEach(function (c) {
          em.add("case " + emitE(c.value, ctx) + ":", stmt.line, ind + 1);
          emitBlock(c.block, em, ctx, ind + 2);
        });
        if (stmt.defBlock) { em.add("case _:", stmt.line, ind + 1); emitBlock(stmt.defBlock, em, ctx, ind + 2); }
      } else {
        em.add("switch (" + se + ") {", stmt.line, ind);
        stmt.cases.forEach(function (c) {
          em.add("case " + emitE(c.value, ctx) + ":", stmt.line, ind + 1);
          emitBlock(c.block, em, ctx, ind + 2);
          em.add("break;", stmt.line, ind + 2);
        });
        if (stmt.defBlock) { em.add("default:", stmt.line, ind + 1); emitBlock(stmt.defBlock, em, ctx, ind + 2); }
        em.add("}", stmt.line, ind);
      }
      return;
    }
  }
  throw CSError("Transpiler: that statement is outside the supported subset", stmt.line);
}
var HELP = {
  cs: [
    "static class Cs {",
    "  public static int Len(dynamic v) { if (v == null) return 0; if (v is string s) { int n = 0; foreach (var r in s.EnumerateRunes()) n++; return n; } return (int)v.Count; }",
    "  public static dynamic Idx(dynamic o, dynamic i) { if (o is string s) { int idx = Convert.ToInt32(i); int k = 0; foreach (var r in s.EnumerateRunes()) { if (k == idx) return r.ToString(); k++; } throw new Exception(\"Index \" + idx + \" is outside the string\"); } if (o is System.Collections.IList l) return l[Convert.ToInt32(i)]; if (o is System.Collections.IDictionary d) return d[Convert.ToString(i)]; return ((dynamic)o)[Convert.ToInt32(i)]; }",
    "  public static int Cmp(dynamic a, dynamic b) { return string.Compare(Convert.ToString(a), Convert.ToString(b), StringComparison.Ordinal); }",
    "  public static bool Truthy(dynamic v) { if (v == null) return false; if (v is bool b) return b; if (v is string s) return s.Length > 0; if (v is double d) return d != 0; if (v is System.Collections.ICollection c) return c.Count > 0; return true; }",
    "  public static List<dynamic> ParseCsv(string text) { var rows = new List<dynamic>(); var lines = text.Replace(\"\\r\", \"\").Split((char)10); if (lines.Length == 0) return rows; var heads = lines[0].Split(','); for (int i = 1; i < lines.Length; i++) { if (lines[i].Length == 0) continue; var cells = lines[i].Split(','); dynamic row = new ExpandoObject(); var d = (IDictionary<string, object>)row; for (int k = 0; k < heads.Length; k++) { var cell = k < cells.Length ? cells[k].Trim() : \"\"; d[heads[k].Trim()] = double.TryParse(cell, out var n) ? (object)n : cell; } rows.Add(row); } return rows; }",
    "  public static List<dynamic> Where(List<dynamic> src, string field, string op, dynamic val) { var outp = new List<dynamic>(); foreach (var it in src) { dynamic fv = ((IDictionary<string, object>)it)[field]; bool keep; switch (op) { case \"lt\": keep = fv < val; break; case \"gt\": keep = fv > val; break; case \"lte\": keep = fv <= val; break; case \"gte\": keep = fv >= val; break; case \"neq\": keep = fv != val; break; default: keep = fv == val; break; } if (keep) outp.Add(it); } return outp; }",
    "  public static Dictionary<string, dynamic> Wth(dynamic src, params object[] kv) { var d = new Dictionary<string, dynamic>(); if (src is System.Collections.Generic.IDictionary<string, dynamic> dd) { foreach (var p in dd) d[p.Key] = p.Value; } else if (src is System.Collections.Generic.IDictionary<string, object> id) { foreach (var p in id) d[p.Key] = p.Value; } for (int i = 0; i + 1 < kv.Length; i += 2) d[(string)kv[i]] = kv[i + 1]; return d; }",
    "  public static bool Eq(dynamic a, dynamic b) { if (a == null && b == null) return true; if (a == null || b == null) return false; var da = a as System.Collections.IDictionary; var db = b as System.Collections.IDictionary; if (da != null && db != null) { if (da.Count != db.Count) return false; foreach (System.Collections.DictionaryEntry p in da) { if (!db.Contains(p.Key)) return false; if (!Eq((dynamic)p.Value, (dynamic)db[p.Key])) return false; } return true; } var la = a as System.Collections.IList; var lb = b as System.Collections.IList; if (la != null || lb != null) { if (la == null || lb == null || la.Count != lb.Count) return false; for (int i = 0; i < la.Count; i++) { if (!Eq((dynamic)la[i], (dynamic)lb[i])) return false; } return true; } return (bool)(a == b); }",
    "  public static dynamic Pop(dynamic v) { System.Collections.IList l = v as System.Collections.IList; if (l == null) throw new Exception(\"pop needs a list\"); if (l.Count == 0) throw new Exception(\"pop on an empty list\"); dynamic x = l[l.Count - 1]; l.RemoveAt(l.Count - 1); return x; }",
    "  public static void SetIdx(dynamic o, dynamic i, dynamic v) { if (o is string) throw new Exception(\"Index assignment needs a list or a row \u2014 a str does not change in place\"); if (o is System.Collections.IList l) { if (i is string || i is bool) throw new Exception(\"The index in an index assignment must be an int \u2014 got \" + Disp(i)); double dn = Convert.ToDouble(i); if (dn != Math.Truncate(dn)) throw new Exception(\"The index in an index assignment must be an int \u2014 got \" + Disp(i)); int idx = (int)dn; if (idx < 0 || idx >= l.Count) throw new Exception(\"Index \" + idx + \" is outside the list \u2014 the list has length \" + l.Count); l[idx] = v; return; } if (o is System.Collections.IDictionary d) { string key = Convert.ToString(i); if (!(i is string) && !d.Contains(key)) throw new Exception(\"Row position \" + Disp(i) + \" is out of range \u2014 a positional assignment replaces an existing position; to add a field use a string name\"); d[key] = v; return; } throw new Exception(\"Index assignment needs a list or a row\"); }",
    "  public static dynamic Compound(dynamic cur, string op, dynamic v) { if (cur is string || v is string) { if (op == \"ad\") return Disp(cur) + Disp(v); throw new Exception(\"That compound assignment needs numbers\"); } if (cur is bool || v is bool || cur == null || v == null) throw new Exception(\"Compound assignment needs numbers\"); double a = Convert.ToDouble(cur), b = Convert.ToDouble(v); double r = op == \"ad\" ? a + b : op == \"sb\" ? a - b : op == \"mu\" ? a * b : op == \"dv\" ? (b == 0 ? throw new Exception(\"Division by zero\") : a / b) : a % b; return r == Math.Truncate(r) && Math.Abs(r) < 2147483648.0 ? (dynamic)(int)r : r; }",
    "  public static void CompoundIdx(dynamic o, dynamic i, string op, dynamic v) { if (o is string) throw new Exception(\"Compound assignment needs a list or a row \\u2014 a str does not change in place\"); if (o is System.Collections.IList l) { if (i is string || i is bool) throw new Exception(\"The index in a compound assignment must be an int \\u2014 got \" + Disp(i)); double dn = Convert.ToDouble(i); if (dn != Math.Truncate(dn)) throw new Exception(\"The index in a compound assignment must be an int \\u2014 got \" + Disp(i)); int idx = (int)dn; if (idx < 0 || idx >= l.Count) throw new Exception(\"Index \" + idx + \" is outside the list \\u2014 the list has length \" + l.Count); l[idx] = Compound(l[idx], op, v); return; } if (o is System.Collections.IDictionary d) { string key = Convert.ToString(i); if (!d.Contains(key)) throw new Exception(\"Compound assignment reads the current value first \\u2014 there is no field '\" + key + \"' yet; set it with a plain assignment first\"); d[key] = Compound(d[key], op, v); return; } throw new Exception(\"Compound assignment needs a list or a row\"); }",
    "  public static dynamic Pul(dynamic v) { System.Collections.IList l = v as System.Collections.IList; if (l == null) throw new Exception(\"pul needs a list\"); if (l.Count == 0) throw new Exception(\"pul on an empty list\"); dynamic x = l[0]; l.RemoveAt(0); return x; }",
    "  public static string Disp(dynamic v) { if (v == null) return \"nul\"; if (v is string s) return s; if (v is bool b) return b ? \"true\" : \"false\"; if (v is System.Collections.IList li) { var parts = new System.Collections.Generic.List<string>(); foreach (var x in li) parts.Add(Disp(x)); return \"[\" + string.Join(\", \", parts) + \"]\"; } if (v is System.Collections.IDictionary di) { var parts = new System.Collections.Generic.List<string>(); foreach (System.Collections.DictionaryEntry p in di) parts.Add(\"\\\"\" + p.Key + \"\\\": \" + Disp(p.Value)); return \"{\" + string.Join(\", \", parts) + \"}\"; } if (v is double dd && dd == Math.Floor(dd) && Math.Abs(dd) < 1e16) return ((long)dd).ToString(); return Convert.ToString(v, System.Globalization.CultureInfo.InvariantCulture); }",
    "  public static string CastVal(dynamic v) { return v is string s ? \"\\\"\" + s + \"\\\"\" : Disp(v); }",
    "  public static double CastNum(dynamic v, string t) { if (v is bool bb) return bb ? 1 : 0; if (v is string sv) { if (!System.Text.RegularExpressions.Regex.IsMatch(sv, @\"^-?\\d+(\\.\\d+)?$\")) throw new Exception(CastVal(v) + \" cannot be read as \" + t); return double.Parse(sv, System.Globalization.CultureInfo.InvariantCulture); } try { return Convert.ToDouble(v, System.Globalization.CultureInfo.InvariantCulture); } catch { throw new Exception(CastVal(v) + \" cannot be read as \" + t); } }",
    "  public static dynamic Cast(dynamic v, string t) { if (t == \"any\") return v; if (t == \"str\") return Disp(v); if (t == \"chr\") { if (v is string) return v; throw new Exception(CastVal(v) + \" cannot be read as chr\"); } if (t == \"bln\") { if (v is bool) return v; if (v == null) return false; if (v is string bs) return bs.Length > 0; if (v is System.Collections.IList bl) return bl.Count > 0; if (v is System.Collections.IDictionary bd) return bd.Count > 0; try { return Convert.ToDouble(v, System.Globalization.CultureInfo.InvariantCulture) != 0; } catch { return true; } } if (t == \"num\" || t == \"dbl\" || t == \"flt\" || t == \"dec\") { if (v is string ns) { double np = CastNum(v, t); if (!ns.Contains(\".\")) return (dynamic)(long)np; return (dynamic)np; } if (v is bool) return (dynamic)(v ? 1 : 0); return v; } var ranges = new System.Collections.Generic.Dictionary<string, long[]> { { \"int\", new long[] { -2147483648L, 2147483647L } }, { \"lng\", new long[] { -9007199254740991L, 9007199254740991L } }, { \"sht\", new long[] { -32768L, 32767L } }, { \"byt\", new long[] { 0L, 255L } }, { \"sbt\", new long[] { -128L, 127L } }, { \"ush\", new long[] { 0L, 65535L } }, { \"uin\", new long[] { 0L, 4294967295L } }, { \"ulg\", new long[] { 0L, 9007199254740991L } } }; if (ranges.ContainsKey(t)) { double n = CastNum(v, t); double tr = Math.Truncate(n); long[] rg = ranges[t]; if (double.IsNaN(n) || double.IsInfinity(n) || tr < rg[0] || tr > rg[1]) throw new Exception(CastVal(v) + \" cannot be read as \" + t); if (tr != n) Console.Error.WriteLine(\"Cast warning: \" + CastVal(v) + \" as \" + t + \" \\u2192 \" + (long)tr + \" (fraction \" + Disp(Math.Round(n - tr, 10)) + \" dropped \\u2014 truncated toward zero)\"); if (t == \"lng\" || t == \"ulg\") return (dynamic)(long)tr; return (dynamic)(int)tr; } if (t == \"lst\") { if (v is System.Collections.IList) return v; throw new Exception(CastVal(v) + \" cannot be read as lst\"); } if (t == \"row\") { if (v is System.Collections.IDictionary) return v; throw new Exception(CastVal(v) + \" cannot be read as row\"); } throw new Exception(CastVal(v) + \" cannot be read as \" + t); }",
    "}"
  ],
  py: [
    "# Codepoint strings (§5a.7): a Python str is a sequence of codepoints, so len(s), s[i], and iteration already give the codepoint count and full characters — no helper is needed in this target.",
    "def parse_csv(text):",
    "    rows = list(csv.reader(io.StringIO(text)))",
    "    if not rows:",
    "        return []",
    "    heads = [h.strip() for h in rows[0]]",
    "    out = []",
    "    for r in rows[1:]:",
    "        if not r:",
    "            continue",
    "        row = {}",
    "        for k, h in enumerate(heads):",
    "            cell = r[k].strip() if k < len(r) else ''",
    "            try:",
    "                row[h] = float(cell) if '.' in cell else int(cell)",
    "            except ValueError:",
    "                row[h] = cell",
    "        out.append(row)",
    "    return out",
    "",
    "def cs_pop(a):",
    "    if not isinstance(a, list):",
    "        raise Exception('pop needs a list')",
    "    if not a:",
    "        raise Exception('pop on an empty list')",
    "    return a.pop()",
    "",
    "def cs_pul(a):",
    "    if not isinstance(a, list):",
    "        raise Exception('pul needs a list')",
    "    if not a:",
    "        raise Exception('pul on an empty list')",
    "    return a.pop(0)",
    "",
    "def cs_set_idx(o, i, v):",
    "    if isinstance(o, str):",
    "        raise Exception('Index assignment needs a list or a row \u2014 a str does not change in place')",
    "    if isinstance(o, list):",
    "        if isinstance(i, bool) or not (isinstance(i, int) or (isinstance(i, float) and i.is_integer())):",
    "            raise Exception('The index in an index assignment must be an int \u2014 got ' + cs_disp(i))",
    "        if not (0 <= i < len(o)):",
    "            raise Exception('Index ' + str(i) + ' is outside the list \u2014 the list has length ' + str(len(o)))",
    "        o[int(i)] = v",
    "        return",
    "    if isinstance(o, dict):",
    "        if not isinstance(i, str) and not ((isinstance(i, int) and not isinstance(i, bool)) and str(i) in o):",
    "            raise Exception('Row position ' + cs_disp(i) + ' is out of range \u2014 a positional assignment replaces an existing position; to add a field use a string name')",
    "        o[i if isinstance(i, str) else str(i)] = v",
    "        return",
    "    raise Exception('Index assignment needs a list or a row')",
    "",
    "def cs_compound(cur, op, v):",
    "    if isinstance(cur, str) or isinstance(v, str):",
    "        if op == 'ad':",
    "            return cs_disp(cur) + cs_disp(v)",
    "        raise Exception('That compound assignment needs numbers')",
    "    if isinstance(cur, bool) or isinstance(v, bool) or not isinstance(cur, (int, float)) or not isinstance(v, (int, float)):",
    "        raise Exception('Compound assignment needs numbers')",
    "    if op == 'ad': return cur + v",
    "    if op == 'sb': return cur - v",
    "    if op == 'mu': return cur * v",
    "    if op == 'dv':",
    "        if v == 0: raise Exception('Division by zero')",
    "        return cur / v",
    "    return cur % v",
    "",
    "def cs_compound_idx(o, i, op, v):",
    "    if isinstance(o, str):",
    "        raise Exception('Compound assignment needs a list or a row \\u2014 a str does not change in place')",
    "    if isinstance(o, list):",
    "        if isinstance(i, bool) or not (isinstance(i, int) or (isinstance(i, float) and i.is_integer())):",
    "            raise Exception('The index in a compound assignment must be an int \\u2014 got ' + cs_disp(i))",
    "        if not (0 <= i < len(o)):",
    "            raise Exception('Index ' + str(i) + ' is outside the list \\u2014 the list has length ' + str(len(o)))",
    "        o[int(i)] = cs_compound(o[int(i)], op, v)",
    "        return",
    "    if isinstance(o, dict):",
    "        key = i if isinstance(i, str) else str(i)",
    "        if key not in o:",
    "            raise Exception('Compound assignment reads the current value first \\u2014 there is no field ' + repr(key) + ' yet; set it with a plain assignment first')",
    "        o[key] = cs_compound(o[key], op, v)",
    "        return",
    "    raise Exception('Compound assignment needs a list or a row')",
    "",
    "def cs_disp(v):",
    "    if v is None:",
    "        return 'nul'",
    "    if isinstance(v, bool):",
    "        return 'true' if v else 'false'",
    "    if isinstance(v, str):",
    "        return v",
    "    if isinstance(v, (int, float)):",
    "        return str(int(v)) if isinstance(v, float) and v == int(v) and abs(v) < 1e16 else str(v)",
    "    if isinstance(v, list):",
    "        return '[' + ', '.join(cs_disp(x) for x in v) + ']'",
    "    if isinstance(v, dict):",
    "        return '{' + ', '.join('\"' + str(k) + '\": ' + cs_disp(val) for k, val in v.items()) + '}'",
    "    return str(v)",
    "",
    "def cs_cast_val(v):",
    "    return '\"' + v + '\"' if isinstance(v, str) else cs_disp(v)",
    "",
    "def cs_cast_num(v, t):",
    "    if isinstance(v, bool):",
    "        return 1 if v else 0",
    "    if isinstance(v, (int, float)):",
    "        return v",
    "    if isinstance(v, str):",
    "        s = v[1:] if v.startswith('-') else v",
    "        parts = s.split('.')",
    "        if len(parts) <= 2 and all(p.isdigit() and p for p in parts):",
    "            return float(v) if '.' in v else int(v)",
    "    raise Exception(cs_cast_val(v) + ' cannot be read as ' + t)",
    "",
    "def cs_cast(v, t):",
    "    ranges = {'int': (-2147483648, 2147483647), 'lng': (-9007199254740991, 9007199254740991), 'sht': (-32768, 32767), 'byt': (0, 255), 'sbt': (-128, 127), 'ush': (0, 65535), 'uin': (0, 4294967295), 'ulg': (0, 9007199254740991)}",
    "    if t == 'any':",
    "        return v",
    "    if t == 'str':",
    "        return cs_disp(v)",
    "    if t == 'chr':",
    "        if not isinstance(v, str):",
    "            raise Exception(cs_cast_val(v) + ' cannot be read as chr')",
    "        return v",
    "    if t == 'bln':",
    "        if isinstance(v, bool):",
    "            return v",
    "        if v is None:",
    "            return False",
    "        if isinstance(v, str):",
    "            return len(v) > 0",
    "        if isinstance(v, (int, float)):",
    "            return v != 0",
    "        if isinstance(v, (list, dict)):",
    "            return len(v) > 0",
    "        return bool(v)",
    "    if t in ('num', 'dbl', 'flt', 'dec'):",
    "        if isinstance(v, (int, float)) and not isinstance(v, bool):",
    "            return v",
    "        return cs_cast_num(v, t)",
    "    if t in ranges:",
    "        n = cs_cast_num(v, t)",
    "        tr = int(n)",
    "        lo, hi = ranges[t]",
    "        if tr < lo or tr > hi:",
    "            raise Exception(cs_cast_val(v) + ' cannot be read as ' + t)",
    "        if tr != n:",
    "            print('Cast warning: ' + cs_cast_val(v) + ' as ' + t + ' \\u2192 ' + str(tr) + ' (fraction ' + cs_disp(round(n - tr, 10)) + ' dropped \\u2014 truncated toward zero)')",
    "        return tr",
    "    if t == 'lst':",
    "        if isinstance(v, list):",
    "            return v",
    "        raise Exception(cs_cast_val(v) + ' cannot be read as lst')",
    "    if t == 'row':",
    "        if isinstance(v, dict):",
    "            return v",
    "        raise Exception(cs_cast_val(v) + ' cannot be read as row')",
    "    raise Exception(cs_cast_val(v) + ' cannot be read as ' + t)",
    ""
  ],
  java: [
    "class Cs {",
    "  static int len(Object v) { if (v == null) return 0; if (v instanceof String s) return s.codePointCount(0, s.length()); if (v instanceof java.util.Collection<?> c) return c.size(); return 0; }",
    "  static java.util.List<java.util.Map<String, Object>> parseCsv(String text) { var rows = new java.util.ArrayList<java.util.Map<String, Object>>(); var lines = text.split(String.valueOf((char) 10)); if (lines.length == 0) return rows; var heads = lines[0].split(\",\"); for (int i = 1; i < lines.length; i++) { if (lines[i].isBlank()) continue; var cells = lines[i].split(\",\"); var row = new java.util.HashMap<String, Object>(); for (int k = 0; k < heads.length; k++) { var cell = k < cells.length ? cells[k].trim() : \"\"; Object v = cell; try { v = cell.contains(\".\") ? Double.parseDouble(cell) : Long.parseLong(cell); } catch (NumberFormatException ex) { } row.put(heads[k].trim(), v); } rows.add(row); } return rows; }",
    "  static boolean truthy(Object v) { if (v == null) return false; if (v instanceof Boolean b) return b; if (v instanceof String s) return !s.isEmpty(); if (v instanceof Number n) return n.doubleValue() != 0; if (v instanceof java.util.Collection<?> c) return !c.isEmpty(); return true; }",
    "  static double num(Object v) { if (v instanceof Number n) return n.doubleValue(); if (v instanceof String s) { try { return Double.parseDouble(s); } catch (NumberFormatException ex) { return Double.NaN; } } return Double.NaN; }",
    "  static Object idx(Object o, Object i) { if (o instanceof String s) { int idx = ((Number) i).intValue(); return new String(Character.toChars(s.codePointAt(s.offsetByCodePoints(0, idx)))); } if (o instanceof java.util.List<?> l) return l.get(((Number) i).intValue()); return ((java.util.Map<?, ?>) o).get(String.valueOf(i)); }",
    "  static int cmp(Object a, Object b) { if (a == b) return 0; if (a == null) return -1; if (b == null) return 1; return a.toString().compareTo(b.toString()); }",
    "  static Object fld(Object o, String k) { return ((java.util.Map<?, ?>) o).get(k); }",
    "  static boolean eq(Object a, Object b) { if (a == b) return true; if (a == null || b == null) return false; if (a instanceof Number na && b instanceof Number nb) { if (a instanceof Double || a instanceof Float || b instanceof Double || b instanceof Float) return na.doubleValue() == nb.doubleValue(); return na.longValue() == nb.longValue(); } return a.equals(b); }",
    "  static java.util.List<java.util.Map<String, Object>> where(java.util.List<java.util.Map<String, Object>> src, String field, String op, Object val) { var outp = new java.util.ArrayList<java.util.Map<String, Object>>(); for (var it : src) { Object fv = it.get(field); int cmp = ((Comparable) fv).compareTo((Comparable) val); boolean keep = switch (op) { case \"lt\" -> cmp < 0; case \"gt\" -> cmp > 0; case \"lte\" -> cmp <= 0; case \"gte\" -> cmp >= 0; case \"neq\" -> !fv.equals(val); default -> fv.equals(val); }; if (keep) outp.add(it); } return outp; }",
    "  static java.util.Map<String, Object> wth(java.util.Map<String, Object> src, Object... kv) { var m = new java.util.HashMap<String, Object>(src); for (int i = 0; i + 1 < kv.length; i += 2) m.put((String) kv[i], kv[i + 1]); return m; }",
    "  static Object pop(java.util.List l) { if (l == null) throw new RuntimeException(\"pop needs a list\"); if (l.isEmpty()) throw new RuntimeException(\"pop on an empty list\"); return l.remove(l.size() - 1); }",
    "  static Object pul(java.util.List l) { if (l == null) throw new RuntimeException(\"pul needs a list\"); if (l.isEmpty()) throw new RuntimeException(\"pul on an empty list\"); return l.remove(0); }",
    "  static void setIdx(Object o, Object i, Object v) { if (o instanceof String) throw new RuntimeException(\"Index assignment needs a list or a row \u2014 a str does not change in place\"); if (o instanceof java.util.List l) { if (!(i instanceof Number n) || n.doubleValue() != Math.floor(n.doubleValue())) throw new RuntimeException(\"The index in an index assignment must be an int \u2014 got \" + disp(i)); int idx = n.intValue(); if (idx < 0 || idx >= l.size()) throw new RuntimeException(\"Index \" + idx + \" is outside the list \u2014 the list has length \" + l.size()); l.set(idx, v); return; } if (o instanceof java.util.Map m) { String key = String.valueOf(i); if (!(i instanceof String) && !m.containsKey(key)) throw new RuntimeException(\"Row position \" + disp(i) + \" is out of range \u2014 a positional assignment replaces an existing position; to add a field use a string name\"); m.put(key, v); return; } throw new RuntimeException(\"Index assignment needs a list or a row\"); }",
    "  static Object compound(Object cur, String op, Object v) { if (cur instanceof String || v instanceof String) { if (op.equals(\"ad\")) return disp(cur) + disp(v); throw new RuntimeException(\"That compound assignment needs numbers\"); } if (!(cur instanceof Number) || !(v instanceof Number)) throw new RuntimeException(\"Compound assignment needs numbers\"); double a = ((Number) cur).doubleValue(), b = ((Number) v).doubleValue(); double r = op.equals(\"ad\") ? a + b : op.equals(\"sb\") ? a - b : op.equals(\"mu\") ? a * b : op.equals(\"dv\") ? (b == 0 ? Double.NaN : a / b) : a % b; if (op.equals(\"dv\") && b == 0) throw new RuntimeException(\"Division by zero\"); return r == Math.floor(r) && Math.abs(r) < 2147483648.0 ? (Object) Integer.valueOf((int) r) : (Object) Double.valueOf(r); }",
    "  static void compoundIdx(Object o, Object i, String op, Object v) { if (o instanceof String) throw new RuntimeException(\"Compound assignment needs a list or a row \\u2014 a str does not change in place\"); if (o instanceof java.util.List l) { if (!(i instanceof Number n) || n.doubleValue() != Math.floor(n.doubleValue())) throw new RuntimeException(\"The index in a compound assignment must be an int \\u2014 got \" + disp(i)); int idx = n.intValue(); if (idx < 0 || idx >= l.size()) throw new RuntimeException(\"Index \" + idx + \" is outside the list \\u2014 the list has length \" + l.size()); l.set(idx, compound(l.get(idx), op, v)); return; } if (o instanceof java.util.Map m) { String key = String.valueOf(i); if (!m.containsKey(key)) throw new RuntimeException(\"Compound assignment reads the current value first \\u2014 there is no field '\" + key + \"' yet; set it with a plain assignment first\"); m.put(key, compound(m.get(key), op, v)); return; } throw new RuntimeException(\"Compound assignment needs a list or a row\"); }",
    "  static String disp(Object v) { if (v == null) return \"nul\"; if (v instanceof String s) return s; if (v instanceof Boolean b) return b ? \"true\" : \"false\"; if (v instanceof Double || v instanceof Float) { double d = ((Number) v).doubleValue(); if (d == Math.floor(d) && Math.abs(d) < 1e16) return Long.toString((long) d); return v.toString(); } if (v instanceof java.util.List<?> li) { var parts = new java.util.ArrayList<String>(); for (var x : li) parts.add(disp(x)); return \"[\" + String.join(\", \", parts) + \"]\"; } if (v instanceof java.util.Map<?, ?> mp) { var parts = new java.util.ArrayList<String>(); for (var e : mp.entrySet()) parts.add(\"\\\"\" + e.getKey() + \"\\\": \" + disp(e.getValue())); return \"{\" + String.join(\", \", parts) + \"}\"; } return v.toString(); }",
    "  static String castVal(Object v) { return v instanceof String s ? \"\\\"\" + s + \"\\\"\" : disp(v); }",
    "  static double castNum(Object v, String t) { if (v instanceof Boolean b) return b ? 1 : 0; if (v instanceof Number n) return n.doubleValue(); if (v instanceof String s) { if (!s.matches(\"^-?\\\\d+(\\\\.\\\\d+)?$\")) throw new RuntimeException(castVal(v) + \" cannot be read as \" + t); return Double.parseDouble(s); } throw new RuntimeException(castVal(v) + \" cannot be read as \" + t); }",
    "  static Object cast(Object v, String t) { if (t.equals(\"any\")) return v; if (t.equals(\"str\")) return disp(v); if (t.equals(\"chr\")) { if (v instanceof String) return v; throw new RuntimeException(castVal(v) + \" cannot be read as chr\"); } if (t.equals(\"bln\")) { if (v instanceof Boolean) return v; if (v == null) return false; if (v instanceof String s) return !s.isEmpty(); if (v instanceof Number n) return n.doubleValue() != 0; if (v instanceof java.util.Collection<?> c) return !c.isEmpty(); if (v instanceof java.util.Map<?, ?> m) return !m.isEmpty(); return true; } if (t.equals(\"num\") || t.equals(\"dbl\") || t.equals(\"flt\") || t.equals(\"dec\")) { if (v instanceof Number) return v; if (v instanceof Boolean b) return b ? 1 : 0; if (v instanceof String s) { double np = castNum(v, t); if (!s.contains(\".\")) return (Object) (long) np; return (Object) np; } throw new RuntimeException(castVal(v) + \" cannot be read as \" + t); } java.util.Map<String, long[]> ranges = java.util.Map.of(\"int\", new long[] { -2147483648L, 2147483647L }, \"lng\", new long[] { -9007199254740991L, 9007199254740991L }, \"sht\", new long[] { -32768L, 32767L }, \"byt\", new long[] { 0L, 255L }, \"sbt\", new long[] { -128L, 127L }, \"ush\", new long[] { 0L, 65535L }, \"uin\", new long[] { 0L, 4294967295L }, \"ulg\", new long[] { 0L, 9007199254740991L }); if (ranges.containsKey(t)) { double n = castNum(v, t); double tr = n < 0 ? Math.ceil(n) : Math.floor(n); long[] rg = ranges.get(t); if (Double.isNaN(n) || Double.isInfinite(n) || tr < rg[0] || tr > rg[1]) throw new RuntimeException(castVal(v) + \" cannot be read as \" + t); if (tr != n) System.err.println(\"Cast warning: \" + castVal(v) + \" as \" + t + \" \\u2192 \" + (long) tr + \" (fraction \" + disp(Math.round((n - tr) * 1e10) / 1e10) + \" dropped \\u2014 truncated toward zero)\"); if (t.equals(\"lng\") || t.equals(\"ulg\")) return (Object) (long) tr; return (Object) (int) tr; } if (t.equals(\"lst\")) { if (v instanceof java.util.List) return v; throw new RuntimeException(castVal(v) + \" cannot be read as lst\"); } if (t.equals(\"row\")) { if (v instanceof java.util.Map) return v; throw new RuntimeException(castVal(v) + \" cannot be read as row\"); } throw new RuntimeException(castVal(v) + \" cannot be read as \" + t); }",
    "}"
  ],
  js: [
    "function parseCsv(text) { const rows = []; const lines = String(text).split(/\\r?\\n/); if (!lines.length) return rows; const heads = lines[0].split(',').map(h => h.trim()); for (let i = 1; i < lines.length; i++) { if (!lines[i]) continue; const cells = lines[i].split(','); const row = {}; heads.forEach((h, k) => { const cell = (cells[k] || '').trim(); row[h] = /^-?\\d+(\\.\\d+)?$/.test(cell) ? parseFloat(cell) : cell; }); rows.push(row); } return rows; }",
    "function fmtStr(fmt, ...args) { return String(fmt).replace(/\\{(\\d+)\\}/g, (_, n) => args[Number(n)] === undefined ? '{' + n + '}' : String(args[Number(n)])); }",
    "function csLen(v) { return typeof v === 'string' ? [...v].length : v.length; }",
    "function csIdx(o, i) { if (typeof o === 'string') return [...o][i]; return o[i]; }",
    "function csPop(a) { if (!Array.isArray(a)) throw new Error('pop needs a list'); if (!a.length) throw new Error('pop on an empty list'); return a.pop(); }",
    "function csPul(a) { if (!Array.isArray(a)) throw new Error('pul needs a list'); if (!a.length) throw new Error('pul on an empty list'); return a.shift(); }",
    "function csSetIdx(o, i, v) { if (typeof o === 'string') throw new Error('Index assignment needs a list or a row \u2014 a str does not change in place'); if (Array.isArray(o)) { if (!Number.isInteger(i)) throw new Error('The index in an index assignment must be an int \u2014 got ' + csDisp(i)); if (i < 0 || i >= o.length) throw new Error('Index ' + i + ' is outside the list \u2014 the list has length ' + o.length); o[i] = v; return; } if (o && typeof o === 'object') { if (typeof i !== 'string' && !(Number.isInteger(i) && String(i) in o)) throw new Error('Row position ' + csDisp(i) + ' is out of range \u2014 a positional assignment replaces an existing position; to add a field use a string name'); o[i] = v; return; } throw new Error('Index assignment needs a list or a row'); }",
    "function csCompound(cur, op, v) { if (typeof cur === 'string' || typeof v === 'string') { if (op === 'ad') return csDisp(cur) + csDisp(v); throw new Error('That compound assignment needs numbers'); } if (typeof cur !== 'number' || typeof v !== 'number') throw new Error('Compound assignment needs numbers'); if (op === 'ad') return cur + v; if (op === 'sb') return cur - v; if (op === 'mu') return cur * v; if (op === 'dv') { if (v === 0) throw new Error('Division by zero'); return cur / v; } return cur % v; }",
    "function csCompoundIdx(o, i, op, v) { if (typeof o === 'string') throw new Error('Compound assignment needs a list or a row \\u2014 a str does not change in place'); if (Array.isArray(o)) { if (!Number.isInteger(i)) throw new Error('The index in a compound assignment must be an int \\u2014 got ' + csDisp(i)); if (i < 0 || i >= o.length) throw new Error('Index ' + i + ' is outside the list \\u2014 the list has length ' + o.length); o[i] = csCompound(o[i], op, v); return; } if (o && typeof o === 'object') { var key = String(i); if (!(key in o)) throw new Error('Compound assignment reads the current value first \\u2014 there is no field ' + key + ' yet; set it with a plain assignment first'); o[key] = csCompound(o[key], op, v); return; } throw new Error('Compound assignment needs a list or a row'); }",
    "function csDisp(v) { if (v === null || v === undefined) return 'nul'; if (typeof v === 'string') return v; if (typeof v === 'number' || typeof v === 'boolean') return String(v); if (Array.isArray(v)) return '[' + v.map(csDisp).join(', ') + ']'; return JSON.stringify(v); }",
    "function csCastVal(v) { return typeof v === 'string' ? '\"' + v + '\"' : csDisp(v); }",
    "function csCastNum(v, t) { if (typeof v === 'number') return v; if (typeof v === 'boolean') return v ? 1 : 0; if (typeof v === 'string') { if (!/^-?\\d+(\\.\\d+)?$/.test(v)) throw new Error(csCastVal(v) + ' cannot be read as ' + t); return v.indexOf('.') >= 0 ? parseFloat(v) : parseInt(v, 10); } throw new Error(csCastVal(v) + ' cannot be read as ' + t); }",
    "function csCast(v, t) { var RANGES = { int: [-2147483648, 2147483647], lng: [-9007199254740991, 9007199254740991], sht: [-32768, 32767], byt: [0, 255], sbt: [-128, 127], ush: [0, 65535], uin: [0, 4294967295], ulg: [0, 9007199254740991] }; if (t === 'any') return v; if (t === 'str') return csDisp(v); if (t === 'chr') { if (typeof v !== 'string') throw new Error(csCastVal(v) + ' cannot be read as chr'); return v; } if (t === 'bln') { if (typeof v === 'boolean') return v; if (v === null || v === undefined) return false; if (typeof v === 'string') return v.length > 0; if (typeof v === 'number') return v !== 0; if (Array.isArray(v)) return v.length > 0; return Object.keys(v).length > 0; } if (t === 'num' || t === 'dbl' || t === 'flt' || t === 'dec') { if (typeof v === 'number') return v; return csCastNum(v, t); } if (RANGES[t]) { var n = csCastNum(v, t); if (!isFinite(n)) throw new Error(csCastVal(v) + ' cannot be read as ' + t); var tr = Math.trunc(n); var rg = RANGES[t]; if (tr < rg[0] || tr > rg[1]) throw new Error(csCastVal(v) + ' cannot be read as ' + t); if (tr !== n) console.warn('Cast warning: ' + csCastVal(v) + ' as ' + t + ' \\u2192 ' + tr + ' (fraction ' + (Math.round((n - tr) * 1e10) / 1e10) + ' dropped \\u2014 truncated toward zero)'); return tr; } if (t === 'lst') { if (Array.isArray(v)) return v; throw new Error(csCastVal(v) + ' cannot be read as lst'); } if (t === 'row') { if (v && typeof v === 'object' && !Array.isArray(v)) return v; throw new Error(csCastVal(v) + ' cannot be read as row'); } throw new Error(csCastVal(v) + ' cannot be read as ' + t); }",
    "function csEq(a, b) { if (a === b) return true; var an = a === null || a === undefined, bn = b === null || b === undefined; if (an || bn) return an && bn; if (Array.isArray(a) || Array.isArray(b)) { if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false; for (var i = 0; i < a.length; i++) if (!csEq(a[i], b[i])) return false; return true; } if (typeof a === 'object' && typeof b === 'object') { var ka = Object.keys(a), kb = Object.keys(b); if (ka.length !== kb.length) return false; for (var j = 0; j < ka.length; j++) { if (!Object.prototype.hasOwnProperty.call(b, ka[j]) || !csEq(a[ka[j]], b[ka[j]])) return false; } return true; } return false; }"
  ]
};
function literalDefault(p, ctx) {
  if (!p.def) return null;
  if (p.def.t === "str" || p.def.t === "num" || p.def.t === "bool") return emitE(p.def, ctx);
  return null;
}
/* Phase 3, piece 2 + Step 16 fix: track the CShort type of every
   variable in a file body. The elems half infers the element type
   of a list variable that starts life as an empty list literal,
   so Java can declare it with its real element type instead of
   `var x = new ArrayList<>()` (which javac infers as
   ArrayList<Object> and then refuses where a typed list is
   needed — e.g. returning it as an out port). The kinds half
   (ctx.varTypes) gives emitStmt / emitE the resolved type of each
   variable — an index into a typed list or string then has a
   known kind of its own.
   Step 16: the walk runs twice with a resolve pass between, so
   element types propagate through variables: in sys.str.parse,
   fields collects strings (elems = str), allRows collects fields
   (elems = lst str, so allRows is lst lst str), and names / vals
   / v / ch then resolve to lst str / lst str / str / str. The
   single-pass version left allRows at lst lst Object (its element
   was recorded as "lst ?" before fields' own element was known),
   and Java refused allRows.add(fields), row.put(Cs.idx(names, j))
   as a Map key, and ch < "0". Returns { kinds, elems }. */
function collectVarTypes(file, ctx) {
  var kinds = {}, elems = {}, elemSrc = {};
  /* A bare class type (out GameState gameState — Tom, Dec 12
     2026) resolves through the file's namespace chain, then
     user, exactly as the checker resolves it, so member reads
     find the cls file (field types, gets) in every target. */
  function normType(t) {
    if (!t || typeof t !== "string") return t;
    if (t.indexOf("lst ") === 0) return "lst " + normType(t.slice(4));
    if (t.indexOf("dct ") === 0) { var dp = t.split(" "); return "dct " + dp[1] + " " + normType(dp.slice(2).join(" ")); }
    if (t.indexOf(".") > 0 || t.indexOf(" ") >= 0 || !/^[A-Z]/.test(t)) return t;
    var reg = ctx.registry || {}, ns = file.ns || "", cands = [];
    while (ns) { cands.push(ns + "." + t); var dot = ns.lastIndexOf("."); ns = dot > 0 ? ns.slice(0, dot) : ""; }
    cands.push("user." + t); cands.push(t);
    for (var ci = 0; ci < cands.length; ci++)
      if (reg[cands[ci]] && reg[cands[ci]].kind === "cls") return cands[ci];
    return t;
  }
  file.inPorts.forEach(function (p) { kinds[p.name] = normType(p.type); });
  file.outPorts.forEach(function (p) { if (!kinds[p.name]) kinds[p.name] = normType(p.type); });
  if (file.className) kinds.ths = primClassOf(file) || file.clsId || "any";
  function kindOf(e) {
    if (!e || typeof e !== "object") return "any";
    if (e.t === "list") return "lst ?";
    if (e.t === "str") return "str";
    if (e.t === "num") return String(e.value).indexOf(".") >= 0 ? "dbl" : "int";
    if (e.t === "bool") return "bln";
    if (e.t === "rowlit") return "row";
    if (e.t === "new") return e.classId || "any";
    if (e.t === "cast") return e.target || "any";
    if (e.t === "ident") return kinds[e.name] || "any";
    if (e.t === "listpop") { var ek2 = elemOfListKind(kindOf(e.obj)); return ek2 || "any"; }
    if (e.t === "index") { var ok = kindOf(e.obj); if (ok === "str") return "str"; var oe = elemOfListKind(ok); return oe || "any"; }
    if (e.t === "wth") return kindOf(e.obj);
    if ((e.t === "member" || e.t === "index") && ctx.prevCatalog) { var ppK = prevChainParts(e); if (ppK) return prevRefType(ppK, ctx.prevCatalog, ctx.registry); }
    if (e.t === "member" && e.name === "parse") return "lst row";
    if (e.t === "member" && e.name === "len") return "int";
    if (e.t === "member") {
      var ok2 = kindOf(e.obj);
      if (ok2 && ok2.indexOf(" ") < 0) {
        var clsK = resolveClassEntry(ctx.registry || {}, ok2, file.ns || null);
        if (clsK) { var fldK = null; (clsK.fields || []).forEach(function (f) { if (f.name === e.name) fldK = f; }); if (fldK) return normType(fldK.type); }
      }
      return "any";
    }
    if (e.t === "call") {
      var en = findEntry(flattenCallee(e.callee), ctx);
      if (!en && e.callee.t === "member" && e.callee.obj.t === "ident") {
        var rk = kinds[e.callee.obj.name] || null;
        if (rk && rk.indexOf(".") > 0 && rk.indexOf(" ") < 0) en = ctx.registry[rk + "." + e.callee.name] || null;
        if (!en && (rk === "str" || rk === "lst" || rk === "row")) { try { en = primShorthandEmitEntry(ctx, rk, e.callee.name, e); } catch (err) { en = null; } }
      }
      if (en && en.outPorts.length === 1) return normType(en.outPorts[0].type);
      return "bundle";
    }
    if (e.t === "bin") {
      if (e.op === "nco") return e.l.t === "nul" ? kindOf(e.r) : kindOf(e.l);
      return (e.op === "and" || e.op === "or" || e.op === "eq" || e.op === "neq" || e.op === "lt" || e.op === "gt" || e.op === "lte" || e.op === "gte") ? "bln" : "any";
    }
    return "any";
  }
  function elemOfListKind(k) { return (k && k.indexOf("lst ") === 0) ? k.slice(4) : null; }
  function resolve() {
    var changed = true, guard = 0;
    while (changed && guard++ < 12) {
      changed = false;
      Object.keys(kinds).forEach(function (n) {
        if (kinds[n] === "lst ?" && elems[n] && elems[n] !== "any") { kinds[n] = "lst " + elems[n]; changed = true; }
      });
      Object.keys(elems).forEach(function (n) {
        if (elems[n] === "lst ?" && elemSrc[n] && kinds[elemSrc[n]] && kinds[elemSrc[n]] !== "lst ?") { elems[n] = kinds[elemSrc[n]]; changed = true; }
      });
    }
  }
  function walkStmts(stmts) {
    (stmts || []).forEach(function (s) {
      if (!s) return;
      if (s.t === "assign") { var nk = normType(s.declType) || kindOf(s.expr); if (nk === "lst ?" && kinds[s.name] && kinds[s.name] !== "lst ?") nk = kinds[s.name]; if (!s.declType && nk === "any" && kinds[s.name] && kinds[s.name] !== "any") nk = kinds[s.name]; kinds[s.name] = nk; }
      else if (s.t === "idxassign" && s.target && s.target.obj && s.target.obj.t === "ident") { var ak4 = kindOf(s.expr); if (ak4 && ak4 !== "any" && ak4 !== "bundle") elems[s.target.obj.name] = ak4; return; }
      else if (s.t === "listop" && s.name) { var ak3 = kindOf(s.expr); if (ak3 === "lst ?" && s.expr.t === "ident" && elems[s.expr.name]) ak3 = "lst " + elems[s.expr.name]; if (ak3 && ak3 !== "any" && ak3 !== "bundle") { elems[s.name] = ak3; if (s.expr.t === "ident") elemSrc[s.name] = s.expr.name; } return; }
      else if (s.t === "feh") { var ek = elemOfListKind(kindOf(s.list)); var fk = normType(s.varType) || ek; if (fk) kinds[s.varName] = fk; if (fk && fk.indexOf("lst ") === 0) elems[s.varName] = fk.slice(4); if (s.loopName) kinds[s.loopName] = "lst any"; walkStmts(s.block); return; }
      else if (s.t === "expr" && s.expr && s.expr.t === "call" && s.expr.callee && s.expr.callee.t === "member" && s.expr.callee.name === "add" && s.expr.callee.obj && s.expr.callee.obj.t === "ident" && s.expr.args.length) {
        var ak = kindOf(s.expr.args[0].value);
        if (ak && ak !== "any" && ak !== "bundle") elems[s.expr.callee.obj.name] = ak;
        return;
      }
      if (s.t === "if") { (s.arms || []).forEach(function (a) { walkStmts(a.block); }); walkStmts(s.elseBlock); }
      else if (s.t === "for" || s.t === "whl" || s.t === "try") { if (s.loopName) kinds[s.loopName] = "lst any"; walkStmts(s.block); walkStmts(s.catchBlock); walkStmts(s.finBlock); }
      else if (s.t === "swi") { (s.cases || []).forEach(function (c) { walkStmts(c.block); }); walkStmts(s.defBlock); }
    });
  }
  walkStmts(file.body);
  resolve();
  walkStmts(file.body);
  resolve();
  return { kinds: kinds, elems: elems };
}
function collectJavaListElems(file, ctx) { return collectVarTypes(file, ctx).elems; }
/* C# empty-list typing from context: `x = []` carries no element
   type, so the generic emitE fallback (new List<dynamic>()) does
   not convert to a typed out port such as List<string> (CS0029).
   Resolve the element type from context, in order: a same-named
   out port, a same-named in port, the element type a later ret
   returns this variable as, then the type inferred from a later
   .add(v) by collectJavaListElems (its kind tracking is
   language-agnostic). Returns a CShort element type or null. */
function collectRetListElems(file) {
  var elems = {};
  function walk(stmts) {
    (stmts || []).forEach(function (s) {
      if (!s) return;
      if (s.t === "ret") {
        /* Decision 11: a bare ret returns the out ports
           themselves, so a list out port's element type is its
           own declared element type. */
        if (!s.values || !s.values.length) {
          (file.outPorts || []).forEach(function (p) { if (p.type.indexOf("lst ") === 0) elems[p.name] = p.type.slice(4); });
          return;
        }
        (s.values || []).forEach(function (v, i) {
          var p = file.outPorts[i];
          if (v && v.t === "ident" && p && p.type.indexOf("lst ") === 0) elems[v.name] = p.type.slice(4);
        });
        return;
      }
      if (s.t === "if") { (s.arms || []).forEach(function (a) { walk(a.block); }); walk(s.elseBlock); }
      else if (s.t === "feh" || s.t === "for" || s.t === "whl" || s.t === "try") { walk(s.block); walk(s.catchBlock); walk(s.finBlock); }
      else if (s.t === "swi") { (s.cases || []).forEach(function (c) { walk(c.block); }); walk(s.defBlock); }
    });
  }
  walk(file.body);
  return elems;
}
function csListElemFor(name, ctx) {
  var ports = (ctx.file.outPorts || []).concat(ctx.file.inPorts || []);
  for (var i = 0; i < ports.length; i++) {
    if (ports[i].name === name && ports[i].type.indexOf("lst ") === 0) return ports[i].type.slice(4);
  }
  if (ctx.csRetListElem && ctx.csRetListElem[name]) return ctx.csRetListElem[name];
  if (ctx.csListElem && ctx.csListElem[name]) return ctx.csListElem[name];
  return null;
}
/* Step 16 fix (four-target gate): the interpreter's env is one
   flat scope per mapp, so a variable first assigned inside a
   block is one variable for the whole body. The emitters declared
   it with var / let at that first assignment — inside the first
   block — so a second assignment in a sibling block named a
   variable out of scope there in Java and C# (sys.str.trim's c,
   declared in the first while loop and reassigned in the second),
   and a use after the block failed the same way. collectHoisted
   finds those variables — a first assignment at block depth 1 or
   deeper (a for-init counts as inside its loop), not a port, not
   a feh loop variable (its header declares it), not an all
   multi-call (emitAll declares its own) — and transpileFile
   declares each once at the top of the function body, typed from
   its first assignment (hoistDeclText), so every assignment then
   emits as a plain assignment, exactly the interpreter's scoping. */
function collectHoisted(file, ctx) {
  var first = {}, order = [], fehVars = {}, loopNames = {};
  (function scan(stmts) {
    (stmts || []).forEach(function (s) {
      if (!s) return;
      if (s.t === "feh") fehVars[s.varName] = true;
      if (s.loopName) loopNames[s.loopName] = true;
      ["block", "catchBlock", "finBlock", "elseBlock", "defBlock"].forEach(function (k) { scan(s[k]); });
      (s.arms || []).forEach(function (a) { scan(a.block); });
      (s.cases || []).forEach(function (c) { scan(c.block); });
    });
  })(file.body);
  (function walk(stmts, depth) {
    (stmts || []).forEach(function (s) {
      if (!s) return;
      if (s.t === "assign" && !first[s.name]) { first[s.name] = { depth: depth, expr: s.expr, declType: s.declType || null, all: !!(s.expr && s.expr.t === "call" && s.expr.all) }; order.push(s.name); }
      if (s.t === "for" && s.init && s.init.t === "assign" && !first[s.init.name]) { first[s.init.name] = { depth: depth + 1, expr: s.init.expr, declType: s.init.declType || null, all: false }; order.push(s.init.name); }
      if (s.t === "if") { (s.arms || []).forEach(function (a) { walk(a.block, depth + 1); }); walk(s.elseBlock, depth + 1); }
      else if (s.t === "try") { walk(s.block, depth + 1); walk(s.catchBlock, depth + 1); walk(s.finBlock, depth + 1); }
      else if (s.t === "swi") { (s.cases || []).forEach(function (c) { walk(c.block, depth + 1); }); walk(s.defBlock, depth + 1); }
      else if (s.block) walk(s.block, depth + 1);
    });
  })(file.body, 0);
  return order.filter(function (n) { var f = first[n]; return f.depth >= 1 && !f.all && !ctx.declared[n] && !fehVars[n] && !loopNames[n]; })
    .map(function (n) { return { name: n, expr: first[n].expr, declType: first[n].declType }; });
}
function hoistDeclText(h, ctx) {
  var lang = ctx.lang, name = h.name;
  if (lang === "js") return "let " + name + ";";
  /* A typed local first assigned inside a block (sys.random's
     dbl scaled, inside the range if) hoists with its declared
     type — inferring from the first assignment alone read the
     multiply as any and hoisted an Object, which then refused
     arithmetic in Java. */
  var ct = h.declType || typeOfExpr(h.expr, ctx);
  if (ct === "bundle") {
    var en = findEntry(flattenCallee(h.expr.callee), ctx);
    if (lang === "java") {
      var rec = en ? en.name + "Result" : "Object";
      var wc = en ? wrapperClassOf(en) : null;
      return (wc && wc !== wrapperClassOf(ctx.file) ? wc + "." + rec : rec) + " " + name + " = null;";
    }
    return (en ? "(" + en.outPorts.map(function (p) { return tType(p.type, lang); }).join(", ") + ")" : "dynamic") + " " + safeName(name, lang) + " = default;";
  }
  var rt = tType(ct, lang), def = "null";
  if (lang === "java") {
    if (rt === "int" || rt === "long" || rt === "double" || rt === "float") def = "0";
    else if (rt === "boolean") def = "false";
    else if (rt === "char") def = "(char) 0";
  } else {
    if (rt === "int" || rt === "long" || rt === "double" || rt === "float" || rt === "decimal") def = "0";
    else if (rt === "bool") def = "false";
    else if (rt === "char") def = "'\\0'";
  }
  return rt + " " + safeName(name, lang) + " = " + def + ";";
}
/* Decision 20, the emitted half of a field default: the target
   spelling of primitiveDefault (02-language-core.js), or null
   when the type has none. typedField is set when the value lands
   in a typed C# / Java field of the generated constructor class
   (a chr field takes (char) 0 there, where the map representation
   holds the interpreter's ""), and numeric defaults carry their
   target suffixes (0.0 / 0.0f / 0m / 0L) so a double field never
   receives an int. */
function primitiveDefaultEmit(type, lang, typedField) {
  var base = String(type || "any").split(" ")[0];
  if (["int", "sht", "byt", "sbt", "ush", "uin"].indexOf(base) >= 0) return "0";
  if (base === "lng" || base === "ulg") return (lang === "cs" || lang === "java") ? "0L" : "0";
  if (base === "num" || base === "dbl") return lang === "js" ? "0" : "0.0";
  if (base === "flt") return (lang === "cs" || lang === "java") ? "0.0f" : lang === "py" ? "0.0" : "0";
  if (base === "dec") return lang === "cs" ? "0m" : lang === "js" ? "0" : "0.0";
  if (base === "str") return "\"\"";
  if (base === "chr") return typedField && (lang === "cs" || lang === "java") ? "(char) 0" : "\"\"";
  if (base === "bln" || base === "bool") return lang === "py" ? "False" : "false";
  if (base === "lst") {
    var elem = String(type).slice(4) || "any";
    if (lang === "cs") return "new List<" + tType(elem, lang) + ">()";
    if (lang === "java") return "new java.util.ArrayList<" + tBoxed(tType(elem, lang)) + ">()";
    return "[]";
  }
  if (base === "row" || base === "dct") {
    if (lang === "cs") return "new Dictionary<string, dynamic>()";
    if (lang === "java") return "new java.util.HashMap<String, Object>()";
    return lang === "py" ? "{}" : "({})";
  }
  if (base === "any" || base === "obj" || base === "var" || base === "dyn") return lang === "py" ? "None" : "null";
  return null;
}
/* The emitted value an omitted field takes — fieldDefaultValue's
   twin: explicit default, opt nul, primitive default, or a fresh
   parameterless instance of the field's class (the inline new
   emission, recursively). The uncoverable case throws the same
   check error the interpreter and checker throw. */
function fieldDefaultEmit(cls, f, ctx, typedField) {
  if (f.def) return emitE(f.def, ctx);
  if (f.opt) return ctx.lang === "py" ? "None" : "null";
  var prim = primitiveDefaultEmit(f.type, ctx.lang, typedField);
  if (prim !== null) return prim;
  var target = ctx.registry ? resolveClassEntry(ctx.registry, f.type, cls ? cls.ns : null) : null;
  if (target && hasUsableParameterless(target, ctx.registry, [cls.id]))
    return emitE({ t: "new", classId: target.id, args: [], line: null }, ctx);
  throw CSError(uncoverableFieldText(cls, f, null), null, { stage: "check", fileId: cls.id });
}
/* The constructors a cls file emits: every effective constructor,
   except an inferred parameterless one whose fields cannot all
   default — that constructor is not usable (calling it is the
   check error above), so no factory or real constructor is
   emitted for it and a comment says why. Declared signatures are
   validated instead: an uncoverable declared signature is a
   class error, not a silently dropped constructor. */
function emissionCtors(file, registry) {
  validateDeclaredCtors(file, registry);
  var droppedParameterless = false;
  var ctors = effectiveCtors(file).filter(function (ctor) {
    if (ctor.inferred === "parameterless" && file.fields.some(function (f) { return !fieldCoverable(file, f, registry, []); })) {
      droppedParameterless = true;
      return false;
    }
    return true;
  });
  return { ctors: ctors, droppedParameterless: droppedParameterless };
}
/* Runtime type checks for the Python __init__ / JavaScript
   constructor dispatch below, mirroring ctorArgScore's fits:
   a bool is not an int in Python, nul fits only an opt / defaulted
   / any parameter. */
function pyCtorTypeCheck(param, v) {
  var base = String(param.type || "any").split(" ")[0];
  var core;
  if (["int", "lng", "sht", "byt", "sbt", "ush", "uin", "ulg"].indexOf(base) >= 0) core = "(isinstance(" + v + ", int) and not isinstance(" + v + ", bool))";
  else if (["num", "dbl", "flt", "dec"].indexOf(base) >= 0) core = "(isinstance(" + v + ", (int, float, Decimal)) and not isinstance(" + v + ", bool))";
  else if (base === "str" || base === "chr") core = "isinstance(" + v + ", str)";
  else if (base === "bln" || base === "bool") core = "isinstance(" + v + ", bool)";
  else if (base === "lst") core = "isinstance(" + v + ", list)";
  else if (base === "row" || base === "dct") core = "isinstance(" + v + ", dict)";
  else if (base.indexOf(".") > 0) core = "((isinstance(" + v + ", dict) and " + v + ".get(\"__cls\") == " + JSON.stringify(param.type) + ") or getattr(" + v + ", \"__cls\", None) == " + JSON.stringify(param.type) + ")";
  else core = "True";
  if (param.field && (param.field.opt || param.field.def)) return "(" + v + " is None or " + core + ")";
  return core;
}
function jsCtorTypeCheck(param, v) {
  var base = String(param.type || "any").split(" ")[0];
  var core;
  if (["int", "lng", "sht", "byt", "sbt", "ush", "uin", "ulg"].indexOf(base) >= 0) core = "Number.isInteger(" + v + ")";
  else if (["num", "dbl", "flt", "dec"].indexOf(base) >= 0) core = "typeof " + v + " === \"number\"";
  else if (base === "str" || base === "chr") core = "typeof " + v + " === \"string\"";
  else if (base === "bln" || base === "bool") core = "typeof " + v + " === \"boolean\"";
  else if (base === "lst") core = "Array.isArray(" + v + ")";
  else if (base === "row" || base === "dct") core = "(" + v + " !== null && typeof " + v + " === \"object\" && !Array.isArray(" + v + "))";
  else if (base.indexOf(".") > 0) core = "(" + v + " !== null && typeof " + v + " === \"object\" && " + v + ".__cls === " + JSON.stringify(param.type) + ")";
  else core = "true";
  if (param.field && (param.field.opt || param.field.def)) return "(" + v + " === null || " + v + " === undefined || " + core + ")";
  return core;
}

/* Transpile a cls file (Decision 20): one factory per constructor
   the class offers, building the fields-only instance (type tag +
   version + fields) in the target's row-like representation, plus
   the constructor type itself — a nested class with real
   constructors in C# / Java, a class whose __init__ dispatches
   over the signatures in Python, a class whose constructor
   dispatches in JavaScript — and one function per get field.
   The instance representation everywhere else stays the map /
   dictionary / object it already was; the constructor type
   bridges to it with ToMap / toMap / to_dict. Method mapps
   transpile as ordinary functions taking ths first. */
function transpileClass(file, lang, registry) {
  var em = new Em(lang);
  var ctx = { lang: lang, registry: registry, file: file, env: { ths: { kind: "cls", clsId: file.id } }, declared: { ths: true } };
  /* Decision 8: factory / get names carry the class name exactly
     as typed, like every other generated name. */
  var factory = { cs: file.name + "Make", java: file.name + "_make", py: flatNs(file.ns) + "_" + file.name + "_make", js: flatNs(file.ns) + "_" + file.name + "_make" }[lang];
  var getName = function (g) {
    return { cs: file.name + "Get" + g.name, java: file.name + "_get_" + g.name, py: flatNs(file.ns) + "_" + file.name + "_get_" + g.name, js: flatNs(file.ns) + "_" + file.name + "_get_" + g.name }[lang];
  };
  var wrapperClose = null;
  var open = function () {
    if (lang === "cs") {
      em.add("// Transpiled from CShort: " + file.id + " (cls)", 1, 0);
      em.add("using System;", 1, 0);
      em.add("using System.Collections.Generic;", null, 0);
      em.add("using System.Dynamic;", null, 0);
      em.add("", null, 0);
      HELP.cs.forEach(function (l) { em.add(l, null, 0); });
      em.add("", null, 0);
      var wcs = openWrapper(em, file, lang, 1);
      wrapperClose = wcs.close;
      return wcs.ind;
    }
    if (lang === "java") {
      em.add("// Transpiled from CShort: " + file.id + " (cls)", 1, 0);
      var pkg = javaPackageLine(file);
      if (pkg) em.add(pkg, 1, 0);
      em.add("import java.util.*;", null, 0);
      em.add("", null, 0);
      HELP.java.forEach(function (l) { em.add(l, null, 0); });
      em.add("", null, 0);
      var wj = openWrapper(em, file, lang, 1);
      wrapperClose = wj.close;
      return wj.ind;
    }
    if (lang === "py") {
      em.add("# Transpiled from CShort: " + file.id + " (cls)", 1, 0);
      em.add("import csv, io", null, 0);
      em.add("from typing import NamedTuple, Any", null, 0);
      em.add("from decimal import Decimal", null, 0);
      em.add("", null, 0);
      HELP.py.forEach(function (l) { em.add(l, null, 0); });
      return 0;
    }
    em.add("// Transpiled from CShort: " + file.id + " (cls)", 1, 0);
    HELP.js.forEach(function (l) { em.add(l, null, 0); });
    em.add("", null, 0);
    return 0;
  };
  var ind = open();
  /* Decision 5: emit the class's access modifier where the target
     supports it. The transpiled class is a fields-only record plus
     a factory, so the modifier's enforcement lives in the checker
     (emitClassGate / checkClassGate); here it is preserved as the
     target's own access word — C#: public / private / protected /
     internal, Java: public / private / protected (itl noted as
     package-private, Java's internal), Python: the leading-
     underscore convention named in a comment, JavaScript: the word
     kept in a comment, as the closest approximation this
     representation has. Construction and field reads are NOT
     gated by the modifier, so the factory keeps its public
     spelling in every target. */
  var clsAcc = file.access || "pub";
  var accWord = { pub: "public", pri: "private", pro: "protected", itl: "internal" }[clsAcc];
  if (lang === "py") {
    em.add("# CShort access: " + clsAcc + " (" + (clsAcc === "pub" ? "public" : accWord + " — Python convention: a leading underscore marks it non-public") + ") — gates adding methods to the class, not construction or field reads", 1, 0);
  } else if (lang === "js") {
    em.add("// CShort access: " + clsAcc + " (" + accWord + ", approximated — this representation has no native access modifier; the CShort checker enforces it) — gates adding methods to the class, not construction or field reads", 1, 0);
  } else {
    em.add("// CShort access: " + clsAcc + " (" + accWord + (clsAcc === "itl" && lang === "java" ? " — Java spells internal as package-private" : "") + ") — gates adding methods to the class, not construction or field reads", 1, ind);
  }
  /* Decision 20: the factories are the constructors the class
     offers — no factory for a construction the class does not
     offer, so declared signatures restrict generated code the
     same way they restrict CShort. The constructor taking every
     field (the inferred full one, or a declared full signature)
     keeps the factory name this file always emitted; the others
     take a numeric suffix, and a comment maps each factory to
     its signature. Fields a constructor omits fill from their
     defaults, exactly as the inline new emission fills them. */
  var emitInfo = emissionCtors(file, registry);
  var ctors = emitInfo.ctors;
  var mainIdx = 0;
  ctors.forEach(function (ctor, i) { if (ctor.params.length === file.fields.length) mainIdx = i; });
  var factoryName = function (i) {
    if (i === mainIdx) return factory;
    return factory + (lang === "cs" ? String(i + 1) : "_" + (i + 1));
  };
  var commentMark = lang === "py" ? "#" : "//";
  em.add(commentMark + " Constructors (Decision 20): " + ctors.map(function (c) { return ctorSig(file, c); }).join(" · ") +
    (file.ctors && file.ctors.length ? " — declared signatures, replacing both inferred constructors" : " — the inferred pair (parameterless + full)"), 2, ind);
  if (emitInfo.droppedParameterless)
    em.add(commentMark + " No parameterless constructor is emitted: a field class has no parameterless constructor and no explicit default, so new " + file.id + "() is a check-time error in CShort.", 2, ind);
  ctors.forEach(function (ctor, ci2) {
    var fname = factoryName(ci2);
    var taken = {};
    ctor.params.forEach(function (p) { taken[p.name] = true; });
    var fieldText = function (f) {
      return taken[f.name] ? safeName(f.name, lang) : fieldDefaultEmit(file, f, ctx, false);
    };
    em.add(commentMark + " " + ctorSig(file, ctor) + " — factory " + fname, ctor.line || 2, ind);
    if (lang === "cs") {
      /* Optional factory parameters only where C# allows them:
         a trailing run whose defaults are constants (a literal
         field default or a primitive default). A non-constant
         default stays a required factory parameter, as before. */
      var constDefault = function (p) {
        if (p.required) return null;
        var lit = literalDefault(p.field, ctx);
        if (lit !== null) return lit;
        var prim = primitiveDefaultEmit(p.type, lang, false);
        return prim !== null && prim.indexOf("new ") !== 0 && prim !== "({})" ? prim : null;
      };
      var trailing = ctor.params.length;
      while (trailing > 0 && constDefault(ctor.params[trailing - 1]) !== null) trailing--;
      var cparams = ctor.params.map(function (p, i) {
        var d = i >= trailing ? constDefault(p) : null;
        return tType(p.type, lang) + " " + safeName(p.name, lang) + (d !== null ? " = " + d : "");
      }).join(", ");
      em.add("public static Dictionary<string, dynamic> " + fname + "(" + cparams + ") {", ctor.line || 2, ind);
      em.add("return new Dictionary<string, dynamic> { [\"__cls\"] = " + JSON.stringify(file.id) + ", [\"__v\"] = 1" + (file.fields.length ? ", " + file.fields.map(function (f) { return "[\"" + f.name + "\"] = " + fieldText(f); }).join(", ") : "") + " };", ctor.line || 2, ind + 1);
      em.add("}", ctor.line || 2, ind);
    } else if (lang === "java") {
      var jparams = ctor.params.map(function (p) { return tType(p.type, lang) + " " + safeName(p.name, lang); }).join(", ");
      em.add("public static java.util.Map<String, Object> " + fname + "(" + jparams + ") {", ctor.line || 2, ind);
      em.add("var m = new java.util.HashMap<String, Object>();", ctor.line || 2, ind + 1);
      em.add("m.put(\"__cls\", " + JSON.stringify(file.id) + "); m.put(\"__v\", 1);", ctor.line || 2, ind + 1);
      file.fields.forEach(function (f) { em.add("m.put(\"" + f.name + "\", " + fieldText(f) + ");", ctor.line || 2, ind + 1); });
      em.add("return m;", ctor.line || 2, ind + 1);
      em.add("}", ctor.line || 2, ind);
    } else if (lang === "py") {
      /* A required parameter after an optional one cannot keep a
         plain signature in Python; then every parameter takes
         the None sentinel and the required ones are checked in
         the body. Mutable defaults are built in the body, never
         shared through a default argument. */
      var seenOptional = false, sentinelAll = false;
      ctor.params.forEach(function (p) { if (!p.required) seenOptional = true; else if (seenOptional) sentinelAll = true; });
      var pparams = ctor.params.map(function (p) {
        return p.name + (!p.required || sentinelAll ? " = None" : "");
      }).join(", ");
      em.add("def " + fname + "(" + pparams + "):", ctor.line || 2, 0);
      if (sentinelAll) ctor.params.forEach(function (p) {
        if (p.required) em.add("if " + p.name + " is None: raise TypeError(" + JSON.stringify(fname + " needs a value for '" + p.name + "' (" + ctorSig(file, ctor) + ")") + ")", ctor.line || 2, 1);
      });
      var pyFieldText = function (f) {
        if (!taken[f.name]) return fieldDefaultEmit(file, f, ctx, false);
        var p = null;
        ctor.params.forEach(function (x) { if (x.name === f.name) p = x; });
        if (p && !p.required) return "(" + f.name + " if " + f.name + " is not None else " + fieldDefaultEmit(file, f, ctx, false) + ")";
        return f.name;
      };
      em.add("return {\"__cls\": " + JSON.stringify(file.id) + ", \"__v\": 1" + (file.fields.length ? ", " + file.fields.map(function (f) { return JSON.stringify(f.name) + ": " + pyFieldText(f); }).join(", ") : "") + "}", ctor.line || 2, 1);
    } else {
      var jsparams = ctor.params.map(function (p) { return p.name; }).join(", ");
      em.add("function " + fname + "(" + jsparams + ") {", ctor.line || 2, 0);
      var jsFieldText = function (f) {
        if (!taken[f.name]) return fieldDefaultEmit(file, f, ctx, false);
        var p = null;
        ctor.params.forEach(function (x) { if (x.name === f.name) p = x; });
        if (p && !p.required) return f.name + " === undefined ? " + fieldDefaultEmit(file, f, ctx, false) + " : " + f.name;
        return f.name;
      };
      em.add("return { __cls: " + JSON.stringify(file.id) + ", __v: 1" + (file.fields.length ? ", " + file.fields.map(function (f) { return f.name + ": " + jsFieldText(f); }).join(", ") : "") + " };", ctor.line || 2, 1);
      em.add("}", ctor.line || 2, 0);
    }
  });
  /* The constructor type itself. C# / Java get a nested class
     with real constructors (one per offered signature whose
     erased parameter types are unique — two signatures differing
     only by field name, new Thing(int a) and new Thing(int b),
     cannot both be real constructors in those targets, so those
     constructions go through their factories above, which the
     comment names). Python's __init__ and JavaScript's
     constructor dispatch over the signatures by argument count,
     names (Python kwargs), and value types, raising on no match
     or ambiguity — the same refusal selectCtor makes. */
  if (lang === "cs" || lang === "java") {
    var erased = function (ctor) {
      return ctor.params.map(function (p) {
        var t = tType(p.type, lang);
        return lang === "java" ? t.replace(/<.*>$/, "") : t;
      }).join(", ");
    };
    var erasedCounts = {};
    ctors.forEach(function (ctor) { var k = erased(ctor); erasedCounts[k] = (erasedCounts[k] || 0) + 1; });
    em.add((lang === "cs" ? "public class " : "public static class ") + file.name + " {", 2, ind);
    file.fields.forEach(function (f) {
      em.add("public " + tType(f.type, lang) + " " + safeName(f.name, lang) + ";", 2, ind + 1);
    });
    var realCtors = 0;
    ctors.forEach(function (ctor, ci3) {
      if (erasedCounts[erased(ctor)] > 1) {
        em.add("// " + ctorSig(file, ctor) + " has no real constructor here: another signature erases to the same parameter types, and " + (lang === "cs" ? "C#" : "Java") + " cannot tell them apart by field name. Use the " + factoryName(ci3) + " factory for this construction.", ctor.line || 2, ind + 1);
        return;
      }
      realCtors++;
      var params = ctor.params.map(function (p) { return tType(p.type, lang) + " " + safeName(p.name, lang); }).join(", ");
      em.add("public " + file.name + "(" + params + ") {", ctor.line || 2, ind + 1);
      var taken2 = {};
      ctor.params.forEach(function (p) { taken2[p.name] = true; });
      file.fields.forEach(function (f) {
        em.add("this." + safeName(f.name, lang) + " = " + (taken2[f.name] ? safeName(f.name, lang) : fieldDefaultEmit(file, f, ctx, true)) + ";", ctor.line || 2, ind + 2);
      });
      em.add("}", ctor.line || 2, ind + 1);
    });
    if (!realCtors)
      em.add("private " + file.name + "() { } // no real constructor above (every signature erases to a duplicate) — this suppresses the implicit parameterless constructor the class does not offer; use the factories.", 2, ind + 1);
    if (lang === "cs") {
      em.add("public Dictionary<string, dynamic> ToMap() {", 2, ind + 1);
      em.add("return new Dictionary<string, dynamic> { [\"__cls\"] = " + JSON.stringify(file.id) + ", [\"__v\"] = 1" + (file.fields.length ? ", " + file.fields.map(function (f) { return "[\"" + f.name + "\"] = this." + safeName(f.name, lang); }).join(", ") : "") + " };", 2, ind + 2);
      em.add("}", 2, ind + 1);
    } else {
      em.add("public java.util.Map<String, Object> toMap() {", 2, ind + 1);
      em.add("var m = new java.util.HashMap<String, Object>();", 2, ind + 2);
      em.add("m.put(\"__cls\", " + JSON.stringify(file.id) + "); m.put(\"__v\", 1);", 2, ind + 2);
      file.fields.forEach(function (f) { em.add("m.put(\"" + f.name + "\", this." + safeName(f.name, lang) + ");", 2, ind + 2); });
      em.add("return m;", 2, ind + 2);
      em.add("}", 2, ind + 1);
    }
    em.add("}", 2, ind);
  } else if (lang === "py") {
    var pyClass = flatNs(file.ns) + "_" + file.name;
    em.add("class " + pyClass + ":", 2, 0);
    em.add("def __init__(self, *args, **kwargs):", 2, 1);
    em.add("_matches = []", 2, 2);
    ctors.forEach(function (ctor, ci4) {
      var names = ctor.params.map(function (p) { return JSON.stringify(p.name); });
      var parts = ["len(args) <= " + ctor.params.length,
                   "set(kwargs) <= {" + names.join(", ") + (names.length ? "" : "") + "}"];
      if (!names.length) parts[1] = "not kwargs";
      if (names.length) parts.push("not (set(kwargs) & set((" + names.join(", ") + (names.length === 1 ? "," : "") + ")[:len(args)]))");
      ctor.params.forEach(function (p, i) {
        if (p.required) parts.push("(len(args) > " + i + " or " + JSON.stringify(p.name) + " in kwargs)");
        parts.push("(len(args) <= " + i + " or " + pyCtorTypeCheck(p, "args[" + i + "]") + ")");
        parts.push("(" + JSON.stringify(p.name) + " not in kwargs or " + pyCtorTypeCheck(p, "kwargs[" + JSON.stringify(p.name) + "]") + ")");
      });
      em.add("if " + parts.join(" and ") + ": _matches.append(" + ci4 + ")", ctor.line || 2, 2);
    });
    var sigsPy = ctors.map(function (c) { return ctorSig(file, c); }).join(" · ");
    em.add("if len(_matches) != 1: raise TypeError((" + JSON.stringify("ambiguous construction of " + file.id + " — more than one constructor fits; name the arguments to pick one. Constructors: " + sigsPy) +
           " if len(_matches) > 1 else " + JSON.stringify("no constructor of " + file.id + " fits these arguments. Constructors: " + sigsPy) + "))", 2, 2);
    ctors.forEach(function (ctor, ci5) {
      em.add((ci5 === 0 ? "if" : "elif") + " _matches[0] == " + ci5 + ":", ctor.line || 2, 2);
      var taken3 = {};
      ctor.params.forEach(function (p, i) { taken3[p.name] = i; });
      file.fields.forEach(function (f) {
        if (Object.prototype.hasOwnProperty.call(taken3, f.name)) {
          var i2 = taken3[f.name];
          var p2 = ctor.params[i2];
          var val = p2.required
            ? "(args[" + i2 + "] if len(args) > " + i2 + " else kwargs[" + JSON.stringify(f.name) + "])"
            : "(args[" + i2 + "] if len(args) > " + i2 + " else kwargs.get(" + JSON.stringify(f.name) + ", " + fieldDefaultEmit(file, f, ctx, false) + "))";
          em.add("self." + f.name + " = " + val, ctor.line || 2, 3);
        } else {
          em.add("self." + f.name + " = " + fieldDefaultEmit(file, f, ctx, false), ctor.line || 2, 3);
        }
      });
      em.add("self.__dict__[\"__cls\"] = " + JSON.stringify(file.id) + "; self.__dict__[\"__v\"] = 1", ctor.line || 2, 3);
    });
    em.add("def to_dict(self):", 2, 1);
    em.add("return {\"__cls\": " + JSON.stringify(file.id) + ", \"__v\": 1" + (file.fields.length ? ", " + file.fields.map(function (f) { return JSON.stringify(f.name) + ": self." + f.name; }).join(", ") : "") + "}", 2, 2);
  } else {
    var jsClass = flatNs(file.ns) + "_" + file.name;
    em.add("class " + jsClass + " {", 2, 0);
    em.add("constructor(...args) {", 2, 1);
    em.add("const _matches = [];", 2, 2);
    ctors.forEach(function (ctor, ci6) {
      var parts = ["args.length <= " + ctor.params.length];
      ctor.params.forEach(function (p, i) {
        if (p.required) parts.push("args.length > " + i);
        parts.push("(args.length <= " + i + " || args[" + i + "] === undefined || " + jsCtorTypeCheck(p, "args[" + i + "]") + ")");
      });
      em.add("if (" + parts.join(" && ") + ") _matches.push(" + ci6 + ");", ctor.line || 2, 2);
    });
    var sigsJs = ctors.map(function (c) { return ctorSig(file, c); }).join(" · ");
    em.add("if (_matches.length !== 1) throw new Error(_matches.length > 1 ? " +
           JSON.stringify("ambiguous construction of " + file.id + " — more than one constructor fits; use a factory (" + ctors.map(function (c, i) { return factoryName(i); }).join(", ") + ") to pick one. Constructors: " + sigsJs) +
           " : " + JSON.stringify("no constructor of " + file.id + " fits these arguments. Constructors: " + sigsJs) + ");", 2, 2);
    ctors.forEach(function (ctor, ci7) {
      em.add((ci7 === 0 ? "if" : "else if") + " (_matches[0] === " + ci7 + ") {", ctor.line || 2, 2);
      var taken4 = {};
      ctor.params.forEach(function (p, i) { taken4[p.name] = i; });
      file.fields.forEach(function (f) {
        if (Object.prototype.hasOwnProperty.call(taken4, f.name)) {
          var i3 = taken4[f.name];
          var p3 = ctor.params[i3];
          em.add("this." + f.name + " = " + (p3.required ? "args[" + i3 + "];" : "args[" + i3 + "] === undefined ? " + fieldDefaultEmit(file, f, ctx, false) + " : args[" + i3 + "];"), ctor.line || 2, 3);
        } else {
          em.add("this." + f.name + " = " + fieldDefaultEmit(file, f, ctx, false) + ";", ctor.line || 2, 3);
        }
      });
      em.add("}", ctor.line || 2, 2);
    });
    em.add("this.__cls = " + JSON.stringify(file.id) + "; this.__v = 1;", 2, 2);
    em.add("}", 2, 1);
    em.add("toMap() { return { __cls: " + JSON.stringify(file.id) + ", __v: 1" + (file.fields.length ? ", " + file.fields.map(function (f) { return f.name + ": this." + f.name; }).join(", ") : "") + " }; }", 2, 1);
    em.add("}", 2, 0);
  }
  file.gets.forEach(function (g) {
    var expr = emitE(substFields(g.expr, { t: "ident", name: "ths", line: g.line }, file), ctx);
    if (lang === "cs") {
      em.add("public static dynamic " + getName(g) + "(dynamic ths) {", g.line, ind);
      em.add("return " + expr + ";", g.line, ind + 1);
      em.add("}", g.line, ind);
    } else if (lang === "java") {
      em.add("public static Object " + getName(g) + "(java.util.Map<String, Object> ths) {", g.line, ind);
      em.add("return " + expr + ";", g.line, ind + 1);
      em.add("}", g.line, ind);
    } else if (lang === "py") {
      em.add("def " + getName(g) + "(ths):", g.line, 0);
      em.add("return " + expr, g.line, 1);
    } else {
      em.add("function " + getName(g) + "(ths) {", g.line, 0);
      em.add("return " + expr + ";", g.line, 1);
      em.add("}", g.line, 0);
    }
  });
  if (wrapperClose) wrapperClose();
  var res = em.result();
  res.lang = lang;
  res.fileId = file.id;
  return res;
}
/* Decision 23: the prev. host helper, emitted only into a file
   that reads prev. (or calls a pipp that does, so the instance
   path can be keyed). Target-native name in every target, never
   a CShort namespace identifier. It owns artifact-history
   persistence for generated code: read the previous snapshot at
   run start (frozen for the run), write this run's at the end,
   keyed by instance path (call path + step segment). Plain
   mapps and pipps emit exactly as before — no host, no wrap. */
/* Copy-in helper (Dec 13, 2026): deep-copies lists, rows, and
   class instances (the map/dict/object representation) so a
   generated function mutates only its own copy of every mutable
   in port / receiver, exactly as the interpreter's invoke does.
   One seen-map per invocation preserves sharing inside the call
   and copies cycles to cycles. Scalars pass through. Emitted
   only when the file copies something (ctx.copyHost), like
   PREV_HELP / ASK_HELP; no CShort namespace name appears. */
var COPY_HELP = {
  cs: [
    "static class CsCopy {",
    "  public static T CopyIn<T>(T v, System.Collections.Generic.Dictionary<object, object> seen) { return (T)Value(v, seen); }",
    "  public static T CopyIn<T>(T v) { return (T)Value(v, new System.Collections.Generic.Dictionary<object, object>(System.Collections.Generic.ReferenceEqualityComparer.Instance)); }",
    "  static object Value(object v, System.Collections.Generic.Dictionary<object, object> seen) {",
    "    if (v == null || v is string || v.GetType().IsValueType) return v;",
    "    object prior; if (seen.TryGetValue(v, out prior)) return prior;",
    "    if (v is System.Collections.IDictionary d) {",
    "      System.Collections.IDictionary copy;",
    "      if (v is System.Dynamic.ExpandoObject) copy = new System.Dynamic.ExpandoObject();",
    "      else { try { copy = (System.Collections.IDictionary)System.Activator.CreateInstance(v.GetType()); } catch { copy = new System.Collections.Generic.Dictionary<string, dynamic>(); } }",
    "      seen[v] = copy;",
    "      foreach (System.Collections.DictionaryEntry e in d) copy[e.Key] = Value(e.Value, seen);",
    "      return copy;",
    "    }",
    "    if (v is System.Collections.IList l) {",
    "      System.Collections.IList copy;",
    "      try { copy = (System.Collections.IList)System.Activator.CreateInstance(v.GetType()); } catch { copy = new System.Collections.Generic.List<dynamic>(); }",
    "      seen[v] = copy;",
    "      foreach (var item in l) copy.Add(Value(item, seen));",
    "      return copy;",
    "    }",
    "    return v;",
    "  }",
    "}"
  ],
  py: [
    "def cs_copy_in(v, seen=None):",
    "    if seen is None:",
    "        seen = {}",
    "    if isinstance(v, list):",
    "        if id(v) in seen:",
    "            return seen[id(v)]",
    "        out = []",
    "        seen[id(v)] = out",
    "        out.extend(cs_copy_in(x, seen) for x in v)",
    "        return out",
    "    if isinstance(v, dict):",
    "        if id(v) in seen:",
    "            return seen[id(v)]",
    "        out = {}",
    "        seen[id(v)] = out",
    "        for k, x in v.items():",
    "            out[k] = cs_copy_in(x, seen)",
    "        return out",
    "    if isinstance(v, tuple):",
    "        return tuple(cs_copy_in(x, seen) for x in v)",
    "    return v",
    ""
  ],
  java: [
    "class CsCopy {",
    "  static Object copyIn(Object v) { return value(v, new java.util.IdentityHashMap<>()); }",
    "  static Object copyIn(Object v, java.util.IdentityHashMap<Object, Object> seen) { return value(v, seen); }",
    "  static Object value(Object v, java.util.IdentityHashMap<Object, Object> seen) {",
    "    if (v == null || v instanceof String || v instanceof Number || v instanceof Boolean || v instanceof Character) return v;",
    "    if (seen.containsKey(v)) return seen.get(v);",
    "    if (v instanceof java.util.Map) {",
    "      java.util.Map<Object, Object> copy = new java.util.HashMap<>();",
    "      seen.put(v, copy);",
    "      for (java.util.Map.Entry<?, ?> e : ((java.util.Map<?, ?>) v).entrySet()) copy.put(e.getKey(), value(e.getValue(), seen));",
    "      return copy;",
    "    }",
    "    if (v instanceof java.util.List) {",
    "      java.util.List<Object> copy = new java.util.ArrayList<>();",
    "      seen.put(v, copy);",
    "      for (Object item : (java.util.List<?>) v) copy.add(value(item, seen));",
    "      return copy;",
    "    }",
    "    return v;",
    "  }",
    "}"
  ],
  js: [
    "function csCopyIn(v, seen) {",
    "  if (v === null || typeof v !== 'object') return v;",
    "  seen = seen || new Map();",
    "  if (seen.has(v)) return seen.get(v);",
    "  const out = Array.isArray(v) ? [] : {};",
    "  seen.set(v, out);",
    "  if (Array.isArray(v)) { for (const x of v) out.push(csCopyIn(x, seen)); }",
    "  else { for (const k of Object.keys(v)) out[k] = csCopyIn(v[k], seen); }",
    "  return out;",
    "}"
  ]
};
var PREV_HELP = {
  js: [
    "var _prevStack = globalThis.__tlrmPrevStack || (globalThis.__tlrmPrevStack = []);",
    "var _prevPendingBox = globalThis.__tlrmPrevPending || (globalThis.__tlrmPrevPending = { value: null });",
    "function _prevStore() {",
    "  try { if (typeof require === 'function') { const fs = require('fs'); const f = '.tlrm-prev.json'; return { load: () => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return {}; } }, save: (d) => fs.writeFileSync(f, JSON.stringify(d)) }; } } catch (e) {}",
    "  try { if (typeof localStorage !== 'undefined') return { load: () => { try { return JSON.parse(localStorage.getItem('tlrm.prev') || '{}'); } catch (e) { return {}; } }, save: (d) => localStorage.setItem('tlrm.prev', JSON.stringify(d)) }; } catch (e) {}",
    "  const g = typeof globalThis !== 'undefined' ? globalThis : {};",
    "  if (!g.__tlrmPrev) g.__tlrmPrev = {};",
    "  return { load: () => g.__tlrmPrev, save: (d) => { g.__tlrmPrev = d; } };",
    "}",
    "function prevHostNext(step) { _prevPendingBox.value = step; }",
    "function prevHostEnter(id) {",
    "  const seg = _prevPendingBox.value; _prevPendingBox.value = null;",
    "  const parent = _prevStack.length ? _prevStack[_prevStack.length - 1] : null;",
    "  const path = parent ? parent.concat(seg ? [seg, id] : [id]) : [id];",
    "  _prevStack.push(path);",
    "  return path.join('/');",
    "}",
    "function prevHostExit() { _prevStack.pop(); }",
    "function prevHostRead(key) { const d = _prevStore().load(); return (d && d[key]) || {}; }",
    "function prevHostWrite(key, snapshot) { const st = _prevStore(); const d = st.load() || {}; d[key] = snapshot; st.save(d); }",
    "function prevHostGet(prev, ...parts) {",
    "  let cur = prev;",
    "  for (const p of parts) {",
    "    if (cur === null || cur === undefined) return null;",
    "    if (Array.isArray(cur)) { if (typeof p !== 'number' || p < 0 || p >= cur.length) return null; cur = cur[p]; continue; }",
    "    if (typeof cur === 'object') { cur = Object.prototype.hasOwnProperty.call(cur, p) ? cur[p] : null; continue; }",
    "    return null;",
    "  }",
    "  return cur === undefined ? null : cur;",
    "}"
  ],
  py: [
    "import json as _prev_json, os as _prev_os",
    "_prev_stack = []",
    "_prev_pending = [None]",
    "def _prev_load():",
    "    try:",
    "        with open('.tlrm-prev.json', 'r', encoding='utf-8') as _f:",
    "            return _prev_json.load(_f)",
    "    except Exception:",
    "        return {}",
    "def _prev_save(data):",
    "    with open('.tlrm-prev.json', 'w', encoding='utf-8') as _f:",
    "        _prev_json.dump(data, _f)",
    "def prev_host_next(step):",
    "    _prev_pending[0] = step",
    "def prev_host_enter(pid):",
    "    seg = _prev_pending[0]",
    "    _prev_pending[0] = None",
    "    parent = _prev_stack[-1] if _prev_stack else None",
    "    path = parent + ([seg, pid] if seg else [pid]) if parent else [pid]",
    "    _prev_stack.append(path)",
    "    return '/'.join(path)",
    "def prev_host_exit():",
    "    _prev_stack.pop()",
    "def prev_host_read(key):",
    "    return _prev_load().get(key) or {}",
    "def prev_host_write(key, snapshot):",
    "    data = _prev_load()",
    "    data[key] = snapshot",
    "    _prev_save(data)",
    "def prev_host_get(prev, *parts):",
    "    cur = prev",
    "    for p in parts:",
    "        if cur is None:",
    "            return None",
    "        if isinstance(cur, list):",
    "            if not isinstance(p, int) or p < 0 or p >= len(cur):",
    "                return None",
    "            cur = cur[p]",
    "        elif isinstance(cur, dict):",
    "            cur = cur.get(p)",
    "        else:",
    "            return None",
    "    return cur"
  ],
  java: [
    "class PrevHost {",
    "  static final java.util.List<java.util.List<String>> stack = new java.util.ArrayList<>();",
    "  static String pending = null;",
    "  static final String FILE = \".tlrm-prev.ser\";",
    "  @SuppressWarnings(\"unchecked\")",
    "  static java.util.Map<String, Object> load() {",
    "    try (java.io.ObjectInputStream in = new java.io.ObjectInputStream(new java.io.FileInputStream(FILE))) {",
    "      return (java.util.Map<String, Object>) in.readObject();",
    "    } catch (Exception e) { return new java.util.HashMap<>(); }",
    "  }",
    "  static void save(java.util.Map<String, Object> data) {",
    "    try (java.io.ObjectOutputStream out = new java.io.ObjectOutputStream(new java.io.FileOutputStream(FILE))) {",
    "      out.writeObject(new java.util.HashMap<>(data));",
    "    } catch (Exception e) { throw new RuntimeException(\"prev. history could not be written: \" + e.getMessage()); }",
    "  }",
    "  public static void next(String step) { pending = step; }",
    "  public static String enter(String id) {",
    "    String seg = pending; pending = null;",
    "    java.util.List<String> path = new java.util.ArrayList<>();",
    "    if (!stack.isEmpty()) { path.addAll(stack.get(stack.size() - 1)); if (seg != null) path.add(seg); }",
    "    path.add(id);",
    "    stack.add(path);",
    "    return String.join(\"/\", path);",
    "  }",
    "  public static void exit() { stack.remove(stack.size() - 1); }",
    "  @SuppressWarnings(\"unchecked\")",
    "  public static java.util.Map<String, Object> read(String key) {",
    "    Object v = load().get(key);",
    "    return v instanceof java.util.Map ? (java.util.Map<String, Object>) v : new java.util.HashMap<>();",
    "  }",
    "  public static void write(String key, java.util.Map<String, Object> snapshot) {",
    "    java.util.Map<String, Object> data = load();",
    "    data.put(key, snapshot);",
    "    save(data);",
    "  }",
    "  public static java.util.Map<String, Object> map(Object... kv) {",
    "    java.util.Map<String, Object> m = new java.util.HashMap<>();",
    "    for (int i = 0; i + 1 < kv.length; i += 2) m.put(String.valueOf(kv[i]), kv[i + 1]);",
    "    return m;",
    "  }",
    "  public static Object get(java.util.Map<String, Object> prev, Object... parts) {",
    "    Object cur = prev;",
    "    for (Object p : parts) {",
    "      if (cur == null) return null;",
    "      if (cur instanceof java.util.List) {",
    "        java.util.List<?> l = (java.util.List<?>) cur;",
    "        if (!(p instanceof Number)) return null;",
    "        int i = ((Number) p).intValue();",
    "        if (i < 0 || i >= l.size()) return null;",
    "        cur = l.get(i);",
    "      } else if (cur instanceof java.util.Map) {",
    "        cur = ((java.util.Map<?, ?>) cur).get(p);",
    "      } else return null;",
    "    }",
    "    return cur;",
    "  }",
    "  public static Integer getInt(java.util.Map<String, Object> prev, Object... parts) { Object v = get(prev, parts); return v == null ? null : ((Number) v).intValue(); }",
    "  public static Long getLong(java.util.Map<String, Object> prev, Object... parts) { Object v = get(prev, parts); return v == null ? null : ((Number) v).longValue(); }",
    "  public static Double getNum(java.util.Map<String, Object> prev, Object... parts) { Object v = get(prev, parts); return v == null ? null : ((Number) v).doubleValue(); }",
    "  public static String getStr(java.util.Map<String, Object> prev, Object... parts) { Object v = get(prev, parts); return v == null ? null : String.valueOf(v); }",
    "  public static Boolean getBool(java.util.Map<String, Object> prev, Object... parts) { Object v = get(prev, parts); return v == null ? null : (Boolean) v; }",
    "  @SuppressWarnings(\"unchecked\")",
    "  public static java.util.Map<String, Object> getMap(java.util.Map<String, Object> prev, Object... parts) { Object v = get(prev, parts); return v == null ? null : (java.util.Map<String, Object>) v; }",
    "  @SuppressWarnings(\"unchecked\")",
    "  public static java.util.List<Object> getList(java.util.Map<String, Object> prev, Object... parts) { Object v = get(prev, parts); return v == null ? null : (java.util.List<Object>) v; }",
    "}"
  ],
  cs: [
    "static class PrevHost {",
    "  static readonly System.Collections.Generic.List<System.Collections.Generic.List<string>> Stack = new System.Collections.Generic.List<System.Collections.Generic.List<string>>();",
    "  static string Pending = null;",
    "  const string FilePath = \".tlrm-prev.json\";",
    "  static System.Collections.Generic.Dictionary<string, dynamic> Load() {",
    "    try {",
    "      if (!System.IO.File.Exists(FilePath)) return new System.Collections.Generic.Dictionary<string, dynamic>();",
    "      using var doc = System.Text.Json.JsonDocument.Parse(System.IO.File.ReadAllText(FilePath));",
    "      return (System.Collections.Generic.Dictionary<string, dynamic>)Convert(doc.RootElement);",
    "    } catch { return new System.Collections.Generic.Dictionary<string, dynamic>(); }",
    "  }",
    "  static dynamic Convert(System.Text.Json.JsonElement e) {",
    "    switch (e.ValueKind) {",
    "      case System.Text.Json.JsonValueKind.Object:",
    "        var d = new System.Collections.Generic.Dictionary<string, dynamic>();",
    "        foreach (var p in e.EnumerateObject()) d[p.Name] = Convert(p.Value);",
    "        return d;",
    "      case System.Text.Json.JsonValueKind.Array:",
    "        var l = new System.Collections.Generic.List<dynamic>();",
    "        foreach (var item in e.EnumerateArray()) l.Add(Convert(item));",
    "        return l;",
    "      case System.Text.Json.JsonValueKind.String: return e.GetString();",
    "      case System.Text.Json.JsonValueKind.Number:",
    "        if (e.TryGetInt64(out var n)) return n;",
    "        return e.GetDouble();",
    "      case System.Text.Json.JsonValueKind.True: return true;",
    "      case System.Text.Json.JsonValueKind.False: return false;",
    "      default: return null;",
    "    }",
    "  }",
    "  static void Save(System.Collections.Generic.Dictionary<string, dynamic> data) {",
    "    System.IO.File.WriteAllText(FilePath, System.Text.Json.JsonSerializer.Serialize(data));",
    "  }",
    "  public static void Next(string step) { Pending = step; }",
    "  public static string Enter(string id) {",
    "    string seg = Pending; Pending = null;",
    "    var path = new System.Collections.Generic.List<string>();",
    "    if (Stack.Count > 0) { path.AddRange(Stack[Stack.Count - 1]); if (seg != null) path.Add(seg); }",
    "    path.Add(id);",
    "    Stack.Add(path);",
    "    return string.Join(\"/\", path);",
    "  }",
    "  public static void Exit() { Stack.RemoveAt(Stack.Count - 1); }",
    "  public static System.Collections.Generic.Dictionary<string, dynamic> Read(string key) {",
    "    var data = Load();",
    "    return data.ContainsKey(key) && data[key] is System.Collections.Generic.Dictionary<string, dynamic> d ? d : new System.Collections.Generic.Dictionary<string, dynamic>();",
    "  }",
    "  public static void Write(string key, System.Collections.Generic.Dictionary<string, dynamic> snapshot) {",
    "    var data = Load();",
    "    data[key] = snapshot;",
    "    Save(data);",
    "  }",
    "  public static dynamic Get(System.Collections.Generic.Dictionary<string, dynamic> prev, params object[] parts) {",
    "    dynamic cur = prev;",
    "    foreach (var p in parts) {",
    "      if (cur == null) return null;",
    "      if (cur is System.Collections.IList list) {",
    "        if (!(p is int) && !(p is long)) return null;",
    "        int i = System.Convert.ToInt32(p);",
    "        if (i < 0 || i >= list.Count) return null;",
    "        cur = list[i];",
    "      } else if (cur is System.Collections.IDictionary dict) {",
    "        cur = dict.Contains(p) ? dict[p] : null;",
    "      } else return null;",
    "    }",
    "    return cur;",
    "  }",
    "  public static int? GetInt(System.Collections.Generic.Dictionary<string, dynamic> prev, params object[] parts) { dynamic v = Get(prev, parts); return v == null ? (int?)null : System.Convert.ToInt32(v); }",
    "  public static long? GetLong(System.Collections.Generic.Dictionary<string, dynamic> prev, params object[] parts) { dynamic v = Get(prev, parts); return v == null ? (long?)null : System.Convert.ToInt64(v); }",
    "  public static double? GetNum(System.Collections.Generic.Dictionary<string, dynamic> prev, params object[] parts) { dynamic v = Get(prev, parts); return v == null ? (double?)null : System.Convert.ToDouble(v); }",
    "  public static string GetStr(System.Collections.Generic.Dictionary<string, dynamic> prev, params object[] parts) { dynamic v = Get(prev, parts); return v == null ? null : System.Convert.ToString(v); }",
    "  public static bool? GetBool(System.Collections.Generic.Dictionary<string, dynamic> prev, params object[] parts) { dynamic v = Get(prev, parts); return v == null ? (bool?)null : (bool)v; }",
    "  public static System.Collections.Generic.Dictionary<string, dynamic> GetMap(System.Collections.Generic.Dictionary<string, dynamic> prev, params object[] parts) { dynamic v = Get(prev, parts); return v == null ? null : (System.Collections.Generic.Dictionary<string, dynamic>)v; }",
    "  public static System.Collections.Generic.List<dynamic> GetList(System.Collections.Generic.Dictionary<string, dynamic> prev, params object[] parts) { dynamic v = Get(prev, parts); return v == null ? null : (System.Collections.Generic.List<dynamic>)v; }",
    "}"
  ]
};
/* Decision 23: the ask. host helper, emitted only into a file
   that reads ask. (connector step or in-call). Target-native
   name in every target, never a CShort namespace identifier.
   It prompts with the native console option and validates in a
   loop, accepting only a valid choice (by number or name) or a
   value that parses as the declared type, re-prompting
   otherwise — the generated-code twin of the paused-step card.
   Because ?? short-circuits in every target, the host call on
   its right side runs only when the left side is nul, exactly
   as in the interpreter. Plain files emit exactly as before. */
var ASK_HELP = {
  js: [
    "var _askStdinLines = null, _askStdinIdx = 0;",
    "function _askReadLine(promptText) {",
    "  if (typeof prompt === 'function') { var v = prompt(promptText); if (v === null) throw new Error('ask cancelled'); return v; }",
    "  if (typeof require === 'function') {",
    "    if (typeof process !== 'undefined' && process.stdout) process.stdout.write(promptText + '\\n');",
    "    if (_askStdinLines === null) _askStdinLines = require('fs').readFileSync(0, 'utf8').split(/\\r?\\n/);",
    "    if (_askStdinIdx >= _askStdinLines.length) throw new Error('ask: end of input');",
    "    return _askStdinLines[_askStdinIdx++];",
    "  }",
    "  throw new Error('ask: no prompt available in this host');",
    "}",
    "function _askParse(raw, type) {",
    "  var t = String(type || 'any'), base = t.split(' ')[0], s = String(raw).trim();",
    "  if (base === 'lst') { var elem = t.slice(4) || 'any'; return s === '' ? [] : s.split(',').map(function (x) { return _askParse(x, elem); }); }",
    "  if (['int','lng','sht','byt','sbt','ush','uin','ulg'].indexOf(base) >= 0) { if (!/^-?\\d+$/.test(s)) throw new Error('not a whole number'); return parseInt(s, 10); }",
    "  if (['num','dbl','flt','dec'].indexOf(base) >= 0) { var n = Number(s); if (s === '' || !isFinite(n)) throw new Error('not a number'); return n; }",
    "  if (base === 'bln' || base === 'bool') { if (/^(tru|true)$/i.test(s)) return true; if (/^(fal|false)$/i.test(s)) return false; throw new Error('enter tru or fal'); }",
    "  if (base === 'str' || base === 'chr' || base === 'any' || base === 'obj' || base === 'var' || base === 'dyn') return String(raw);",
    "  var obj = JSON.parse(s);",
    "  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('enter a JSON object');",
    "  if (t.indexOf('.') > 0 && t.indexOf(' ') < 0 && !obj.__cls) obj.__cls = t;",
    "  return obj;",
    "}",
    "function askHost(name, type, choices) {",
    "  for (;;) {",
    "    var lines = ['ask.' + name + (choices && choices.length ? ' — choose:' : ' (' + (type || 'any') + '):')];",
    "    if (choices) choices.forEach(function (c, i) { lines.push('  ' + (i + 1) + ') ' + c[1] + ' [' + c[0] + ']'); });",
    "    var raw = _askReadLine(lines.join('\\n'));",
    "    try {",
    "      if (choices && choices.length) {",
    "        var s = String(raw).trim();",
    "        var hit = choices.filter(function (c) { return c[0] === s; })[0] || (/^\\d+$/.test(s) ? choices[parseInt(s, 10) - 1] : null);",
    "        if (!hit) throw new Error('pick one of: ' + choices.map(function (c) { return c[0]; }).join(', '));",
    "        return hit[0];",
    "      }",
    "      return _askParse(raw, type);",
    "    } catch (e) {",
    "      if (typeof console !== 'undefined') console.log('ask.' + name + ': ' + e.message + ' — try again.');",
    "    }",
    "  }",
    "}"
  ],
  py: [
    "def _ask_parse(raw, type_name):",
    "    t = str(type_name or 'any')",
    "    base = t.split(' ')[0]",
    "    s = str(raw).strip()",
    "    if base == 'lst':",
    "        elem = t[4:] or 'any'",
    "        return [] if s == '' else [_ask_parse(x, elem) for x in s.split(',')]",
    "    if base in ('int', 'lng', 'sht', 'byt', 'sbt', 'ush', 'uin', 'ulg'):",
    "        return int(s)",
    "    if base in ('num', 'dbl', 'flt', 'dec'):",
    "        return float(s)",
    "    if base in ('bln', 'bool'):",
    "        if s.lower() in ('tru', 'true'): return True",
    "        if s.lower() in ('fal', 'false'): return False",
    "        raise ValueError('enter tru or fal')",
    "    if base in ('str', 'chr', 'any', 'obj', 'var', 'dyn'):",
    "        return str(raw)",
    "    import json as _ask_json",
    "    obj = _ask_json.loads(s)",
    "    if not isinstance(obj, dict): raise ValueError('enter a JSON object')",
    "    if '.' in t and ' ' not in t and '__cls' not in obj: obj['__cls'] = t",
    "    return obj",
    "def ask_host(name, type_name, choices):",
    "    while True:",
    "        print('ask.' + name + (' — choose:' if choices else ' (' + str(type_name or 'any') + '):'))",
    "        if choices:",
    "            for i, c in enumerate(choices):",
    "                print('  ' + str(i + 1) + ') ' + c[1] + ' [' + c[0] + ']')",
    "        try:",
    "            raw = input()",
    "        except EOFError:",
    "            raise RuntimeError('ask: end of input')",
    "        try:",
    "            if choices:",
    "                s = raw.strip()",
    "                hit = next((c for c in choices if c[0] == s), None)",
    "                if hit is None and s.isdigit() and 1 <= int(s) <= len(choices): hit = choices[int(s) - 1]",
    "                if hit is None: raise ValueError('pick one of: ' + ', '.join(c[0] for c in choices))",
    "                return hit[0]",
    "            return _ask_parse(raw, type_name)",
    "        except ValueError as e:",
    "            print('ask.' + name + ': ' + str(e) + ' — try again.')"
  ],
  java: [
    "class AskHost {",
    "  static java.util.Scanner scanner = null;",
    "  static String readLine() {",
    "    if (scanner == null) scanner = new java.util.Scanner(System.in);",
    "    if (!scanner.hasNextLine()) throw new RuntimeException(\"ask: end of input\");",
    "    return scanner.nextLine();",
    "  }",
    "  static Object parse(String raw, String type) {",
    "    String t = type == null ? \"any\" : type;",
    "    String base = t.split(\" \")[0];",
    "    String s = raw.trim();",
    "    if (base.equals(\"lst\")) {",
    "      String elem = t.length() > 4 ? t.substring(4) : \"any\";",
    "      java.util.List<Object> out = new java.util.ArrayList<>();",
    "      if (!s.isEmpty()) for (String x : s.split(\",\")) out.add(parse(x, elem));",
    "      return out;",
    "    }",
    "    if (java.util.Arrays.asList(\"int\",\"lng\",\"sht\",\"byt\",\"sbt\",\"ush\",\"uin\",\"ulg\").contains(base)) return Long.parseLong(s);",
    "    if (java.util.Arrays.asList(\"num\",\"dbl\",\"flt\",\"dec\").contains(base)) return Double.parseDouble(s);",
    "    if (base.equals(\"bln\") || base.equals(\"bool\")) {",
    "      if (s.equalsIgnoreCase(\"tru\") || s.equalsIgnoreCase(\"true\")) return Boolean.TRUE;",
    "      if (s.equalsIgnoreCase(\"fal\") || s.equalsIgnoreCase(\"false\")) return Boolean.FALSE;",
    "      throw new IllegalArgumentException(\"enter tru or fal\");",
    "    }",
    "    if (java.util.Arrays.asList(\"str\",\"chr\",\"any\",\"obj\",\"var\",\"dyn\").contains(base)) return raw;",
    "    java.util.Map<String, Object> obj = parseJsonObject(s);",
    "    if (t.contains(\".\") && !t.contains(\" \") && !obj.containsKey(\"__cls\")) obj.put(\"__cls\", t);",
    "    return obj;",
    "  }",
    "  static java.util.Map<String, Object> parseJsonObject(String s) {",
    "    java.util.Map<String, Object> out = new java.util.HashMap<>();",
    "    String body = s.trim();",
    "    if (!body.startsWith(\"{\") || !body.endsWith(\"}\")) throw new IllegalArgumentException(\"enter a JSON object\");",
    "    body = body.substring(1, body.length() - 1).trim();",
    "    if (body.isEmpty()) return out;",
    "    for (String part : body.split(\",\")) {",
    "      String[] kv = part.split(\":\", 2);",
    "      if (kv.length != 2) throw new IllegalArgumentException(\"enter a JSON object\");",
    "      String k = kv[0].trim().replaceAll(\"^\\\"|\\\"$\", \"\");",
    "      String v = kv[1].trim();",
    "      Object val;",
    "      if (v.startsWith(\"\\\"\") && v.endsWith(\"\\\"\")) val = v.substring(1, v.length() - 1);",
    "      else if (v.equals(\"true\")) val = Boolean.TRUE;",
    "      else if (v.equals(\"false\")) val = Boolean.FALSE;",
    "      else if (v.equals(\"null\")) val = null;",
    "      else { try { val = Long.parseLong(v); } catch (NumberFormatException e) { val = Double.parseDouble(v); } }",
    "      out.put(k, val);",
    "    }",
    "    return out;",
    "  }",
    "  public static Object ask(String name, String type, String[][] choices) {",
    "    for (;;) {",
    "      System.out.println(\"ask.\" + name + (choices != null && choices.length > 0 ? \" — choose:\" : \" (\" + (type == null ? \"any\" : type) + \"):\"));",
    "      if (choices != null) for (int i = 0; i < choices.length; i++) System.out.println(\"  \" + (i + 1) + \") \" + choices[i][1] + \" [\" + choices[i][0] + \"]\");",
    "      String raw = readLine();",
    "      try {",
    "        if (choices != null && choices.length > 0) {",
    "          String s = raw.trim();",
    "          for (String[] c : choices) if (c[0].equals(s)) return c[0];",
    "          try { int n = Integer.parseInt(s); if (n >= 1 && n <= choices.length) return choices[n - 1][0]; } catch (NumberFormatException e) { /* not a number */ }",
    "          throw new IllegalArgumentException(\"pick a choice by number or name\");",
    "        }",
    "        return parse(raw, type);",
    "      } catch (RuntimeException e) {",
    "        System.out.println(\"ask.\" + name + \": \" + e.getMessage() + \" — try again.\");",
    "      }",
    "    }",
    "  }",
    "  public static String askStr(String name, String type, String[][] choices) { Object v = ask(name, type, choices); return v == null ? null : String.valueOf(v); }",
    "  public static Integer askInt(String name, String type, String[][] choices) { return ((Number) ask(name, type, choices)).intValue(); }",
    "  public static Long askLong(String name, String type, String[][] choices) { return ((Number) ask(name, type, choices)).longValue(); }",
    "  public static Double askNum(String name, String type, String[][] choices) { return ((Number) ask(name, type, choices)).doubleValue(); }",
    "  public static Boolean askBool(String name, String type, String[][] choices) { return (Boolean) ask(name, type, choices); }",
    "  @SuppressWarnings(\"unchecked\") public static java.util.List<Object> askList(String name, String type, String[][] choices) { return (java.util.List<Object>) ask(name, type, choices); }",
    "  @SuppressWarnings(\"unchecked\") public static java.util.Map<String, Object> askMap(String name, String type, String[][] choices) { return (java.util.Map<String, Object>) ask(name, type, choices); }",
    "}"
  ],
  cs: [
    "static class AskHost {",
    "  static object Parse(string raw, string type) {",
    "    string t = type ?? \"any\";",
    "    string baseType = t.Split(' ')[0];",
    "    string s = raw.Trim();",
    "    if (baseType == \"lst\") {",
    "      string elem = t.Length > 4 ? t.Substring(4) : \"any\";",
    "      var outList = new System.Collections.Generic.List<dynamic>();",
    "      if (s.Length > 0) foreach (var x in s.Split(',')) outList.Add(Parse(x, elem));",
    "      return outList;",
    "    }",
    "    if (System.Array.IndexOf(new string[]{\"int\",\"lng\",\"sht\",\"byt\",\"sbt\",\"ush\",\"uin\",\"ulg\"}, baseType) >= 0) return long.Parse(s);",
    "    if (System.Array.IndexOf(new string[]{\"num\",\"dbl\",\"flt\",\"dec\"}, baseType) >= 0) return double.Parse(s, System.Globalization.CultureInfo.InvariantCulture);",
    "    if (baseType == \"bln\" || baseType == \"bool\") {",
    "      if (s.Equals(\"tru\", System.StringComparison.OrdinalIgnoreCase) || s.Equals(\"true\", System.StringComparison.OrdinalIgnoreCase)) return true;",
    "      if (s.Equals(\"fal\", System.StringComparison.OrdinalIgnoreCase) || s.Equals(\"false\", System.StringComparison.OrdinalIgnoreCase)) return false;",
    "      throw new System.FormatException(\"enter tru or fal\");",
    "    }",
    "    if (System.Array.IndexOf(new string[]{\"str\",\"chr\",\"any\",\"obj\",\"var\",\"dyn\"}, baseType) >= 0) return raw;",
    "    using var doc = System.Text.Json.JsonDocument.Parse(s);",
    "    if (doc.RootElement.ValueKind != System.Text.Json.JsonValueKind.Object) throw new System.FormatException(\"enter a JSON object\");",
    "    var obj = new System.Collections.Generic.Dictionary<string, dynamic>();",
    "    foreach (var p in doc.RootElement.EnumerateObject()) {",
    "      obj[p.Name] = p.Value.ValueKind == System.Text.Json.JsonValueKind.String ? (dynamic)p.Value.GetString()",
    "        : p.Value.ValueKind == System.Text.Json.JsonValueKind.Number ? (p.Value.TryGetInt64(out var n) ? (dynamic)n : (dynamic)p.Value.GetDouble())",
    "        : p.Value.ValueKind == System.Text.Json.JsonValueKind.True ? (dynamic)true",
    "        : p.Value.ValueKind == System.Text.Json.JsonValueKind.False ? (dynamic)false : null;",
    "    }",
    "    if (t.Contains(\".\") && !t.Contains(\" \") && !obj.ContainsKey(\"__cls\")) obj[\"__cls\"] = t;",
    "    return obj;",
    "  }",
    "  public static dynamic Ask(string name, string type, string[][] choices) {",
    "    for (;;) {",
    "      Console.WriteLine(\"ask.\" + name + (choices != null && choices.Length > 0 ? \" — choose:\" : \" (\" + (type ?? \"any\") + \"):\"));",
    "      if (choices != null) for (int i = 0; i < choices.Length; i++) Console.WriteLine(\"  \" + (i + 1) + \") \" + choices[i][1] + \" [\" + choices[i][0] + \"]\");",
    "      string raw = Console.ReadLine();",
    "      if (raw == null) throw new System.InvalidOperationException(\"ask: end of input\");",
    "      try {",
    "        if (choices != null && choices.Length > 0) {",
    "          string s = raw.Trim();",
    "          foreach (var c in choices) if (c[0] == s) return c[0];",
    "          if (int.TryParse(s, out var n) && n >= 1 && n <= choices.Length) return choices[n - 1][0];",
    "          throw new System.FormatException(\"pick a choice by number or name\");",
    "        }",
    "        return Parse(raw, type);",
    "      } catch (System.Exception e) {",
    "        Console.WriteLine(\"ask.\" + name + \": \" + e.Message + \" — try again.\");",
    "      }",
    "    }",
    "  }",
    "  public static string AskStr(string name, string type, string[][] choices) { dynamic v = Ask(name, type, choices); return v == null ? null : System.Convert.ToString(v); }",
    "  public static int AskInt(string name, string type, string[][] choices) { return System.Convert.ToInt32(Ask(name, type, choices)); }",
    "  public static long AskLong(string name, string type, string[][] choices) { return System.Convert.ToInt64(Ask(name, type, choices)); }",
    "  public static double AskNum(string name, string type, string[][] choices) { return System.Convert.ToDouble(Ask(name, type, choices)); }",
    "  public static bool AskBool(string name, string type, string[][] choices) { return (bool)Ask(name, type, choices); }",
    "  public static System.Collections.Generic.List<dynamic> AskList(string name, string type, string[][] choices) { return (System.Collections.Generic.List<dynamic>)Ask(name, type, choices); }",
    "  public static System.Collections.Generic.Dictionary<string, dynamic> AskMap(string name, string type, string[][] choices) { return (System.Collections.Generic.Dictionary<string, dynamic>)Ask(name, type, choices); }",
    "}"
  ]
};
function scanAskUse(node) {
  return collectAskNodes(node, false, []).length > 0;
}
function askEmit(node, ctx) {
  var lang = ctx.lang;
  var type = node.askType || "any";
  var choices = node.askChoices || null;
  var nameLit = JSON.stringify(node.name), typeLit = JSON.stringify(type);
  if (lang === "js") {
    var chJs = choices ? "[" + choices.map(function (c) { return "[" + JSON.stringify(c.name) + ", " + JSON.stringify(c.label) + "]"; }).join(", ") + "]" : "null";
    return "askHost(" + nameLit + ", " + typeLit + ", " + chJs + ")";
  }
  if (lang === "py") {
    var chPy = choices ? "[" + choices.map(function (c) { return "(" + JSON.stringify(c.name) + ", " + JSON.stringify(c.label) + ")"; }).join(", ") + "]" : "None";
    return "ask_host(" + nameLit + ", " + typeLit + ", " + chPy + ")";
  }
  var base = String(type).split(" ")[0];
  if (lang === "java") {
    var jm = choices || base === "str" || base === "chr" ? "askStr"
      : base === "bln" || base === "bool" ? "askBool"
      : base === "lng" || base === "ulg" ? "askLong"
      : ["num", "dbl", "flt", "dec"].indexOf(base) >= 0 ? "askNum"
      : base === "lst" ? "askList"
      : (base === "row" || base === "dct" || (type.indexOf(".") > 0 && type.indexOf(" ") < 0)) ? "askMap"
      : ["int", "sht", "byt", "sbt", "ush", "uin"].indexOf(base) >= 0 ? "askInt" : "ask";
    var chJava = choices ? "new String[][]{" + choices.map(function (c) { return "{" + JSON.stringify(c.name) + ", " + JSON.stringify(c.label) + "}"; }).join(", ") + "}" : "null";
    return "AskHost." + jm + "(" + nameLit + ", " + typeLit + ", " + chJava + ")";
  }
  var cm = choices || base === "str" || base === "chr" ? "AskStr"
    : base === "bln" || base === "bool" ? "AskBool"
    : base === "lng" || base === "ulg" ? "AskLong"
    : ["num", "dbl", "flt", "dec"].indexOf(base) >= 0 ? "AskNum"
    : base === "lst" ? "AskList"
    : (base === "row" || base === "dct" || (type.indexOf(".") > 0 && type.indexOf(" ") < 0)) ? "AskMap"
    : ["int", "sht", "byt", "sbt", "ush", "uin"].indexOf(base) >= 0 ? "AskInt" : "Ask";
  var chCs = choices ? "new string[][]{" + choices.map(function (c) { return "new string[]{" + JSON.stringify(c.name) + ", " + JSON.stringify(c.label) + "}"; }).join(", ") + "}" : "null";
  return "AskHost." + cm + "(" + nameLit + ", " + typeLit + ", " + chCs + ")";
}
function scanPrevUse(node) {
  var found = false;
  (function walk(n) {
    if (found || !n || typeof n !== "object") return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if ((n.t === "member" || n.t === "index") && prevChainParts(n)) { found = true; return; }
    Object.keys(n).forEach(function (k) { walk(n[k]); });
  })(node);
  return found;
}
function entryUsesPrev(entry) {
  return !!(entry && entry.kind === "pipp" && scanPrevUse(entry.body));
}
function scanPrevCallees(stmts, ctx) {
  var found = [];
  (function walk(n) {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n.t === "call") {
      var en = null;
      try { en = findEntry(flattenCallee(n.callee), ctx); } catch (e) { en = null; }
      if (en && entryUsesPrev(en)) found.push(en);
    }
    Object.keys(n).forEach(function (k) { walk(n[k]); });
  })(stmts);
  return found;
}
function prevGetEmit(node, ctx) {
  var parts = prevChainParts(node);
  var lang = ctx.lang;
  var args = parts.map(function (pt) {
    return pt.kind === "member" ? JSON.stringify(pt.name) : emitE(pt.expr, ctx);
  }).join(", ");
  var type = ctx.prevCatalog ? prevRefType(parts, ctx.prevCatalog, ctx.registry) : "any";
  /* Frozen snapshot: a mutable prev. value is deep-copied into
     scope, so mutating the copy never reaches the snapshot. */
  if (lang === "py") { var pyPrev = "prev_host_get(prev, " + args + ")"; return mutablePortType(type) ? copyInWrap(pyPrev, type, lang) : pyPrev; }
  if (lang === "js") { var jsPrev = "prevHostGet(prev, " + args + ")"; return mutablePortType(type) ? copyInWrap(jsPrev, type, lang) : jsPrev; }
  if (lang === "java") {
    var jm = type === "str" || type === "chr" ? "getStr"
      : type === "bln" ? "getBool"
      : type === "lng" || type === "ulg" ? "getLong"
      : type === "num" || type === "dbl" || type === "flt" || type === "dec" ? "getNum"
      : type.indexOf("lst ") === 0 ? "getList"
      : (type === "row" || type === "dct" || (type.indexOf(".") > 0 && type.indexOf(" ") < 0)) ? "getMap"
      : ["int", "sht", "byt", "sbt", "ush", "uin"].indexOf(type) >= 0 ? "getInt" : "get";
    var javaPrev = "PrevHost." + jm + "(prev, " + args + ")";
    return mutablePortType(type) ? copyInWrap(javaPrev, type, lang) : javaPrev;
  }
  var cm = type === "str" || type === "chr" ? "GetStr"
    : type === "bln" ? "GetBool"
    : type === "lng" || type === "ulg" ? "GetLong"
    : type === "num" || type === "dbl" || type === "flt" || type === "dec" ? "GetNum"
    : type.indexOf("lst ") === 0 ? "GetList"
    : (type === "row" || type === "dct" || (type.indexOf(".") > 0 && type.indexOf(" ") < 0)) ? "GetMap"
    : ["int", "sht", "byt", "sbt", "ush", "uin"].indexOf(type) >= 0 ? "GetInt" : "Get";
  var csPrev = "PrevHost." + cm + "(prev, " + args + ")";
  return mutablePortType(type) ? copyInWrap(csPrev, type, lang) : csPrev;
}
function mapLiteralEmit(entries, ctx) {
  var lang = ctx.lang;
  if (lang === "js") return "{ " + entries.map(function (e) { return JSON.stringify(e.name) + ": " + e.expr; }).join(", ") + " }";
  if (lang === "py") return "{" + entries.map(function (e) { return JSON.stringify(e.name) + ": " + e.expr; }).join(", ") + "}";
  if (lang === "cs") return "new Dictionary<string, dynamic> { " + entries.map(function (e) { return "[" + JSON.stringify(e.name) + "] = " + e.expr; }).join(", ") + " }";
  if (ctx.prevHost) return "PrevHost.map(" + entries.map(function (e) { return JSON.stringify(e.name) + ", " + e.expr; }).join(", ") + ")";
  return "new HashMap<String, Object>() {{ " + entries.map(function (e) { return "put(" + JSON.stringify(e.name) + ", " + e.expr + ");"; }).join(" ") + " }}";
}
function bundleMapEmit(varName, entry, all, ctx) {
  var lang = ctx.lang, v = safeName(varName, lang);
  if (!entry) return v;
  var entries = entry.outPorts.map(function (p) {
    var acc;
    if (entry.outPorts.length === 1 && !all) acc = v;
    else if (lang === "java") acc = v + "." + safeName(p.name, lang) + "()";
    else if (lang === "cs" && entry.outPorts.length === 1 && all) acc = v;
    else acc = v + "." + p.name;
    return { name: p.name, expr: acc };
  });
  return mapLiteralEmit(entries, ctx);
}
function snapshotEntriesEmit(ctx) {
  var byName = {}, order = [];
  function put(name, expr) { if (!byName[name]) order.push(name); byName[name] = expr; }
  function walk(stmts) {
    (stmts || []).forEach(function (st) {
      if (!st) return;
      if (st.t === "assign" && st.expr && st.expr.t === "call") {
        var en = null;
        try { en = findEntry(flattenCallee(st.expr.callee), ctx); } catch (e) { en = null; }
        if (!en && st.expr.callee.t === "member" && st.expr.callee.obj.t === "ident") {
          var rk = (ctx.varTypes || {})[st.expr.callee.obj.name] || null;
          if (rk && rk.indexOf(".") > 0 && rk.indexOf(" ") < 0) en = ctx.registry[rk + "." + st.expr.callee.name] || null;
        }
        put(st.name, bundleMapEmit(st.name, en, !!st.expr.all, ctx));
        return;
      }
      if ((st.t === "whl" || st.t === "feh" || st.t === "for") && st.loopName) {
        put(st.loopName, safeName(st.loopName, ctx.lang));
        return;
      }
      if (st.t === "if") { st.arms.forEach(function (a) { walk(a.block); }); walk(st.elseBlock); }
      if (st.t === "try") { walk(st.block); walk(st.catchBlock); }
    });
  }
  walk(ctx.file.body);
  ctx.file.outPorts.forEach(function (p) { put(p.name, safeName(p.name, ctx.lang)); });
  return order.map(function (n) { return { name: n, expr: byName[n] }; });
}
function prevWriteEmit(ctx) {
  var snap = mapLiteralEmit(snapshotEntriesEmit(ctx), ctx);
  if (ctx.lang === "py") return "prev_host_write(_prev_key, " + snap + ")";
  if (ctx.lang === "js") return "prevHostWrite(_prevKey, " + snap + ");";
  if (ctx.lang === "java") return "PrevHost.write(_prevKey, " + snap + ");";
  return "PrevHost.Write(_prevKey, " + snap + ");";
}
function iterationEntriesEmit(stmt, ctx) {
  var byName = {}, order = [];
  function put(name, expr) { if (!byName[name]) order.push(name); byName[name] = expr; }
  if (stmt.t === "feh") put(stmt.varName, safeName(stmt.varName, ctx.lang));
  if (stmt.t === "for" && stmt.init && stmt.init.t === "assign") put(stmt.init.name, safeName(stmt.init.name, ctx.lang));
  (stmt.block || []).forEach(function (st) {
    if (!st) return;
    if (st.t === "assign") {
      if (st.expr && st.expr.t === "call") {
        var en = null;
        try { en = findEntry(flattenCallee(st.expr.callee), ctx); } catch (e) { en = null; }
        if (!en && st.expr.callee.t === "member" && st.expr.callee.obj.t === "ident") {
          var rk = (ctx.varTypes || {})[st.expr.callee.obj.name] || null;
          if (rk && rk.indexOf(".") > 0 && rk.indexOf(" ") < 0) en = ctx.registry[rk + "." + st.expr.callee.name] || null;
        }
        put(st.name, bundleMapEmit(st.name, en, !!st.expr.all, ctx));
      } else put(st.name, safeName(st.name, ctx.lang));
      return;
    }
    if ((st.t === "whl" || st.t === "feh" || st.t === "for") && st.loopName) put(st.loopName, safeName(st.loopName, ctx.lang));
    if ((st.t === "listop" || st.t === "dynassign") && st.name) put(st.name, safeName(st.name, ctx.lang));
    if (st.t === "idxassign" || st.t === "fieldassign") { var iaRoot = targetRootName(st.target); if (iaRoot && iaRoot !== "prev" && iaRoot !== "ask" && iaRoot !== "parm" && iaRoot !== "in") put(iaRoot, safeName(iaRoot, ctx.lang)); }
  });
  return order.map(function (n) { return { name: n, expr: byName[n] }; });
}
function transpileFile(file, lang, registry) {
  if (file.kind === "parm") throw CSError("A parm is a run configuration, not code — transpile the mapp or pipp it runs instead", 1);
  if (file.kind === "cls") return transpileClass(file, lang, registry);
  if (file.overloads && file.overloads.length > 1 && !file._single) {
    /* One generated function per overload, concatenated, with the
       line maps offset so they still point into the one output. */
    var oparts = [], ooffset = 0, oMap = {};
    file.overloads.forEach(function (ov, idx) {
      var copy = {};
      Object.keys(ov).forEach(function (k) { copy[k] = ov[k]; });
      copy._single = true; copy._ovIdx = idx; copy.overloads = [copy];
      var r = transpileFile(copy, lang, registry);
      var stripped = r.code.replace(/\n+$/, "");
      oparts.push(stripped);
      Object.keys(r.map).forEach(function (k) { oMap[k] = (oMap[k] || []).concat(r.map[k].map(function (n) { return n + ooffset; })); });
      ooffset += stripped.split("\n").length;
    });
    return { code: oparts.join("\n") + "\n", map: oMap, lang: lang, fileId: file.id };
  }
  /* Decision 10: transpiling runs the same declared-type check
     as the interpreter — a type mismatch is a check error in
     both back ends, never emitted code. */
  checkDeclaredTypes(file, registry);
  var srcEntry = LIBRARY.filter(function (x) { return x.id === file.id; })[0];
  var srcText = srcEntry ? (sessionOverrides[file.id] || srcEntry.source) : "";
  if (/\b(asy|awt)\b/.test(srcText)) throw CSError("asy / awt are outside the supported subset for now — the transpiler rejects them plainly rather than emulating them", null);
  var em = new Em(lang);
  var ctx = { lang: lang, registry: registry, file: file, env: {}, declared: {}, loopSeq: 0 };
  /* Decisions 14, 21, 23: prev. catalog + host need. The host
     is emitted only when this pipp reads prev. or calls a pipp
     that does (so the instance path keys by call path); plain
     files emit exactly as before. */
  ctx.prevCatalog = file.kind === "pipp" ? buildPrevCatalog(file, registry) : null;
  ctx.usesPrev = entryUsesPrev(file);
  ctx.prevHost = ctx.usesPrev || (file.kind === "pipp" && scanPrevCallees(file.body, ctx).length > 0);
  if (ctx.prevHost) { ctx.declared.prev = true; ctx.env.prev = { kind: "row" }; }
  /* Decision 23: the ask host is emitted only when this file
     actually reads ask. — plain files are unchanged. */
  ctx.askHost = scanAskUse(file.body);
  /* Copy-in (Dec 13, 2026): the mutable in ports (and a mutable
     receiver) copied at the top of the generated function, under
     one seen-map per invocation. The helper is emitted only
     when something copies: those ports, a mutable ask. answer,
     a parm. / in. read, or a prev. read. */
  ctx.copyIn = [];
  if (file.className) {
    var thsType = primClassOf(file) || file.clsId;
    if (mutablePortType(thsType)) ctx.copyIn.push({ name: "ths", type: thsType });
  }
  file.inPorts.forEach(function (p) { if (mutablePortType(p.type)) ctx.copyIn.push({ name: p.name, type: p.type }); });
  ctx.copyHost = ctx.copyIn.length > 0 || ctx.usesPrev
    || collectAskNodes(file.body, false, []).some(function (a) { return mutablePortType(a.node.askType || "any"); })
    || (function () { var found = false; (function walk(n) { if (found || !n || typeof n !== "object") return; if (Array.isArray(n)) { n.forEach(walk); return; } if (n.t === "member" && n.obj && n.obj.t === "ident" && (n.obj.name === "parm" || n.obj.name === "in")) { found = true; return; } Object.keys(n).forEach(function (k) { walk(n[k]); }); })(file.body); return found; })();
  if (file.className) {
    /* A primitive receiver (sys.str → str) types ths as the
       primitive kind, not a class instance, so member reads,
       indexing, and comparisons on ths emit as string operations. */
    var primThs = primClassOf(file);
    ctx.env.ths = primThs ? portKind({ type: primThs }) : { kind: "cls", clsId: file.clsId };
    ctx.declared.ths = true;
  }
  /* Phase 3, piece 2: one batch record per distinct `all` callee,
     shared by the Java branch (piece 1) and the Python branch
     below. Each out port is widened by exactly one list level
     (spec §13). The callee's single-call Result class is defined
     in the callee's own file, not the caller's, so assembling
     with it was a NameError in Python (and the wrong record in
     Java before piece 1). */
  var batchEntries = collectAllCallees(file.body, ctx);
  var batchNameById = {};
  batchEntries.forEach(function (e) {
    var base = e.name + "ResultBatch";
    var nm = base;
    if (batchEntries.some(function (o) { return o !== e && o.name === e.name; })) nm = (isSysPlain(e) ? e.name : flatNs(e.ns)) + "_" + base;
    batchNameById[e.id] = nm;
  });
  ctx.batchNameById = batchNameById;
  file.inPorts.forEach(function (p) { ctx.env[p.name] = portKind(p); ctx.declared[p.name] = true; });
  /* Decision 11: out ports get an env kind (not a declaration),
     so a bare ret's per-port conversion (retConvert) sees the
     declared type of the value it returns. */
  file.outPorts.forEach(function (p) { if (!ctx.env[p.name]) ctx.env[p.name] = portKind(p); });
  /* Decision 11: the declared outs exist from the start of the
     generated function, initialised to the target's null — a
     bare ret (including an early one) returns them with their
     values so far, and an out that was never assigned is null,
     exactly the interpreter's bundle. Without this, generated
     code would read an undeclared variable for such an out. An
     out sharing an in port's name is that parameter instead. */
  var outDecls = file.outPorts.filter(function (p) { return !ctx.declared[p.name] && p.name !== "ths"; });
  outDecls.forEach(function (p) { ctx.declared[p.name] = true; });
  function outDeclText(p) {
    if (lang === "js") return "let " + safeName(p.name, lang) + " = null;";
    if (lang === "py") return safeName(p.name, lang) + " = None";
    if (lang === "cs") return "var " + safeName(p.name, lang) + " = default(" + tType(p.type, lang) + ");";
    var base = String(p.type).split(" ")[0];
    var jd = (base === "bln") ? "false" : (base === "chr") ? "(char) 0" : (["int","lng","sht","byt","sbt","ush","uin","ulg","num","dbl","flt","dec"].indexOf(base) >= 0) ? "0" : "null";
    return tType(p.type, lang) + " " + safeName(p.name, lang) + " = " + jd + ";";
  }
  /* Step 16 fix: one var-types walk per file (all targets use its
     kinds; C# / Java also use its list elems), and the hoisted
     declarations for block-first-assigned variables, emitted at
     the top of the body in the C# / Java / JavaScript branches
     (Python needs no declarations). The names are marked declared
     up front so no later assignment redeclares them. */
  var varTypes = collectVarTypes(file, ctx);
  ctx.varTypes = varTypes.kinds;
  ctx.listElems = varTypes.elems;
  var hoisted = lang === "py" ? [] : collectHoisted(file, ctx);
  hoisted.forEach(function (h) { ctx.declared[h.name] = true; });
  function emitBody(ind) {
    /* sys.random with no seed (Dec 12, 2026): the unseeded
       definition is the one impure boundary — it calls the seeded
       overload with the target's native current time in
       milliseconds as the initial seed, mirroring the
       interpreter's host intercept. Java / C# reduce the
       millisecond count mod 2147483646 first because their seeded
       parameter is a 32-bit int that cannot hold it; the seeded
       normalisation makes the resulting state identical to
       seeding with the full count. The seeded and range
       definitions emit no time call at all. If the seeded overload
       is not in the registry (the file was edited), the body emits
       as written. */
    if (file.id === "sys.random" && file.inPorts.length === 0 && registry && registry[file.id] && registry[file.id].overloads) {
      var seededIdx = -1;
      registry[file.id].overloads.forEach(function (e, i) {
        if (e.inPorts.length === 1 && e.inPorts[0].name === "seed") seededIdx = i;
      });
      if (seededIdx >= 0) {
        var seededCopy = {};
        Object.keys(registry[file.id].overloads[seededIdx]).forEach(function (k) { seededCopy[k] = registry[file.id].overloads[seededIdx][k]; });
        seededCopy._ovIdx = seededIdx;
        var timeExpr = lang === "js" ? "Date.now()"
          : lang === "py" ? "int(time.time() * 1000)"
          : lang === "java" ? "(int) (System.currentTimeMillis() % 2147483646L)"
          : "(int) (DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() % 2147483646L)";
        em.add("return " + callName(seededCopy, lang) + "(" + timeExpr + ")" + (lang === "py" ? "" : ";"), sigLine, ind);
        return;
      }
    }
    if (ctx.copyIn.length) {
      var seenDecl = lang === "py" ? "_cs_seen = {}"
        : lang === "js" ? "const _csSeen = new Map();"
        : lang === "java" ? "java.util.IdentityHashMap<Object, Object> _csSeen = new java.util.IdentityHashMap<>();"
        : "var _csSeen = new System.Collections.Generic.Dictionary<object, object>(System.Collections.Generic.ReferenceEqualityComparer.Instance);";
      em.add(seenDecl, sigLine, ind);
      ctx.copyIn.forEach(function (cp) {
        var nm = safeName(cp.name, lang);
        var line = lang === "py" ? nm + " = cs_copy_in(" + nm + ", _cs_seen)"
          : lang === "js" ? nm + " = csCopyIn(" + nm + ", _csSeen);"
          : lang === "java" ? nm + " = (" + tType(cp.type, "java") + ") CsCopy.copyIn(" + nm + ", _csSeen);"
          : nm + " = CsCopy.CopyIn(" + nm + ", _csSeen);";
        em.add(line, sigLine, ind);
      });
    }
    if (!ctx.prevHost) { emitBlock(file.body, em, ctx, ind); return; }
    /* The fall-off snapshot write is skipped when the body ends
       in a bare ret (that ret writes before returning) — an
       unreachable write after it would not compile in Java/C#. */
    var lastStmt = file.body[file.body.length - 1];
    var fallOffWrite = ctx.usesPrev && !(lastStmt && lastStmt.t === "ret");
    var idLit = JSON.stringify(file.id);
    if (lang === "py") {
      em.add("_prev_key = prev_host_enter(" + idLit + ")", sigLine, ind);
      if (ctx.usesPrev) em.add("prev = prev_host_read(_prev_key)", sigLine, ind);
      em.add("try:", sigLine, ind);
      emitBlock(file.body, em, ctx, ind + 1);
      if (fallOffWrite) em.add(prevWriteEmit(ctx), sigLine, ind + 1);
      em.add("finally:", sigLine, ind);
      em.add("prev_host_exit()", sigLine, ind + 1);
      return;
    }
    if (lang === "js") {
      em.add("const _prevKey = prevHostEnter(" + idLit + ");", sigLine, ind);
      if (ctx.usesPrev) em.add("const prev = prevHostRead(_prevKey);", sigLine, ind);
      em.add("try {", sigLine, ind);
      emitBlock(file.body, em, ctx, ind + 1);
      if (fallOffWrite) em.add(prevWriteEmit(ctx), sigLine, ind + 1);
      em.add("} finally { prevHostExit(); }", sigLine, ind);
      return;
    }
    if (lang === "java") {
      em.add("String _prevKey = PrevHost.enter(" + idLit + ");", sigLine, ind);
      if (ctx.usesPrev) em.add("Map<String, Object> prev = PrevHost.read(_prevKey);", sigLine, ind);
      em.add("try {", sigLine, ind);
      emitBlock(file.body, em, ctx, ind + 1);
      if (fallOffWrite) em.add(prevWriteEmit(ctx), sigLine, ind + 1);
      em.add("} finally { PrevHost.exit(); }", sigLine, ind);
      return;
    }
    em.add("var _prevKey = PrevHost.Enter(" + idLit + ");", sigLine, ind);
    if (ctx.usesPrev) em.add("var prev = PrevHost.Read(_prevKey);", sigLine, ind);
    em.add("try {", sigLine, ind);
    emitBlock(file.body, em, ctx, ind + 1);
    if (fallOffWrite) em.add(prevWriteEmit(ctx), sigLine, ind + 1);
    em.add("} finally { PrevHost.Exit(); }", sigLine, ind);
  }
  var multi = file.outPorts.length > 1;
  var resultName = file.name + "Result";
  var sigLine = 2;
  if (lang === "cs") {
    em.add("// Transpiled from CShort: " + file.id + " (" + file.kind + ")", 1, 0);
    em.add("using System;", 1, 0);
    em.add("using System.Collections.Generic;", null, 0);
    em.add("using System.Dynamic;", null, 0);
    em.add("", null, 0);
    HELP.cs.forEach(function (l) { em.add(l, null, 0); });
    if (ctx.prevHost) PREV_HELP.cs.forEach(function (l) { em.add(l, null, 0); });
    if (ctx.askHost) ASK_HELP.cs.forEach(function (l) { em.add(l, null, 0); });
    if (ctx.copyHost) COPY_HELP.cs.forEach(function (l) { em.add(l, null, 0); });
    em.add("", null, 0);
    var wcs2 = openWrapper(em, file, lang, 1);
    var wind = wcs2.ind;
    var ret = file.outPorts.length === 0 ? "void" : multi ? "(" + file.outPorts.map(function (p) { return tType(p.type, lang) + " " + safeName(p.name, lang); }).join(", ") + ")" : tType(file.outPorts[0].type, lang);
    var params = file.inPorts.map(function (p) { var d = literalDefault(p, ctx); return paramType(p, lang) + " " + safeName(p.name, lang) + (d !== null ? " = " + d : ""); }).join(", ");
    if (file.className) params = tType(primClassOf(file) || file.clsId, lang) + " ths" + (params ? ", " + params : "");
    em.add("public static " + ret + " " + defName(file, lang) + "(" + params + ") {", sigLine, wind);
    ctx.csListElem = ctx.listElems;
    ctx.csRetListElem = collectRetListElems(file);
    hoisted.forEach(function (h) { em.add(hoistDeclText(h, ctx), sigLine, wind + 1); });
    outDecls.forEach(function (p) { em.add(outDeclText(p), sigLine, wind + 1); });
    emitBody(wind + 1);
    em.add("}", sigLine, wind);
    wcs2.close();
  } else if (lang === "py") {
    em.add("# Transpiled from CShort: " + file.id + " (" + file.kind + ")", 1, 0);
    em.add("import csv, io", null, 0);
    /* The unseeded sys.random definition reads the native clock. */
    if (file.id === "sys.random" && file.inPorts.length === 0) em.add("import time", null, 0);
    em.add("from typing import NamedTuple, Any", null, 0);
    em.add("from decimal import Decimal", null, 0);
    em.add("", null, 0);
    HELP.py.forEach(function (l) { em.add(l, null, 0); });
    if (ctx.prevHost) PREV_HELP.py.forEach(function (l) { em.add(l, null, 0); });
    if (ctx.askHost) ASK_HELP.py.forEach(function (l) { em.add(l, null, 0); });
    if (ctx.copyHost) COPY_HELP.py.forEach(function (l) { em.add(l, null, 0); });
    if (multi) {
      em.add("class " + resultName + "(NamedTuple):", sigLine, 0);
      file.outPorts.forEach(function (p) { em.add(p.name + ": " + tType(p.type, lang), sigLine, 1); });
      em.add("", null, 0);
    }
    /* Phase 3, piece 2: batch records for `all` callees (same
       records as the Java branch, as NamedTuples). Needed even
       when this file is single-out and defines no Result class
       of its own. */
    batchEntries.forEach(function (e) {
      var nm = batchNameById[e.id];
      em.add("class " + nm + "(NamedTuple):", sigLine, 0);
      e.outPorts.forEach(function (p) { em.add(p.name + ": " + tType("lst " + p.type, lang), sigLine, 1); });
      em.add("", null, 0);
    });
    var retA = file.outPorts.length === 0 ? "None" : multi ? resultName : tType(file.outPorts[0].type, lang);
    var pparams = file.inPorts.map(function (p) { var d = literalDefault(p, ctx); return safeName(p.name, lang) + ": " + tType(p.type, lang) + (d !== null ? " = " + d : ""); }).join(", ");
    if (file.className) pparams = "ths: " + (primClassOf(file) ? tType(file.className, lang) : "dict") + (pparams ? ", " + pparams : "");
    em.add("def " + defName(file, lang) + "(" + pparams + ") -> " + retA + ":", sigLine, 0);
    outDecls.forEach(function (p) { em.add(outDeclText(p), sigLine, 1); });
    if (!file.body.length && !outDecls.length) em.add("pass", sigLine, 1);
    emitBody(1);
  } else if (lang === "java") {
    em.add("// Transpiled from CShort: " + file.id + " (" + file.kind + ")", 1, 0);
    var pkg2 = javaPackageLine(file);
    if (pkg2) em.add(pkg2, 1, 0);
    em.add("import java.util.*;", null, 0);
    em.add("", null, 0);
    HELP.java.forEach(function (l) { em.add(l, null, 0); });
    if (ctx.prevHost) PREV_HELP.java.forEach(function (l) { em.add(l, null, 0); });
    if (ctx.askHost) ASK_HELP.java.forEach(function (l) { em.add(l, null, 0); });
    if (ctx.copyHost) COPY_HELP.java.forEach(function (l) { em.add(l, null, 0); });
    em.add("", null, 0);
    var wj2 = openWrapper(em, file, lang, 1);
    if (multi) em.add("public record " + resultName + "(" + file.outPorts.map(function (p) { return tType(p.type, lang) + " " + safeName(p.name, lang); }).join(", ") + ") {}", sigLine, 1);
    /* Phase 3, piece 1: one batch record per distinct `all` callee in
       this file. Each out port is widened by exactly one list level
       (spec §13: lst int -> List<Integer>, lst row -> List<List<Row>>),
       so the `all` assembly in emitAll type-checks, while the
       callee's single-call record — and every single call — is
       untouched. Defined here, in the calling file's class, so a
       cross-namespace `all` call needs no reference into the
       callee's class. */
    batchEntries.forEach(function (e) {
      var nm = batchNameById[e.id];
      em.add("public record " + nm + "(" + e.outPorts.map(function (p) { return tType("lst " + p.type, lang) + " " + p.name; }).join(", ") + ") {}", sigLine, 1);
    });
    file.inPorts.forEach(function (p) { var d = literalDefault(p, ctx); if (d !== null) em.add("// Java has no default parameters: " + p.name + " defaults to " + d + " in CShort — callers pass it explicitly.", sigLine, 1); });
    ctx.javaListElem = ctx.listElems;
    var jret = file.outPorts.length === 0 ? "void" : multi ? resultName : tType(file.outPorts[0].type, lang);
    var jparams = file.inPorts.map(function (p) { return paramType(p, lang) + " " + safeName(p.name, lang); }).join(", ");
    if (file.className) jparams = (primClassOf(file) ? tType(file.className, lang) : "Map<String, Object>") + " ths" + (jparams ? ", " + jparams : "");
    em.add("public static " + jret + " " + defName(file, lang) + "(" + jparams + ") {", sigLine, 1);
    hoisted.forEach(function (h) { em.add(hoistDeclText(h, ctx), sigLine, 2); });
    outDecls.forEach(function (p) { em.add(outDeclText(p), sigLine, 2); });
    emitBody(2);
    em.add("}", sigLine, 1);
    wj2.close();
  } else {
    em.add("// Transpiled from CShort: " + file.id + " (" + file.kind + ")", 1, 0);
    HELP.js.forEach(function (l) { em.add(l, null, 0); });
    if (ctx.prevHost) PREV_HELP.js.forEach(function (l) { em.add(l, null, 0); });
    if (ctx.askHost) ASK_HELP.js.forEach(function (l) { em.add(l, null, 0); });
    if (ctx.copyHost) COPY_HELP.js.forEach(function (l) { em.add(l, null, 0); });
    em.add("", null, 0);
    var jsparams = file.inPorts.map(function (p) { var d = literalDefault(p, ctx); return safeName(p.name, lang) + (d !== null ? " = " + d : ""); }).join(", ");
    if (file.className) jsparams = "ths" + (jsparams ? ", " + jsparams : "");
    em.add("function " + defName(file, lang) + "(" + jsparams + ") {", sigLine, 0);
    hoisted.forEach(function (h) { em.add(hoistDeclText(h, ctx), sigLine, 1); });
    outDecls.forEach(function (p) { em.add(outDeclText(p), sigLine, 1); });
    emitBody(1);
    em.add("}", sigLine, 0);
  }
  var res = em.result();
  res.lang = lang;
  res.fileId = file.id;
  return res;
}
