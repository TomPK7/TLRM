
    "use strict";
    /* ============================================================
       LAYER 1 — LANGUAGE CORE
       Responsibility: the CShort tokeniser, parser, and AST —
       tokenizeLine, splitLines, the expression parser (EP), the
       statement / file parser, and parseFile. Shared by
       everything above it.
       Boundary: pure and storage-free. No DOM access, no storage
       access, no UI code. Source text in, AST out (or a CSError
       carrying the CShort source line) — it can be tested in
       isolation.
       ============================================================ */

    /* Decisions 10 + 11 + better debug messages: a CSError may
       carry a stage ("parse" — the file could not be read;
       "check" — it reads, but a declaration, name, or type does
       not line up; "run" — it ran and failed partway), the
       offending token and its column on the line (for the caret
       in the Run panel), what was expected vs. what was found,
       and a likely-fix hint. Every field is optional: older
       throw sites keep working with just (message, line). */
    function CSError(message, line, opts) {
      var e = new Error(message);
      e.isCSError = true;
      e.csLine = line || null;
      if (opts) {
        if (opts.stage) e.stage = opts.stage;
        if (opts.token != null) e.csToken = opts.token;
        if (opts.col != null) e.csCol = opts.col;
        if (opts.hint) e.hint = opts.hint;
        if (opts.expected) e.expected = opts.expected;
        if (opts.found) e.found = opts.found;
        if (opts.fileId) e.fileId = opts.fileId;
      }
      return e;
    }

    /* ---------------- Decision 8: case rules ----------------
       Names are case-sensitive and may mix case in every naming
       context (namespace, mapp / pipp, class, variable, port,
       field): Test.HelloWorld and test.helloworld are two
       different mapps, and Card vs card stays meaningful. Syntax
       is case-insensitive: every keyword, type name, and
       operator-word below parses the same in any case, so a phone
       keyboard autocapitalising the first word of a line (Ns,
       Mapp, In, Str, App, AS, D / B) is accepted. The tokeniser
       enforces the split: a word whose lowercase form is a syntax
       word is emitted in its canonical lowercase form, and every
       other word is emitted exactly as typed — so the parser,
       checker, registry, and transpilers below never fold case
       themselves, and a name is never folded either. String
       literals stay case-sensitive (handled before words below).
       A word that spells a syntax word in any case IS that syntax
       word — names colliding with keywords stay reserved, as in
       any language with case-insensitive keywords. `.len` is
       syntax (boundary definition), so len is in the set and
       txt.Len reads the length; library method names (split,
       parse, …) are names, not syntax, and stay case-sensitive. */
    var CS_SYNTAX_WORDS = {};
    ("ns mapp pipp cls parm imp run sav ask prev in out use get choice " +
     "pub pri pro itl ret thr brk ctn if els feh for whl try cth fin swi cas def " +
     "new row d b q p u n cm dt at where wth inc dec app prp pop pul all not as is to opt " +
     "or and nco eq neq lt gt lte gte ad sb mu dv mod ada sba mua dva mda " +
     "tru true fal false nul null cmt qu ths len " +
     "str string chr int lng sht byt sbt ush uin ulg num dbl flt dec bln bool lst dct any obj var dyn non fil"
    ).split(" ").forEach(function (w) { CS_SYNTAX_WORDS[w] = true; });

    /* The one name rule (Decision 8), shared identically by
       create (+ New), rename, the checkers, and sync import:
       a name part starts with a letter and uses only letters,
       digits, and underscores — mixed case allowed. A full name
       is such parts joined by dots: ns.name, a.b.name (nested
       namespace a.b), a.b.Class, a.b.Class.method. */
    var CS_NAME_PART = /^[A-Za-z][A-Za-z0-9_]*$/;
    function csNamePartOk(s) { return typeof s === "string" && CS_NAME_PART.test(s); }

    /* ---------------- Decision 9 + nested namespaces ----------------
       The default namespace is "user". A mapp / pipp / cls file
       with no ns line is in the default namespace: its internal
       identity is still the full ns.name (a file whose header is
       just "mapp count_words" IS user.count_words), and the full
       name is what is stored on disk, in bundles, and in sync —
       the short name is only how it is shown and how it can be
       called. parseFile records nsImplicit on such a file so the
       UI can say it is in the default namespace.
       Nested namespaces (Decision 4, built Dec 12, 2026): the ns
       line joins namespace segments with dt (alpha) or dots —
       ns a dt b is namespace a.b, ns a dt b dt c is a.b.c, any
       depth. A method mapp's ns line then states its class as a
       separate space-separated word: ns a dt b Card is a method
       on a.b.Card, full name a.b.Card.<mapp>. The dt/space
       distinction is the whole disambiguation: ns a dt b + mapp
       foo is the plain mapp a.b.foo, while ns a Card + mapp label
       is the method a.Card.label. A cls file's ns line is the
       namespace only (ns a dt b + cls Card = a.b.Card).
       Resolution order for an unqualified call (Tom, Dec 12,
       2026 — exactly this): the calling file's own namespace
       first, then its parent, up the chain, then the default
       namespace "user" last. In a.b.c: a.b.c.name, then a.b.name,
       then a.name, then user.name. Each level is checked in
       turn, so the nearest definition shadows the rest — there
       is no same-level ambiguity to break (one file per full
       name). If no level has it but library files with that
       short name exist elsewhere, the call is an error naming
       the candidates — never a guess. A partially qualified
       call (b.foo from inside a) first tries the name exactly
       as written (b.foo, the pre-nesting meaning), then relative
       to the calling namespace chain (a.b.foo, then parents),
       then under user. Fully qualified calls work from anywhere,
       unchanged. resolveUnqualified / resolveCallParts are the
       one rule, shared by the interpreter (evalCall), the
       transpiler (findEntry), the checker, the parm runner, and
       the Library dependency checkers. */
    var DEFAULT_NS = "user";
    function nsChainOf(ns) {
      /* [own, parent, ..., root] — the outward walk. */
      if (!ns || typeof ns !== "string") return [];
      var parts = ns.split("."), out = [];
      for (var i = parts.length; i >= 1; i--) out.push(parts.slice(0, i).join("."));
      return out;
    }
    function namespaceOfId(id) {
      /* Root segment only — an id alone cannot say where the
         namespace ends and the class/name begins (a.b.foo is a
         plain mapp in a.b or a method on a.b). Callers that need
         the real namespace parse the file and read entry.ns. */
      if (!id || typeof id !== "string") return null;
      var i = id.indexOf(".");
      return i < 0 ? null : id.slice(0, i);
    }
    function shortNameFor(id, parsed) {
      /* Dec 14, 2026 (Tom): every namespace — single, nested, or
         the default user — displays the same way: short name in
         the name, namespace on a badge. A method keeps its class
         in the short name (Card.label, badge cards; str.split,
         badge sys). Unparsed ids keep the full name: an id alone
         cannot say where namespace ends and class begins. */
      if (!id || typeof id !== "string") return id;
      if (parsed && parsed.name)
        return parsed.className ? parsed.className + "." + parsed.name : parsed.name;
      if (!parsed && id.indexOf(DEFAULT_NS + ".") === 0 && id.split(".").length === 2)
        return id.slice(DEFAULT_NS.length + 1);
      return id;
    }
    function displayNameFor(id, parsed) {
      var ns = parsed && parsed.ns ? parsed.ns : namespaceOfId(id);
      var isDefault = parsed ? parsed.ns === DEFAULT_NS
        : (ns === DEFAULT_NS && String(id).split(".").length === 2);
      return { full: id, short: shortNameFor(id, parsed), ns: ns, isDefault: isDefault };
    }
    /* The ns line that states a class, for error hints:
       a.b.Card -> "ns a dt b Card", cards.Card -> "ns cards Card". */
    function nsLineForClassId(clsId) {
      var parts = String(clsId).split(".");
      return "ns " + parts.slice(0, -1).join(" dt ") + " " + parts[parts.length - 1];
    }
    /* Callable entries with this short name: plain mapp / pipp
       files only — not classes (not callable) and not class
       methods (they need a receiver, so they are never the
       meaning of an unqualified call). */
    function unqualifiedCandidates(registry, name) {
      var out = [];
      if (!registry) return out;
      Object.keys(registry).forEach(function (id) {
        var e = registry[id];
        if (e && e.kind !== "cls" && !e.className && e.name === name) out.push(id);
      });
      out.sort();
      return out;
    }
    function callableEntry(registry, id) {
      var e = registry ? registry[id] : null;
      return (e && e.kind !== "cls") ? e : null;
    }
    function resolveUnqualified(registry, name, callerNs) {
      if (registry) {
        var chain = nsChainOf(callerNs);
        if (chain.indexOf(DEFAULT_NS) < 0) chain.push(DEFAULT_NS);
        for (var i = 0; i < chain.length; i++) {
          var id = chain[i] + "." + name;
          var e = callableEntry(registry, id);
          if (e && !e.className) return { id: id, candidates: [id] };
        }
      }
      return { id: null, candidates: unqualifiedCandidates(registry, name) };
    }
    /* One call-resolution rule for every dotted spelling.
       parts is the callee chain split on dots. Returns
       { id, entry } or { id: null, candidates } (candidates only
       meaningful for a bare name). No suffix guessing: x.demo.foo
       no longer means demo.foo — with nested namespaces the
       suffix could be a different file (b.c.foo vs a.b.c.foo),
       so a dotted call means its full name, a relative name
       under the caller's chain, or nothing. */
    function resolveCallParts(registry, parts, callerNs) {
      if (!registry || !parts || !parts.length) return { id: null, entry: null, candidates: [] };
      if (parts.length === 1) {
        var uq = resolveUnqualified(registry, parts[0], callerNs);
        return { id: uq.id, entry: uq.id ? registry[uq.id] : null, candidates: uq.candidates };
      }
      var written = parts.join(".");
      var exact = callableEntry(registry, written);
      if (exact) return { id: written, entry: exact, candidates: [written] };
      var chain = nsChainOf(callerNs);
      if (chain.indexOf(DEFAULT_NS) < 0) chain.push(DEFAULT_NS);
      for (var i = 0; i < chain.length; i++) {
        var id = chain[i] + "." + written;
        var e = callableEntry(registry, id);
        if (e) return { id: id, entry: e, candidates: [id] };
      }
      return { id: null, entry: null, candidates: [] };
    }
    /* A class reference (new Player(), a Player / lst Player
       type) resolves the same way an unqualified call does: exact
       full name first, then relative to the caller's namespace
       chain, then user. Returns the class entry or null. */
    function resolveClassEntry(registry, classId, callerNs) {
      if (!registry || !classId) return null;
      var exact = registry[classId];
      if (exact && exact.kind === "cls") return exact;
      var chain = nsChainOf(callerNs);
      if (chain.indexOf(DEFAULT_NS) < 0) chain.push(DEFAULT_NS);
      for (var i = 0; i < chain.length; i++) {
        var e = registry[chain[i] + "." + classId];
        if (e && e.kind === "cls") return e;
      }
      return null;
    }
    function unqualifiedProblemText(name, callerNs, candidates) {
      if (candidates.length > 1)
        return "'" + name + "' is ambiguous — it could mean " + candidates.join(" or ") + ". Write the full name to say which one you mean.";
      var chain = nsChainOf(callerNs);
      if (chain.indexOf(DEFAULT_NS) < 0) chain.push(DEFAULT_NS);
      var looked = chain.map(function (n) { return "'" + n + "'"; }).join(", then ");
      if (candidates.length === 1)
        return "'" + name + "' is not in " + looked + " — it exists as " + candidates[0] + "; write " + candidates[0] + "(...) to call it.";
      return "'" + name + "' is not a mapp in the library, and not a member call";
    }

    /* ---------------- tokenizer (per line) ---------------- */
    function tokenizeLine(text, lineNo) {
      var toks = [], i = 0, n = text.length;
      while (i < n) {
        var c = text[i], st = i;
        if (c === " " || c === "\t" || c === "\r") { i++; continue; }
        if (c === "#") break;
        if (c === "\"") {
          var s = "", j = i + 1, closed = false;
          while (j < n) {
            var ch = text[j];
            if (ch === "\\" && j + 1 < n) {
              var nx = text[j + 1];
              s += nx === "n" ? "\n" : nx === "t" ? "\t" : nx === "r" ? "\r" : nx === "\"" ? "\"" : nx === "\\" ? "\\" : nx;
              j += 2;
            } else if (ch === "\"") { closed = true; j++; break; }
            else { s += ch; j++; }
          }
          if (!closed) throw CSError("Unterminated string", lineNo);
          toks.push({ type: "str", value: s, col: st });
          i = j; continue;
        }
        if (/[0-9]/.test(c)) {
          var num = "";
          while (i < n && /[0-9_]/.test(text[i])) { if (text[i] !== "_") num += text[i]; i++; }
          if (text[i] === "." && /[0-9]/.test(text[i + 1] || "")) {
            num += "."; i++;
            while (i < n && /[0-9]/.test(text[i])) { num += text[i]; i++; }
          }
          toks.push({ type: "num", value: parseFloat(num), col: st });
          continue;
        }
        if (/[A-Za-z_]/.test(c)) {
          var w = "";
          while (i < n && /[A-Za-z0-9_]/.test(text[i])) { w += text[i]; i++; }
          var lw = w.toLowerCase();
          if (lw === "qu") {
            var rest = text.slice(i);
            var m = rest.match(/^([\s\S]*?)\bqu\b/i);
            if (!m) throw CSError("qu string is missing its closing qu", lineNo);
            toks.push({ type: "str", value: m[1].trim(), col: st });
            i += m[0].length; continue;
          }
          if (lw === "cmt" && toks.length === 0) break; /* alpha comment */
          /* Decision 8: syntax words normalise to lowercase;
             names pass through exactly as typed. */
          toks.push({ type: "word", value: CS_SYNTAX_WORDS[lw] ? lw : w, col: st });
          continue;
        }
        var two = text.substr(i, 2);
        if (["==", "!=", ">=", "<=", "+=", "-=", "*=", "/=", "%=", "++", "--", "?.", "..", "&&", "||", "??"].indexOf(two) >= 0) {
          toks.push({ type: "sym", value: two, col: st }); i += 2; continue;
        }
        if ("()[]{},:.=<>+-*/%!".indexOf(c) >= 0) { toks.push({ type: "sym", value: c, col: st }); i++; continue; }
        throw CSError("Unexpected character '" + c + "'", lineNo);
      }
      return toks;
    }

    /* ---------------- Decision 22: paired brackets ----------------
       One rule, two forms: paired brackets define a block/scope.
       Expression brackets — ( ) / [ ] / { } and the alpha
       q/p, u/n, d/b — join lines: inside them a newline is
       whitespace, so a call's arguments, a list's items, or a
       row's fields can each sit on their own line (block calls).
       Bracket blocks — { … } / d … b after a block header
       (if / els, feh, whl, for, try / cth / fin, swi / cas /
       def, a class get) — define the block by its brackets
       instead of by indentation; indentation still works, and
       the two mix (a bracket block holding an indented block,
       an indented block holding a bracket block). Inside a
       bracket block statements are still one per line and
       nesting is nested brackets.
       The work is contained here and in the block parser below:
       splitLines hands the existing statement parser logical
       lines — an expression statement merged across its physical
       lines (first line's number and indent), a block header
       segment ending in its opener, the statements inside, and
       a lone closer segment — so the AST is identical to the
       single-line / indented form and the checker, interpreter,
       and transpilers need no changes. Brackets inside string
       literals never count: the tokeniser already made them one
       str token. An unbalanced bracket errors here, naming the
       line where it opened, instead of swallowing lines.
       { } / d…b is told apart by position: after new (or
       new row) it is a row literal, an expression; after a
       block header it is a bracket block. The alpha bracket
       words are syntax (Decision 8: a name colliding with a
       syntax word is reserved), but the positions where the
       parser has always read them as names keep working —
       declarations (in int n, out int d, a typed local, a loop
       or catch variable, a get / mapp / cls name), a member
       (r.n), a named argument or row field (n: 1, n as 1), an
       assignment target (n as 1) — so existing files with
       single-letter ports named n / d / b parse unchanged.
       Each token is marked bracketRole ("open" / "close" /
       null) as it is classified, so splitTopLevel counts the
       brackets this layer recognised, not every q/u/p/n word. */
    function splitLines(src) {
      var raw = String(src).replace(/\r\n?/g, "\n").split("\n"), phys = [];
      for (var k = 0; k < raw.length; k++) {
        var line = raw[k];
        var lead = line.match(/^[ \t]*/)[0];
        var indent = 0;
        for (var q0 = 0; q0 < lead.length; q0++) indent += lead[q0] === "\t" ? 2 : 1;
        var toks0 = tokenizeLine(line, k + 1);
        if (!toks0.length) continue;
        phys.push({ indent: Math.round(indent / 2), toks: toks0, lineNo: k + 1, raw: line.trim(), text: line });
      }

      var HEADERS = { if: 1, els: 1, feh: 1, whl: 1, for: 1, try: 1, cth: 1, fin: 1, swi: 1, cas: 1, def: 1, get: 1 };
      var NAME_BEFORE = { feh: 1, cth: 1, get: 1, mapp: 1, pipp: 1, cls: 1, ns: 1, parm: 1, imp: 1, use: 1, new: 1 };
      var TYPE_BEFORE = { str: 1, string: 1, chr: 1, int: 1, lng: 1, sht: 1, byt: 1, sbt: 1, ush: 1, uin: 1, ulg: 1,
        num: 1, dbl: 1, flt: 1, dec: 1, bln: 1, bool: 1, lst: 1, dct: 1, any: 1, obj: 1, var: 1, dyn: 1, non: 1, fil: 1 };
      /* Words after which an operand (not a value) stands: a
         bracket word here is an opener or a name, never a closer
         of something before it. Type words are values for this
         purpose — q int p closes its cast group — and so are
         tru / fal / nul / ths and the postfix words. */
      var OPERAND_BEFORE = { if: 1, els: 1, feh: 1, whl: 1, for: 1, try: 1, cth: 1, fin: 1, swi: 1, cas: 1, def: 1, get: 1,
        in: 1, out: 1, use: 1, ret: 1, thr: 1, as: 1, is: 1, to: 1, cm: 1, dt: 1, at: 1, where: 1, wth: 1,
        and: 1, or: 1, nco: 1, eq: 1, neq: 1, lt: 1, gt: 1, lte: 1, gte: 1, ad: 1, sb: 1, mu: 1, dv: 1, mod: 1,
        ada: 1, sba: 1, mua: 1, dva: 1, mda: 1, not: 1, all: 1, app: 1, prp: 1, opt: 1, new: 1, row: 1,
        ns: 1, mapp: 1, pipp: 1, cls: 1, parm: 1, imp: 1, run: 1, sav: 1, ask: 1, pub: 1, pri: 1, pro: 1, itl: 1,
        q: 1, u: 1, d: 1 };
      var COMPOUND_WORDS = { ada: 1, sba: 1, mua: 1, dva: 1, mda: 1 };

      function isW(t, w) { return !!t && t.type === "word" && t.value === w; }
      function isS(t, s) { return !!t && t.type === "sym" && t.value === s; }
      function openerKind(t) {
        if (isS(t, "(") || isW(t, "q")) return "paren";
        if (isS(t, "[") || isW(t, "u")) return "square";
        if (isS(t, "{") || isW(t, "d")) return "brace";
        return null;
      }
      function closerKind(t) {
        if (isS(t, ")") || isW(t, "p")) return "paren";
        if (isS(t, "]") || isW(t, "n")) return "square";
        if (isS(t, "}") || isW(t, "b")) return "brace";
        return null;
      }
      function closerText(top) {
        if (top.kind === "paren") return top.alpha ? "p" : ")";
        if (top.kind === "square") return top.alpha ? "n" : "]";
        return top.alpha ? "b" : "}";
      }
      function unbalanced(top, foundTok, foundLine) {
        var want = closerText(top);
        throw CSError("Unbalanced bracket: '" + top.text + "' opened on line " + top.lineNo + " is never closed" +
          (foundTok ? " — '" + foundTok.value + "' on line " + foundLine + " does not close it" : "") +
          ". Add the matching '" + want + "' to close the '" + top.text + "' from line " + top.lineNo + ", or remove that '" + top.text + "'.",
          top.lineNo,
          { stage: "parse", token: top.text, col: top.col,
            expected: "'" + want + "' to close the '" + top.text + "' opened on line " + top.lineNo,
            found: foundTok ? "'" + foundTok.value + "' on line " + foundLine : "the end of the file",
            hint: "Inside paired brackets newlines are whitespace (Decision 22), so a missing '" + want + "' would swallow the lines after line " + top.lineNo + " — close the bracket where the block or expression ends." });
      }
      /* A value stands before this token (a name, a literal, a
         closer, a postfix word): a following q / u is a call /
         index opener, a following p / n / b is a closer. */
      function valueBefore(t) {
        if (!t) return false;
        if (t.type === "num" || t.type === "str") return true;
        if (t.type === "sym") return t.value === ")" || t.value === "]" || t.value === "}";
        /* A bracket word classified as a name is a value:
           feh i in d d and cas d { have their block opener
           after the name d, not after an opener. */
        if ((t.value === "q" || t.value === "u" || t.value === "d") && t.bracketRole === null) return true;
        return !OPERAND_BEFORE[t.value];
      }
      /* Next token says this bracket word is a name: a named
         argument / field (n: 1), a field or declaration or
         assignment (n as 1), a member or call on it (n.len,
         n app x, n inc) at the start of a statement. */
      function nameNext(next, atStart) {
        if (!next) return false;
        if (isS(next, ":") || isW(next, "to") || isW(next, "as") || isS(next, "=")) return true;
        if (!atStart) return false;
        if (isS(next, ".") || isW(next, "dt")) return true;
        if (next.type === "word" && (next.value === "app" || next.value === "prp" || next.value === "inc" ||
            next.value === "dec" || next.value === "at" || next.value === "wth" || next.value === "pop" ||
            next.value === "pul" || COMPOUND_WORDS[next.value])) return true;
        if (next.type === "sym" && COMPOUND_WORDS[next.value]) return true;
        return false;
      }
      /* At a statement start, an operator after a bracket word
         also says name (b + 1, b and x inside a block) — a block
         closer b is followed by els / cth / fin / cas / def, the
         next statement, or nothing, never by an operator. */
      function nameNextStart(next) {
        if (nameNext(next, true)) return true;
        if (!next) return false;
        if (next.type === "sym" && "+-*/%<>!".indexOf(next.value) >= 0) return true;
        return next.type === "word" && (next.value === "and" || next.value === "or" || next.value === "nco" ||
          next.value === "eq" || next.value === "neq" || next.value === "lt" || next.value === "gt" ||
          next.value === "lte" || next.value === "gte" || next.value === "ad" || next.value === "sb" ||
          next.value === "mu" || next.value === "dv" || next.value === "mod" || next.value === "is");
      }

      var out = [], stack = [], seg = null, pendingHeader = false;
      function top() { return stack.length ? stack[stack.length - 1] : null; }
      function inExpression() { var t = top(); return !!t && !t.block; }
      function startSeg(p) {
        seg = { indent: p.indent, toks: [], lineNo: p.lineNo, raw: p.raw, text: p.text,
                blockOpen: false, blockClose: false, headerWord: null };
        return seg;
      }
      function finishSeg() {
        if (!seg) return;
        if (seg.toks.length) {
          out.push(seg);
          pendingHeader = !!seg.headerWord && !seg.blockOpen && !seg.blockClose;
        }
        seg = null;
      }
      function addTok(p, t, role) {
        if (!seg) startSeg(p);
        t.bracketRole = role || null;
        if (!seg.toks.length && t.type === "word" && HEADERS[t.value]) seg.headerWord = t.value;
        if (seg.toks.length === 2 && t.type === "word" && (t.value === "whl" || t.value === "feh" || t.value === "for") &&
            seg.toks[0].type === "word" && ((seg.toks[1].type === "sym" && seg.toks[1].value === "=") || (seg.toks[1].type === "word" && seg.toks[1].value === "as")))
          seg.headerWord = t.value;
        seg.toks.push(t);
      }
      /* Is this { / d in block position? The segment is a block
         header and a complete header stands before the bracket:
         a value (if x, cas 1, cth err, get foo, feh x in xs),
         or a header that takes no condition (try, fin, def, a
         plain els). `if d` / `feh x in d` / `cas d` keep their
         d as the condition / list / value name — an operand
         stands before it, so it is not a block opener. */
      function isLoopStepSeg() {
        if (!seg || seg.toks.length < 5) return false;
        var t = seg.toks;
        return t[0].type === "word" && ((t[1].type === "sym" && t[1].value === "=") || (t[1].type === "word" && t[1].value === "as")) &&
          t[2].type === "word" && (t[2].value === "whl" || t[2].value === "feh" || t[2].value === "for") &&
          ((t[3].type === "sym" && t[3].value === "(") || (t[3].type === "word" && t[3].value === "q"));
      }
      function blockPosition(prev) {
        if (isLoopStepSeg() && !inExpression() && valueBefore(prev)) return true;
        if (!seg || !seg.headerWord || inExpression()) return false;
        if (valueBefore(prev)) return true;
        return seg.toks.length === 1 &&
          (seg.headerWord === "try" || seg.headerWord === "fin" || seg.headerWord === "def" || seg.headerWord === "els");
      }

      for (var pi = 0; pi < phys.length; pi++) {
        var p = phys[pi];
        for (var ti = 0; ti < p.toks.length; ti++) {
          var t = p.toks[ti];
          var next = ti + 1 < p.toks.length ? p.toks[ti + 1]
            : (pi + 1 < phys.length ? phys[pi + 1].toks[0] : null);
          var nextSameLine = ti + 1 < p.toks.length;
          var prev = seg && seg.toks.length ? seg.toks[seg.toks.length - 1] : null;
          var prev2 = seg && seg.toks.length > 1 ? seg.toks[seg.toks.length - 2] : null;
          var atStart = !seg || !seg.toks.length;
          var ok = openerKind(t), ck = closerKind(t);

          if (ok && t.type === "sym") {
            var symBlock = false, symRow = false;
            if (ok === "brace") {
              symRow = isW(prev, "new") || (isW(prev, "row") && isW(prev2, "new"));
              symBlock = !symRow && !inExpression() &&
                (blockPosition(prev) || (atStart && p.toks.length === 1) || (atStart && pendingHeader));
            }
            stack.push({ kind: ok, block: symBlock, alpha: false, text: t.value, lineNo: p.lineNo, col: t.col,
                         emptyOk: ok === "paren" ? valueBefore(prev) : ok === "square" ? !valueBefore(prev) : (symRow || symBlock),
                         subtype: ok === "paren" ? (valueBefore(prev) ? "call" : "group")
                                : ok === "square" ? (valueBefore(prev) ? "index" : "list")
                                : symBlock ? "block" : symRow ? "row" : "brace" });
            addTok(p, t, "open");
            if (symBlock) { seg.blockOpen = true; finishSeg(); }
            continue;
          }
          if (ok && t.type === "word") {
            /* q / u / d: a name in the positions listed above,
               a row opener after new, a block opener after a
               header, otherwise an expression opener. */
            var wordBlock = false, wordRow = false, wordName = false;
            if (isW(prev, "dt") || isS(prev, ".")) wordName = true;
            else if (ok === "brace" && (isW(prev, "new") || (isW(prev, "row") && isW(prev2, "new")))) wordRow = true;
            else if (nameNext(next, atStart)) wordName = true;
            else if (prev && prev.type === "word" && (NAME_BEFORE[prev.value] || TYPE_BEFORE[prev.value])) wordName = true;
            else if (ok === "brace") {
              if (!inExpression() && ((atStart && pendingHeader && p.toks.length === 1) || blockPosition(prev) ||
                  (atStart && pendingHeader && nextSameLine && !nameNextStart(next)))) wordBlock = true;
              else wordName = true; /* d is only ever a row or a block opener; elsewhere it is a name */
            }
            if (wordName) { addTok(p, t, null); continue; }
            stack.push({ kind: ok, block: wordBlock, alpha: true, text: t.value, lineNo: p.lineNo, col: t.col,
                         emptyOk: ok === "paren" ? valueBefore(prev) : ok === "square" ? !valueBefore(prev) : (wordRow || wordBlock),
                         subtype: ok === "paren" ? (valueBefore(prev) ? "call" : "group")
                                : ok === "square" ? (valueBefore(prev) ? "index" : "list")
                                : wordBlock ? "block" : "row" });
            addTok(p, t, "open");
            if (wordBlock) { seg.blockOpen = true; finishSeg(); }
            continue;
          }
          if (ck && t.type === "sym") {
            var stop = top();
            if (!stop) {
              throw CSError("Unbalanced bracket: '" + t.value + "' on line " + p.lineNo + " has no matching opening bracket. Remove it, or add the opening bracket it was meant to close.",
                p.lineNo,
                { stage: "parse", token: t.value, col: t.col, expected: "a statement, or a block header",
                  found: "'" + t.value + "' with nothing open to close",
                  hint: "A closing bracket closes the nearest open bracket (Decision 22) — check the block or expression above line " + p.lineNo + " for its opener." });
            }
            if (stop.kind !== ck) unbalanced(stop, t, p.lineNo);
            stack.pop();
            if (stop.block) {
              finishSeg();
              startSeg(p);
              addTok(p, t, "close");
              seg.blockClose = true;
              finishSeg();
            } else addTok(p, t, "close");
            continue;
          }
          if (ck && t.type === "word") {
            /* p / n / b: a closer only when it closes the nearest
               open bracket and a value (or an empty call / list /
               row / block, or the [] of items[] += x) stands
               before it. In operand position, after a dot, before
               a colon, at a statement start before as / app / a
               member dot, or with nothing of its kind open, it is
               a name — in int n and r.n keep working. */
            var wtop = top(), isCloser = false;
            if (wtop && wtop.kind === ck && !isW(prev, "dt") && !isS(prev, ".") &&
                !isS(next, ":") && !isW(next, "to") &&
                !(atStart && wtop.block && nextSameLine && nameNextStart(next))) {
              /* A b at a statement start inside its block is the
                 closer (b alone, b els d) unless an assignment /
                 member / operator follows it on the same line
                 (b as 1, b.len, b + 1), when it is a name. */
              if (atStart && wtop.block) isCloser = true;
              else if (valueBefore(prev)) isCloser = true;
              /* Trailing comma before an alpha closer: u "x" cm n
                 (Dec 17, 2026) — the n closes the list, it is
                 not an item named n after the comma. */
              else if (prev && ((prev.type === "sym" && prev.value === ",") ||
                       (prev.type === "word" && prev.value === "cm"))) isCloser = true;
              else if (prev && openerKind(prev) === ck) {
                if (wtop.subtype === "index" && (isW(next, "ada") || isS(next, "+="))) isCloser = true;
                else if (wtop.emptyOk && (wtop.alpha || !nameNext(next, true) &&
                    !isS(next, ",") && !isW(next, "cm") &&
                    !(next && next.type === "word" && (next.value === "and" || next.value === "or" || next.value === "nco" ||
                      next.value === "eq" || next.value === "neq" || next.value === "lt" || next.value === "gt" ||
                      next.value === "lte" || next.value === "gte" || next.value === "ad" || next.value === "sb" ||
                      next.value === "mu" || next.value === "dv" || next.value === "mod")) &&
                    !(next && next.type === "sym" && "+-*/%<>!".indexOf(next.value) >= 0))) isCloser = true;
              }
            }
            if (!isCloser) { addTok(p, t, null); continue; }
            stack.pop();
            if (wtop.block) {
              finishSeg();
              startSeg(p);
              addTok(p, t, "close");
              seg.blockClose = true;
              finishSeg();
            } else addTok(p, t, "close");
            continue;
          }
          addTok(p, t, null);
        }
        /* End of a physical line: inside expression brackets the
           statement continues on the next line (newlines are
           whitespace); otherwise the logical line ends here —
           inside a bracket block the next statement is the next
           line, one per line. */
        if (!inExpression()) finishSeg();
      }
      finishSeg();
      if (stack.length) unbalanced(top(), null, null);
      return out;
    }

    function splitTopLevel(toks) {
      var groups = [[]], depth = 0;
      /* Decision 22: tokens from splitLines carry the bracket
         role that layer recognised, so a port named n or a row
         field named d does not move the depth; unmarked tokens
         (none in the app today) keep the old word counting. */
      var marked = toks.length > 0 && "bracketRole" in toks[0];
      for (var i = 0; i < toks.length; i++) {
        var t = toks[i];
        if (marked) {
          if (t.bracketRole === "open") depth++;
          else if (t.bracketRole === "close" && depth > 0) depth--;
        } else {
          if (t.type === "sym" && (t.value === "(" || t.value === "[" || t.value === "{")) depth++;
          if (t.type === "word" && (t.value === "q" || t.value === "u")) depth++;
          if (t.type === "sym" && (t.value === ")" || t.value === "]" || t.value === "}")) { if (depth > 0) depth--; }
          if (t.type === "word" && (t.value === "p" || t.value === "n")) { if (depth > 0) depth--; }
        }
        if (depth === 0 && ((t.type === "sym" && t.value === ",") || (t.type === "word" && t.value === "cm"))) { groups.push([]); continue; }
        groups[groups.length - 1].push(t);
      }
      return groups.filter(function (g) { return g.length > 0; });
    }

    /* ---------------- expression parser ---------------- */
    var BINOPS = {
      "or": { op: "or", prec: 1 }, "||": { op: "or", prec: 1 },
      "and": { op: "and", prec: 2 }, "&&": { op: "and", prec: 2 },
      "nco": { op: "nco", prec: 2 }, "??": { op: "nco", prec: 2 },
      "eq": { op: "eq", prec: 3 }, "==": { op: "eq", prec: 3 },
      "neq": { op: "neq", prec: 3 }, "!=": { op: "neq", prec: 3 },
      "lt": { op: "lt", prec: 4 }, "<": { op: "lt", prec: 4 },
      "gt": { op: "gt", prec: 4 }, ">": { op: "gt", prec: 4 },
      "lte": { op: "lte", prec: 4 }, "<=": { op: "lte", prec: 4 },
      "gte": { op: "gte", prec: 4 }, ">=": { op: "gte", prec: 4 },
      "is": { op: "is", prec: 4 }, "as": { op: "as", prec: 4 },
      "ad": { op: "ad", prec: 5 }, "+": { op: "ad", prec: 5 },
      "sb": { op: "sb", prec: 5 }, "-": { op: "sb", prec: 5 },
      "mu": { op: "mu", prec: 6 }, "*": { op: "mu", prec: 6 },
      "dv": { op: "dv", prec: 6 }, "/": { op: "dv", prec: 6 },
      "mod": { op: "mod", prec: 6 }, "%": { op: "mod", prec: 6 }
    };

    /* Cast targets (Decision 7, sys-migration v2 §5a.4): `x as type`
       (alpha) and `(type) x` (desktop) are the same Cast node
       ({ t: "cast", expr, target }). Type names are reserved, so a
       word from this set after `as` — or inside a leading `( … )` —
       is always a type, never a variable. Aliases normalise to the
       canonical CShort spelling (string → str, bool → bln). `lst`
       is a cast target in its own right (lst as bln / lst as str);
       its element type, when written (as lst str), is ports syntax,
       not cast syntax, and is not consumed here. */
    var CAST_TYPE_WORDS = { str: "str", string: "str", chr: "chr",
      int: "int", lng: "lng", sht: "sht", byt: "byt", sbt: "sbt", ush: "ush", uin: "uin", ulg: "ulg",
      num: "num", dbl: "dbl", flt: "flt", dec: "dec",
      bln: "bln", bool: "bln", lst: "lst", row: "row", any: "any", obj: "any" };
    function castTargetAt(ep, off) {
      var tk = ep.peek(off);
      return tk && tk.type === "word" && CAST_TYPE_WORDS[tk.value] ? CAST_TYPE_WORDS[tk.value] : null;
    }

    function EP(toks, lineNo) { this.t = toks; this.i = 0; this.line = lineNo; }
    EP.prototype.peek = function (off) { return this.t[this.i + (off || 0)] || null; };
    EP.prototype.next = function () { return this.t[this.i++]; };
    EP.prototype.atEnd = function () { return this.i >= this.t.length; };
    EP.prototype.isWord = function (w, off) { var tk = this.peek(off); return !!tk && tk.type === "word" && tk.value === w; };
    EP.prototype.isSym = function (s, off) { var tk = this.peek(off); return !!tk && tk.type === "sym" && tk.value === s; };
    EP.prototype.expectCloser = function (alpha, sym) {
      if (this.isWord(alpha) || this.isSym(sym)) { this.next(); return; }
      throw CSError("Expected '" + sym + "' to close the group", this.line);
    };
    EP.prototype.parseList = function () {
      var items = [this.parseExpr(0)];
      while (this.isSym(",") || this.isWord("cm")) {
        this.next();
        /* Trailing comma (Dec 17, 2026): a comma before the
           closer — or the end of a ret list — ends the list,
           so multiline literals can keep a comma on every
           line, first (leading) or last (trailing). */
        if (this.atEnd() || this.isSym("]") || this.isWord("n") ||
            this.isSym(")") || this.isWord("p")) break;
        items.push(this.parseExpr(0));
      }
      return items;
    };
    /* Items of a list literal, brackets already open: empty,
       leading-comma, and trailing-comma forms all read. */
    EP.prototype.parseListItems = function () {
      if (this.isSym("]") || this.isWord("n")) { this.next(); return []; }
      if (this.isSym(",") || this.isWord("cm")) this.next();
      var items = this.parseList();
      this.expectCloser("n", "]");
      return items;
    };
    EP.prototype.parseExpr = function (min) {
      var left = this.parseUnary();
      for (;;) {
        if (this.isWord("where")) {
          this.next();
          var f = this.next();
          if (!f || f.type !== "word") throw CSError("where needs a field name", this.line);
          var cmpTok = this.next();
          var cmp = cmpTok && BINOPS[cmpTok.value];
          if (!cmp || cmp.prec !== 4) throw CSError("where needs a comparison (lt, gt, eq, …)", this.line);
          var val = this.parseExpr(5);
          left = { t: "where", obj: left, field: f.value, op: cmp.op, value: val, line: this.line };
          continue;
        }
        /* Cast (Decision 7): `x as type`, where the word after
           `as` is a type name, is a Cast node — not the generic
           `as` binop below. It is handled in this loop (not as a
           precedence-climbing binop) so chains read left to
           right: `x as str as int` is ((x as str) as int). The
           statement-level `as` (assignment) never reaches here —
           parseStatementFromToks claims it first — so the chained
           line `myvar as mystring as int` is an assignment whose
           right-hand side is this cast. An `as` whose right side
           is not a type name falls through to the legacy binop. */
        if (this.isWord("as")) {
          var ct = castTargetAt(this, 1);
          if (ct) {
            this.next(); this.next();
            left = { t: "cast", expr: left, target: ct, line: this.line };
            continue;
          }
        }
        var tk = this.peek();
        if (!tk) break;
        var b = BINOPS[tk.value];
        if (!b || b.prec < min) break;
        this.next();
        var right = this.parseExpr(b.prec + 1);
        left = { t: "bin", op: b.op, l: left, r: right, line: this.line };
      }
      return left;
    };
    EP.prototype.parseUnary = function () {
      /* Desktop cast (Decision 7): `(type) x` — C#'s spelling —
         is the same Cast node as the alpha `x as type`. A leading
         parenthesis (or the alpha q … p pair) holding exactly one
         type word is a cast prefix, never a grouped expression:
         type names are reserved, so no variable can be named
         `int` and grouped this way. The cast binds to the unary
         expression that follows it, so `(int) x + 1` casts x,
         then adds. */
      var symCast = this.isSym("(") && castTargetAt(this, 1) && this.isSym(")", 2);
      var alphaCast = this.isWord("q") && castTargetAt(this, 1) && this.isWord("p", 2);
      if (symCast || alphaCast) {
        this.next(); var dtn = CAST_TYPE_WORDS[this.next().value]; this.next();
        return { t: "cast", expr: this.parseUnary(), target: dtn, line: this.line };
      }
      if (this.isWord("not") || this.isSym("!")) { this.next(); return { t: "not", e: this.parseUnary(), line: this.line }; }
      if (this.isWord("sb") || this.isSym("-")) { this.next(); return { t: "neg", e: this.parseUnary(), line: this.line }; }
      if (this.isWord("all")) {
        this.next();
        var node = this.parsePostfix();
        if (node.t !== "call") throw CSError("all must come before a call", this.line);
        node.all = true;
        return node;
      }
      return this.parsePostfix();
    };
    /* The operand of `at` (the letters-only spelling of [ ]):
       a single primary, with only the unary prefixes (not / neg /
       a prefix cast) in front of it — never a full postfix chain.
       `at` has no closing bracket to say where its index ends, so
       a chain after the index must bind to the indexed value, not
       to the index: `lst at 0 .name` is (lst at 0).name, exactly
       as `lst[0].name` reads with desktop brackets. Parsing the
       index with parseUnary here used to swallow that chain into
       the index itself — member(0, name) — so a row held in a list
       failed with "No member .name on a num", even though the same
       rows in a [ ] list, and the two-step form (lst at 0, then
       .name on the result), both worked. A computed index is
       still available, grouped: lst at (i + 1), lst at q i + 1 p,
       lst at (foo.bar) — the group is a primary, and the full
       expression inside it parses as before. Nested `at` chains
       also read left to right under this rule: grid at 0 at 1 is
       (grid at 0) at 1. */
    EP.prototype.parseAtOperand = function () {
      var symCast = this.isSym("(") && castTargetAt(this, 1) && this.isSym(")", 2);
      var alphaCast = this.isWord("q") && castTargetAt(this, 1) && this.isWord("p", 2);
      if (symCast || alphaCast) {
        this.next(); var dtn = CAST_TYPE_WORDS[this.next().value]; this.next();
        return { t: "cast", expr: this.parseAtOperand(), target: dtn, line: this.line };
      }
      if (this.isWord("not") || this.isSym("!")) { this.next(); return { t: "not", e: this.parseAtOperand(), line: this.line }; }
      if (this.isWord("sb") || this.isSym("-")) { this.next(); return { t: "neg", e: this.parseAtOperand(), line: this.line }; }
      return this.parsePrimary();
    };
    EP.prototype.parsePostfix = function () {
      var node = this.parsePrimary();
      for (;;) {
        if (this.isSym(".") || this.isWord("dt")) {
          this.next();
          var m = this.next();
          if (!m) throw CSError("Member access needs a name after '.'", this.line);
          if (m.type === "num") { node = { t: "index", obj: node, idx: { t: "num", value: m.value, line: this.line }, line: this.line }; }
          else if (m.type === "word") { node = { t: "member", obj: node, name: m.value, line: this.line }; }
          else throw CSError("Member access needs a name after '.'", this.line);
          continue;
        }
        if (this.isWord("at")) {
          this.next();
          node = { t: "index", obj: node, idx: this.parseAtOperand(), line: this.line };
          continue;
        }
        if (this.isSym("[") || this.isWord("u")) {
          this.next();
          var idx = this.parseExpr(0);
          this.expectCloser("n", "]");
          node = { t: "index", obj: node, idx: idx, line: this.line };
          continue;
        }
        if (this.isSym("(") || this.isWord("q")) {
          this.next();
          var args = [];
          if (!(this.isSym(")") || this.isWord("p"))) {
            for (;;) {
              var name = null;
              var p0 = this.peek(0), p1 = this.peek(1);
              if (p0 && p0.type === "word" && p1 && ((p1.type === "sym" && p1.value === ":") || (p1.type === "word" && p1.value === "to"))) {
                name = p0.value; this.next(); this.next();
              }
              var v = this.parseExpr(0);
              args.push({ name: name, value: v });
              if (this.isSym(",") || this.isWord("cm")) { this.next(); continue; }
              break;
            }
          }
          this.expectCloser("p", ")");
          node = { t: "call", callee: node, args: args, line: this.line };
          continue;
        }
        if (this.isWord("wth")) {
          /* wth copy: obj wth field = value, field2 = value2 — a copy
             of obj with the named fields replaced; obj is unchanged. */
          this.next();
          var changes = [];
          for (;;) {
            var cn = this.next();
            if (!cn || cn.type !== "word") throw CSError("wth needs field names, like: card wth cost = 5", this.line);
            var eq = this.next();
            if (!eq || !((eq.type === "sym" && eq.value === "=") || (eq.type === "word" && eq.value === "as")))
              throw CSError("A wth change reads: field = value", this.line);
            changes.push({ name: cn.value, value: this.parseExpr(0) });
            if (this.isSym(",") || this.isWord("cm")) { this.next(); continue; }
            break;
          }
          node = { t: "wth", obj: node, changes: changes, line: this.line };
          continue;
        }
        if (this.isWord("inc") || this.isSym("++")) { this.next(); node = { t: "postinc", obj: node, delta: 1, line: this.line }; continue; }
        if (this.isWord("dec") || this.isSym("--")) { this.next(); node = { t: "postinc", obj: node, delta: -1, line: this.line }; continue; }
        /* List remove (Decision 6): `items pop` takes the last item
           and returns it, `items pul` takes the first. Postfix words,
           no argument — indexed pop (items pop 0) is not a form, so a
           value after pop / pul is a stray token and errors. psh and
           shf are deliberately NOT keywords here: they stay ordinary
           words and fail as stray tokens in this position. */
        if (this.isWord("pop") || this.isWord("pul")) { var popOp = this.next().value; node = { t: "listpop", op: popOp, obj: node, line: this.line }; continue; }
        break;
      }
      return node;
    };
    EP.prototype.parsePrimary = function () {
      var tk = this.next();
      if (!tk) throw CSError("Expected a value but the line ended", this.line);
      if (tk.type === "num") return { t: "num", value: tk.value, line: this.line };
      if (tk.type === "str") return { t: "str", value: tk.value, line: this.line };
      if (tk.type === "sym" && (tk.value === "(")) {
        var e1 = this.parseExpr(0); this.expectCloser("p", ")"); return e1;
      }
      if (tk.type === "word" && tk.value === "q") {
        var e2 = this.parseExpr(0); this.expectCloser("p", ")"); return e2;
      }
      if (tk.type === "sym" && tk.value === "[") {
        return { t: "list", items: this.parseListItems(), line: this.line };
      }
      if (tk.type === "word" && tk.value === "u") {
        return { t: "list", items: this.parseListItems(), line: this.line };
      }
      if (tk.type === "word" && tk.value === "new") {
        /* Row literal (sys-migration v2 §5a.2): new d … b — an
           anonymous row whose fields sit between the alpha scope
           brackets d / b (desktop spelling: new { … }). The b is
           what makes the end of the row unambiguous next to
           ordinary assignments. new row d … b is the same node
           with the type name written out. One `new`, told apart
           by what follows it (§5a.5): d (or {), row + d, or a
           class name. */
        if (this.isWord("d") || this.isSym("{")) return this.parseRowLit();
        if (this.isWord("row") && (this.isWord("d", 1) || this.isSym("{", 1))) { this.next(); return this.parseRowLit(); }
        /* Typed list literal (Dec 12 + 17, 2026): new str[] /
           new Player[] / new lst str[] — the C# spelling Tom
           reached for appending a card set — and with items,
           new str["a", "b"], multiline included: paired
           brackets join lines (Decision 22), so a 72-card deck
           can sit one card per line with leading commas. It is
           the list literal with its element type stated, so the
           checker types it lst <elem> and checks each item
           against <elem>. A sized form (new str[3]) is not a
           form: lists grow by app, not fixed arrays. */
        var typedList = parseTypeAt(this.t, this.i, true, true);
        if (typedList) {
          var afterType = this.t[typedList.next], afterType2 = this.t[typedList.next + 1];
          var bracketOpen = afterType &&
            ((afterType.type === "sym" && afterType.value === "[") ||
             (afterType.type === "word" && afterType.value === "u"));
          if (bracketOpen && afterType2 && afterType2.type === "num" &&
              this.t[typedList.next + 2] &&
              ((this.t[typedList.next + 2].type === "sym" && this.t[typedList.next + 2].value === "]") ||
               (this.t[typedList.next + 2].type === "word" && this.t[typedList.next + 2].value === "n")))
            throw CSError("new " + typedList.type + "[" + afterType2.value + "] is not a form — CShort lists are not fixed-size arrays. Start empty with new " + typedList.type + "[] (or []) and add items with app, or write the items out: new " + typedList.type + "[a, b, c]", this.line,
              { stage: "check", token: afterType.value, col: afterType.col, expected: "new " + typedList.type + "[] for an empty list, or new " + typedList.type + "[...] with the items",
                found: "a size in the brackets", hint: "Write new " + typedList.type + "[] and app each item, or a list literal with the items in it." });
          if (bracketOpen) {
            this.i = typedList.next + 1;
            var elemType = typedList.type.indexOf("lst ") === 0 ? typedList.type.slice(4) : typedList.type;
            return { t: "list", items: this.parseListItems(), elemType: elemType, line: this.line };
          }
        }
        /* Construction: new cards.Card(name: "X", cost: 3). The class
           name is a dotted path; the argument list, when present, uses
           the same named/positional forms as a call. */
        var nparts = [];
        var nt = this.next();
        if (!nt || nt.type !== "word") throw CSError("new needs a class name, like new cards.Card(...)", this.line);
        nparts.push(nt.value);
        while (this.isSym(".") || this.isWord("dt")) {
          this.next();
          var mp = this.next();
          if (!mp || mp.type !== "word") throw CSError("new needs a class name after '.'", this.line);
          nparts.push(mp.value);
        }
        var nargs = [];
        if (this.isSym("(") || this.isWord("q")) {
          this.next();
          if (!(this.isSym(")") || this.isWord("p"))) {
            for (;;) {
              var aname = null;
              var q0 = this.peek(0), q1 = this.peek(1);
              if (q0 && q0.type === "word" && q1 && ((q1.type === "sym" && q1.value === ":") || (q1.type === "word" && q1.value === "to"))) {
                aname = q0.value; this.next(); this.next();
              }
              nargs.push({ name: aname, value: this.parseExpr(0) });
              if (this.isSym(",") || this.isWord("cm")) { this.next(); continue; }
              break;
            }
          }
          this.expectCloser("p", ")");
        }
        return { t: "new", classId: nparts.join("."), args: nargs, line: this.line };
      }
      if (tk.type === "word") {
        if (tk.value === "tru" || tk.value === "true") return { t: "bool", value: true, line: this.line };
        if (tk.value === "fal" || tk.value === "false") return { t: "bool", value: false, line: this.line };
        if (tk.value === "nul" || tk.value === "null") return { t: "nul", line: this.line };
        return { t: "ident", name: tk.value, line: this.line };
      }
      throw CSError("Unexpected token '" + tk.value + "'", this.line);
    };
    /* Row literal body: the fields between the opener (d or {)
       and the closer (b or }). One parser path covers every form
       in §5a.2: named (name as value), inferred (a bare name),
       unnamed positional values (0-based, in order), nested rows
       (a field value that is itself a row literal — each b closes
       the nearest open d), and the empty row (new d b). Named and
       unnamed fields may not mix in one row: that is a check-time
       error naming the row's line, thrown here as the parse error
       the checker surfaces. */
    EP.prototype.parseRowLit = function () {
      this.next(); /* the d / { opener */
      var fields = [], mode = null;
      for (;;) {
        if (this.isWord("b") || this.isSym("}")) { this.next(); break; }
        if (this.atEnd()) throw CSError("This row is missing its closing 'b' — a row reads: new d name as value b", this.line);
        var f = this.parseRowField();
        var fm = f.name !== null ? "named" : "unnamed";
        if (mode && mode !== fm)
          throw CSError("A row cannot mix named and unnamed fields — this row starts with " + mode + " fields, so every field in it must be " + (mode === "named" ? "named (name as value, or a bare name to take the field from a variable of that name)" : "an unnamed value, read back by position (r.0, r.1, …)"), this.line);
        mode = fm;
        fields.push(f);
      }
      return { t: "rowlit", fields: fields, line: this.line };
    };
    EP.prototype.parseRowField = function () {
      var p0 = this.peek(0), p1 = this.peek(1);
      /* Named: a word followed by as (or =) — name as value. */
      if (p0 && p0.type === "word" && p0.value !== "b" && p1 && ((p1.type === "word" && p1.value === "as") || (p1.type === "sym" && p1.value === "="))) {
        this.next(); this.next();
        return { name: p0.value, value: this.parseExpr(0), inferred: false };
      }
      var v = this.parseExpr(0);
      /* Inferred: a bare name on its own is a named field whose
         value is the variable of that name (C#'s inferred names).
         An unknown name fails when the row is built, naming it. */
      if (v.t === "ident") return { name: v.name, value: v, inferred: true };
      /* Unnamed: any other value, positional and 0-based. */
      return { name: null, value: v, inferred: false };
    };
    function parseExprFrom(toks, lineNo) {
      var ep = new EP(toks, lineNo);
      var e = ep.parseExpr(0);
      if (!ep.atEnd()) throw CSError("Could not read the whole expression — check for a stray token", lineNo);
      return e;
    }
    function parseListFrom(toks, lineNo) {
      var ep = new EP(toks, lineNo);
      var items = ep.parseList();
      if (!ep.atEnd()) throw CSError("Could not read the whole list", lineNo);
      return items;
    }

    /* ---------------- statement & file parser ---------------- */
    var COMPOUND = { "+=": "ad", "-=": "sb", "*=": "mu", "/=": "dv", "%=": "mod",
                     "ada": "ad", "sba": "sb", "mua": "mu", "dva": "dv", "mda": "mod" };

    /* Decision 18b: choice lines. Indented `choice name "Label"`
       lines under a connector step (label optional — the name is
       the button then); omitting them is what makes choices
       optional. They attach to exactly one ask. in that step and
       never sit inside a call: an in-call ask. is a free prompt
       typed by the port, and carrying choices means pulling the
       ask out into its own step first. The same lines under an
       up-front parm ask render as the same picker in the run
       form. A bracket block of choice lines after the step
       (Decision 22) reads the same. */
    function isAskNode(node) {
      return !!node && node.t === "member" && node.obj && node.obj.t === "ident" && node.obj.name === "ask";
    }
    function collectAskNodes(node, inCall, out) {
      if (!node || typeof node !== "object") return out;
      if (Array.isArray(node)) { node.forEach(function (n) { collectAskNodes(n, inCall, out); }); return out; }
      if (isAskNode(node)) { out.push({ node: node, inCall: !!inCall }); return out; }
      if (node.t === "call") {
        collectAskNodes(node.callee, inCall, out);
        (node.args || []).forEach(function (a) { collectAskNodes(a.value, true, out); });
        return out;
      }
      Object.keys(node).forEach(function (k) {
        if (k === "askChoices" || k === "choices") return;
        collectAskNodes(node[k], inCall, out);
      });
      return out;
    }
    function parseChoiceLine(L) {
      var toks = L.toks;
      var nameTok = toks[1];
      if (!nameTok || nameTok.type !== "word")
        throw CSError("A choice line reads: choice <name> \"Label\" — the name is the value the picker returns, the label is optional button text (choice keep \"Keep valid only\", or just choice keep)", L.lineNo,
          { stage: "check", token: nameTok ? nameTok.value : "choice", col: nameTok ? nameTok.col : null,
            expected: "choice <name> with an optional \"Label\"", found: "'" + L.raw + "'",
            hint: "Choices sit indented under their connector step: decision = auto.decision ?? ask.review, then choice keep / choice fix / choice stop below it." });
      var label = nameTok.value;
      if (toks.length > 2) {
        if (toks.length === 3 && toks[2].type === "str") label = toks[2].value;
        else throw CSError("A choice line reads: choice " + nameTok.value + " \"Label\" — after the name only an optional quoted label can follow", L.lineNo,
          { stage: "check", token: toks[2].value, col: toks[2].col, expected: "an optional quoted label", found: "'" + toks[2].value + "'",
            hint: "Write choice " + nameTok.value + " \"Button text\", or choice " + nameTok.value + " alone to show the name." });
      }
      return { name: nameTok.value, label: label, line: L.lineNo };
    }
    function checkChoiceNames(choices) {
      var seen = {};
      choices.forEach(function (c) {
        if (seen[c.name])
          throw CSError("Choice '" + c.name + "' is defined twice under this step — each choice name appears once, because the picker returns the name", c.line,
            { stage: "check", token: c.name, hint: "Rename one of the '" + c.name + "' choices." });
        seen[c.name] = true;
      });
    }
    /* Attach parsed choice lines to a statement, enforcing the
       connector-step rule. Returns the statement. */
    function attachChoices(stmt, choices) {
      if (!choices.length) return stmt;
      checkChoiceNames(choices);
      var asks = stmt.t === "assign" ? collectAskNodes(stmt.expr, false, []) : [];
      if (!asks.length)
        throw CSError("Choice lines attach only to a connector step — a step whose value reads ask.name, like decision = auto.decision ?? ask.review with choice lines indented under it (Decision 18b). This step has no ask., so there is nothing for the choices to pick between.", choices[0].line,
          { stage: "check", token: "choice", expected: "choice lines under a step reading ask.name", found: "choice lines under a step with no ask.",
            hint: "Add the ask to the step (decision = auto.decision ?? ask.review), or remove the choice lines for a free prompt." });
      if (asks.some(function (a) { return a.inCall; }))
        throw CSError("Choice lines cannot attach to an ask. inside a call — an in-call ask. is a free prompt typed by the port it fills. Pull the ask out into its own connector step first, then pass the result in: str decision = ask.decision with the choice lines under it, then stepOne = MyMapp(decision: decision) (Decision 18b).", choices[0].line,
          { stage: "check", token: "choice", expected: "the ask. in its own connector step, choices under that step", found: "ask. as a call argument with choice lines",
            hint: "Pull the ask out: str decision = ask.decision, choice lines under it, then pass decision into the call." });
      if (asks.length > 1)
        throw CSError("Choice lines attach to exactly one ask. — this step reads " + asks.length + " asks (" + asks.map(function (a) { return "ask." + a.node.name; }).join(", ") + "), so the choices would be ambiguous. Give each ask its own connector step.", choices[0].line,
          { stage: "check", token: "choice", hint: "One connector step per ask that carries choices." });
      stmt.choices = choices;
      asks[0].node.askChoices = choices;
      return stmt;
    }

    function parseBlock(lines, idx, indent) {
      var stmts = [];
      while (idx < lines.length) {
        var L = lines[idx];
        if (L.blockClose) break; /* the closer of an enclosing bracket block (Decision 22) */
        if (L.indent < indent) break;
        if (L.indent > indent) throw CSError("Unexpected indentation — blocks indent one level at a time", L.lineNo);
        var r = parseStatement(lines, idx, indent);
        stmts.push(r.stmt);
        idx = r.next;
      }
      return { stmts: stmts, next: idx, bracket: false };
    }

    /* Decision 22: a block is either an indented block or a
       bracket block, everywhere a block appears. splitLines
       marks a header segment ending in its opener ({ / d) and
       a lone closer segment (} / b); the opener may also sit
       alone on the line after its header. Inside a bracket
       block indentation carries no meaning — statements are
       one per line until the closer, and a nested indented
       block inside it still reads by its own indentation, just
       as a bracket block inside an indented block reads by its
       brackets. The statements and scope are the same either
       way, so the AST is unchanged. */
    function headerToks(L) { return L.blockOpen ? L.toks.slice(0, -1) : L.toks; }
    function soleBlockOpen(L) { return !!L && L.blockOpen && L.toks.length === 1; }
    function parseBracketBlock(lines, idx, openerLine) {
      var stmts = [];
      while (idx < lines.length) {
        if (lines[idx].blockClose) return { stmts: stmts, next: idx + 1, bracket: true };
        var r = parseStatement(lines, idx, lines[idx].indent);
        stmts.push(r.stmt);
        idx = r.next;
      }
      /* splitLines balances brackets before this runs, so this
         is only a guard — it still names the opening line. */
      var ot = openerLine.toks[openerLine.toks.length - 1];
      throw CSError("Unbalanced bracket: '" + ot.value + "' opened on line " + openerLine.lineNo + " is never closed. Add the matching closer to close the block from line " + openerLine.lineNo + ".",
        openerLine.lineNo,
        { stage: "parse", token: ot.value, col: ot.col, expected: "a closing bracket for the block opened on line " + openerLine.lineNo,
          found: "the end of the file", hint: "A bracket block ends at its matching closer (Decision 22), not by dedent." });
    }
    function parseBlockAfterHeader(lines, headerIdx, indent) {
      var H = lines[headerIdx];
      if (H.blockOpen) return parseBracketBlock(lines, headerIdx + 1, H);
      if (soleBlockOpen(lines[headerIdx + 1])) return parseBracketBlock(lines, headerIdx + 2, lines[headerIdx + 1]);
      return parseBlock(lines, headerIdx + 1, indent + 1);
    }
    /* An els / cth / fin continuation aligns with its header in
       the indented form. After a bracket block the brackets
       already said where the block ended, so the continuation
       is recognised at any indentation — } els {, a closer on
       its own line then els, and a bracket block followed by
       an indented els all attach to the same header. */
    function isContinuation(lines, idx, indent, prevBracket, word) {
      if (idx >= lines.length) return false;
      var L = lines[idx];
      if (!L.toks[0] || L.toks[0].type !== "word" || L.toks[0].value !== word) return false;
      return L.indent === indent || prevBracket;
    }

    /* Typed feh loop variable (Dec 13, 2026): Decision 10
       type-first declarations apply to the loop variable too —
       feh Player player in gameState.players, feh lst str row in
       cardSets, feh str name in names — beside the untyped
       feh player in players, which is unchanged. The header is
       everything before the first `in`: one word is the untyped
       name, anything longer is <type> <name> read by parseTypeAt
       (bare class, dotted class, lst / dct compound), so the
       type ends exactly where it ends in a port or a typed
       local. The AST carries varType (null when untyped); the
       checker fits it against the list's element type. */
    function parseFehHeader(toks, lineNo, pipp) {
      var form = pipp ? "turns = feh(move in moves) or turns = feh(Player player in players)"
                      : "feh item in list or feh Player player in players";
      function fehErr(found) {
        return CSError("A loop reads: " + form + " — the loop variable (type-first when typed, Decision 10), in, then the list" + (pipp ? " (Decision 21)" : ""), lineNo,
          { stage: "parse", token: toks[0] ? toks[0].value : null, col: toks[0] ? toks[0].col : null,
            expected: form, found: found,
            hint: "Write feh player in players for an untyped loop variable, or feh Player player in players to declare its type — the type comes first, then the name, then in and the list." });
      }
      var inIdx = -1;
      for (var i = 0; i < toks.length; i++)
        if (toks[i].type === "word" && toks[i].value === "in") { inIdx = i; break; }
      if (inIdx < 1 || inIdx === toks.length - 1) throw fehErr(inIdx < 0 ? "no 'in' before the list" : "nothing after 'in'");
      var head = toks.slice(0, inIdx), nameTok = head[head.length - 1], varType = null;
      if (head.length >= 2) {
        var tp = parseTypeAt(head, 0, false, true);
        if (!tp || tp.next !== head.length - 1) throw fehErr("'" + head.map(function (t) { return t.value; }).join(" ") + "' before 'in'");
        varType = tp.type;
      }
      /* The untyped form keeps accepting the names it always
         did (feh n in names, feh row in rows). In the typed
         form the name may not itself be a type word — feh lst
         str in sets is a missing name, not a variable called
         str — but row and the alpha bracket letters stay
         usable: feh lst str row in sets. */
      if (!nameTok || nameTok.type !== "word" ||
          (head.length >= 2 && nameTok.value !== "row" && (TYPE_WORDS[nameTok.value] || nameTok.value === "lst" || nameTok.value === "dct")))
        throw fehErr("'" + (nameTok ? nameTok.value : "") + "' as the loop variable name");
      return { varName: nameTok.value, varType: varType, list: parseExprFrom(toks.slice(inIdx + 1), lineNo) };
    }
    function parseStatement(lines, idx, indent) {
      var L = lines[idx], toks = headerToks(L), t0 = toks[0];
      var w0 = t0 && t0.type === "word" ? t0.value : null;

      if (w0 === "choice") {
        throw CSError("A choice line sits indented under its connector step — decision = auto.decision ?? ask.review, then choice keep \"Keep valid only\" below it (Decision 18b). Here it has no step above it to attach to: choices never sit inside a call, and a step with no ask. takes no choices.", L.lineNo,
          { stage: "check", token: "choice", col: t0.col, expected: "choice lines indented under a step reading ask.name", found: "a choice line on its own",
            hint: "Indent the choice lines one level under the connector step, or pull an in-call ask. out into its own step first." });
      }
      if (L.blockClose || soleBlockOpen(L) || w0 === "els" || w0 === "cth" || w0 === "fin" ||
          w0 === "cas" || w0 === "def" || w0 === "get") {
        var stray = L.toks[0];
        throw CSError("'" + stray.value + "' here has no block to belong to — a bracket block follows its header (if cond {, whl cond d, try {), and els / cth / fin / cas / def follow the block they continue (Decision 22: a block is an indented block or a bracket block).",
          L.lineNo,
          { stage: "parse", token: stray.value, col: stray.col, expected: "a statement, or a block header",
            found: "'" + stray.value + "' on its own",
            hint: "Check the header above line " + L.lineNo + ": its block is either indented one level or wrapped in { … } / d … b." });
      }
      /* Decision 21: pipp loops mirror the mapp loop types with
         the condition/parts in parens like call arguments —
         turns = whl(cond), turns = feh(move in moves),
         turns = for(i as 0, i lt n, i inc), each with an optional
         last max argument (turns = whl(cond, max 5000)); the name
         is optional to run and view (whl(cond) alone), required
         to reference the loop via prev. Alpha: turns as whl q
         cond p. The body is an indented block or a bracket block
         (Decision 22), exactly as for the plain loop forms below,
         which mapps keep. One AST: the whl / feh / for node plus
         loopName (null when unnamed), pippLoop, and maxExpr. */
      var loopForm = null;
      function loopParenEnd(tk, openIdx) {
        var depth = 0;
        for (var li3 = openIdx; li3 < tk.length; li3++) {
          var lt3 = tk[li3];
          if ("bracketRole" in lt3 ? lt3.bracketRole === "open"
              : (lt3.type === "sym" && (lt3.value === "(" || lt3.value === "[")) || (lt3.type === "word" && (lt3.value === "q" || lt3.value === "u"))) depth++;
          else if ("bracketRole" in lt3 ? lt3.bracketRole === "close"
              : (lt3.type === "sym" && (lt3.value === ")" || lt3.value === "]")) || (lt3.type === "word" && (lt3.value === "p" || lt3.value === "n"))) {
            depth--;
            if (depth === 0) return li3;
          }
        }
        return -1;
      }
      function isLoopWord(tk) { return !!tk && tk.type === "word" && (tk.value === "whl" || tk.value === "feh" || tk.value === "for"); }
      function isOpenParen(tk) { return !!tk && ((tk.type === "sym" && tk.value === "(") || (tk.type === "word" && tk.value === "q")); }
      if (isLoopWord(toks[0]) && isOpenParen(toks[1]) && loopParenEnd(toks, 1) === toks.length - 1)
        loopForm = { name: null, kind: toks[0].value, inner: toks.slice(2, toks.length - 1) };
      else if (toks.length >= 5 && toks[0].type === "word" &&
               ((toks[1].type === "sym" && toks[1].value === "=") || (toks[1].type === "word" && toks[1].value === "as")) &&
               isLoopWord(toks[2]) && isOpenParen(toks[3]) && loopParenEnd(toks, 3) === toks.length - 1)
        loopForm = { name: toks[0].value, kind: toks[2].value, inner: toks.slice(4, toks.length - 1) };
      if (loopForm) {
        var lgroups = splitTopLevel(loopForm.inner), maxExpr = null;
        var minGroups = loopForm.kind === "for" ? 3 : 1;
        if (lgroups.length === minGroups + 1) {
          var mg = lgroups[lgroups.length - 1];
          if (mg.length >= 2 && mg[0].type === "word" && mg[0].value.toLowerCase() === "max") {
            maxExpr = parseExprFrom(mg.slice(1), L.lineNo);
            lgroups = lgroups.slice(0, minGroups);
          }
        }
        var loopStmt = null;
        if (loopForm.kind === "whl") {
          if (lgroups.length !== 1) throw CSError("A pipp while loop reads: turns = whl(condition) — or turns = whl(condition, max 5000) to set the iteration threshold (Decision 21)", L.lineNo);
          loopStmt = { t: "whl", cond: parseExprFrom(lgroups[0], L.lineNo), line: L.lineNo };
        } else if (loopForm.kind === "feh") {
          if (lgroups.length !== 1)
            throw CSError("A pipp for-each loop reads: turns = feh(move in moves) or turns = feh(Player player in players) — the loop variable (type-first when typed), in, then the list (Decisions 10, 21)", L.lineNo);
          var pfh = parseFehHeader(lgroups[0], L.lineNo, true);
          loopStmt = { t: "feh", varName: pfh.varName, varType: pfh.varType, list: pfh.list, line: L.lineNo };
        } else {
          if (lgroups.length !== 3) throw CSError("A pipp counted loop reads: turns = for(i as 0, i lt n, i inc) — counter, condition, manipulation, with an optional last max argument (Decision 21)", L.lineNo);
          loopStmt = { t: "for", init: parseStatementFromToks(lgroups[0], L.lineNo),
                       cond: parseExprFrom(lgroups[1], L.lineNo),
                       step: parseStatementFromToks(lgroups[2], L.lineNo), line: L.lineNo };
        }
        loopStmt.loopName = loopForm.name;
        loopStmt.pippLoop = true;
        loopStmt.maxExpr = maxExpr;
        var lb = parseBlockAfterHeader(lines, idx, indent);
        loopStmt.block = lb.stmts;
        return { stmt: loopStmt, next: lb.next };
      }
      if (w0 === "if") {
        var arms = [], elseBlock = null;
        var cond = parseExprFrom(toks.slice(1), L.lineNo);
        var b = parseBlockAfterHeader(lines, idx, indent);
        arms.push({ cond: cond, block: b.stmts });
        var next = b.next, prevBracket = b.bracket;
        while (isContinuation(lines, next, indent, prevBracket, "els")) {
          var el = lines[next], elToks = headerToks(el);
          if (elToks[1] && elToks[1].type === "word" && elToks[1].value === "if") {
            var c2 = parseExprFrom(elToks.slice(2), el.lineNo);
            var b2 = parseBlockAfterHeader(lines, next, el.indent);
            arms.push({ cond: c2, block: b2.stmts });
            next = b2.next; prevBracket = b2.bracket;
          } else {
            var b3 = parseBlockAfterHeader(lines, next, el.indent);
            elseBlock = b3.stmts;
            next = b3.next;
            break;
          }
        }
        return { stmt: { t: "if", arms: arms, elseBlock: elseBlock, line: L.lineNo }, next: next };
      }
      if (w0 === "feh") {
        var fh = parseFehHeader(toks.slice(1), L.lineNo, false);
        var fb = parseBlockAfterHeader(lines, idx, indent);
        return { stmt: { t: "feh", varName: fh.varName, varType: fh.varType, list: fh.list, block: fb.stmts, line: L.lineNo }, next: fb.next };
      }
      if (w0 === "for") {
        var groups = splitTopLevel(toks.slice(1));
        if (groups.length !== 3) throw CSError("A counted loop reads: for i as 0, i lt n, i inc", L.lineNo);
        var init = parseStatementFromToks(groups[0], L.lineNo);
        var fcond = parseExprFrom(groups[1], L.lineNo);
        var step = parseStatementFromToks(groups[2], L.lineNo);
        var fob = parseBlockAfterHeader(lines, idx, indent);
        return { stmt: { t: "for", init: init, cond: fcond, step: step, block: fob.stmts, line: L.lineNo }, next: fob.next };
      }
      if (w0 === "whl") {
        var wcond = parseExprFrom(toks.slice(1), L.lineNo);
        var wb = parseBlockAfterHeader(lines, idx, indent);
        return { stmt: { t: "whl", cond: wcond, block: wb.stmts, line: L.lineNo }, next: wb.next };
      }
      if (w0 === "try") {
        var tb = parseBlockAfterHeader(lines, idx, indent);
        var nxt = tb.next, catchName = null, catchBlock = null, finBlock = null, tryBracket = tb.bracket;
        if (isContinuation(lines, nxt, indent, tryBracket, "cth")) {
          var cthToks = headerToks(lines[nxt]);
          catchName = cthToks[1] ? cthToks[1].value : "err";
          var cb = parseBlockAfterHeader(lines, nxt, lines[nxt].indent);
          catchBlock = cb.stmts; nxt = cb.next; tryBracket = tryBracket || cb.bracket;
        }
        if (isContinuation(lines, nxt, indent, tryBracket, "fin")) {
          var fib = parseBlockAfterHeader(lines, nxt, lines[nxt].indent);
          finBlock = fib.stmts; nxt = fib.next;
        }
        if (!catchBlock && !finBlock) throw CSError("try needs a cth or fin block after it", L.lineNo);
        return { stmt: { t: "try", block: tb.stmts, catchName: catchName, catchBlock: catchBlock, finBlock: finBlock, line: L.lineNo }, next: nxt };
      }
      if (w0 === "swi") {
        var sexpr = parseExprFrom(toks.slice(1), L.lineNo);
        var cases = [], defBlock = null;
        var swiBracket = L.blockOpen || soleBlockOpen(lines[idx + 1]);
        var j = L.blockOpen ? idx + 1 : soleBlockOpen(lines[idx + 1]) ? idx + 2 : idx + 1;
        while (j < lines.length) {
          var cl = lines[j], cw = cl.toks[0] && cl.toks[0].type === "word" ? cl.toks[0].value : null;
          if (swiBracket && cl.blockClose) { j++; break; }
          if (!swiBracket && cl.indent !== indent + 1) break;
          if (cw === "cas") {
            var cval = parseExprFrom(headerToks(cl).slice(1), cl.lineNo);
            var cbl = parseBlockAfterHeader(lines, j, cl.indent);
            cases.push({ value: cval, block: cbl.stmts });
            j = cbl.next;
          } else if (cw === "def") {
            var dbl = parseBlockAfterHeader(lines, j, cl.indent);
            defBlock = dbl.stmts; j = dbl.next;
          } else if (swiBracket) {
            throw CSError("A swi bracket block holds cas and def blocks — '" + cl.raw + "' is neither. Wrap each case's statements in its own cas value { … } / def { … }, or indent them under cas / def (Decision 22).",
              cl.lineNo,
              { stage: "parse", token: cl.toks[0] ? cl.toks[0].value : null, col: cl.toks[0] ? cl.toks[0].col : null,
                expected: "cas, def, or the closing bracket of the swi block", found: "'" + cl.raw + "'",
                hint: "Inside swi x { … } each cas / def is a header with its own block; statements do not sit directly in the swi block." });
          } else break;
        }
        return { stmt: { t: "swi", expr: sexpr, cases: cases, defBlock: defBlock, line: L.lineNo }, next: j };
      }
      var stmt = parseStatementFromToks(toks, L.lineNo);
      /* Decision 18b: choice lines indented under this step (or
         in a bracket block after it, Decision 22) attach to its
         ask. — attachChoices enforces the connector-step rule,
         including the choice-in-call refusal. */
      var choices = [], cnext = idx + 1;
      if (L.blockOpen) {
        while (cnext < lines.length && !lines[cnext].blockClose) {
          if (!(lines[cnext].toks[0] && lines[cnext].toks[0].type === "word" && lines[cnext].toks[0].value === "choice"))
            throw CSError("A bracket block after a connector step holds choice lines — '" + lines[cnext].raw + "' is not one. Write choice keep \"Keep valid only\" lines, or indent the choices under the step without brackets (Decision 18b).", lines[cnext].lineNo,
              { stage: "check", token: lines[cnext].toks[0] ? lines[cnext].toks[0].value : null, expected: "choice <name> \"Label\"", found: "'" + lines[cnext].raw + "'" });
          choices.push(parseChoiceLine(lines[cnext]));
          cnext++;
        }
        if (cnext < lines.length) cnext++; /* the closer */
      } else {
        while (cnext < lines.length && lines[cnext].indent === indent + 1 &&
               lines[cnext].toks[0] && lines[cnext].toks[0].type === "word" && lines[cnext].toks[0].value === "choice") {
          choices.push(parseChoiceLine(lines[cnext]));
          cnext++;
        }
      }
      if (choices.length) attachChoices(stmt, choices);
      return { stmt: stmt, next: cnext };
    }

    /* A short written form of an assignment target, for error
       messages: items, gameState.players, grid[0][1], r[name]. */
    function targetLabel(node) {
      if (!node || typeof node !== "object") return "the value here";
      if (node.t === "ident") return node.name;
      if (node.t === "member") return targetLabel(node.obj) + "." + node.name;
      if (node.t === "index") {
        var ix = node.idx;
        var inner = ix.t === "num" ? String(ix.value) : ix.t === "str" ? JSON.stringify(ix.value) : ix.t === "ident" ? ix.name : "…";
        return targetLabel(node.obj) + "[" + inner + "]";
      }
      return "the value here";
    }
    function targetRootName(node) {
      var cur = node;
      while (cur && (cur.t === "member" || cur.t === "index")) cur = cur.obj;
      return cur && cur.t === "ident" ? cur.name : null;
    }

    function parseStatementFromToks(toks, lineNo) {
      if (!toks.length) throw CSError("Empty statement", lineNo);
      var t0 = toks[0], w0 = t0.type === "word" ? t0.value : null;
      if (w0 === "ret") return { t: "ret", values: toks.length > 1 ? parseListFrom(toks.slice(1), lineNo) : [], line: lineNo };
      /* cmd is not a word — cmt is (Dec 12, 2026: Tom typed
         `cmd Add players…` for a comment and got a stray-token
         error that never mentioned comments). A statement
         starting cmd followed by more words is that typo, unless
         cmd is plainly a variable being assigned / appended /
         read (cmd as 1, cmd app x, cmd.len). */
      if (w0 && w0.toLowerCase() === "cmd" && toks.length > 1 &&
          !((toks[1].type === "word" && (toks[1].value === "as" || toks[1].value === "app" || toks[1].value === "prp" || toks[1].value === "pop" || toks[1].value === "pul" || toks[1].value === "inc" || toks[1].value === "dec")) ||
            (toks[1].type === "sym" && (toks[1].value === "=" || toks[1].value === "." || toks[1].value === "[" || toks[1].value === "(")) ||
            COMPOUND[toks[1].value]))
        throw CSError("'cmd' is not a CShort word — did you mean 'cmt'? A comment reads: cmt … to end of line (# works too, in both forms)", lineNo,
          { stage: "check", token: t0.value, col: t0.col, expected: "cmt … for a comment", found: "'cmd …'",
            hint: "Change cmd to cmt: cmt " + toks.slice(1).map(function (x) { return x.value; }).join(" ") });
      /* List add on a member / index target (Dec 12, 2026):
         gameState.cardSets app new str[], gameState.players app
         new Player(), grid[0] app 2, and the desktop spellings
         gameState.players[] += p / grid[0][] += 2. The target is
         any member/index chain (or a bare name, the original
         form); app / prp sit at bracket depth zero after it.
         This scan runs before the typed-declaration trap below,
         which used to read gameState.cardSets as a dotted type
         and app as the declared name — the misleading error Tom
         hit. The list is mutated in place, exactly as a bare
         items app x mutates items: appending to a list field
         changes that list object, it does not copy the instance
         the way wth does (see the listop executor). */
      var listopStmt = (function () {
        function depthAt(i) {
          var d = 0;
          for (var k = 0; k < i; k++) {
            var tk = toks[k];
            if ("bracketRole" in tk && tk.bracketRole) d += tk.bracketRole === "open" ? 1 : -1;
            else if (tk.type === "sym" && (tk.value === "(" || tk.value === "[" || tk.value === "{")) d++;
            else if (tk.type === "sym" && (tk.value === ")" || tk.value === "]" || tk.value === "}")) d--;
          }
          return d;
        }
        function targetOf(upto) {
          if (upto < 1) return null;
          try {
            var tg = parseExprFrom(toks.slice(0, upto), lineNo);
            if (tg.t === "ident" || tg.t === "member" || tg.t === "index") return tg;
          } catch (e) { /* not a listop target — fall through */ }
          return null;
        }
        for (var li = 1; li < toks.length - 1; li++) {
          var lt = toks[li];
          if (lt.type === "word" && (lt.value === "app" || lt.value === "prp") && depthAt(li) === 0) {
            var tg1 = targetOf(li);
            if (tg1) return { t: "listop", op: lt.value, name: tg1.t === "ident" ? tg1.name : null, target: tg1,
                              expr: parseExprFrom(toks.slice(li + 1), lineNo), line: lineNo };
          }
          var isOpenB = (lt.type === "sym" && lt.value === "[") || (lt.type === "word" && lt.value === "u");
          var ltB = toks[li + 1], ltC = toks[li + 2];
          var isCloseB = ltB && ((ltB.type === "sym" && ltB.value === "]") || (ltB.type === "word" && ltB.value === "n"));
          var isPlusEqB = ltC && ((ltC.type === "sym" && ltC.value === "+=") || (ltC.type === "word" && ltC.value === "ada"));
          if (isOpenB && isCloseB && isPlusEqB && li + 3 < toks.length && depthAt(li) === 0) {
            var tg2 = targetOf(li);
            if (tg2) return { t: "listop", op: "app", name: tg2.t === "ident" ? tg2.name : null, target: tg2,
                              expr: parseExprFrom(toks.slice(li + 3), lineNo), line: lineNo };
          }
        }
        return null;
      })();
      if (listopStmt) return listopStmt;
      /* Index assignment (Dec 12, 2026, Tom approved late):
         items[i] as value / items[i] = value sets one element
         of a list in place — the same in-place family as
         app / prp / pop / pul (Decision 6), so a swap is
         tmp = items[i], items[i] as items[j], items[j] as tmp
         and a Fisher-Yates shuffle is plain CShort over
         sys.random threading. Every spelling of an index read
         is a spelling of the write: desktop items[i] = v,
         alpha items u i n as v, and items at i as v (at takes
         one primary operand, exactly as the read does, so a
         computed index groups: items at q i ad 1 p as v).
         The target is any index chain — a bare list, a member
         list (gameState.players[0] as p), a nested list
         (grid[0][1] as x), a list of class / lst / row / any —
         because the scan below finds the first top-level
         as / = whose left side parses as an index expression.
         The older row form is the same statement: r[name] as
         val sets the field named by a string value on a row
         (creating it), and r[0] as val replaces an existing
         positional field, matching the r.0 read. Which of the
         three a given line is — list element, row field by
         name, row position — is decided by the target value
         and the index value at run time (and statically where
         the checker knows the types), never by the spelling.
         A member target (obj.field as v) is the sibling field-
         assignment form (Dec 13, 2026): it sets a declared
         class field (or a row field) on the instance in scope,
         in place like the list forms. Purity is kept at the
         call boundary instead — in ports are deep-copied in
         (see copyInValue) — so mutating an instance in scope
         can never reach the caller's copy. wth stays the
         explicit copying form. Compound forms (items[i] += v,
         obj.field += v, alpha ada / sba / mua / dva / mda —
         Dec 14, 2026) are the same statements with an op:
         read-modify-write in place, target evaluated once.
         This scan sits with the listop scan, before the
         typed-declaration trap below, which would otherwise
         read state.players as a dotted type and u / [ as the
         declared name — the same misleading error the member
         append scan was moved up to avoid. A typed local
         (str x as items[0]) never matches: its left side does
         not parse as an index expression. */
      var idxAssignStmt = (function () {
        function depthAt2(i) {
          var d = 0;
          for (var k = 0; k < i; k++) {
            var tk = toks[k];
            if ("bracketRole" in tk && tk.bracketRole) d += tk.bracketRole === "open" ? 1 : -1;
            else if (tk.type === "sym" && (tk.value === "(" || tk.value === "[" || tk.value === "{")) d++;
            else if (tk.type === "sym" && (tk.value === ")" || tk.value === "]" || tk.value === "}")) d--;
          }
          return d;
        }
        for (var ai = 1; ai < toks.length - 1; ai++) {
          var at2 = toks[ai];
          var isAssignOp = (at2.type === "word" && at2.value === "as") || (at2.type === "sym" && at2.value === "=");
          var isCompoundOp = COMPOUND[at2.value] && (at2.type === "sym" || at2.type === "word");
          if ((!isAssignOp && !isCompoundOp) || depthAt2(ai) !== 0) continue;
          var lhs = null;
          try { lhs = parseExprFrom(toks.slice(0, ai), lineNo); } catch (e) { continue; }
          /* items[i] as str is a cast read of the element, not
             an assignment of a type name: an as whose right side
             starts with a cast type word is the cast form
             (Decision 7), exactly as obj.field as str is. */
          if (at2.type === "word" && at2.value === "as" && toks[ai + 1] && toks[ai + 1].type === "word" && CAST_TYPE_WORDS[toks[ai + 1].value]) continue;
          if (lhs.t === "index") {
            return { t: "idxassign", op: isCompoundOp ? COMPOUND[at2.value] : null, target: lhs, expr: parseExprFrom(toks.slice(ai + 1), lineNo), line: lineNo };
          }
          if (lhs.t === "member" && (isAssignOp || isCompoundOp)) {
            /* Field assignment (Dec 13, 2026): obj.field as v /
               obj.field = v / alpha obj dt field as v, nested
               through indexes (gameState.players[i].name as v).
               The cast guard above keeps obj.field as str a cast
               read. ask. / parm. / in. / prev. roots still parse
               here so the checker and executor can refuse them
               with a named reason instead of a stray-token error. */
            return { t: "fieldassign", op: isCompoundOp ? COMPOUND[at2.value] : null, target: lhs, expr: parseExprFrom(toks.slice(ai + 1), lineNo), line: lineNo };
          }
        }
        return null;
      })();
      if (idxAssignStmt) return idxAssignStmt;
      /* Decision 10: a typed local reads type-first — `dbl tip as
         (bill / 100) * 10` (alpha) / `dbl tip = ...` (desktop) —
         the same `type name` order as ports and class fields. The
         name-first form is the typed-local trap: `tip dbl as ...`
         (a name, then a type word, then as / =) gets a specific
         check error naming the fix, instead of the generic stray-
         token parse error it used to fall through to. Detection
         runs before the listop / dynassign / plain-assign forms
         below: none of them has a type in this position, and a
         cast (`x as type` — value first, type after as) never
         matches either pattern, because its second token is `as`
         itself, not a type. */
      if (t0.type === "word" && toks.length >= 3) {
        var trapType = parseTypeAt(toks, 1);
        if (trapType) {
          var trapAfter = toks[trapType.next];
          if (trapAfter && ((trapAfter.type === "word" && trapAfter.value === "as") || (trapAfter.type === "sym" && trapAfter.value === "="))) {
            var trapTok = toks[1];
            throw CSError("Local variables don't take a type here — `" + t0.value + " " + trapType.type + " as …` isn't valid. Drop the type (`" + t0.value + " as …` / `" + trapType.type + " " + t0.value + " as …` in the new type-first form); a typed local declares its type before its name. `type name` appears on declarations; a plain assignment is `name as …`.", lineNo,
              { stage: "check", token: trapTok.value, col: trapTok.col,
                expected: "`as` after the name (a plain assignment), or the type before the name (a declaration)",
                found: "the type '" + trapType.type + "' after the name '" + t0.value + "'",
                hint: "Write `" + trapType.type + " " + t0.value + " as …` to declare a typed local, or `" + t0.value + " as …` for a plain assignment — never `" + t0.value + " " + trapType.type + " as …`." });
          }
        }
        var declType = parseTypeAt(toks, 0);
        /* A bare class type local (Player p = leader): two words
           then as / = is no other statement form, so the first
           word is the class. The app / prp guard keeps a list
           append (Items app x) out of this reading. */
        if (!declType && toks[1].type === "word" && toks[1].value !== "app" && toks[1].value !== "prp" &&
            toks[2] && ((toks[2].type === "word" && toks[2].value === "as") || (toks[2].type === "sym" && toks[2].value === "=")))
          declType = parseTypeAt(toks, 0, false, true);
        if (declType && declType.next < toks.length) {
          var nmTok = toks[declType.next], afterNm = toks[declType.next + 1];
          if (nmTok && nmTok.type === "word" && !TYPE_WORDS[nmTok.value] && nmTok.value !== "lst" && nmTok.value !== "dct" &&
              afterNm && ((afterNm.type === "word" && afterNm.value === "as") || (afterNm.type === "sym" && afterNm.value === "="))) {
            return { t: "assign", name: nmTok.value, op: null, declType: declType.type, expr: parseExprFrom(toks.slice(declType.next + 2), lineNo), line: lineNo };
          }
          if (nmTok && nmTok.type === "word" && !TYPE_WORDS[nmTok.value] && nmTok.value !== "lst" && nmTok.value !== "dct" &&
              nmTok.value !== "app" && nmTok.value !== "prp" && nmTok.value !== "pop" && nmTok.value !== "pul" &&
              nmTok.value !== "inc" && nmTok.value !== "dec") {
            throw CSError("A typed declaration reads: " + declType.type + " <name> as <value> — like `dbl tip as 0` (Decision 10: type first, then the name, then as / = and the value)", lineNo,
              { stage: "check", token: nmTok.value, col: nmTok.col, expected: "`as` (or `=`) and a value after the name '" + nmTok.value + "'", found: afterNm ? "'" + afterNm.value + "'" : "the end of the line",
                hint: "Declarations read `type name as value` everywhere: `dbl tip as (bill / 100) * 10`." });
          }
        }
      }
      if (w0 === "thr") return { t: "thr", expr: parseExprFrom(toks.slice(1), lineNo), line: lineNo };
      if (w0 === "brk") return { t: "brk", line: lineNo };
      if (w0 === "ctn") return { t: "ctn", line: lineNo };
      if (toks.length >= 2 && t0.type === "word") {
        var t1 = toks[1];
        if ((t1.type === "sym" && t1.value === "=") || (t1.type === "word" && t1.value === "as")) {
          return { t: "assign", name: t0.value, op: null, expr: parseExprFrom(toks.slice(2), lineNo), line: lineNo };
        }
        if (COMPOUND[t1.value] && (t1.type === "sym" || t1.type === "word")) {
          return { t: "assign", name: t0.value, op: COMPOUND[t1.value], expr: parseExprFrom(toks.slice(2), lineNo), line: lineNo };
        }
      }
      return { t: "expr", expr: parseExprFrom(toks, lineNo), line: lineNo };
    }

    var TYPE_WORDS = { str: 1, int: 1, lng: 1, sht: 1, byt: 1, sbt: 1, ush: 1, uin: 1, ulg: 1,
      flt: 1, dbl: 1, dec: 1, num: 1, bln: 1, chr: 1, obj: 1, var: 1, dyn: 1, any: 1, non: 1, fil: 1, row: 1 };

    /* Decision 10: read a type at toks[start] — a plain type
       word (str, int, dbl, bln, …), a compound type whose pieces
       stay together (lst str, dct str int), or a class type,
       dotted (cards.Card, alpha: cards dt Card) or bare (Player,
       resolved against the declaring file's namespace chain the
       way an unqualified call is). Returns { type, next } or
       null when no type starts there. An element type after
       lst / dct is consumed only when a further word follows it
       for the name — `lst parts` is the type lst and the name
       parts, `lst str parts` is the type lst str and the name
       parts, `lst Player players` is the type lst Player and
       the name players. With greedy set, element types are
       consumed regardless (used to name the type in the
       name-first error message). A bare class name is read only
       where allowBare is set — element position after lst / dct,
       and the declaration positions (ports, fields, typed
       locals) whose callers pass it — because in open statement
       position a lone word is a variable, not a type: `Items
       app x` must stay a list append, never a declaration of
       Items-typed app. */
    function parseTypeAt(toks, start, greedy, allowBare) {
      var t0 = toks[start];
      if (!t0 || t0.type !== "word") return null;
      if (t0.value === "lst" || t0.value === "dct") {
        var parts = [t0.value], i = start + 1, maxElem = t0.value === "lst" ? 1 : 2;
        for (var k = 0; k < maxElem; k++) {
          var sub = parseTypeAt(toks, i, greedy, true);
          if (!sub) break;
          if (!greedy && !(sub.next < toks.length && toks[sub.next].type === "word")) break;
          parts.push(sub.type); i = sub.next;
        }
        return { type: parts.join(" "), next: i };
      }
      if (TYPE_WORDS[t0.value]) return { type: t0.value, next: start + 1 };
      var j = start, segs = [t0.value];
      while (j + 2 < toks.length &&
             ((toks[j + 1].type === "sym" && toks[j + 1].value === ".") || (toks[j + 1].type === "word" && toks[j + 1].value === "dt")) &&
             toks[j + 2].type === "word") {
        segs.push(toks[j + 2].value); j += 2;
      }
      if (segs.length >= 2) return { type: segs.join("."), next: j + 1 };
      if (allowBare && !CS_SYNTAX_WORDS[t0.value]) return { type: t0.value, next: start + 1 };
      return null;
    }

    /* Decision 10 (C# convention, clean break): every port reads
       type-first — `in dbl bill`, `out str result`, a default as
       `in int cost = 0`, compound types together before the name
       (`out lst str parts`, `in lst row rows`, `in cards.Card
       card`), multi-port lines the same way (`in any v0, any
       v1`). The old name-first form is a check-time error naming
       the new form. Class fields parse through this same
       function, so fields are type-first too. */
    function parsePorts(toks, lineNo) {
      var groups = splitTopLevel(toks), ports = [];
      for (var g = 0; g < groups.length; g++) {
        var gt = groups[g];
        if (!gt.length) continue;
        var tp = parseTypeAt(gt, 0);
        /* A bare class type (in Player leader): the first word is
           the class, the second the name — unless the second word
           starts a type, which is the name-first trap below
           (in bill dbl), kept as its specific error. */
        if (!tp && gt.length >= 2 && gt[1].type === "word" && !parseTypeAt(gt, 1))
          tp = parseTypeAt(gt, 0, false, true);
        if (!tp) {
          if (gt[0].type === "word" && parseTypeAt(gt, 1)) {
            var greedyType = parseTypeAt(gt, 1, true);
            var badTok = gt[0];
            throw CSError("Ports are type-first now (Decision 10): '" + badTok.value + "' comes first here, but a declaration reads type name — write '" + greedyType.type + " " + badTok.value + "', not '" + badTok.value + " " + greedyType.type + "'. Expected: a type first; found: the name '" + badTok.value + "'.", lineNo,
              { stage: "check", token: badTok.value, col: badTok.col,
                expected: "a type first — e.g. in " + greedyType.type + " " + badTok.value,
                found: "the name '" + badTok.value + "' first",
                hint: "Every declaration reads type name now: ports (in dbl bill), class fields, and locals (dbl tip as …)." });
          }
          throw CSError("A port reads: type name — like 'in str txt' or 'out lst str parts' (Decision 10: the type comes first)", lineNo,
            { stage: "check", token: gt[0].value, col: gt[0].col, expected: "a type first (type name)", found: "'" + gt[0].value + "'",
              hint: "Write the type before the name: in str txt, out int count, in cards.Card card." });
        }
        var nameTok = gt[tp.next];
        if (!nameTok || nameTok.type !== "word" || TYPE_WORDS[nameTok.value] || nameTok.value === "lst" || nameTok.value === "dct")
          throw CSError("A port reads: type name — after the type '" + tp.type + "' comes the port's name, like 'in " + tp.type + " value'", lineNo,
            { stage: "check", token: nameTok ? nameTok.value : null, col: nameTok ? nameTok.col : null, expected: "a name after the type '" + tp.type + "'", found: nameTok ? "'" + nameTok.value + "'" : "the end of the line",
              hint: "Declarations read type name: in dbl bill, out lst str parts." });
        var port = { name: nameTok.value, type: tp.type, def: null, opt: false };
        var i = tp.next + 1;
        if (i < gt.length && gt[i].type === "word" && gt[i].value === "opt") { port.opt = true; i++; }
        if (i < gt.length && ((gt[i].type === "sym" && gt[i].value === "=") || (gt[i].type === "word" && gt[i].value === "as"))) {
          port.def = parseExprFrom(gt.slice(i + 1), lineNo);
        } else if (i < gt.length) {
          throw CSError("Could not read port '" + port.name + "' — after type name only opt or a default (= value) can follow", lineNo,
            { stage: "check", token: gt[i].value, col: gt[i].col, expected: "opt, a default (= value), a comma, or the end of the line", found: "'" + gt[i].value + "'" });
        }
        ports.push(port);
      }
      return ports;
    }

    function parseFile(src) {
      var lines = splitLines(src);
      if (!lines.length) throw CSError("The file is empty", 1);
      var first = lines[0], ft = first.toks;
      if (ft[0].type === "word" && ft[0].value === "parm") {
        var parm = { kind: "parm", ns: null, name: ft[1] ? ft[1].value : "parm", imports: [], values: [], asks: [], runs: [], savs: [] };
        for (var i = 1; i < lines.length; i++) {
          var L = lines[i], tk = L.toks, w = tk[0].value;
          if (w === "imp") {
            if (!tk[1] || (tk[2] && tk[2].value !== "=" && tk[2].value !== "as") || !tk[3] || tk[3].type !== "str")
              throw CSError("An import reads: imp name = \"path\"", L.lineNo);
            parm.imports.push({ name: tk[1].value, path: tk[3].value, line: L.lineNo });
          } else if (w === "run") {
            var call = parseExprFrom(tk.slice(1), L.lineNo);
            if (call.t !== "call") throw CSError("A run line holds one call", L.lineNo);
            parm.runs.push({ call: call, line: L.lineNo });
          } else if (w === "sav") {
            parm.savs.push(L.raw.replace(/^sav\s+/i, ""));
          } else if (w === "choice") {
            throw CSError("A choice line sits indented under its ask line — name = ask \"Prompt\", then choice keep \"Keep valid only\" below it (Decision 18b)", L.lineNo,
              { stage: "check", token: "choice", hint: "Indent the choice lines under the parm ask they belong to." });
          } else if (tk[1] && tk[1].value === "ask" && (tk[0].type === "word")) {
            /* not a parm line form */
            throw CSError("Unrecognised parm line", L.lineNo);
          } else if (tk.length >= 3 && tk[1].type === "word" && tk[1].value === "=" || tk.length >= 3 && tk[1].type === "sym" && tk[1].value === "=" || tk.length >= 3 && tk[1].type === "word" && tk[1].value === "as") {
            if (tk[2].type === "word" && tk[2].value === "ask") {
              if (!tk[3] || tk[3].type !== "str") throw CSError("An ask reads: name = ask \"Prompt\"", L.lineNo);
              /* Decision 18b: the same choice lines work under an
                 up-front parm ask — the run form renders the same
                 picker, and the answer is the choice name. No
                 choice lines means a free prompt, as before. */
              var parmChoices = [];
              while (i + 1 < lines.length && lines[i + 1].indent > L.indent &&
                     lines[i + 1].toks[0] && lines[i + 1].toks[0].type === "word" && lines[i + 1].toks[0].value === "choice") {
                i++;
                parmChoices.push(parseChoiceLine(lines[i]));
              }
              checkChoiceNames(parmChoices);
              parm.asks.push({ name: tk[0].value, prompt: tk[3].value, line: L.lineNo, choices: parmChoices.length ? parmChoices : null });
            } else {
              parm.values.push({ name: tk[0].value, expr: parseExprFrom(tk.slice(2), L.lineNo), line: L.lineNo });
            }
          } else {
            throw CSError("Unrecognised parm line: " + L.raw, L.lineNo);
          }
        }
        if (!parm.runs.length) throw CSError("A parm needs at least one run line", first.lineNo);
        return parm;
      }
      /* Decision 9: the ns line is optional. With one, the file
         is in the namespace it names (existing files unchanged).
         Without one — the file starts straight at its mapp /
         pipp / cls header — the file is in the default namespace
         ("user"): its id is still the full user.<name>, and
         nsImplicit records that the namespace was defaulted, so
         the UI can show it. A method mapp still needs an explicit
         ns line to state its class (ns <namespace> <Class>). */
      var hasNsLine = ft[0].type === "word" && ft[0].value === "ns" && !!ft[1];
      var ACCESS_MODS0 = { pub: true, pri: true, pro: true, itl: true };
      function looksLikeHeader(toks) {
        if (!toks || !toks.length || toks[0].type !== "word") return false;
        if (toks[0].value === "mapp" || toks[0].value === "pipp" || toks[0].value === "cls") return true;
        return !!(ACCESS_MODS0[toks[0].value] && toks[1] && toks[1].type === "word" && toks[1].value === "cls");
      }
      var nsImplicit = false, headerIdx = 1, segs = [], nsClassTok = null;
      if (hasNsLine) {
        /* The ns line (Decision 4, nested namespaces built Dec 12,
           2026): namespace segments joined by dt (alpha) or dots —
           ns a dt b, ns a.b, ns a dt b dt c, any depth, segment
           names case-sensitive (Decision 8), ns / dt themselves
           case-insensitive syntax. A method mapp file then states
           its class as one further space-separated word:
           ns a dt b Card. That space is what tells a method
           (ns a Card + mapp label = a.Card.label) from a plain
           nested mapp (ns a dt b + mapp foo = a.b.foo). A cls
           file's ns line is the namespace only; its class name is
           on the cls line. sys stays single-level (Decision 2):
           the method form ns sys <Class> and plain framework
           functions (ns sys + mapp random) may use it, and the
           emitters drop sys for both, so no sys.* file can make
           an emitter write a sys identifier. */
        var expectSeg = true;
        for (var si = 1; si < ft.length; si++) {
          var stk = ft[si];
          var isSep = (stk.type === "word" && stk.value === "dt") || (stk.type === "sym" && stk.value === ".");
          if (expectSeg) {
            if (isSep || stk.type !== "word" || !csNamePartOk(stk.value))
              throw CSError("The ns line reads: ns <namespace> — segments joined by dt in alpha form (ns a dt b), or ns <namespace> <Class> for a method mapp (ns a dt b Card)", first.lineNo,
                { stage: "parse", token: stk.value, col: stk.col, expected: "a namespace segment", found: "'" + stk.value + "'" });
            segs.push(stk.value);
            expectSeg = false;
          } else if (isSep) {
            expectSeg = true;
          } else if (stk.type === "word" && csNamePartOk(stk.value) && !nsClassTok && si === ft.length - 1) {
            nsClassTok = stk.value;
          } else {
            throw CSError("The ns line reads: ns <namespace> — segments joined by dt in alpha form (ns a dt b), or ns <namespace> <Class> for a method mapp (ns a dt b Card). '" + stk.value + "' does not fit: join namespace segments with dt, and state a method's class as the one last word", first.lineNo,
              { stage: "parse", token: stk.value, col: stk.col, expected: "dt, or the class name as the last word", found: "'" + stk.value + "'",
                hint: "ns a dt b is the nested namespace a.b; ns a dt b Card is a method on a.b.Card." });
          }
        }
        if (expectSeg)
          throw CSError("The ns line ends with dt — a namespace segment must follow it, like ns a dt b", first.lineNo, { stage: "parse" });
        if (!segs.length) throw CSError("The ns line needs a namespace", first.lineNo);
        if (segs[0] === "sys" && segs.length > 1)
          throw CSError("sys is a single-level namespace — there is no ns sys dt " + segs[1] + ". A sys method states its receiver type as the class word: ns sys " + segs[1] + " (Decision 2: no sys identifier is ever emitted)", first.lineNo,
            { stage: "check", hint: "Write ns sys " + segs[1] + " for a method on " + segs[1] + " values, or pick another namespace for a nested file." });
        if (lines.length < 2) throw CSError("The file needs a mapp, pipp, or cls header line", first.lineNo);
      } else if (looksLikeHeader(ft)) {
        segs = [DEFAULT_NS];
        nsImplicit = true;
        headerIdx = 0;
      } else {
        throw CSError("A mapp, pipp, or cls file starts with: ns <namespace> (optional — without it the file is in the default '" + DEFAULT_NS + "' namespace), then its mapp, pipp, or cls header line. Nested namespaces join segments with dt: ns a dt b", first.lineNo);
      }
      var second = lines[headerIdx], st = second.toks;
      /* Decision 5 (sys-migration v2 §5f): the cls line may carry an
         access modifier before cls — pub cls Card, pri cls Card,
         pro cls Card, itl cls Card. No modifier means pub (open),
         so existing class files (plain cls Card) are unchanged.
         The modifier is stored on the entry as entry.access and
         gates extension only (see checkClassGate in the interpreter
         and emitClassGate in the transpiler): both call spellings
         enforce it, in both back ends. */
      var ACCESS_MODS = { pub: true, pri: true, pro: true, itl: true };
      var isClsLine = st[0].type === "word" && (st[0].value === "cls" || ACCESS_MODS[st[0].value] ||
        (st[0].value !== "mapp" && st[0].value !== "pipp" && st[1] && st[1].type === "word" && st[1].value === "cls"));
      if (isClsLine) {
        var clsAccess = "pub", clsNameTok = null;
        if (st[0].value === "cls") { clsNameTok = st[1]; }
        else if (ACCESS_MODS[st[0].value] && st[1] && st[1].type === "word" && st[1].value === "cls") { clsAccess = st[0].value; clsNameTok = st[2]; }
        else throw CSError("Second line reads: cls <Name>, optionally with one access modifier before cls — pub cls <Name>, pri cls <Name>, pro cls <Name>, or itl cls <Name> (no modifier means pub)", second.lineNo);
        if (!clsNameTok || clsNameTok.type !== "word") throw CSError("Second line reads: cls <Name>, optionally with one access modifier before cls — pub cls <Name>, pri cls <Name>, pro cls <Name>, or itl cls <Name> (no modifier means pub)", second.lineNo);
        if (nsClassTok)
          throw CSError("A cls file's ns line is the namespace only — the class name is on the cls line. For a class in a nested namespace join the segments with dt: ns " + segs.concat([nsClassTok]).join(" dt ") + " then cls " + clsNameTok.value, first.lineNo,
            { stage: "check", hint: "ns a dt b + cls Card declares a.b.Card. The space-separated class word (ns a Card) belongs to a method mapp file." });
        if (segs[0] === "sys")
          throw CSError("sys is the framework namespace (ns sys str + mapp split, ns sys + mapp random) — a class cannot be declared in it. Pick another namespace for cls " + clsNameTok.value, first.lineNo, { stage: "check" });
        var clsFile = { kind: "cls", ns: segs.join("."), nsParts: segs.slice(), name: clsNameTok.value, access: clsAccess, className: null, nsImplicit: nsImplicit,
                        fields: [], methods: [], gets: [], ctors: [], inPorts: [], outPorts: [], body: [], lineMap: {} };
        clsFile.id = clsFile.ns + "." + clsFile.name;
        var ci = headerIdx + 1;
        while (ci < lines.length) {
          var cl = lines[ci], cw = cl.toks[0].type === "word" ? cl.toks[0].value : null;
          if (cl.indent !== 1) throw CSError("A class file lists fields, use mapp lines, get fields, and new constructor signatures, indented one level", cl.lineNo);
          if (cw === "in") {
            clsFile.fields = clsFile.fields.concat(parsePorts(cl.toks.slice(1), cl.lineNo));
            ci++;
          } else if (cw === "new") {
            /* Decision 20: a declared constructor signature, with
               the new prefix mirroring the call site —
               new myClass(), new myClass(int a), new myClass(int a,
               str b) (alpha: new myClass q int a cm str b p).
               Declaring any signature replaces both inferred
               constructors (declare any, declare all you want —
               the C# rule); the parameters are a subset of the
               fields, type-first (Decision 10), and the fields a
               signature omits take their defaults. The subset /
               type check runs after the whole file is read, below,
               so a signature may sit before the field lines. */
            var ctorNameTok = cl.toks[1];
            if (!ctorNameTok || ctorNameTok.type !== "word" || ctorNameTok.value !== clsFile.name)
              throw CSError("A constructor signature reads: new " + clsFile.name + "(…) — the name after new is this class's own name ('" + clsFile.name + "'), exactly as typed (names are case-sensitive, Decision 8)", cl.lineNo,
                { stage: "check", token: ctorNameTok ? ctorNameTok.value : null, col: ctorNameTok ? ctorNameTok.col : null,
                  expected: "new " + clsFile.name + "(…)", found: ctorNameTok ? "'" + ctorNameTok.value + "'" : "the end of the line",
                  hint: "Constructor signatures are declared in the class file with the new prefix: new " + clsFile.name + "(), new " + clsFile.name + "(int a). Complex construction is a factory mapp, not a constructor." });
            var openTok = cl.toks[2], closeTok = cl.toks[cl.toks.length - 1];
            var openOk = openTok && ((openTok.type === "sym" && openTok.value === "(") || (openTok.type === "word" && openTok.value === "q"));
            var closeOk = closeTok && cl.toks.length > 3 && ((closeTok.type === "sym" && closeTok.value === ")") || (closeTok.type === "word" && closeTok.value === "p"));
            if (!openOk || !closeOk)
              throw CSError("A constructor signature reads: new " + clsFile.name + "(type name, …) — parameters in parentheses (alpha q … p), like new " + clsFile.name + "(int a, str b), or new " + clsFile.name + "() for parameterless", cl.lineNo);
            var ctorParams = parsePorts(cl.toks.slice(3, cl.toks.length - 1), cl.lineNo);
            ctorParams.forEach(function (p) {
              if (p.def || p.opt)
                throw CSError("Constructor signature parameters are plain type name pairs — '" + p.type + " " + p.name + "' here carries " + (p.opt ? "opt" : "a default") + ". Defaults live on the field line (in " + p.type + " " + p.name + " = …); a signature only picks which fields it takes", cl.lineNo,
                  { stage: "check", token: p.name, expected: p.type + " " + p.name, found: p.type + " " + p.name + (p.opt ? " opt" : " with a default"),
                    hint: "Write new " + clsFile.name + "(" + p.type + " " + p.name + ") and put any default on the field's in line." });
            });
            clsFile.ctors.push({ params: ctorParams.map(function (p) { return { name: p.name, type: p.type }; }), line: cl.lineNo });
            ci++;
          } else if (cw === "use") {
            if (!(cl.toks[1] && cl.toks[1].type === "word" && cl.toks[1].value === "mapp" && cl.toks[2] && cl.toks[2].type === "word"))
              throw CSError("A method declaration reads: use mapp <name>", cl.lineNo);
            clsFile.methods.push(cl.toks[2].value);
            ci++;
          } else if (cw === "get") {
            if (!cl.toks[1] || cl.toks[1].type !== "word") throw CSError("A computed field reads: get <name>", cl.lineNo);
            /* Decision 22: a get body is a block like any other —
               indented, or bracketed: get is_expensive { ret … }. */
            var gb = parseBlockAfterHeader(lines, ci, 1);
            if (!gb.stmts.length || gb.stmts[0].t !== "ret" || gb.stmts[0].values.length !== 1)
              throw CSError("A get field holds one ret line, like: ret cost gte 100", cl.lineNo);
            clsFile.gets.push({ name: cl.toks[1].value, expr: gb.stmts[0].values[0], line: cl.lineNo });
            ci = gb.next;
          } else {
            throw CSError("Unrecognised class line: " + cl.raw, cl.lineNo);
          }
        }
        /* Decision 20, the signature check that needs only this
           file: every declared parameter is one of the fields,
           with the field's own type, named once; and no two
           signatures are the same parameter list. (Whether the
           fields a signature omits can be defaulted needs the
           registry — a class-typed field needs a parameterless
           constructor of its own class — so that half is
           validateDeclaredCtors, run by the checker, the
           interpreter, and the transpiler.) */
        var seenSigs = {};
        clsFile.ctors.forEach(function (ctor) {
          var seenParams = {};
          ctor.params.forEach(function (p) {
            var fld = null;
            clsFile.fields.forEach(function (f) { if (f.name === p.name) fld = f; });
            if (!fld)
              throw CSError("Constructor new " + clsFile.name + "(…) takes '" + p.name + "', but " + clsFile.id + " has no field named '" + p.name + "' — signature parameters are a subset of the fields: " + (clsFile.fields.length ? clsFile.fields.map(function (f) { return f.type + " " + f.name; }).join(", ") : "(this class declares no fields)"), ctor.line,
                { stage: "check", token: p.name, expected: "one of the fields of " + clsFile.id, found: "'" + p.name + "'",
                  hint: "Add the field (in " + p.type + " " + p.name + ") or take it out of the signature. Complex construction is a factory mapp returning a " + clsFile.id + "." });
            if (fld.type !== p.type)
              throw CSError("Constructor parameter '" + p.name + "' is declared " + p.type + " here, but the field is " + fld.type + " " + fld.name + " — a signature parameter carries its field's own type: new " + clsFile.name + "(" + fld.type + " " + fld.name + ")", ctor.line,
                { stage: "check", token: p.name, expected: fld.type + " " + fld.name, found: p.type + " " + p.name });
            if (seenParams[p.name])
              throw CSError("Constructor new " + clsFile.name + "(…) names field '" + p.name + "' twice — each field appears at most once in a signature", ctor.line, { stage: "check", token: p.name });
            seenParams[p.name] = true;
          });
          var sigKey = ctor.params.map(function (p) { return p.type + " " + p.name; }).join(", ");
          if (seenSigs[sigKey])
            throw CSError(clsFile.id + " declares new " + clsFile.name + "(" + sigKey + ") twice — each constructor signature is declared once; overloads differ by which fields they take", ctor.line, { stage: "check" });
          seenSigs[sigKey] = true;
        });
        return clsFile;
      }
      if (!(st[0].type === "word" && (st[0].value === "mapp" || st[0].value === "pipp")) || !st[1])
        throw CSError("Second line reads: mapp <name>, pipp <name>, or cls <Name> (a class line may start with one access modifier: pub, pri, pro, or itl — as in pri cls <Name>)", second.lineNo);
      var className = nsClassTok, ns = segs.join(".");
      /* A plain mapp may live in sys (sys.random, Dec 12, 2026):
         the framework namespace holds primitive-receiver methods
         (ns sys str + mapp split) and plain framework functions
         (ns sys + mapp random) alike. This used to be refused to
         keep emitters free of a sys identifier (Decision 2); the
         emitters now drop sys for plain sys mapps exactly as they
         do for primitive methods, so the refusal is gone. sys
         stays single-level (ns sys dt x is still refused above),
         and a class still cannot be declared in it. */
      /* One file per mapp name; all of its overloads live in the
         file as repeated mapp blocks with the same name and
         different in ports (Decision 4). The first block is the
         returned file; every block is in file.overloads. */
      var entries = [], bidx = headerIdx;
      while (bidx < lines.length) {
        var bl = lines[bidx], bt = bl.toks;
        if (bl.indent !== 0 || !(bt[0].type === "word" && (bt[0].value === "mapp" || bt[0].value === "pipp")) || !bt[1])
          throw CSError("A mapp file holds mapp blocks at the top level — line " + bl.lineNo + " does not start one", bl.lineNo);
        var entry = { kind: bt[0].value, ns: ns, nsParts: segs.slice(), className: className, name: bt[1].value, nsImplicit: nsImplicit, inPorts: [], outPorts: [], body: [], lineMap: {} };
        var pidx = bidx + 1;
        while (pidx < lines.length && lines[pidx].indent === 1 && lines[pidx].toks[0].type === "word" &&
               (lines[pidx].toks[0].value === "in" || lines[pidx].toks[0].value === "out")) {
          var ports2 = parsePorts(lines[pidx].toks.slice(1), lines[pidx].lineNo);
          /* Ports accumulate across lines: each in / out line adds
             its ports to the ones before it (the class branch above
             does the same with fields). Assigning here instead used
             to drop every earlier line's ports, so a second in line
             silently lost the first port. */
          if (lines[pidx].toks[0].value === "in") entry.inPorts = entry.inPorts.concat(ports2); else entry.outPorts = entry.outPorts.concat(ports2);
          pidx++;
        }
        var ebody = parseBlock(lines, pidx, 1);
        entry.body = ebody.stmts;
        /* Decision 11: in a mapp or pipp, ret takes no values —
           it always returns all the declared out ports, in
           declared order. A ret carrying values is a check-time
           error here (the get-field exception lives in the cls
           branch above, whose ret keeps its one value — a get
           field has no out lines to return). */
        (function checkBareRets(stmts) {
          (stmts || []).forEach(function (rs) {
            if (!rs) return;
            if (rs.t === "ret" && rs.values && rs.values.length) {
              var rl = null;
              /* Decision 22 segments can share a physical line
                 (if x { ret 1 }), so match the ret segment itself. */
              for (var li2 = 0; li2 < lines.length; li2++) if (lines[li2].lineNo === rs.line && lines[li2].toks[0] && lines[li2].toks[0].value === "ret") { rl = lines[li2]; break; }
              var rtok = rl && rl.toks[0] ? rl.toks[0] : null;
              throw CSError("ret takes no values — the declared outs are always returned. Assign the values to the out ports above the ret line, then write a bare ret. (ret with a value is only valid in a get field, which has no out lines.)", rs.line,
                { stage: "check", token: rtok ? rtok.value : "ret", col: rtok ? rtok.col : null,
                  expected: "a bare ret", found: "ret with " + rs.values.length + (rs.values.length === 1 ? " value" : " values"),
                  hint: "ret returns every declared out port in declared order — assign each value to its out port, then write ret on its own." });
            }
            ["block", "catchBlock", "finBlock", "elseBlock", "defBlock"].forEach(function (bk) { checkBareRets(rs[bk]); });
            (rs.arms || []).forEach(function (arm) { checkBareRets(arm.block); });
            (rs.cases || []).forEach(function (cs) { checkBareRets(cs.block); });
          });
        })(entry.body);
        entry.id = className ? ns + "." + className + "." + entry.name : ns + "." + entry.name;
        entry.clsId = className ? ns + "." + className : null;
        entries.push(entry);
        bidx = ebody.next;
      }
      if (!entries.length) throw CSError("The file needs a mapp or pipp header line", first.lineNo);
      entries.forEach(function (e2) { e2.overloads = entries; });
      return entries[0];
    }

    /* ============================================================
       LAYER 2 — EXECUTION (interpreter back end)
       Responsibility: turning a Layer 1 AST into values — the
       tree-walking interpreter used by Run, plus the value
       helpers and the parm runner. The transpiler in the next
       script is the sibling back end off the same AST.
       Boundary: no DOM, no storage, no UI. Member calls
       (split, parse, format, ...) resolve through the registry
       (§5b shorthand switch, in evalCall / getMember here and
       their transpiler twins) or are pure syntax (.len) — there
       are no built-in methods any more (host removal, §5e /
       Step 12): a call with no library entry is an error naming
       its sys.* replacement (or the append syntax, for add),
       never ad-hoc at a call site.
       ============================================================ */

    /* ---------------- values & operations ---------------- */
    function truthy(v) { return !(v === null || v === undefined || v === false || v === 0 || v === ""); }
    function display(v) {
      if (v === null || v === undefined) return "nul";
      if (typeof v === "string") return v;
      if (typeof v === "number" || typeof v === "boolean") return String(v);
      if (Array.isArray(v)) return "[" + v.map(display).join(", ") + "]";
      return JSON.stringify(v);
    }
    function typeName(v) {
      if (v === null || v === undefined) return "nul";
      if (Array.isArray(v)) return "lst";
      return typeof v === "string" ? "str" : typeof v === "number" ? "num" : typeof v === "boolean" ? "bln" : "row";
    }
    /* ---------------- codepoint strings (Decision 7, sys-migration v2 §5a.7) ----------------
       A TLRM string is a sequence of Unicode codepoints. Indexing
       gives a full character (one codepoint) and .len counts
       codepoints, in the interpreter and in every transpiled
       target. JavaScript strings are UTF-16 code units under the
       hood, so a naive s[i] / s.length here would return a lone
       surrogate half and count an astral character ("😀") as 2 —
       that is a bug under this rule. [...s] iterates codepoints:
       cpLen("😀") is 1, cpAt("a😀b", 1) is "😀", cpLen("café")
       is 4. Every place the interpreter reads a character of a
       CShort string goes through these helpers — getMember (.len),
       the index evaluator, and parseCSV's scan — so the pure
       library scans built on them (sys.str.split, format's scan,
       parse's scan, and the upper/lower alphabet loops) are
       codepoint-correct without their sources changing.
       upper/lower stay ASCII a–z only and trim stays
       space/tab/CR/LF in their pure forms. */
    function cpChars(s) { return [...String(s)]; }
    function cpLen(s) { return [...String(s)].length; }
    function cpAt(s, i) { return [...String(s)][i]; }
    /* ---------------- casting (Decision 7, sys-migration v2 §5a.4) ----------------
       One implementation of the locked cast table, used by the
       interpreter for every Cast node ({ t: "cast" }); the four
       transpilers emit the same table as their Cs/cs cast helper.
       A cast is a semantic conversion — the value still means the
       same thing in the target type's terms. Rules:
       - to str is the display form, and always works (any as str);
       - str as num parses decimal text matching /^-?\d+(\.\d+)?$/
         only ("3" as num is the integer 3, not 3.0);
       - str as bln is the empty rule ("" fal, "false" tru);
       - casts to int / lng truncate toward zero and log a warning
         in the run output (ctx.warnings) naming the cast, the
         source value, the target type, and the fraction dropped;
       - a cast with no sensible value — "abc" as num, an int
         overflow such as "12345678901234567890" as int — is a
         run-time error naming the value and the target type,
         never a silent nul and never a clamped number. Overflow
         is an error (not a clamp) by the Step 4 build decision,
         resolving Decision 7's one open sub-point that way. */
    var CAST_INT_RANGE = { int: [-2147483648, 2147483647], lng: [-9007199254740991, 9007199254740991],
      sht: [-32768, 32767], byt: [0, 255], sbt: [-128, 127], ush: [0, 65535], uin: [0, 4294967295], ulg: [0, 9007199254740991] };
    var CAST_NUM_TARGETS = { num: 1, dbl: 1, flt: 1, dec: 1 };
    function castValText(v) { return typeof v === "string" ? "\"" + v + "\"" : display(v); }
    function castFail(v, target, line) {
      throw CSError(castValText(v) + " cannot be read as " + target, line);
    }
    function castParseNumText(v, target, line) {
      if (!/^-?\d+(\.\d+)?$/.test(v)) castFail(v, target, line);
      return v.indexOf(".") >= 0 ? parseFloat(v) : parseInt(v, 10);
    }
    function castNumericValue(v, target, line) {
      if (typeof v === "number") return v;
      if (typeof v === "boolean") return v ? 1 : 0;
      if (typeof v === "string") return castParseNumText(v, target, line);
      castFail(v, target, line);
    }
    function castWarn(ctx, msg) {
      if (ctx) { if (!ctx.warnings) ctx.warnings = []; ctx.warnings.push(msg); }
    }
    function doCast(v, target, line, ctx) {
      if (target === "any") return v;
      if (target === "str" || target === "chr") {
        if (target === "chr" && typeof v !== "string") castFail(v, target, line);
        return display(v); /* display form — any as str always works */
      }
      if (target === "bln") {
        if (typeof v === "boolean") return v;
        if (v === null || v === undefined) return false;
        if (typeof v === "string") return cpLen(v) > 0; /* empty rule: "false" as bln is tru (§5a.7: codepoint length) */
        if (typeof v === "number") return v !== 0;
        if (Array.isArray(v)) return v.length > 0;
        return Object.keys(v).length > 0; /* row / instance: is there anything here? */
      }
      if (CAST_NUM_TARGETS[target]) {
        if (typeof v === "number") return v;
        return castNumericValue(v, target, line); /* bln → 1/0, str → decimal parse or error */
      }
      if (CAST_INT_RANGE[target]) {
        var n = castNumericValue(v, target, line);
        if (typeof n !== "number" || !isFinite(n)) castFail(v, target, line);
        var tr = n < 0 ? Math.ceil(n) : Math.floor(n); /* truncate toward zero */
        var range = CAST_INT_RANGE[target];
        if (tr < range[0] || tr > range[1]) castFail(v, target, line); /* overflow: error, never a clamp */
        if (tr !== n) castWarn(ctx, "Cast warning: " + castValText(v) + " as " + target + " → " + tr + " (fraction " + display(Math.round((n - tr) * 1e10) / 1e10) + " dropped — truncated toward zero)");
        return tr;
      }
      if (target === "lst") {
        if (Array.isArray(v)) return v;
        castFail(v, target, line);
      }
      if (target === "row") {
        if (v && typeof v === "object" && !Array.isArray(v) && !isInstance(v)) return v;
        castFail(v, target, line);
      }
      castFail(v, target, line);
    }
    /* ---------------- run limits + strict CSV import check (Phase 3, piece 3) ----------------
       One place for the per-run limits (product plan p. 12: step, time, and
       output-size limits per run, with a plain-language stop message naming
       the step that hit the limit). The interpreter enforces the time and
       output limits on every run; the import card enforces the CSV size and
       row limits before a run starts, with a strict pre-check (below) that
       names the file line of any bad row. parseCSV itself is deliberately
       unchanged, so the language core and the transpiled parse_csv in every
       target keep their existing behaviour -- strictness lives at the import
       boundary, not in the language. */
    var RUN_LIMITS = { maxCsvRows: 5000, maxCsvBytes: 5000000, maxCsvFields: 64, maxOutputRows: 10000, maxRunMs: 30000 };
    function checkRunDeadline(ctx, line, where) {
      if (ctx && ctx.runDeadline && Date.now() > ctx.runDeadline)
        throw CSError("Stopped in " + (where || "this run") + " -- the run passed its " + (RUN_LIMITS.maxRunMs / 1000) + "-second limit (product plan p. 12). Nothing after this step ran.", line);
    }
    /* Strict CSV pre-check for imports. Mirrors parseCSV's state machine
       (quoted fields, "" escapes, embedded newlines in quotes, CRLF, blank
       lines dropped) but reports instead of silently coping: a ragged row, a
       duplicate or empty header, or an unterminated quote is an error naming
       the file line, and blank lines are counted, not hidden. Returns a
       report; ok is false when anything is wrong or a limit is hit. Nothing
       is imported on a failed check -- there is no partial or truncated import. */
    function validateCsvImport(text, fileName, maxRows) {
      var src = String(text == null ? "" : text);
      var limit = (typeof maxRows === "number" && maxRows > 0) ? Math.min(maxRows, RUN_LIMITS.maxCsvRows) : RUN_LIMITS.maxCsvRows;
      var bytes = (typeof byteLength === "function") ? byteLength(src) : src.length;
      var report = { fileName: fileName || "import.csv", bytes: bytes, dataRows: 0, columns: [], blankLinesSkipped: 0, errors: [], ok: false };
      function fail(line, message) { report.errors.push({ line: line, message: message }); }
      if (bytes > RUN_LIMITS.maxCsvBytes) {
        fail(1, "Stopped at the Import CSV step -- \"" + report.fileName + "\" is " + bytes + " bytes, over the " + RUN_LIMITS.maxCsvBytes + "-byte (5 MB) limit for one import. Split the file into smaller files and import them one at a time. Nothing was imported.");
        return report;
      }
      var inQ = false, quoteLine = 0, lineNo = 1, rowStartLine = 1;
      var field = "", fields = [], header = null, raggedShown = 0, raggedMore = 0;
      function endField() { fields.push(field); field = ""; }
      function endRow() {
        endField();
        if (fields.length === 1 && fields[0] === "") { report.blankLinesSkipped++; }
        else if (header === null) {
          header = fields.map(function (h) { return String(h).trim(); });
          if (header.length > RUN_LIMITS.maxCsvFields) fail(rowStartLine, "Line " + rowStartLine + ": the header row has " + header.length + " columns, over the " + RUN_LIMITS.maxCsvFields + "-column limit for one import.");
          else if (header.every(function (h) { return h === ""; })) fail(rowStartLine, "Line " + rowStartLine + ": the header row is empty -- the first non-blank line must list the column names.");
          else {
            var seen = {};
            header.forEach(function (h) { if (seen[h]) fail(rowStartLine, "Line " + rowStartLine + ": the header lists \"" + h + "\" twice -- the second column would silently overwrite the first, so nothing was imported. Rename one of them."); seen[h] = true; });
            report.columns = header.slice();
          }
        } else {
          report.dataRows++;
          if (fields.length !== header.length) {
            if (raggedShown < 5) { raggedShown++; fail(rowStartLine, "Line " + rowStartLine + ": data row " + report.dataRows + " has " + fields.length + " fields but the header has " + header.length + " -- a missing or extra comma, or an unclosed quote earlier in the file. Nothing was imported."); }
            else raggedMore++;
          }
        }
        fields = []; field = "";
      }
      var cps = cpChars(src); /* §5a.7: scan codepoints, as parseCSV does */
      for (var i = 0; i < cps.length; i++) {
        var c = cps[i];
        if (inQ) {
          if (c === "\"") { if (cps[i + 1] === "\"") { field += "\""; i++; } else inQ = false; }
          else { field += c; if (c === "\n") lineNo++; }
        } else if (c === "\"") { inQ = true; quoteLine = lineNo; }
        else if (c === ",") endField();
        else if (c === "\n") { endRow(); lineNo++; rowStartLine = lineNo; }
        else if (c !== "\r") field += c;
      }
      if (inQ) fail(quoteLine, "Line " + quoteLine + ": a quoted field starting here never closes -- a missing closing quote. Nothing was imported.");
      else if (field !== "" || fields.length) endRow();
      if (header === null && !report.errors.length) fail(1, "Line 1: the file is empty -- it needs a header row naming the columns, then one data row per line. Nothing was imported.");
      if (raggedMore) report.errors.push({ line: 0, message: "and " + raggedMore + " more ragged row(s) like the ones above." });
      if (!report.errors.length && report.dataRows > limit)
        fail(1, "Stopped at the Import CSV step -- \"" + report.fileName + "\" has " + report.dataRows + " data rows, over the " + limit + "-row limit for one import. Split the file into smaller files and import them one at a time. Nothing was imported, and no rows were dropped or truncated.");
      report.ok = report.errors.length === 0;
      return report;
    }
    function csvField(s) {
      if (s === "") return "";
      if (/^-?\d+(\.\d+)?$/.test(s)) return parseFloat(s);
      return s;
    }
    function parseCSV(text) {
      var rows = [], row = [], field = "", inQ = false, i, c;
      /* §5a.7: the scan walks codepoints ([...str]), so an astral
         character in a field is read as one character, never as
         two surrogate halves. The delimiters it tests for (quote,
         comma, newline, CR) are all single codepoints. */
      var src = cpChars(text);
      function endField() { row.push(field); field = ""; }
      function endRow() { endField(); rows.push(row); row = []; }
      for (i = 0; i < src.length; i++) {
        c = src[i];
        if (inQ) {
          if (c === "\"") { if (src[i + 1] === "\"") { field += "\""; i++; } else inQ = false; }
          else field += c;
        } else if (c === "\"") inQ = true;
        else if (c === ",") endField();
        else if (c === "\n") endRow();
        else if (c !== "\r") field += c;
      }
      if (field !== "" || row.length) endRow();
      rows = rows.filter(function (r) { return !(r.length === 1 && r[0] === ""); });
      if (!rows.length) return [];
      var heads = rows[0].map(function (h) { return String(h).trim(); });
      var out = [];
      for (i = 1; i < rows.length; i++) {
        var o = {};
        for (var k = 0; k < heads.length; k++) o[heads[k]] = csvField((rows[i][k] || "").trim());
        out.push(o);
      }
      return out;
    }
    function fmtStr(fmt, args) {
      return String(fmt).replace(/\{(\d+)\}/g, function (_, n) {
        var v = args[Number(n)];
        return v === undefined ? "{" + n + "}" : display(v);
      });
    }
    /* ---------------- class instances (cls, Step 1 of the sys migration) ----------------
       An instance is a plain object: its fields, plus a type tag
       (__cls) and a version (__v). That is also its serialised form
       when it crosses a step boundary — fields-only JSON with the
       type tag and version — so bench artifacts and exports carry
       exactly what the interpreter holds. */
    function isInstance(v) { return !!v && typeof v === "object" && !Array.isArray(v) && typeof v.__cls === "string"; }
    function classDef(ctx, clsId) {
      return ctx && ctx.registry ? resolveClassEntry(ctx.registry, clsId, ctx.currentNs || null) : null;
    }
    /* Decision 5 access gate (sys-migration v2 §5f): a class's
       modifier (entry.access, default pub) controls extension only —
       whether a mapp whose file states this class may be called on
       it without a use mapp declaration in the class file. It does
       NOT control construction (new), taking the class as a port
       type, or reading its fields (getMember / makeInstance never
       call this). pub is open: no declaration needed. pri is
       closed: declaration required. pro (protected — the class and
       its subclasses) and itl (internal — the same library) act
       like pri until inheritance / the library boundary exist, but
       keep their own modifier and their own error wording, so the
       behaviour can widen later without renaming anything.
       Both spellings call this one gate — the shorthand in
       evalCall's member branch and the plain form in evalCall's
       entry branch — so neither spelling is a backdoor around the
       other. The transpiler's emitClassGate is the twin check. */
    function classAccess(cls) { return cls && cls.access ? cls.access : "pub"; }
    function checkClassGate(cls, clsId, mName, line) {
      var access = classAccess(cls);
      if (access === "pub") return;
      if (cls.methods && cls.methods.indexOf(mName) >= 0) return;
      var extra = access === "pro"
        ? " Protected (pro) covers the class and its subclasses — there are no subclasses yet, so pro acts like pri for now."
        : access === "itl"
        ? " Internal (itl) covers the same library — that boundary is not drawn yet, so itl acts like pri for now."
        : "";
      throw CSError("'" + mName + "' is not declared on " + access + " class " + clsId + " — add 'use mapp " + mName + "' to the " + clsId + " class file, or change it to pub." + extra, line);
    }
    /* Primitive receivers (sys migration, Step 2): a method whose
       class is a primitive type — ns sys str, class str — has no
       cls file in the registry; its receiver is a plain value of
       that primitive type, and ths IS that value (ths.len, ths[i],
       ths itself). primReceiverType returns the primitive class
       name when the method takes a primitive receiver, else null. */
    var PRIM_RECEIVER_TYPES = { str: true, chr: true, int: true, num: true, dbl: true, flt: true, lng: true, dec: true, bool: true, bln: true, lst: true, row: true };
    function primReceiverType(entry, ctx) {
      if (!entry || !entry.className || !entry.clsId) return null;
      if (classDef(ctx, entry.clsId)) return null;
      return PRIM_RECEIVER_TYPES[entry.className] ? entry.className : null;
    }
    function primValueFits(type, v) {
      switch (type) {
        case "str": case "chr": return typeof v === "string";
        case "int": case "lng": return typeof v === "number" && Math.floor(v) === v;
        case "num": case "dbl": case "flt": case "dec": return typeof v === "number";
        case "bool": case "bln": return typeof v === "boolean";
        case "lst": return Array.isArray(v);
        case "row": return !!v && typeof v === "object" && !Array.isArray(v) && !isInstance(v);
      }
      return false;
    }
    /* Decision 18b: answer checking. The checker verifies the
       prompt type fits the declaration; this verifies the answer
       fits the prompt type — the same check in the paused-step
       card (Resume stays gated until it passes), in the
       interpreter when an answer is supplied, and in spirit in
       the transpiled host helper's validation loop (Decision
       23). With choices the answer is a choice name; without, a
       free value parsed as the declared type. */
    function coerceAskAnswer(raw, type, choices, line, name) {
      var label = "ask." + (name || "value");
      function bad(why) {
        throw CSError(label + " answer " + (typeof raw === "string" ? "\"" + raw + "\"" : display(raw)) + " does not fit " + (choices && choices.length ? "its choices" : type || "any") + " — " + why, line || null,
          { stage: "run", token: name || null, expected: choices && choices.length ? "one of: " + choices.map(function (c) { return c.name; }).join(", ") : "a " + (type || "any") + " value", found: typeof raw === "string" ? "\"" + raw + "\"" : display(raw) });
      }
      if (choices && choices.length) {
        var hit = choices.filter(function (c) { return c.name === raw; })[0];
        if (!hit) bad("pick one of: " + choices.map(function (c) { return c.name + " (" + c.label + ")"; }).join(", "));
        return hit.name;
      }
      var t = String(type || "any");
      var base = t.split(" ")[0];
      if (base === "lst") {
        var elem = t.slice(4) || "any";
        var items = Array.isArray(raw) ? raw
          : typeof raw === "string" ? raw.split("\n").map(function (x) { return x.trim(); }).filter(function (x) { return x !== ""; })
          : bad("enter one item per line");
        return items.map(function (x) { return coerceAskAnswer(x, elem, null, line, name); });
      }
      if (["int", "lng", "sht", "byt", "sbt", "ush", "uin", "ulg"].indexOf(base) >= 0) {
        if (typeof raw === "number" && Math.floor(raw) === raw) return raw;
        if (typeof raw === "string" && /^-?\d+$/.test(raw.trim())) return parseInt(raw.trim(), 10);
        bad("enter a whole number");
      }
      if (["num", "dbl", "flt", "dec"].indexOf(base) >= 0) {
        if (typeof raw === "number" && isFinite(raw)) return raw;
        if (typeof raw === "string" && raw.trim() !== "" && isFinite(Number(raw))) return Number(raw);
        bad("enter a number");
      }
      if (base === "bln" || base === "bool") {
        if (typeof raw === "boolean") return raw;
        if (typeof raw === "string" && /^(tru|true)$/i.test(raw.trim())) return true;
        if (typeof raw === "string" && /^(fal|false)$/i.test(raw.trim())) return false;
        bad("enter tru or fal");
      }
      if (base === "str" || base === "chr" || base === "any" || base === "obj" || base === "var" || base === "dyn") {
        if (typeof raw === "string") return raw;
        if (base !== "str" && base !== "chr" && raw !== null && raw !== undefined) return raw;
        bad("enter text");
      }
      /* row / class type: a JSON object from the prompt, or an
         already-built value supplied programmatically. */
      var obj = raw;
      if (typeof raw === "string") {
        try { obj = JSON.parse(raw); } catch (e) { bad("enter a JSON object for this " + t + " value, like {\"name\": \"…\"}"); }
      }
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) bad("enter a JSON object for this " + t + " value");
      if (t.indexOf(".") > 0 && t.indexOf(" ") < 0 && !obj.__cls) obj.__cls = t;
      return obj;
    }
    /* Decision 18b runtime: evaluating ask.name. A value supplied
       up front (a parm ask, collected at run start) is used as
       before — same syntax, earlier timing. Otherwise, in a pipp,
       the run pauses at this step: the pause error carries the
       prompt (name, declared type, choices) and the answer key,
       and resuming re-runs with the answer recorded under that
       key. Pipps are pure and prev. is frozen, so the re-run
       reaches the same step deterministically — the same replay
       the loop-threshold Continue uses — and ?? short-circuiting
       means the ask is only ever reached when the left side was
       nul, so an auto-decided run never pauses. Inside a mapp
       there is no mid-run prompt: a missing ask. there is an
       error naming the up-front collection. */
    function evalAsk(node, env, ctx) {
      var name = node.name;
      var type = node.askType || "any";
      var choices = node.askChoices || null;
      ctx.askLog = ctx.askLog || [];
      function logAnswer(key, answer, source) {
        if (ctx.askLog.some(function (a) { return a.key === key; })) return;
        ctx.askLog.push({ key: key, name: name, type: type, choices: choices ? choices.map(function (c) { return c.name; }) : null,
                          answer: cloneValue(answer), source: source, step: ctx.currentStepName || null,
                          line: node.line || null, fileId: ctx.entryId || null });
      }
      if (ctx.ask && Object.prototype.hasOwnProperty.call(ctx.ask, name) && ctx.ask[name] !== undefined && ctx.ask[name] !== null) {
        var supplied = coerceAskAnswer(ctx.ask[name], type, choices, node.line, name);
        logAnswer("up-front|ask." + name, supplied, "up-front");
        /* Copy-in: the answer handed to scope is a deep copy, so
           mutating it cannot reach the supplied / recorded answer. */
        return copyInValue(supplied);
      }
      var key = (ctx.pippInstanceKey || ctx.entryId || "parm") + "|" + (ctx.entryId || "") + "|" + (node.line || 0) + "|ask." + name;
      if (ctx.askAnswers && Object.prototype.hasOwnProperty.call(ctx.askAnswers, key)) {
        var answered = coerceAskAnswer(ctx.askAnswers[key], type, choices, node.line, name);
        logAnswer(key, answered, "connector");
        return copyInValue(answered);
      }
      if (ctx.entryKind === "mapp")
        throw CSError("ask." + name + " has no value — a mapp never prompts mid-run (Decision 18b), so its asks are collected up front: pin it in the parm (who = ask \"…\") or pull the decision into the calling pipp as a connector step (decision = auto.decision ?? ask." + name + ") and pass the result in.", node.line,
          { stage: "run", token: name, hint: "Collect ask." + name + " at run start in the parm, or ask in the pipp and pass the answer to this mapp as a port." });
      var e = CSError("Paused at ask." + name + " — this step needs a human " + (choices && choices.length ? "choice (" + choices.map(function (c) { return c.name; }).join(", ") + ")" : type + " value") + " before the run can continue (Decision 18b).", node.line,
        { stage: "run", token: name, hint: "Answer in the paused-step card and Resume, or Stop the run. Nothing later has run yet." });
      e.isAskPause = true;
      e.ask = { key: key, name: name, type: type, choices: choices, line: node.line || null,
                fileId: ctx.entryId || null, step: ctx.currentStepName || null };
      e.trace = ctx.trace;
      e.askLog = ctx.askLog;
      e.exceptionLog = ctx.exceptionLog || [];
      return (function () { throw e; })();
    }

    /* ---------------- constructors (Decision 20) ----------------
       `new` always means "call a constructor of this class with
       these arguments"; what varies is which constructors the
       class offers. With no declared signatures a class offers
       two inferred constructors: the full parameterized one from
       the in list (the named-field construction that already
       existed — a field with an explicit default or opt may be
       left out of it, every other field is required) and a
       parameterless one whose fields fill in from their defaults.
       Declaring any signature in the class file (new myClass(…),
       parsed above) replaces both inferred ones — declare any,
       declare all you want, the C# rule — and each declared
       signature takes a subset of the fields, the rest defaulting.
       Overloads match like mapp overloads (selectCtor below, the
       twin of selectOverload): named arguments must be parameters
       of the signature, positional values fill the open parameters
       in order, required parameters must be covered, and each
       value's type must fit. Ambiguity and calling a constructor
       the class does not offer are check-time errors naming the
       constructors that exist. The checker (checkDeclaredTypes),
       the interpreter (makeInstance), and the transpiler (emitE's
       new case + transpileClass) all run this one selection, so
       the three refuse and accept the same constructions.
       Complex construction stays a factory mapp; use mapp
       constructors are parked (Decision 20). */
    function ctorParam(cls, name) {
      var fld = null;
      cls.fields.forEach(function (f) { if (f.name === name) fld = f; });
      return fld ? { name: fld.name, type: fld.type, field: fld, required: true } : null;
    }
    function effectiveCtors(cls) {
      if (cls.ctors && cls.ctors.length)
        return cls.ctors.map(function (c) {
          return { params: c.params.map(function (p) { return ctorParam(cls, p.name) || { name: p.name, type: p.type, field: null, required: true }; }),
                   declared: true, line: c.line };
        });
      var full = { params: cls.fields.map(function (f) {
                     return { name: f.name, type: f.type, field: f, required: !f.def && !f.opt };
                   }),
                   declared: false, inferred: "full", line: null };
      var parameterless = { params: [], declared: false, inferred: "parameterless", line: null };
      /* A fieldless class's two inferred constructors are the
         same signature — offer it once, not as an ambiguity. */
      return cls.fields.length ? [parameterless, full] : [parameterless];
    }
    function ctorSig(cls, ctor) {
      return "new " + cls.id + "(" + ctor.params.map(function (p) { return p.type + " " + p.name; }).join(", ") + ")";
    }
    function ctorSigsText(cls) {
      return effectiveCtors(cls).map(function (c) { return ctorSig(cls, c); }).join(" and ");
    }
    /* Primitive defaults (Decision 20, settled Dec 12): numbers
       0, str "", bln fal, lst the empty list, row the empty row —
       so a field a constructor omits almost always fills in
       cleanly. chr shares str's "", dct the empty row's shape,
       and the any-family (any / obj / var / dyn) defaults to nul,
       the one value every any holds. A class type has no
       primitive default: it fills from its own parameterless
       constructor when it has a usable one, and is otherwise the
       check-time error below — no silent nul fields, no
       half-built instances. Each call builds fresh [] / {} so
       two instances never share a default list or row. */
    function primitiveDefault(type) {
      var base = String(type || "any").split(" ")[0];
      if (["int", "lng", "sht", "byt", "sbt", "ush", "uin", "ulg", "num", "dbl", "flt", "dec"].indexOf(base) >= 0)
        return { ok: true, value: 0 };
      if (base === "str" || base === "chr") return { ok: true, value: "" };
      if (base === "bln" || base === "bool") return { ok: true, value: false };
      if (base === "lst") return { ok: true, value: [] };
      if (base === "row" || base === "dct") return { ok: true, value: {} };
      if (base === "any" || base === "obj" || base === "var" || base === "dyn") return { ok: true, value: null };
      return { ok: false, value: null };
    }
    /* Can this field fill in when a constructor omits it? An
       explicit default or opt always can; a primitive type takes
       its primitive default; a class type needs a usable
       parameterless constructor of its own class — offered, and
       itself defaultable all the way down. `visiting` is the chain
       of classes already being defaulted, so a class that holds
       itself (directly or in a cycle) is not usable rather than
       recursing forever. */
    function fieldCoverable(cls, f, registry, visiting) {
      if (f.def || f.opt) return true;
      if (primitiveDefault(f.type).ok) return true;
      var target = registry ? resolveClassEntry(registry, f.type, cls ? cls.ns : null) : null;
      if (!target) return false;
      return hasUsableParameterless(target, registry, (visiting || []).concat([cls.id]));
    }
    function hasUsableParameterless(cls, registry, visiting) {
      visiting = visiting || [];
      if (visiting.indexOf(cls.id) >= 0) return false;
      var ctors = effectiveCtors(cls), offered = false;
      ctors.forEach(function (c) { if (!c.params.length) offered = true; });
      if (!offered) return false;
      return cls.fields.every(function (f) { return fieldCoverable(cls, f, registry, visiting); });
    }
    function uncoverableFieldText(cls, f, ctor) {
      return (ctor && ctor.declared
          ? cls.id + " declares " + ctorSig(cls, ctor) + " but omits field '" + f.name + "' (" + f.type + ")"
          : "new " + cls.id + ": field '" + f.name + "' (" + f.type + ") is omitted by " + (ctor ? ctorSig(cls, ctor) : "this constructor")) +
        " and has no default to fill in — " + f.type + " has no parameterless constructor" +
        (String(f.type).indexOf(".") > 0 ? "" : " and no primitive default") +
        ", so there is no value for '" + f.name + "' (no silent nul, no half-built instance). Give '" + f.name +
        "' an explicit default in " + cls.id + " (in " + f.type + " " + f.name + " = …)" +
        (String(f.type).indexOf(".") > 0 ? ", declare new " + String(f.type).split(".").pop() + "() in " + f.type + "," : "") +
        " or pass '" + f.name + "' when constructing";
    }
    /* The omitted fields of one chosen constructor must all be
       coverable — checked identically by checker, interpreter,
       and transpiler, so an uncoverable construction is a
       check-time error in every back end. */
    function checkCtorOmitted(cls, ctor, registry, line) {
      var taken = {};
      ctor.params.forEach(function (p) { taken[p.name] = true; });
      cls.fields.forEach(function (f) {
        if (!taken[f.name] && !fieldCoverable(cls, f, registry, []))
          throw CSError(uncoverableFieldText(cls, f, ctor), line || ctor.line, { stage: "check", fileId: cls.id });
      });
    }
    /* A declared signature that omits an uncoverable field makes
       the class itself invalid, whether or not anyone calls that
       constructor yet — the registry half of the signature check
       (the file-local half is in parseFile). Inferred constructors
       are not validated this way: a class holding a
       no-parameterless class is fine to construct in full; only
       calling its inferred parameterless constructor errors. */
    function validateDeclaredCtors(cls, registry) {
      if (!cls.ctors || !cls.ctors.length) return;
      effectiveCtors(cls).forEach(function (ctor) { checkCtorOmitted(cls, ctor, registry, ctor.line); });
    }
    /* One argument's fit against one parameter, scored the way
       overloadScore scores a port: a concrete type fit is 2, an
       any-ish parameter or an unknown (any) argument type is 0, a
       mismatch is -1. The interpreter passes values (hasValue),
       the checker and transpiler pass inferred types; the scoring
       mirrors portTypeScore either way, so an int argument fits an
       int and a num parameter equally in every back end and the
       tie is the same ambiguity. nul fits only a parameter whose
       field is opt or carries a default (or is any-family) —
       passing nul for a required field is not a construction. */
    function ctorArgScore(param, arg) {
      var base = String(param.type || "any").split(" ")[0];
      var anyish = base === "any" || base === "obj" || base === "var" || base === "dyn" || base === "non";
      var isNul = arg.hasValue ? arg.value === null : arg.type === "nul";
      if (isNul) return (anyish || (param.field && (param.field.opt || param.field.def))) ? 1 : -1;
      if (anyish) return 0;
      if (arg.hasValue) return portTypeScore(param.type, arg.value);
      if (!arg.type || arg.type === "any") return 0;
      return typesFit(param.type, arg.type) ? 2 : -1;
    }
    function ctorScore(ctor, argDescs) {
      var covered = {}, score = 0, named = {}, posArgs = [];
      argDescs.forEach(function (a) { if (a.name) named[a.name] = a; else posArgs.push(a); });
      for (var n in named) {
        if (!Object.prototype.hasOwnProperty.call(named, n)) continue;
        var p = null;
        ctor.params.forEach(function (x) { if (x.name === n) p = x; });
        if (!p) return -1;
        var s0 = ctorArgScore(p, named[n]);
        if (s0 < 0) return -1;
        covered[p.name] = true; score += s0;
      }
      var openParams = ctor.params.filter(function (x) { return !covered[x.name]; });
      if (posArgs.length > openParams.length) return -1;
      for (var i = 0; i < posArgs.length; i++) {
        var s1 = ctorArgScore(openParams[i], posArgs[i]);
        if (s1 < 0) return -1;
        covered[openParams[i].name] = true; score += s1;
      }
      for (var j = 0; j < ctor.params.length; j++)
        if (!covered[ctor.params[j].name] && ctor.params[j].required) return -1;
      /* The inferred pair coexists by design: new Thing() is the
         parameterless constructor even when every field of the
         full constructor happens to carry a default and it would
         fit too. */
      if (ctor.inferred === "parameterless" && !argDescs.length) score += 1;
      return score;
    }
    /* Pick the constructor a construction means, or throw the
       check-time error: a field given twice, a name that is not a
       field, ambiguity, or a constructor the class does not offer
       (naming the ones it does). Returns { ctor, bound } with
       bound mapping field name to the argument descriptor that
       fills it. */
    function selectCtor(cls, argDescs, line) {
      var seenNamed = {};
      argDescs.forEach(function (a) {
        if (!a.name) return;
        if (!cls.fields.some(function (f) { return f.name === a.name; }))
          throw CSError("new " + cls.id + ": the class has no field named '" + a.name + "' — its fields are: " + cls.fields.map(function (f) { return f.name; }).join(", "), line, { stage: "check" });
        if (seenNamed[a.name]) throw CSError("new " + cls.id + ": field '" + a.name + "' was given twice", line, { stage: "check" });
        seenNamed[a.name] = true;
      });
      var ctors = effectiveCtors(cls), best = null, bestScore = -1, tied = false;
      ctors.forEach(function (ctor) {
        var s = ctorScore(ctor, argDescs);
        if (s < 0) return;
        if (s > bestScore) { best = ctor; bestScore = s; tied = false; }
        else if (s === bestScore) tied = true;
      });
      if (tied)
        throw CSError("This construction of " + cls.id + " is ambiguous — more than one constructor fits equally well: " + ctorSigsText(cls) + ". Name the arguments to pick one.", line,
          { stage: "check", hint: "Named arguments pick a constructor by its fields: " + ctors.map(function (c) { return ctorSig(cls, c); }).join(", ") + "." });
      if (!best) {
        var msg = "new " + cls.id + " with these arguments does not match any constructor " + cls.id + " offers — it has constructors: " + ctorSigsText(cls) + ".";
        if (!cls.ctors || !cls.ctors.length) {
          /* The pre-Decision-20 partial construction keeps its
             wording: the full constructor is missing a required
             field, and the parameterless one takes no arguments. */
          var given = {}, posGiven = 0;
          argDescs.forEach(function (a) { if (a.name) given[a.name] = true; else posGiven++; });
          var openFields = cls.fields.filter(function (f) { return !given[f.name]; }).slice(posGiven);
          var missing = null;
          openFields.forEach(function (f) { if (!missing && !f.def && !f.opt) missing = f; });
          if (missing && argDescs.length)
            msg = "new " + cls.id + " is missing the required field '" + missing.name + "' (" + missing.type + ") — the class declares it with no default, so the full constructor needs a value for it, and the parameterless constructor takes no arguments. " + cls.id + " offers: " + ctorSigsText(cls) + ".";
          else if (argDescs.length > cls.fields.length)
            msg = "new " + cls.id + " got too many values — the class has " + cls.fields.length + " fields. " + cls.id + " offers: " + ctorSigsText(cls) + ".";
        } else if (!argDescs.length) {
          msg = cls.id + " has no parameterless constructor — it declares its constructors, so neither inferred constructor exists (declare any, declare all you want). It offers: " + ctorSigsText(cls) + ". Add new " + cls.name + "() to the " + cls.id + " class file if parameterless construction should work.";
        }
        throw CSError(msg, line, { stage: "check",
          hint: (cls.ctors && cls.ctors.length)
            ? "Declared signatures replace both inferred constructors. Complex construction is a factory mapp returning a " + cls.id + "."
            : "Construct in full (" + ctorSig(cls, ctors[ctors.length - 1]) + ") or parameterless (new " + cls.id + "()), where defaults fill every field." });
      }
      var bound = {}, posArgs2 = [];
      argDescs.forEach(function (a) { if (a.name) bound[a.name] = a; else posArgs2.push(a); });
      var open2 = best.params.filter(function (p) { return !bound[p.name]; });
      posArgs2.forEach(function (a, i) { bound[open2[i].name] = a; });
      return { ctor: best, bound: bound };
    }
    /* The value an omitted field takes: its explicit default, nul
       for opt, its primitive default, or a fresh parameterless
       instance of its class. checkCtorOmitted has already refused
       the uncoverable case before this runs; the throw here is
       the same error kept as a guard. */
    function fieldDefaultValue(cls, f, ctx, line) {
      if (f.def) return evalExpr(f.def, {}, ctx);
      if (f.opt) return null;
      var prim = primitiveDefault(f.type);
      if (prim.ok) return prim.value;
      var target = classDef(ctx, f.type);
      if (target && hasUsableParameterless(target, ctx.registry, [cls.id]))
        return makeInstance(target, [], ctx, line);
      throw CSError(uncoverableFieldText(cls, f, null), line, { stage: "check", fileId: cls.id });
    }
    function makeInstance(cls, argVals, ctx, line) {
      validateDeclaredCtors(cls, ctx.registry);
      var argDescs = argVals.map(function (a) { return { name: a.name, value: a.value, hasValue: true }; });
      var picked = selectCtor(cls, argDescs, line);
      checkCtorOmitted(cls, picked.ctor, ctx.registry, line);
      var inst = { __cls: cls.id, __v: 1 };
      cls.fields.forEach(function (f) {
        inst[f.name] = picked.bound[f.name] ? picked.bound[f.name].value : fieldDefaultValue(cls, f, ctx, line);
      });
      return inst;
    }
    function evalGet(cls, get, inst, ctx, line) {
      var env = { ths: inst };
      cls.fields.forEach(function (f) { env[f.name] = inst[f.name]; });
      var sub = childCtx(ctx);
      return evalExpr(get.expr, env, sub);
    }

    /* ---------------- generalised shorthand switch (sys-migration v2 §5b) ----------------
       A member call on a primitive value — txt.split(" "), items.join(", "),
       row.greet() — is resolved by (receiver type, method name) in the
       registry BEFORE any host fall-through: a string looks up
       sys.str.<method>, a list sys.lst.<method>, a row sys.row.<method>.
       No method name is special-cased. If no sys.* entry exists, any other
       library mapp whose receiver is that primitive type is found the same
       way (a user-written row method: ns demo row + mapp greet makes
       row.greet() work, §3.6); two such mapps with the same (type, method)
       are an ambiguity error naming both plain forms. When the
       registry has nothing, there is no built-in to fall through
       to any more (host removal, §5e / Step 12): the caller errors
       naming the replacement (formerHostUseText below).
       invokeShorthand unwraps a single-out method to its one out value —
       the shape a shorthand caller uses (words = txt.split(" ") is
       a list, not a bundle); a multi-out method returns its bundle,
       as a class shorthand call does. */
    function primShorthandEntry(ctx, target, mName, line) {
      var type = null;
      if (typeof target === "string") type = "str";
      else if (Array.isArray(target)) type = "lst";
      else if (target && typeof target === "object" && !isInstance(target)) type = "row";
      if (!type || !ctx || !ctx.registry) return null;
      var exact = ctx.registry["sys." + type + "." + mName];
      if (exact && exact.kind !== "cls") return exact;
      var found = [];
      Object.keys(ctx.registry).forEach(function (id) {
        var e = ctx.registry[id];
        if (e && e.kind !== "cls" && e.className === type && e.name === mName && primReceiverType(e, ctx)) found.push(e);
      });
      if (found.length > 1)
        throw CSError("'" + mName + "' is ambiguous as a shorthand on a " + type + " — " + found.map(function (e) { return e.id; }).join(" and ") + " both define it. Write the plain form instead: " + found.map(function (e) { return e.id + "(value, …)"; }).join(" or "), line);
      return found.length ? found[0] : null;
    }
    function invokeShorthand(entry, target, argVals, ctx, line) {
      var res = invoke(entry, argVals, ctx, line, target);
      return entry.outPorts.length === 1 ? res[entry.outPorts[0].name] : res;
    }

    /* ---------------- former built-ins (sys-migration v2 §5e, Step 12) ----------------
       There are no built-in methods any more: the host dispatch is
       deleted, and every former built-in lives in the Library as a
       sys.* mapp (or is syntax). One wording for "you called a
       former built-in" is shared by the interpreter (evalCall /
       getMember here), the transpiler (emitCall), and the Library
       dependency checkers (which prefix it with "Warning: ") — so
       a check, a run, and a transpile all name the same
       replacement. formerHostUseText(recv, method) returns that
       sentence, or null when method was never a built-in:
       - split / trim / upper / lower / replace / parse / format /
         join name their sys.* plain form;
       - contains names sys.str.contains for a string and
         sys.lst.contains for a list;
       - len() names the member read — .len is syntax, not a
         method, so txt.len() is an error and txt.len is the fix;
       - add names the append syntax, never a sys.* file — there
         is no add mapp: items[] += x (desktop), or items app x
         in alpha. */
    var FORMER_HOST_SYS = { split: "sys.str.split", trim: "sys.str.trim", upper: "sys.str.upper", lower: "sys.str.lower", replace: "sys.str.replace", parse: "sys.str.parse", format: "sys.str.format", join: "sys.lst.join" };
    var FORMER_HOST_NOARG = { trim: true, upper: true, lower: true, parse: true };
    function formerHostUseText(recv, method) {
      recv = recv || "value";
      if (method === "add")
        return recv + ".add(...) is not a method any more — there is no add mapp; append is syntax: use items[] += x, or items app x in alpha (here: " + recv + "[] += x, or " + recv + " app x)";
      if (method === "len")
        return recv + ".len() is not a method — .len is syntax, not a method: use " + recv + ".len (a member read, no call) instead";
      if (method === "contains")
        return recv + ".contains(...) is a built-in — use sys.str.contains(" + recv + ", ...) for a string, or sys.lst.contains(" + recv + ", ...) for a list, instead";
      if (recv === "string" && method === "format")
        return "string.format(...) is gone — there are no built-in methods: use sys.str.format(...) instead, with the format string as the first value";
      var sysId = FORMER_HOST_SYS[method];
      if (!sysId) return null;
      return recv + "." + method + "(...) is a built-in — use " + sysId + "(" + recv + (FORMER_HOST_NOARG[method] ? "" : ", ...") + ") instead";
    }
    /* The interpreter's end of a member call that no library entry
       claimed: a former built-in errors naming its replacement
       (above); anything else keeps the plain no-method wording the
       host dispatch used for unknown methods. */
    function unknownMemberCall(target, method, line, recvName) {
      var recv = recvName || "value";
      if (typeof target === "string" || Array.isArray(target)) {
        var txt = formerHostUseText(recv, method);
        if (txt) throw CSError(txt, line, { hint: txt });
        throw CSError((typeof target === "string" ? "A string" : "A list") + " has no method ." + method, line);
      }
      throw CSError("That value has no method ." + method, line);
    }

    function getMember(obj, name, line, ctx) {
      if (obj === null || obj === undefined) throw CSError("Cannot read ." + name + " — the value is nul", line);
      if (Array.isArray(obj)) {
        if (name === "len") return obj.length;
        /* §5e: a bare method read on a list (items.join with no ())
           names its replacement, like the string case below —
           a member read does not call a method. */
        var lEntry = primShorthandEntry(ctx, obj, name, line);
        if (lEntry) throw CSError("'" + name + "' is a method (" + lEntry.id + ") — a member read does not call it. Call it with (): value." + name + "()", line);
        if (name === "add") throw CSError(formerHostUseText("items", "add"), line);
        if (name === "join" || name === "contains") throw CSError("'" + name + "' is a method (sys.lst." + name + ") — a member read does not call it. Call it with (): value." + name + "()", line);
        throw CSError("No member ." + name + " on a list", line);
      }
      if (typeof obj === "string") {
        if (name === "len") return cpLen(obj); /* §5a.7: codepoints, not UTF-16 units */
        if (name === "parse") {
          /* §5b: csv.parse (a member read, no call) resolves to the
             sys.str.parse library entry, invoked with this string
             as its receiver. There is no built-in parse to fall
             back to any more (§5e / Step 12): with no library entry
             the read is an error naming sys.str.parse. parseCSV
             itself stays as a host-side utility (the import
             pre-check's sibling), but it is not callable from
             CShort. */
          var pEntry = primShorthandEntry(ctx, obj, "parse", line);
          if (pEntry) return invokeShorthand(pEntry, obj, [], ctx, line);
          throw CSError(formerHostUseText("csv", "parse") + " — and the sys.str.parse library file is not in the library", line);
        }
        /* §5b: a bare method read (txt.trim with no ()) is an error
           naming the sys.* method — it must not silently return a
           trimmed / uppercased / lowercased value, as it did before
           the switch. .len above is the only string member read that
           is pure syntax, and csv.parse is handled above. */
        var mEntry = primShorthandEntry(ctx, obj, name, line);
        if (mEntry) throw CSError("'" + name + "' is a method (" + mEntry.id + ") — a member read does not call it. Call it with (): value." + name + "()", line);
        if (name === "trim" || name === "upper" || name === "lower" || name === "split" || name === "contains" || name === "replace" || name === "format")
          throw CSError("'" + name + "' is a method (sys.str." + name + ") — a member read does not call it. Call it with (): value." + name + "()", line);
        throw CSError("No member ." + name + " on a string", line);
      }
      if (typeof obj === "object") {
        if (isInstance(obj)) {
          if (Object.prototype.hasOwnProperty.call(obj, name)) return obj[name];
          var cls = classDef(ctx, obj.__cls);
          if (cls) {
            var get = null;
            cls.gets.forEach(function (g) { if (g.name === name) get = g; });
            if (get) return evalGet(cls, get, obj, ctx, line);
            throw CSError(obj.__cls + " has no field or get named '" + name + "' — the class file declares fields: " +
              cls.fields.map(function (f) { return f.name; }).join(", ") + (cls.gets.length ? "; gets: " + cls.gets.map(function (g) { return g.name; }).join(", ") : ""), line);
          }
          throw CSError("No field '" + name + "' on this " + obj.__cls + " instance (its class file is not in the library)", line);
        }
        if (Object.prototype.hasOwnProperty.call(obj, name)) return obj[name];
        /* Rows are duck-typed (§3.6, §5a.2): a row has no declared
           field list, so reading a named field it does not have
           gives nul, not an error — unlike a class instance above,
           whose fields are declared and checked. */
        return null;
      }
      throw CSError("No member ." + name + " on a " + typeName(obj), line);
    }
    /* ---------------- evaluator ---------------- */
    /* Decision 11: a ret in a mapp / pipp carries no values —
       invoke builds the result from the declared out ports, in
       declared order, out of the environment at the moment the
       ret fires (an early ret returns the outs with their values
       so far; an unassigned out is nul). */
    function RetSignal() {}
    function BrkSignal() {}
    function CtnSignal() {}

    function flattenCallee(node) {
      var parts = [];
      var cur = node;
      while (cur && cur.t === "member") { parts.unshift(cur.name); cur = cur.obj; }
      if (cur && cur.t === "ident") { parts.unshift(cur.name); return parts; }
      return null;
    }

    /* Better debug messages: the closest declared name to a
       mistyped one (edit distance 1–2), for "did you mean…?"
       hints on unknown names and unknown calls. */
    function editDistance(a, b) {
      var m = a.length, n = b.length, prev = [], cur = [], i, j;
      for (j = 0; j <= n; j++) prev[j] = j;
      for (i = 1; i <= m; i++) {
        cur[0] = i;
        for (j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        var tmp = prev; prev = cur; cur = tmp;
      }
      return prev[n];
    }
    function closestName(name, candidates) {
      var best = null, bestD = 3;
      (candidates || []).forEach(function (c) {
        if (c === name) return;
        var d = editDistance(String(name), String(c));
        if (d < bestD) { bestD = d; best = c; }
      });
      return best;
    }

    function evalExpr(node, env, ctx) {
      /* prev. chain (Decisions 14, 21): reads the frozen run-start
         snapshot. Anything missing — first run, a step that did
         not run last time, an iteration that did not happen —
         reads nul, never an error, so prev.x ?? <default> is the
         fallback everywhere. */
      if (node.t === "member" || node.t === "index") {
        var pparts = prevChainParts(node);
        if (pparts) {
          var cur = env.prev || {};
          for (var pi2 = 0; pi2 < pparts.length; pi2++) {
            if (cur === null || cur === undefined) return null;
            var part = pparts[pi2];
            if (part.kind === "member") {
              if (Array.isArray(cur)) { if (part.name === "len") { cur = cur.length; continue; } return null; }
              if (typeof cur === "object" && Object.prototype.hasOwnProperty.call(cur, part.name)) { cur = cur[part.name]; continue; }
              if (isInstance(cur) || typeof cur === "string") { cur = getMember(cur, part.name, node.line, ctx); continue; }
              return null;
            }
            var ix2 = evalExpr(part.expr, env, ctx);
            if (Array.isArray(cur) || typeof cur === "string") {
              var seq = typeof cur === "string" ? cpChars(cur) : cur;
              if (typeof ix2 !== "number" || ix2 < 0 || ix2 >= seq.length) return null;
              cur = seq[ix2]; continue;
            }
            if (cur && typeof cur === "object") {
              cur = Object.prototype.hasOwnProperty.call(cur, String(ix2)) ? cur[String(ix2)] : null;
              continue;
            }
            return null;
          }
          /* Frozen means frozen: the value handed to scope is a
             deep copy, so s = prev.next then s.field as … (or an
             app on s) changes this run's copy, never the snapshot
             a later prev. read in the same run sees. */
          return cur === undefined ? null : copyInValue(cur);
        }
      }
      /* Decision 18b: an ask. chain — ask.review, or a member read
         off the answer (ask.card.name). The innermost ask. node
         is the prompt; the rest reads off its answer. */
      if (node.t === "member") {
        var askChain = [], askCur = node;
        while (askCur && askCur.t === "member" && !isAskNode(askCur)) { askChain.unshift(askCur.name); askCur = askCur.obj; }
        if (isAskNode(askCur)) {
          var askVal = evalAsk(askCur, env, ctx);
          for (var ai = 0; ai < askChain.length; ai++) askVal = getMember(askVal, askChain[ai], node.line, ctx);
          return askVal;
        }
      }
      switch (node.t) {
        case "num": case "str": case "bool": return node.value;
        case "nul": return null;
        case "list": return node.items.map(function (e) { return evalExpr(e, env, ctx); });
        case "ident":
          if (Object.prototype.hasOwnProperty.call(env, node.name)) return env[node.name];
          var unkSug = closestName(node.name, Object.keys(env).concat(ctx.declaredNames || []));
          throw CSError("Unknown name '" + node.name + "' — it is not a port, a local, or a step" + (unkSug ? ". Did you mean '" + unkSug + "'?" : ""), node.line,
            { hint: unkSug ? "Did you mean '" + unkSug + "'? It is declared in this file." : "Declare it first: an in / out port, or a typed local like `str " + node.name + " as …`, or a plain assignment `" + node.name + " as …`.",
              expected: "a name declared in this file", found: "'" + node.name + "'" });
        case "member": {
          var memVal = getMember(evalExpr(node.obj, env, ctx), node.name, node.line, ctx);
          /* parm. / in. are inputs: hand scope a deep copy, like
             an in port, so mutating it cannot reach the parm set. */
          if (node.obj.t === "ident" && (node.obj.name === "parm" || node.obj.name === "in")) return copyInValue(memVal);
          return memVal;
        }
        case "index": {
          var o = evalExpr(node.obj, env, ctx), ix = evalExpr(node.idx, env, ctx);
          if (typeof o === "string") {
            /* §5a.7: a string index reads one full codepoint —
               "😀"[0] is "😀", never a lone surrogate half — and
               the range is the codepoint count, not .length. This
               one case is what makes every character scan written
               in CShort (split, format, parse, upper/lower) count
               and read codepoints. */
            var cps = cpChars(o);
            if (typeof ix !== "number" || ix < 0 || ix >= cps.length) throw CSError("Index " + display(ix) + " is outside the list", node.line);
            return cps[ix];
          }
          if (Array.isArray(o)) {
            if (typeof ix !== "number" || ix < 0 || ix >= o.length) throw CSError("Index " + display(ix) + " is outside the list", node.line);
            return o[ix];
          }
          if (o && typeof o === "object") {
            /* A numeric index into a row is a positional field
               read (§5a.2): a miss is an error naming the position
               and the row's field count — unlike a named read,
               which is duck-typed and gives nul. */
            if (!isInstance(o) && typeof ix === "number") {
              if (Object.prototype.hasOwnProperty.call(o, String(ix))) return o[String(ix)];
              var nf = Object.keys(o).length;
              throw CSError("Row position " + ix + " is out of range — this row has " + nf + (nf === 1 ? " field" : " fields") + (nf ? " (positions 0 to " + (nf - 1) + ")" : ""), node.line);
            }
            return getMember(o, String(ix), node.line, ctx);
          }
          throw CSError("That value cannot be indexed", node.line);
        }
        case "new": {
          var cls = classDef(ctx, node.classId);
          if (!cls) throw CSError("'" + node.classId + "' is not a class in the library — a class is declared by a cls file (see the Classes subtab)", node.line);
          var nargVals = node.args.map(function (a) { return { name: a.name, value: evalExpr(a.value, env, ctx) }; });
          return makeInstance(cls, nargVals, ctx, node.line);
        }
        case "rowlit": {
          /* A row is a plain object, fields in the order written
             (insertion order). Unnamed fields are stored under
             their position as a string key ("0", "1", …), so
             r.0 / r at 0 / r[0] read them through the ordinary
             index path — the same shape parseCSV rows have, so a
             literal row and a parsed row are the same type. */
          var row = {};
          node.fields.forEach(function (f, i) {
            row[f.name !== null ? f.name : String(i)] = evalExpr(f.value, env, ctx);
          });
          return row;
        }
        case "wth": {
          var src = evalExpr(node.obj, env, ctx);
          if (!src || typeof src !== "object" || Array.isArray(src)) throw CSError("wth copies a row or a class instance — got a " + typeName(src), node.line);
          var copy = {};
          Object.keys(src).forEach(function (k) { copy[k] = src[k]; });
          node.changes.forEach(function (ch) {
            if (isInstance(src)) {
              var cls2 = classDef(ctx, src.__cls);
              if (cls2 && !cls2.fields.some(function (f) { return f.name === ch.name; }))
                throw CSError("wth: " + src.__cls + " has no field named '" + ch.name + "' to change", node.line);
            }
            copy[ch.name] = evalExpr(ch.value, env, ctx);
          });
          return copy;
        }
        case "cast": return doCast(evalExpr(node.expr, env, ctx), node.target, node.line, ctx);
        case "not": return !truthy(evalExpr(node.e, env, ctx));
        case "neg": {
          var nv = evalExpr(node.e, env, ctx);
          if (typeof nv !== "number") throw CSError("Cannot negate a " + typeName(nv), node.line);
          return -nv;
        }
        case "postinc": {
          if (node.obj.t !== "ident") throw CSError("inc / dec need a plain name", node.line);
          var old = env[node.obj.name];
          if (typeof old !== "number") throw CSError("inc / dec need a number", node.line);
          env[node.obj.name] = old + node.delta;
          return old;
        }
        case "listpop": {
          /* Decision 6: items pop (last) / items pul (first) —
             removes the item from the list in place and returns it. */
          var lo = evalExpr(node.obj, env, ctx);
          var loName = node.obj.t === "ident" ? "'" + node.obj.name + "' " : "";
          if (!Array.isArray(lo)) throw CSError(loName + node.op + " needs a list — got a " + typeName(lo) + ". pop takes the last item of a list, pul the first", node.line);
          if (!lo.length) throw CSError("Cannot " + node.op + " from " + (loName || "the list ") + "— the list is empty, so there is no item to take", node.line);
          return node.op === "pop" ? lo.pop() : lo.shift();
        }
        case "bin": return evalBin(node, env, ctx);
        case "where": {
          var src = evalExpr(node.obj, env, ctx);
          if (!Array.isArray(src)) throw CSError("where filters a list", node.line);
          var wv = evalExpr(node.value, env, ctx);
          return src.filter(function (item) {
            var fv = item && typeof item === "object" ? item[node.field] : undefined;
            if (fv === undefined) throw CSError("where: no field '" + node.field + "' on the items", node.line);
            return compare(node.op, fv, wv, node.line);
          });
        }
        case "call": return evalCall(node, env, ctx);
      }
      throw CSError("Internal: unknown expression", node.line);
    }

    /* Value equality (§5a.2): two rows are equal when they have
       the same fields with equal values, field by field — named
       fields compare by name (order does not matter), positional
       fields by their position keys, and nested rows / lists
       recurse. Scalars keep the plain identity rule, with nul
       and a missing field's undefined reading as the same empty
       value. */
    function valueEq(a, b) {
      if (a === b) return true;
      var an = a === null || a === undefined, bn = b === null || b === undefined;
      if (an || bn) return an && bn;
      if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
        for (var i = 0; i < a.length; i++) if (!valueEq(a[i], b[i])) return false;
        return true;
      }
      if (typeof a === "object" && typeof b === "object") {
        var ka = Object.keys(a), kb = Object.keys(b);
        if (ka.length !== kb.length) return false;
        for (var j = 0; j < ka.length; j++) {
          if (!Object.prototype.hasOwnProperty.call(b, ka[j])) return false;
          if (!valueEq(a[ka[j]], b[ka[j]])) return false;
        }
        return true;
      }
      return false;
    }

    function compare(op, a, b, line) {
      switch (op) {
        case "eq": return valueEq(a, b);
        case "neq": return !compare("eq", a, b, line);
        case "lt": case "gt": case "lte": case "gte": {
          if (typeof a !== typeof b && !(typeof a === "number" && typeof b === "number"))
            throw CSError("Cannot compare a " + typeName(a) + " with a " + typeName(b), line);
          if (op === "lt") return a < b;
          if (op === "gt") return a > b;
          if (op === "lte") return a <= b;
          return a >= b;
        }
      }
      throw CSError("Not a comparison: " + op, line);
    }

    function evalBin(node, env, ctx) {
      var op = node.op;
      if (op === "and") return truthy(evalExpr(node.l, env, ctx)) ? truthy(evalExpr(node.r, env, ctx)) : false;
      if (op === "or") return truthy(evalExpr(node.l, env, ctx)) ? true : truthy(evalExpr(node.r, env, ctx));
      if (op === "nco") { var lv = evalExpr(node.l, env, ctx); return (lv === null || lv === undefined) ? evalExpr(node.r, env, ctx) : lv; }
      var a = evalExpr(node.l, env, ctx), b = evalExpr(node.r, env, ctx);
      switch (op) {
        case "eq": case "neq": case "lt": case "gt": case "lte": case "gte": return compare(op, a, b, node.line);
        case "ad":
          if (typeof a === "string" || typeof b === "string") return display(a) + display(b);
          if (typeof a === "number" && typeof b === "number") return a + b;
          throw CSError("ad needs two numbers or a string", node.line);
        case "sb": case "mu": case "dv": case "mod": {
          if (typeof a !== "number" || typeof b !== "number") throw CSError("Arithmetic needs numbers", node.line);
          if (op === "sb") return a - b;
          if (op === "mu") return a * b;
          if (op === "dv") { if (b === 0) throw CSError("Division by zero", node.line); return a / b; }
          return a % b;
        }
        case "as": return a; /* cast: value passes through in the interpreter */
        case "is": {
          var tn = node.r.t === "ident" ? node.r.name : "";
          var map = { str: "str", string: "str", int: "num", num: "num", dbl: "num", lst: "lst", bln: "bln", row: "row" };
          return (map[tn] || tn) === typeName(a);
        }
      }
      throw CSError("Internal: unknown operator " + op, node.line);
    }

    function evalCall(node, env, ctx) {
      var parts = flattenCallee(node.callee);
      if (parts && parts.length === 2 && parts[0] === "string" && parts[1] === "format") {
        /* §5e / Step 12: the static string.format spelling is
           retired with the host — it is an error naming its
           replacement, sys.str.format, not a call that runs. */
        throw CSError(formerHostUseText("string", "format"), node.line);
      }
      var entry = null, targetId = null;
      if (parts) {
        /* One resolution rule (resolveCallParts): a bare name walks
           own namespace, then parents, then user last; a dotted
           name means the full name as written, then relative to
           the caller's namespace chain. No suffix guessing. */
        var resolved = resolveCallParts(ctx.registry, parts, ctx.currentNs || null);
        if (resolved.entry) { entry = resolved.entry; targetId = resolved.id; }
        else if (parts.length === 1 && resolved.candidates.length)
          throw CSError(unqualifiedProblemText(parts[0], ctx.currentNs || null, resolved.candidates), node.line);
      }
      if (entry) {
        var argVals = node.args.map(function (a) { return { name: a.name, value: evalExpr(a.value, env, ctx) }; });
        if (entry.className) {
          /* Plain form of a class method: cards.Card.label(card) —
             the first argument is the receiver, the rest are the
             method's ports. The shorthand below is the same call. */
          if (node.all) throw CSError("all multi-call does not apply to class methods yet — call " + targetId + " once per instance", node.line);
          if (!argVals.length) throw CSError(targetId + " is a method on " + entry.clsId + " — its first argument is the instance, as in " + targetId + "(card)", node.line);
          var receiver = argVals[0].value;
          var primType = primReceiverType(entry, ctx);
          if (primType) {
            /* Primitive receiver: sys.str.split(txt, " ") — the
               first argument is a plain value of the primitive
               type, passed through to invoke exactly as the class
               path passes an instance. The plain form is the same
               call as the shorthand (§5g: "the plain form is the
               same call with the value passed first"), so it
               returns what the shorthand returns: a single-out
               method's one out value, unwrapped — the shape the
               §5d-migrated starters use (words =
               sys.str.split(txt, " ") is the list, not a bundle),
               and the shape the transpiler's generated function
               returns. A multi-out method returns its bundle, as
               invokeShorthand does. (Step 10: before this, the
               plain form returned the bundle while the shorthand
               unwrapped, so the two spellings of one call
               disagreed — the class-instance plain form below
               keeps the bundle, as its callers read ports off it.) */
            if (!primValueFits(primType, receiver))
              throw CSError(targetId + " needs a " + primType + " as its first argument — got a " + (isInstance(receiver) ? receiver.__cls : typeName(receiver)), node.line);
            return invokeShorthand(entry, receiver, argVals.slice(1), ctx, node.line);
          }
          /* Decision 5: the plain form is gated exactly like the
             shorthand (checkClassGate) — it must not be a backdoor
             around a pri / pro / itl class's declaration rule. */
          var plainCls = classDef(ctx, entry.clsId);
          if (plainCls) checkClassGate(plainCls, entry.clsId, entry.name, node.line);
          if (!isInstance(receiver) || receiver.__cls !== entry.clsId)
            throw CSError(targetId + " needs a " + entry.clsId + " instance as its first argument — got a " + (isInstance(receiver) ? receiver.__cls : typeName(receiver)), node.line);
          return invoke(entry, argVals.slice(1), ctx, node.line, receiver);
        }
        if (node.all) return multiCall(entry, targetId, argVals, ctx, node.line);
        return invoke(entry, argVals, ctx, node.line);
      }
      if (node.callee.t === "member") {
        var target = evalExpr(node.callee.obj, env, ctx);
        if (isInstance(target)) {
          /* Shorthand method call on a class instance: card.label()
             desugars to cards.Card.label(card) — one call, two
             spellings, and Decision 5 gates both the same way
             (checkClassGate): a pub class (the default) needs no
             use mapp declaration, only the method's own mapp file;
             a pri / pro / itl class also needs the declaration.
             Either way the method's mapp file must be in the
             library, and that file always states its class. */
          var clsId = target.__cls, mName = node.callee.name;
          var cls = classDef(ctx, clsId);
          if (!cls) throw CSError("Cannot call ." + mName + " — the class file for " + clsId + " is not in the library", node.line);
          checkClassGate(cls, clsId, mName, node.line);
          var mEntry = ctx.registry[clsId + "." + mName];
          if (!mEntry) {
            if (cls.methods.indexOf(mName) >= 0)
              throw CSError("Class " + clsId + " declares '" + mName + "' (use mapp " + mName + ") but no mapp file '" + clsId + "." + mName + "' is in the library — the declaration points at a mapp that does not exist", node.line);
            throw CSError("No mapp file '" + clsId + "." + mName + "' is in the library — " + clsId + " is " + classAccess(cls) + ", so no 'use mapp " + mName + "' declaration is the blocker; the method's own mapp file (" + nsLineForClassId(clsId) + ") must exist", node.line);
          }
          if (node.all) throw CSError("all multi-call does not apply to class methods yet — call " + clsId + "." + mName + " once per instance", node.line);
          var iargs = node.args.map(function (a) { return { name: a.name, value: evalExpr(a.value, env, ctx) }; });
          return invoke(mEntry, iargs, ctx, node.line, target);
        }
        /* §5b generalised shorthand switch: the registry lookup by
           (receiver type, method name) is the whole rule —
           txt.split(" ") finds sys.str.split here and returns the
           library answer (["abc"] for an empty separator). There
           is no built-in fall-through any more (§5e / Step 12): a
           method with no library entry is an error naming its
           replacement — sys.str.split for split, the append
           syntax for add, the member read for len() — with the
           CShort line (unknownMemberCall). */
        var sEntry = primShorthandEntry(ctx, target, node.callee.name, node.line);
        if (sEntry) {
          if (node.all) throw CSError("all multi-call does not apply to methods yet — call " + sEntry.id + " once per value", node.line);
          var sargs = node.args.map(function (a) { return { name: a.name, value: evalExpr(a.value, env, ctx) }; });
          return invokeShorthand(sEntry, target, sargs, ctx, node.line);
        }
        unknownMemberCall(target, node.callee.name, node.line, node.callee.obj.t === "ident" ? node.callee.obj.name : null);
        throw CSError("That value has no method ." + node.callee.name, node.line); /* unreachable — unknownMemberCall always throws */
      }
      var callStr = parts ? parts.join(".") : "?";
      var lastName = parts ? parts[parts.length - 1] : "?";
      var elsewhere = parts ? unqualifiedCandidates(ctx.registry, lastName) : [];
      if (elsewhere.length)
        throw CSError("'" + callStr + "' is not a mapp in the library — '" + lastName + "' exists as " + elsewhere.join(" and ") + "; write the full name, like " + elsewhere[0] + "(...)", node.line,
          { hint: "Call it by its full name: " + elsewhere[0] + "(...)", expected: "a mapp in the library", found: "'" + callStr + "'" });
      var shortNames = [];
      Object.keys(ctx.registry || {}).forEach(function (id) { var e2 = ctx.registry[id]; if (e2 && e2.kind !== "cls" && !e2.className) shortNames.push(e2.name); });
      var callSug = closestName(lastName, shortNames);
      throw CSError("'" + callStr + "' is not a mapp in the library, and not a member call" + (callSug ? ". Did you mean '" + callSug + "'?" : ""), node.line,
        { hint: callSug ? "Did you mean '" + callSug + "'? Calls write the full name: ns." + callSug + "(...)" : null, expected: "a mapp in the library", found: "'" + callStr + "'" });
    }

    function bindArgs(entry, argVals, ctx, line) {
      var bound = {}, positional = [], i, a;
      for (i = 0; i < argVals.length; i++) {
        a = argVals[i];
        if (a.name) {
          var found = entry.inPorts.some(function (p) { return p.name === a.name; });
          if (!found) throw CSError(entry.id + " has no port named '" + a.name + "'", line);
          if (Object.prototype.hasOwnProperty.call(bound, a.name)) throw CSError("Port '" + a.name + "' was given twice", line);
          bound[a.name] = a.value;
        } else positional.push(a.value);
      }
      var pi = 0;
      for (i = 0; i < entry.inPorts.length && pi < positional.length; i++) {
        var p = entry.inPorts[i];
        if (!Object.prototype.hasOwnProperty.call(bound, p.name)) bound[p.name] = positional[pi++];
      }
      if (pi < positional.length) throw CSError("Too many values for " + entry.id + " — it takes " + entry.inPorts.length + " input" + (entry.inPorts.length === 1 ? "" : "s") + " (" + entry.inPorts.map(function (p) { return p.type + " " + p.name; }).join(", ") + ")" + (entry.overloads && entry.overloads.length > 1 ? ". Its overloads: " + entry.overloads.map(overloadSig).join(" and ") : ""), line,
        { hint: "Match the call to one of the overloads: " + (entry.overloads && entry.overloads.length > 1 ? entry.overloads.map(overloadSig).join(" and ") : overloadSig(entry)) + " — or name the arguments to pick ports explicitly.", expected: entry.inPorts.length + " value" + (entry.inPorts.length === 1 ? "" : "s") + " for " + entry.id, found: "more values than that" });
      for (i = 0; i < entry.inPorts.length; i++) {
        p = entry.inPorts[i];
        if (!Object.prototype.hasOwnProperty.call(bound, p.name)) {
          if (p.def) bound[p.name] = evalExpr(p.def, {}, ctx);
          else if (p.opt) bound[p.name] = null;
          else throw CSError("No value for port '" + p.name + "' of " + entry.id, line,
            { hint: "Pass it: " + entry.name + "(" + p.name + ": <" + p.type + " value>) — or give the port a default in " + entry.id + " (in " + p.type + " " + p.name + " = …).",
              expected: p.type + " " + p.name, found: "no value" });
        }
        /* A class-typed port must receive an instance (or nul
           when opt / defaulted) — never a silent string that
           only fails later as ".players on a string" (Dec 14,
           2026: the Run form generated gameStateIn = "" for a
           bare class type). Single-overload calls skip
           selectOverload, so the guard lives here, at binding. */
        var bv = bound[p.name], pBase = String(p.type || "").split(" ")[0];
        var isClassPort = pBase && !TYPE_WORDS[pBase] && pBase !== "lst" && pBase !== "dct";
        if (isClassPort && bv !== null && bv !== undefined &&
            !(isInstance(bv) && (bv.__cls === p.type || String(bv.__cls).split(".").pop() === pBase))) {
          var gotKind = Array.isArray(bv) ? "a list" : typeof bv === "string" ? "a string" :
            typeof bv === "number" ? "a number" : typeof bv === "boolean" ? "a boolean" :
            isInstance(bv) ? "a " + bv.__cls : "a row";
          throw CSError("Port '" + p.name + "' of " + entry.id + " is " + p.type + " — got " + gotKind, line,
            { hint: "Pass a " + p.type + " instance (new " + pBase + "(…)), or leave the port out / pass nul if it is opt or has a = nul default so a ?? fallback can run.",
              expected: p.type + " " + p.name, found: gotKind });
        }
      }
      return bound;
    }

    function multiCall(entry, targetId, argVals, ctx, line) {
      var fanIdx = -1, i;
      for (i = 0; i < argVals.length; i++) {
        var a = argVals[i];
        if (!Array.isArray(a.value)) continue;
        var port = null;
        if (a.name) port = entry.inPorts.filter(function (p) { return p.name === a.name; })[0] || null;
        else {
          var posSeen = -1;
          for (var k = 0; k <= i; k++) if (!argVals[k].name) posSeen++;
          port = entry.inPorts[posSeen] || null;
        }
        if (port && port.type.indexOf("lst") !== 0) { fanIdx = i; break; }
      }
      if (fanIdx < 0) throw CSError("all needs one argument to be a list feeding a single-value port of " + targetId, line);
      var list = argVals[fanIdx].value;
      var collected = {};
      entry.outPorts.forEach(function (p) { collected[p.name] = []; });
      for (i = 0; i < list.length; i++) {
        var copy = argVals.map(function (a2, j) { return { name: a2.name, value: j === fanIdx ? list[i] : a2.value }; });
        var one = invoke(entry, copy, ctx, line);
        entry.outPorts.forEach(function (p) { collected[p.name].push(one[p.name]); });
      }
      return collected;
    }

    /* ---------------- overload selection (Decision 4) ----------------
       All overloads of a mapp live in its one file. A call matches
       an overload when its named arguments are all ports of it, its
       positional count fits, every required port is covered, and
       each given value's type fits its port. Exact type fits score
       above any-ish fits; a tie between two overloads is an
       ambiguity error, and no fit is an error listing the
       overloads that exist. */
    function portTypeScore(type, value) {
      var base = String(type || "any").split(" ")[0];
      if (base === "any" || base === "obj" || base === "var" || base === "dyn" || base === "non") return 0;
      if (base === "lst") return Array.isArray(value) ? 2 : -1;
      if (base === "row") return (value && typeof value === "object" && !Array.isArray(value) && !isInstance(value)) ? 2 : -1;
      if (base === "str" || base === "chr") return typeof value === "string" ? 2 : -1;
      if (base === "bln") return typeof value === "boolean" ? 2 : -1;
      if (base === "int" || base === "lng" || base === "sht" || base === "byt") return (typeof value === "number" && Math.floor(value) === value) ? 2 : -1;
      if (base === "num" || base === "dbl" || base === "flt" || base === "dec" || base === "uin" || base === "ulg" || base === "ush" || base === "sbt") return typeof value === "number" ? 2 : -1;
      if (base.indexOf(".") > 0) return (isInstance(value) && value.__cls === type) ? 2 : -1;
      /* A bare class type (Player) matches an instance whose
         class's last segment is that name, the same reading
         typesFit gives it. */
      if (!TYPE_WORDS[base]) return (isInstance(value) && String(value.__cls).split(".").pop() === type) ? 2 : -1;
      return 0;
    }
    function overloadSig(e) {
      return "(" + e.inPorts.map(function (p) { return p.type + " " + p.name; }).join(", ") + ")";
    }
    function overloadScore(e, argVals) {
      var covered = {}, score = 0, i, p;
      var named = {}, posArgs = [];
      argVals.forEach(function (a) { if (a.name) named[a.name] = a; else posArgs.push(a); });
      for (var n in named) {
        if (!Object.prototype.hasOwnProperty.call(named, n)) continue;
        p = e.inPorts.filter(function (x) { return x.name === n; })[0];
        if (!p) return -1;
        /* Explicit nul fits an opt / defaulted port (the ??
           fallback shape); it is not a type mismatch. */
        var s0 = (named[n].value === null || named[n].value === undefined) && (p.opt || p.def)
          ? 1 : portTypeScore(p.type, named[n].value);
        if (s0 < 0) return -1;
        covered[p.name] = true; score += s0;
      }
      var openPorts = e.inPorts.filter(function (x) { return !covered[x.name]; });
      if (posArgs.length > openPorts.length) return -1;
      for (i = 0; i < posArgs.length; i++) {
        p = openPorts[i];
        var s1 = (posArgs[i].value === null || posArgs[i].value === undefined) && (p.opt || p.def)
          ? 1 : portTypeScore(p.type, posArgs[i].value);
        if (s1 < 0) return -1;
        covered[p.name] = true; score += s1;
      }
      for (i = 0; i < e.inPorts.length; i++) {
        p = e.inPorts[i];
        if (!covered[p.name] && !p.def && !p.opt) return -1;
      }
      return score;
    }
    function selectOverload(overloads, argVals, line, id) {
      var best = null, bestScore = -1, tied = false;
      overloads.forEach(function (e) {
        var s = overloadScore(e, argVals);
        if (s < 0) return;
        if (s > bestScore) { best = e; bestScore = s; tied = false; }
        else if (s === bestScore) tied = true;
      });
      if (!best) throw CSError("No overload of " + id + " fits this call — it has overloads: " + overloads.map(overloadSig).join(" and "), line);
      if (tied) throw CSError("This call to " + id + " is ambiguous — more than one overload fits equally well: " + overloads.map(overloadSig).join(" and ") + ". Name the arguments to pick one.", line);
      return best;
    }

    /* ---------------- Decision 10: declared-type checking ----------------
       The declared type is checked, not just documentation. A
       static pass over the body (run once per entry by invoke,
       and again by the transpiler) tracks the type of every name
       — ports and typed locals declare theirs; other locals take
       the inferred type of what they are assigned — and an
       assignment whose value's inferred type does not fit the
       declared type of its target is a check-time error naming
       the name, the declared type, and the value's type. The
       inference is conservative: anything it cannot resolve is
       "any", which fits everything, so only clear mismatches
       (a str into a dbl, a num into a str port, …) are errors.
       Numeric rule: an int-family value fits an int-family or
       float-family declaration; a float-family value fits only
       a float-family declaration. lst element types are checked
       the same way, recursively. An `all` multi-call widens each
       out port by one list level in its bundle, as everywhere
       else. */
    var CHECK_INT_TYPES = { int: 1, lng: 1, sht: 1, byt: 1, sbt: 1, ush: 1, uin: 1, ulg: 1 };
    var CHECK_FLT_TYPES = { num: 1, dbl: 1, flt: 1, dec: 1 };
    function checkTypeBase(t) {
      var b = String(t || "any").split(" ")[0];
      return { string: "str", bool: "bln", obj: "any", var: "any", dyn: "any", non: "any" }[b] || b;
    }
    function typesFit(declared, actual) {
      if (!declared || !actual) return true;
      var d = String(declared), a = String(actual);
      if (a === "nul") return true;
      var db = checkTypeBase(d), ab = checkTypeBase(a);
      if (db === "any" || ab === "any") return true;
      if (a === "bundle") return false;
      if (d === a) return true;
      /* A bare class type (Player) and its qualified form
         (Games.Player) are the same type: the bare name resolves
         against the declaring file's namespace chain, which the
         checker does not re-walk here, so a last-segment match
         fits. Two different qualified classes still mismatch. */
      if (d.indexOf(" ") < 0 && a.indexOf(" ") < 0 &&
          ((d.indexOf(".") < 0 && a.split(".").pop() === d) ||
           (a.indexOf(".") < 0 && d.split(".").pop() === a))) return true;
      if (db === "lst" || ab === "lst") {
        if (db !== "lst" || ab !== "lst") return false;
        var de = d.slice(4), ae = a.slice(4);
        if (!de || !ae) return true;
        return typesFit(de, ae);
      }
      if (CHECK_INT_TYPES[db] && CHECK_INT_TYPES[ab]) return true;
      if (CHECK_FLT_TYPES[db] && (CHECK_INT_TYPES[ab] || CHECK_FLT_TYPES[ab])) return true;
      if ((db === "str" && ab === "chr") || (db === "chr" && ab === "str")) return true;
      return false;
    }
    function numCombineType(a, b) {
      var ab = checkTypeBase(a), bb = checkTypeBase(b);
      if (CHECK_FLT_TYPES[ab] || CHECK_FLT_TYPES[bb]) return "dbl";
      if (CHECK_INT_TYPES[ab] && CHECK_INT_TYPES[bb]) return "int";
      return "any";
    }
    function resolveCheckCall(node, T, entry, registry) {
      var parts = flattenCallee(node.callee);
      if (parts) {
        var rc = resolveCallParts(registry, parts, entry ? entry.ns : null);
        return rc.entry || null;
      }
      if (node.callee.t === "member") {
        var rt = inferCheckType(node.callee.obj, T, entry, registry), mn = node.callee.name;
        if (rt.indexOf(".") > 0 && rt.indexOf(" ") < 0) return registry[rt + "." + mn] || null;
        if (rt === "str" || rt === "lst" || rt === "row") {
          var ex = registry["sys." + rt + "." + mn];
          if (ex && ex.kind !== "cls") return ex;
          var found = null;
          Object.keys(registry).forEach(function (id) { var e2 = registry[id]; if (!found && e2 && e2.kind !== "cls" && e2.className === rt && e2.name === mn) found = e2; });
          return found;
        }
      }
      return null;
    }
    /* The out ports a call's bundle carries, overload-aware
       (sys.random, Dec 12, 2026): overloads may differ in their
       out types — sys.random's value is dbl seeded and int ranged
       — so typing the bundle from the first overload made the
       range call's int value read as dbl and a correct caller
       failed the check. Candidates are the overloads the call's
       argument names/count could mean (named args are ports of
       it, positional count fits, required ports covered — the
       transpiler's static reading; the interpreter's typed
       selection is the runtime one). One candidate: its ports.
       Several: ports merged, a name whose type differs across
       candidates reading as any. None: the entry's own ports. */
    function checkCallOutPorts(node, ce) {
      var overloads = ce && ce.overloads && ce.overloads.length > 1 ? ce.overloads : (ce ? [ce] : []);
      if (overloads.length < 2) return ce ? ce.outPorts : null;
      var named = {}, posCount = 0;
      (node.args || []).forEach(function (a) { if (a.name) named[a.name] = true; else posCount++; });
      var cands = overloads.filter(function (ov) {
        var covered = {};
        for (var n in named) {
          if (!Object.prototype.hasOwnProperty.call(named, n)) continue;
          if (!ov.inPorts.some(function (p) { return p.name === n; })) return false;
          covered[n] = true;
        }
        var open = ov.inPorts.filter(function (p) { return !covered[p.name]; });
        if (posCount > open.length) return false;
        open.slice(0, posCount).forEach(function (p) { covered[p.name] = true; });
        return ov.inPorts.every(function (p) { return covered[p.name] || p.def || p.opt; });
      });
      if (!cands.length) return ce.outPorts;
      if (cands.length === 1) return cands[0].outPorts;
      var merged = [], byName = {};
      cands.forEach(function (ov) {
        ov.outPorts.forEach(function (p) {
          if (!byName[p.name]) { byName[p.name] = { name: p.name, type: p.type }; merged.push(byName[p.name]); }
          else if (byName[p.name].type !== p.type) byName[p.name].type = "any";
        });
      });
      return merged;
    }
    function inferCheckType(e, T, entry, registry) {
      if (!e || typeof e !== "object") return "any";
      /* prev. references type from the catalog (Decisions 14, 21):
         prev.next is the out port's type, prev.checked.bad the
         step artifact's, prev.turns[3].move.step the body step's. */
      if ((e.t === "member" || e.t === "index") && T && T.catalog) {
        var pp = prevChainParts(e);
        if (pp) return prevRefType(pp, T.catalog, registry);
      }
      switch (e.t) {
        case "str": return "str";
        case "num": return String(e.value).indexOf(".") >= 0 ? "dbl" : "int";
        case "bool": return "bln";
        case "nul": return "nul";
        case "list": {
          if (e.elemType) return "lst " + e.elemType;
          if (!e.items.length) return "lst any";
          var lt0 = "any";
          for (var li = 0; li < e.items.length; li++) { var it = inferCheckType(e.items[li], T, entry, registry); if (it !== "any") { lt0 = it; break; } }
          return "lst " + lt0;
        }
        case "rowlit": return "row";
        case "new": { var ncls = resolveClassEntry(registry, e.classId, entry ? entry.ns : null); return ncls ? ncls.id : (e.classId || "any"); }
        case "ident": return T.types[e.name] || "any";
        case "member": {
          if (e.name === "len") return "int";
          /* Decision 18b: an ask. types as its prompt type — the
             declared type annotateAsks recorded on the node (str
             when choices are defined: the picker returns the
             choice name). */
          if (isAskNode(e)) return e.askType || "any";
          var ot = inferCheckType(e.obj, T, entry, registry);
          if (ot === "str" && e.name === "parse") return "lst row";
          if (e.obj.t === "ident" && T.bundles[e.obj.name]) {
            var bp = null;
            T.bundles[e.obj.name].forEach(function (p) { if (p.name === e.name) bp = p; });
            return bp ? bp.type : "any";
          }
          if (ot.indexOf(" ") < 0 && ot !== "any") {
            /* A bare class type (Player leader) resolves against
               the declaring file's namespace chain, the same way
               new Player() does — so leader.name and a member
               list's element type are known to the checker. */
            var cls = resolveClassEntry(registry, ot, entry ? entry.ns : null);
            if (cls && cls.kind === "cls") {
              var fld = null, gt = null;
              cls.fields.forEach(function (x) { if (x.name === e.name) fld = x; });
              if (fld) return fld.type;
              cls.gets.forEach(function (x) { if (x.name === e.name) gt = x; });
              if (gt) {
                var gtT = { types: {}, bundles: {} };
                cls.fields.forEach(function (x) { gtT.types[x.name] = x.type; });
                gtT.types.ths = ot;
                return inferCheckType(gt.expr, gtT, entry, registry);
              }
            }
          }
          return "any";
        }
        case "index": {
          var it2 = inferCheckType(e.obj, T, entry, registry);
          if (it2 === "str") return "str";
          if (it2.indexOf("lst ") === 0) return it2.slice(4);
          if (it2.indexOf("dct ") === 0) { var dp2 = it2.split(" "); return dp2.slice(2).join(" ") || "any"; }
          return "any";
        }
        case "cast": return e.target === "lst" ? "lst any" : (e.target || "any");
        case "call": {
          var ce = resolveCheckCall(e, T, entry, registry);
          if (!ce) return "any";
          var callPorts3 = checkCallOutPorts(e, ce);
          if (callPorts3.length === 1) return e.all ? "lst " + callPorts3[0].type : callPorts3[0].type;
          if (callPorts3.length > 1) return "bundle";
          return "any";
        }
        case "listpop": {
          var pt = inferCheckType(e.obj, T, entry, registry);
          return pt.indexOf("lst ") === 0 ? pt.slice(4) : "any";
        }
        case "wth": return inferCheckType(e.obj, T, entry, registry);
        case "not": return "bln";
        case "neg": return inferCheckType(e.e, T, entry, registry);
        case "postinc": return "num";
        case "where": return inferCheckType(e.obj, T, entry, registry);
        case "bin": {
          if (["eq", "neq", "lt", "gt", "lte", "gte", "and", "or"].indexOf(e.op) >= 0) return "bln";
          if (e.op === "nco") { var nl = inferCheckType(e.l, T, entry, registry); return nl === "nul" ? inferCheckType(e.r, T, entry, registry) : nl; }
          if (e.op === "ad") {
            var al = inferCheckType(e.l, T, entry, registry), ar = inferCheckType(e.r, T, entry, registry);
            if (al === "str" || ar === "str") return "str";
            return numCombineType(al, ar);
          }
          if (["sb", "mu", "dv", "mod"].indexOf(e.op) >= 0) return numCombineType(inferCheckType(e.l, T, entry, registry), inferCheckType(e.r, T, entry, registry));
          if (e.op === "as") return inferCheckType(e.l, T, entry, registry);
          if (e.op === "is") return "bln";
          return "any";
        }
      }
      return "any";
    }
    /* Decisions 14–15, 21: the prev. catalog of a pipp — its out
       ports (the short form prev.<out>), its top-level steps
       (prev.<step>.<artifact>), and its named loops with their
       body steps (prev.<loop>[i].<step>.<artifact>). Built from
       the whole body, because prev. reads the previous run: a
       step may be referenced through prev. before it runs this
       run. Unnamed loops are catalogued only so the checker can
       tell the user to name the loop instead of guessing a
       position. */
    function prevChainParts(e) {
      var parts = [], cur = e;
      while (cur && (cur.t === "member" || cur.t === "index")) {
        if (cur.t === "member") parts.unshift({ kind: "member", name: cur.name, line: cur.line });
        else parts.unshift({ kind: "index", expr: cur.idx, line: cur.line });
        cur = cur.obj;
      }
      if (cur && cur.t === "ident" && cur.name === "prev") return parts;
      return null;
    }
    function buildPrevCatalog(entry, registry) {
      var catalog = { outs: {}, steps: {}, loops: {}, unnamedBodySteps: {} };
      entry.outPorts.forEach(function (p) { catalog.outs[p.name] = p.type; });
      var T2 = { types: {}, bundles: {}, declared: {}, catalog: catalog };
      entry.inPorts.forEach(function (p) { T2.types[p.name] = p.type; });
      entry.outPorts.forEach(function (p) { T2.types[p.name] = p.type; });
      function collect(stmts, container, Tx) {
        (stmts || []).forEach(function (st) {
          if (!st) return;
          if (st.t === "assign") {
            if (st.expr && st.expr.t === "call") {
              var ce = resolveCheckCall(st.expr, Tx, entry, registry);
              var callPorts = ce ? checkCallOutPorts(st.expr, ce) : null;
              var ports = callPorts ? (st.expr.all ? callPorts.map(function (p) { return { name: p.name, type: "lst " + p.type }; }) : callPorts) : null;
              var prevStep = container.steps[st.name];
              container.steps[st.name] = { ports: ports, count: (prevStep ? prevStep.count : 0) + 1 };
              if (ports) Tx.bundles[st.name] = ports;
            } else if (container !== catalog) {
              container.vars[st.name] = st.declType || inferCheckType(st.expr, Tx, entry, registry);
            }
            if (st.declType) Tx.types[st.name] = st.declType;
            else if (!Tx.types[st.name]) Tx.types[st.name] = inferCheckType(st.expr, Tx, entry, registry);
            return;
          }
          if (st.t === "whl" || st.t === "feh" || st.t === "for") {
            var info = { name: st.loopName || null, steps: {}, vars: {}, loops: {}, unnamedBodySteps: {} };
            if (st.loopName) container.loops[st.loopName] = info;
            else Object.keys(info.unnamedBodySteps);
            var bodyT = { types: {}, bundles: {}, declared: {}, catalog: catalog };
            Object.keys(Tx.types).forEach(function (k) { bodyT.types[k] = Tx.types[k]; });
            Object.keys(Tx.bundles).forEach(function (k) { bodyT.bundles[k] = Tx.bundles[k]; });
            if (st.t === "feh") {
              var lt = inferCheckType(st.list, Tx, entry, registry);
              bodyT.types[st.varName] = st.varType || (lt.indexOf("lst ") === 0 ? lt.slice(4) : "any");
              info.vars[st.varName] = bodyT.types[st.varName];
            }
            collect(st.block, info, bodyT);
            if (!st.loopName) {
              Object.keys(info.steps).forEach(function (k) { container.unnamedBodySteps[k] = true; });
              Object.keys(info.vars).forEach(function (k) { container.unnamedBodySteps[k] = true; });
              Object.keys(info.unnamedBodySteps).forEach(function (k) { container.unnamedBodySteps[k] = true; });
            }
            return;
          }
          if (st.t === "if") { st.arms.forEach(function (a) { collect(a.block, container, Tx); }); collect(st.elseBlock, container, Tx); return; }
          if (st.t === "try") { collect(st.block, container, Tx); collect(st.catchBlock, container, Tx); collect(st.finBlock, container, Tx); return; }
          if (st.t === "swi") { st.cases.forEach(function (c) { collect(c.block, container, Tx); }); collect(st.defBlock, container, Tx); return; }
        });
      }
      collect(entry.body, catalog, T2);
      return catalog;
    }
    function prevFieldType(type, name, registry) {
      if (!type) return "any";
      if (name === "len") return "int";
      if (type.indexOf(".") > 0 && type.indexOf(" ") < 0) {
        var cls = registry[type];
        if (cls && cls.kind === "cls") {
          var fld = null;
          cls.fields.forEach(function (x) { if (x.name === name) fld = x; });
          if (fld) return fld.type;
        }
      }
      return "any";
    }
    function prevRefType(parts, catalog, registry) {
      if (!parts || !parts.length || parts[0].kind !== "member") return "any";
      var first = parts[0].name, type = null, i = 1;
      if (catalog.outs[first]) type = catalog.outs[first];
      else if (catalog.steps[first]) {
        if (parts.length === 1) return "bundle";
        if (parts[1].kind === "member" && catalog.steps[first].ports) {
          var bp = null;
          catalog.steps[first].ports.forEach(function (p) { if (p.name === parts[1].name) bp = p; });
          type = bp ? bp.type : "any"; i = 2;
        } else return "any";
      } else if (catalog.loops[first]) {
        var info = catalog.loops[first];
        if (parts.length === 1) return "lst any";
        if (parts[1].kind !== "index") return "any";
        if (parts.length === 2) return "row";
        if (parts[2].kind !== "member") return "any";
        var inner = parts[2].name;
        if (info.steps[inner]) {
          if (parts.length === 3) return "bundle";
          if (parts[3].kind === "member" && info.steps[inner].ports) {
            var bp2 = null;
            info.steps[inner].ports.forEach(function (p) { if (p.name === parts[3].name) bp2 = p; });
            type = bp2 ? bp2.type : "any"; i = 4;
          } else return "any";
        } else if (info.loops[inner]) {
          var sub = [{ kind: "member", name: inner }].concat(parts.slice(3));
          var subCat = { outs: {}, steps: {}, loops: info.loops, unnamedBodySteps: {} };
          return prevRefType(sub, subCat, registry);
        } else if (info.vars[inner]) { type = info.vars[inner]; i = 3; }
        else return "any";
      } else return "any";
      for (; i < parts.length; i++) {
        if (parts[i].kind === "member") type = prevFieldType(type, parts[i].name, registry);
        else type = (type && type.indexOf("lst ") === 0) ? type.slice(4) : "any";
      }
      return type || "any";
    }

    function checkDeclaredTypes(entry, registry) {
      if (!entry || entry.kind === "cls" || entry.kind === "parm" || !registry) return;
      var isPipp = entry.kind === "pipp";
      var catalog = isPipp ? buildPrevCatalog(entry, registry) : null;
      var T = { types: {}, bundles: {}, declared: {}, catalog: catalog, bodyOnly: {} };
      entry.inPorts.forEach(function (p) { T.types[p.name] = p.type; T.declared[p.name] = p.type; });
      entry.outPorts.forEach(function (p) { T.types[p.name] = p.type; T.declared[p.name] = p.type; });
      if (entry.className) { var prt = primReceiverType(entry, { registry: registry }); T.types.ths = prt || entry.clsId || "any"; }
      function fail(stmt, name, declared, actual) {
        throw CSError("Type mismatch — '" + name + "' is declared " + declared + ", but this value is " + actual + ". Expected: a " + declared + " value for '" + name + "'; found: a " + actual + " value.", stmt.line,
          { stage: "check", token: name, fileId: entry.id, expected: declared + " for '" + name + "'", found: actual,
            hint: "Change the value to a " + declared + ", cast it (`value as " + checkTypeBase(declared) + "`), or change the declared type of '" + name + "'." });
      }
      function checkFail(message, line, token, hint) {
        throw CSError(message, line, { stage: "check", token: token || null, fileId: entry.id, hint: hint || null });
      }
      /* Decision 14/15/21: validate one prev. reference against
         the catalog. A nonexistent step or artifact is a check
         error with a hint naming what does exist; a name that is
         both an out port and a step (or loop) is ambiguous and
         errors naming the candidates — never a guess. A missing
         iteration that did happen is not an error: it reads nul
         at run time, so the ?? fallback works. */
      function catalogNames() {
        var names = [];
        Object.keys(catalog.outs).forEach(function (k) { names.push("prev." + k); });
        Object.keys(catalog.steps).forEach(function (k) { names.push("prev." + k + ".<artifact>"); });
        Object.keys(catalog.loops).forEach(function (k) { names.push("prev." + k + "[i].<step>.<artifact>"); });
        return names.length ? names.join(", ") : "(this pipp has no out ports, steps, or named loops yet)";
      }
      function validatePrevRef(e, parts) {
        var line = e.line;
        if (!isPipp)
          checkFail("prev. is only available in a pipp — mapps stay pure (Decision 12), so a mapp cannot read the previous run. Thread the state through a port instead, or move this into the pipp that calls the mapp.", line, "prev",
            "prev.<artifact> reads the previous run of the same pipp instance (Decision 14); a mapp receives everything through its in ports.");
        if (!parts.length)
          checkFail("prev. needs an artifact — prev.<out> for this pipp's own out port, prev.<step>.<artifact> for a step's artifact, or prev.<loop>[i].<step>.<artifact> for a loop iteration (Decisions 14, 21).", line, "prev");
        if (parts[0].kind === "index")
          checkFail("prev. references name their step or loop — a positional prev.[…] is rejected, because inserting a loop would renumber it and the reference would silently point elsewhere (Decision 21). Name the loop (turns = whl(…)) and write prev.turns[i].…", line, "prev",
            "Give the loop a name with ordinary step syntax: turns = whl(condition), then prev.turns[3].move.step.");
        var first = parts[0].name;
        var kinds = [];
        if (catalog.outs[first]) kinds.push("the out port prev." + first);
        if (catalog.steps[first]) kinds.push("the step prev." + first + ".<artifact>");
        if (catalog.loops[first]) kinds.push("the named loop prev." + first + "[i].…");
        if (kinds.length > 1)
          checkFail("prev." + first + " is ambiguous — it could mean " + kinds.join(" or ") + ". Rename one of them so prev." + first + " means one thing (Decision 15: ambiguity is a check-time error, never a guess).", line, first,
            "Candidates: " + kinds.join("; ") + ".");
        if (!kinds.length) {
          if (catalog.unnamedBodySteps[first])
            checkFail("prev." + first + " would need an unnamed loop — '" + first + "' is a step inside a loop with no name, and a loop must be named to be referenced via prev. (Decision 21). Name the loop: turns = whl(…), then write prev.turns[i]." + first + ".<artifact>.", line, first,
              "The name is optional to run and view a loop, but required to reference it — positional references are rejected so inserting a loop cannot renumber them.");
          checkFail("prev." + first + " does not exist — this pipp has no out port, step, or named loop called '" + first + "'. Available: " + catalogNames() + ".", line, first,
            "prev. reads the previous run of this same pipp instance (Decision 14); on the first run it is nul, so prev." + first + " ?? <default> is the first-run fallback once the name exists.");
        }
        if (catalog.steps[first]) {
          if (catalog.steps[first].count > 1)
            checkFail("prev." + first + " is ambiguous — step '" + first + "' is assigned " + catalog.steps[first].count + " times in this pipp, so the previous run's '" + first + "' could mean any of them. Rename the steps so each name is one step (Decision 15).", line, first);
          if (parts.length >= 2 && parts[1].kind === "member" && catalog.steps[first].ports) {
            var art = parts[1].name, found = false;
            catalog.steps[first].ports.forEach(function (p) { if (p.name === art) found = true; });
            if (!found)
              checkFail("prev." + first + "." + art + " does not exist — step '" + first + "' produces " +
                catalog.steps[first].ports.map(function (p) { return p.name; }).join(", ") + ", not '" + art + "'.", line, art,
                "Write prev." + first + "." + (catalog.steps[first].ports[0] ? catalog.steps[first].ports[0].name : "<artifact>") + " for one of its artifacts.");
          }
        }
        if (catalog.loops[first]) {
          var info = catalog.loops[first];
          if (parts.length >= 2 && parts[1].kind === "member")
            checkFail("prev." + first + "." + parts[1].name + " needs an iteration — a named loop's artifacts are per iteration: prev." + first + "[3].<step>.<artifact> (0-based; an iteration that did not happen reads nul).", line, parts[1].name,
              "Write prev." + first + "[0]." + parts[1].name + " for the first iteration, or prev." + first + " for the whole turn-by-turn record.");
          if (parts.length >= 3 && parts[2].kind === "member") {
            var inner = parts[2].name;
            if (!info.steps[inner] && !info.vars[inner] && !info.loops[inner]) {
              if (info.unnamedBodySteps[inner])
                checkFail("prev." + first + "[i]." + inner + " would need an unnamed inner loop — name the inner loop (inner = whl(…)) and write prev." + first + "[i].inner[j]." + inner + ".<artifact> (Decision 21).", line, inner);
              var innerNames = Object.keys(info.steps).concat(Object.keys(info.vars)).concat(Object.keys(info.loops));
              checkFail("prev." + first + "[i]." + inner + " does not exist — loop '" + first + "' has no body step, variable, or named inner loop called '" + inner + "'" +
                (innerNames.length ? ". Its body has: " + innerNames.join(", ") + "." : "."), line, inner);
            }
            if (info.steps[inner] && parts.length >= 4 && parts[3].kind === "member" && info.steps[inner].ports) {
              var art2 = parts[3].name, found2 = false;
              info.steps[inner].ports.forEach(function (p) { if (p.name === art2) found2 = true; });
              if (!found2)
                checkFail("prev." + first + "[i]." + inner + "." + art2 + " does not exist — body step '" + inner + "' produces " +
                  info.steps[inner].ports.map(function (p) { return p.name; }).join(", ") + ", not '" + art2 + "'.", line, art2);
            }
          }
        }
      }
      /* Scope-aware expression check (pipps): prev. validation,
         ask. inside a loop body, and name resolution in the
         Decision 15 order — earlier steps and variables, then
         prev., then in ports. A body-only name referenced after
         its loop, and a forward reference to a later step, are
         check errors. Mapps keep their existing checking except
         prev. (rejected above) and named loops. */
      function isDeclared(scopes, name) {
        for (var i = scopes.length - 1; i >= 0; i--) if (scopes[i][name]) return true;
        return false;
      }
      function checkIdent(name, line, scopes) {
        if (!isPipp) return;
        if (name === "ask" || name === "parm" || name === "in" || name === "prev" || name === "ths") return;
        if (isDeclared(scopes, name)) return;
        if (T.bodyOnly[name])
          checkFail("'" + name + "' is only inside the loop body — body names are not referenceable after the loop in the same run (that would mean the last iteration's value, ambiguous if the loop ran zero times). Assign it to a variable declared before the loop, or read it next run via prev.<loop>[i]." + name + " (Decision 21).", line, name,
            "Declare the variable before the loop (type-first, like int " + name + " as 0) and assign to it inside the body — only variables declared before the loop carry values out.");
        if (catalog.steps[name] || catalog.loops[name])
          checkFail("'" + name + "' is not produced yet at this point — a step may reference only earlier steps, the prev. snapshot, and the in ports (Decision 15). For the previous run's value write prev." + name + (catalog.loops[name] ? "[i].<step>.<artifact>" : ".<artifact>") + ".", line, name,
            "Forward references are rejected: steps run in order, once. prev. is how a later step's previous-run artifact is read.");
        checkFail("Unknown name '" + name + "' — it is not an in port, an earlier step, or a variable declared before this point (Decision 15). Declare it first: a typed variable like `str " + name + " as …`, or read the previous run with prev." + name + " if it is an out port or step.", line, name);
      }
      function checkExpr(e, scopes, inLoop) {
        if (!e || typeof e !== "object") return;
        if (Array.isArray(e)) { e.forEach(function (x) { checkExpr(x, scopes, inLoop); }); return; }
        var parts = prevChainParts(e);
        if (parts) {
          validatePrevRef(e, parts);
          parts.forEach(function (pt) { if (pt.kind === "index") checkExpr(pt.expr, scopes, inLoop); });
          return;
        }
        switch (e.t) {
          case "ident":
            if (e.name === "prev") validatePrevRef(e, []);
            else checkIdent(e.name, e.line, scopes);
            return;
          case "member": {
            var root = e, chain = [];
            while (root && root.t === "member") { chain.unshift(root.name); root = root.obj; }
            if (root && root.t === "ident") {
              if (root.name === "ask" && inLoop && isPipp)
                checkFail("ask." + chain[0] + " inside a loop body would need a fresh prompt per iteration — loops do not prompt per turn (Decisions 18, 21). Supply the per-turn values up front as a list (feh), generate them with a pure mapp, or collect the ask before the loop.", e.line, "ask",
                  "Per-turn input in a loop is a list or a generated value; interactive turns are prev. with one Run per turn.");
              if (root.name !== "ask" && root.name !== "parm" && root.name !== "in" && root.name !== "ths" && !isDeclared(scopes, root.name)) {
                /* A dotted name that is not a declared variable is
                   a namespace / class / sys path (demo.count_words,
                   cards.Card.label) — the call checker resolves it. */
                if (!isPipp) return;
                if (catalog.steps[root.name] || catalog.loops[root.name] || T.bodyOnly[root.name]) checkIdent(root.name, e.line, scopes);
                return;
              }
              return;
            }
            checkExpr(e.obj, scopes, inLoop);
            return;
          }
          case "index": checkExpr(e.obj, scopes, inLoop); checkExpr(e.idx, scopes, inLoop); return;
          case "call":
            checkExpr(e.callee, scopes, inLoop);
            e.args.forEach(function (a) { checkExpr(a.value, scopes, inLoop); });
            return;
          case "new": {
            e.args.forEach(function (a) { checkExpr(a.value, scopes, inLoop); });
            var cls = resolveClassEntry(registry, e.classId, entry ? entry.ns : null);
            if (cls) {
              validateDeclaredCtors(cls, registry);
              var picked = selectCtor(cls, e.args.map(function (a) {
                return { name: a.name, type: inferCheckType(a.value, T, entry, registry) };
              }), e.line);
              checkCtorOmitted(cls, picked.ctor, registry, e.line);
            }
            return;
          }
          case "rowlit": e.fields.forEach(function (f) { checkExpr(f.value, scopes, inLoop); }); return;
          case "wth": checkExpr(e.obj, scopes, inLoop); e.changes.forEach(function (c) { checkExpr(c.value, scopes, inLoop); }); return;
          case "list": {
            e.items.forEach(function (x) {
              checkExpr(x, scopes, inLoop);
              if (e.elemType) {
                var itemType = inferCheckType(x, T, entry, registry);
                if (!typesFit(e.elemType, itemType))
                  checkFail("Type mismatch — this list is declared new " + e.elemType + "[...], so every item must be a " + e.elemType + ", but this item is " + itemType + ". Expected: a " + e.elemType + " item; found: a " + itemType + " item.", x.line || e.line, null,
                    "Change the item to a " + e.elemType + ", cast it (`value as " + checkTypeBase(e.elemType) + "`), or drop the type and write a plain [ ... ] list.");
              }
            });
            return;
          }
          case "cast": case "not": case "neg": case "postinc": case "listpop": checkExpr(e.expr || e.e || e.obj, scopes, inLoop); return;
          case "where": checkExpr(e.obj, scopes, inLoop); checkExpr(e.value, scopes, inLoop); return;
          case "bin":
            checkExpr(e.l, scopes, inLoop);
            if (e.op !== "is" && e.op !== "as") checkExpr(e.r, scopes, inLoop);
            return;
          default: return;
        }
      }
      /* Decision 18b: the prompt type comes from the declaration.
         annotateAsks walks an expression with the type its value
         must fit — the typed variable / out port for a connector
         step (int iterationCount = count ?? ask.iterationCount
         prompts for an int), the port type for an in-call ask.
         (typed by the mapp's port declaration, no annotation in
         the argument) — and records it on each ask. node as
         askType, with askChoices when choice lines attached.
         Choices return the choice name, so a choices ask is str
         and a declaration it cannot fit is a check error. The
         interpreter and the transpiler read the same annotation,
         so all three prompt for the same type. */
      function annotateAsks(e, expected) {
        if (!e || typeof e !== "object") return;
        if (Array.isArray(e)) { e.forEach(function (x) { annotateAsks(x, expected); }); return; }
        if (isAskNode(e)) {
          if (e.askChoices && e.askChoices.length) {
            e.askType = "str";
            if (expected && !typesFit(expected, "str"))
              checkFail("ask." + e.name + " has choices (" + e.askChoices.map(function (c) { return c.name; }).join(", ") + "), so its answer is the chosen choice's name — a str — but this step is declared " + expected + ". Declare it str, or remove the choice lines for a free " + expected + " prompt (Decision 18b).", e.line, e.name,
                "With choices the picker returns the choice name; without them the prompt asks for a free " + expected + " value.");
          } else {
            e.askType = expected || e.askType || "any";
          }
          return;
        }
        switch (e.t) {
          case "bin": {
            if (e.op === "nco") {
              var lt = inferCheckType(e.l, T, entry, registry), rt2 = inferCheckType(e.r, T, entry, registry);
              annotateAsks(e.l, expected || (rt2 !== "any" && rt2 !== "nul" ? rt2 : null));
              annotateAsks(e.r, expected || (lt !== "any" && lt !== "nul" && lt !== "bundle" ? lt : null));
            } else if (["sb", "mu", "dv", "mod"].indexOf(e.op) >= 0) {
              annotateAsks(e.l, "num"); annotateAsks(e.r, "num");
            } else if (["eq", "neq", "lt", "gt", "lte", "gte"].indexOf(e.op) >= 0) {
              var ot2 = inferCheckType(e.r, T, entry, registry), ot3 = inferCheckType(e.l, T, entry, registry);
              annotateAsks(e.l, ot2 !== "any" ? ot2 : null);
              annotateAsks(e.r, ot3 !== "any" ? ot3 : null);
            } else if (e.op === "and" || e.op === "or") {
              annotateAsks(e.l, "bln"); annotateAsks(e.r, "bln");
            } else if (e.op === "ad") {
              annotateAsks(e.l, expected); annotateAsks(e.r, expected);
            } else { annotateAsks(e.l, null); annotateAsks(e.r, null); }
            return;
          }
          case "call": {
            annotateAsks(e.callee, null);
            var ce2 = resolveCheckCall(e, T, entry, registry);
            var overloads = ce2 && ce2.overloads ? ce2.overloads : (ce2 ? [ce2] : []);
            var posIdx = 0;
            e.args.forEach(function (a) {
              var portType = null;
              overloads.forEach(function (ov) {
                var p = null;
                if (a.name) ov.inPorts.forEach(function (pp) { if (pp.name === a.name) p = pp; });
                else p = ov.inPorts[posIdx] || null;
                if (p && (!portType || portType === p.type)) portType = p.type;
                else if (p) portType = "any";
              });
              if (!a.name) posIdx++;
              annotateAsks(a.value, portType);
            });
            return;
          }
          case "new": {
            var cls2 = resolveClassEntry(registry, e.classId, entry ? entry.ns : null);
            var npos = 0;
            e.args.forEach(function (a) {
              var ft = null;
              if (cls2 && cls2.kind === "cls") {
                var fld2 = null;
                if (a.name) cls2.fields.forEach(function (f) { if (f.name === a.name) fld2 = f; });
                else fld2 = cls2.fields[npos] || null;
                if (fld2) ft = fld2.type;
              }
              if (!a.name) npos++;
              annotateAsks(a.value, ft);
            });
            return;
          }
          case "list": {
            var elem = expected && expected.indexOf("lst ") === 0 ? expected.slice(4) : null;
            e.items.forEach(function (x) { annotateAsks(x, elem); });
            return;
          }
          case "cast": annotateAsks(e.expr, "str"); return;
          case "not": annotateAsks(e.e, "bln"); return;
          case "neg": annotateAsks(e.e, "num"); return;
          case "member": case "index": annotateAsks(e.obj, null); if (e.idx) annotateAsks(e.idx, "int"); return;
          case "rowlit": e.fields.forEach(function (f) { annotateAsks(f.value, null); }); return;
          case "wth": annotateAsks(e.obj, null); e.changes.forEach(function (c) { annotateAsks(c.value, null); }); return;
          case "where": annotateAsks(e.obj, null); annotateAsks(e.value, null); return;
          default:
            ["expr", "e", "obj"].forEach(function (k) { if (e[k]) annotateAsks(e[k], null); });
            return;
        }
      }
      function compoundResultType(op, curT, valT) {
        if (op === "ad" && (curT === "str" || curT === "chr" || valT === "str" || valT === "chr")) return "str";
        return numCombineType(curT, valT);
      }
      function checkCompoundTarget(st, label, curT, valT) {
        if (!st.op || !curT || curT === "any" || curT === "nul" || curT === "bundle") return;
        var base = checkTypeBase(curT);
        if (base === "lst" || curT === "lst") {
          if (st.op === "ad")
            checkFail("'" + label + "' is a list — '" + label + " += …' does not append to it (it would turn the list into text). To add one item at the end write '" + label + " app …' or '" + label + "[] += …'; to add at the front write '" + label + " prp …'", st.line, null,
              "Compound assignment reads, modifies, and writes back a number or a string; appending is app / [] +=.");
          checkFail("'" + label + "' is a list — compound assignment does not work on a list. Add with '" + label + " app …' / '" + label + " prp …', remove with '" + label + " pop' / '" + label + " pul'", st.line, null,
            "Compound assignment reads, modifies, and writes back a number or a string.");
        }
        if (base === "str" || base === "chr") {
          if (st.op !== "ad")
            checkFail("'" + label + "' is a str — only += (ada, concatenation) works on a string; the other compound forms need numbers", st.line, null,
              "Build the new string and assign the whole value, or use += to append text.");
          return;
        }
        if (CHECK_INT_TYPES[base] || CHECK_FLT_TYPES[base]) {
          var vb = checkTypeBase(valT);
          if (st.op !== "ad" && (vb === "str" || vb === "chr"))
            checkFail("Compound assignment to '" + label + "' needs a number on the right — this value is " + valT, st.line, null,
              "Only += concatenates text; -= *= /= %= are numeric.");
          return;
        }
        checkFail("'" + label + "' is " + curT + " — compound assignment reads, modifies, and writes back a number (or a string with +=). Assign the whole value with '" + label + " as …' instead", st.line, null,
          "Numbers take += -= *= /= %=(ada sba mua dva mda); strings take += only.");
      }
      function snapshotT() {
        var snap = { types: {}, bundles: {}, declared: {} };
        ["types", "bundles", "declared"].forEach(function (k) {
          Object.keys(T[k]).forEach(function (n) { snap[k][n] = T[k][n]; });
        });
        return snap;
      }
      function restoreT(snap, keepNames) {
        ["types", "bundles", "declared"].forEach(function (k) {
          var kept = {};
          (keepNames || []).forEach(function (n) { if (T[k][n] !== undefined) kept[n] = T[k][n]; });
          T[k] = {};
          Object.keys(snap[k]).forEach(function (n) { T[k][n] = snap[k][n]; });
          Object.keys(kept).forEach(function (n) { T[k][n] = kept[n]; });
        });
      }
      function walk(stmts, scopes, inLoop) {
        (stmts || []).forEach(function (st) {
          if (!st) return;
          if (st.t === "assign") {
            if (st.name === "prev" || st.name === "ask" || st.name === "parm" || st.name === "in")
              checkFail("'" + st.name + "' is a source, not a variable — it cannot be assigned to. prev. reads the previous run, ask. / parm. / in. read run inputs (Decision 14).", st.line, st.name);
            annotateAsks(st.expr, st.declType || T.declared[st.name] || null);
            checkExpr(st.expr, scopes, inLoop);
            var rt = inferCheckType(st.expr, T, entry, registry);
            var decl = st.declType || T.declared[st.name] || null;
            if (st.op) {
              /* Compound assignment (Dec 14, 2026): the result
                 type is the binop of current and value — checked
                 against the declaration like a plain assignment,
                 and a known list / class / row / bln current is
                 the += trap family, never a silent string. */
              var curT = decl || T.types[st.name] || "any";
              checkCompoundTarget(st, st.name, curT, rt);
              rt = compoundResultType(st.op, curT, rt);
            }
            if (decl && !typesFit(decl, rt)) fail(st, st.name, decl, rt);
            if (st.declType) { T.declared[st.name] = st.declType; T.types[st.name] = st.declType; }
            else if (!T.declared[st.name]) T.types[st.name] = rt;
            if (rt === "bundle" && st.expr.t === "call") {
              var ce = resolveCheckCall(st.expr, T, entry, registry);
              if (ce) { var callPorts2 = checkCallOutPorts(st.expr, ce); T.bundles[st.name] = st.expr.all
                ? callPorts2.map(function (p) { return { name: p.name, type: "lst " + p.type }; })
                : callPorts2; }
            }
            if (st.declType || !isDeclared(scopes, st.name)) {
              scopes[scopes.length - 1][st.name] = true;
              if (scopes.length === 1) delete T.bodyOnly[st.name];
            }
            return;
          }
          if (st.t === "whl" || st.t === "feh" || st.t === "for") {
            if (st.loopName && !isPipp)
              checkFail("A named loop step (turns = " + st.t + "(…)) is a pipp loop (Decision 21) — in a mapp, write the plain loop form (" + st.t + " …) with no step name. Named loops exist so a pipp can reference iterations via prev.turns[i].…", st.line, st.loopName);
            if (st.maxExpr) checkExpr(st.maxExpr, scopes, inLoop);
            var outerNames = [];
            scopes.forEach(function (fr) { Object.keys(fr).forEach(function (n) { if (outerNames.indexOf(n) < 0) outerNames.push(n); }); });
            var snap = isPipp ? snapshotT() : null;
            var frame = {};
            var fehSaved = null;
            if (st.t === "feh") {
              checkExpr(st.list, scopes, inLoop);
              var lt = inferCheckType(st.list, T, entry, registry);
              var elemType = lt === "lst" ? "any" : lt.indexOf("lst ") === 0 ? lt.slice(4) : null;
              /* Typed feh (Dec 13, 2026): the declared type is
                 checked against the list's element type where
                 that is known — feh Player player over a
                 lst Player fits, feh str name over it is a
                 check error naming both types. An any / unknown
                 element stays permissive, as everywhere else.
                 The variable is scoped to the body: its type
                 (and any outer variable it shadows) is restored
                 after the loop. */
              if (st.varType) {
                (function checkFehClass(t) {
                  if (!t) return;
                  if (t.indexOf("lst ") === 0) { checkFehClass(t.slice(4)); return; }
                  if (t.indexOf("dct ") === 0) { checkFehClass(t.split(" ").slice(2).join(" ")); return; }
                  if (TYPE_WORDS[t] || t === "lst" || t === "dct") return;
                  if (!resolveClassEntry(registry, t, entry ? entry.ns : null))
                    checkFail("'" + t + "' is not a class in the library — the typed loop variable 'feh " + st.varType + " " + st.varName + " in …' declares a class type, and a class is declared by a cls file (see the Classes subtab).", st.line, t,
                      "Write the class name as its cls file declares it (bare Player resolves up the namespace chain, then user), or drop the type: feh " + st.varName + " in ….");
                })(st.varType);
                if (elemType === null && lt !== "any" && lt !== "nul" && lt !== "bundle")
                  throw CSError("Type mismatch — the loop variable '" + st.varName + "' is declared " + st.varType + ", but the list it loops over is " + lt + ", not a list of " + st.varType + ". Expected: a lst " + st.varType + " list; found: a " + lt + " value.", st.line,
                    { stage: "check", fileId: entry.id, expected: "lst " + st.varType, found: lt,
                      hint: "Loop over a list (feh " + st.varType + " " + st.varName + " in <lst " + st.varType + ">), or drop the type: feh " + st.varName + " in …." });
                if (elemType !== null && !typesFit(st.varType, elemType))
                  throw CSError("Type mismatch — the loop variable '" + st.varName + "' is declared " + st.varType + ", but the list's elements are " + elemType + " (the list is " + lt + "). Expected: a " + st.varType + " element; found: a " + elemType + " element.", st.line,
                    { stage: "check", fileId: entry.id, expected: st.varType + " for '" + st.varName + "'", found: elemType + " elements in " + lt,
                      hint: "Declare the loop variable with the element type (feh " + elemType + " " + st.varName + " in …), or loop over a lst " + st.varType + "." });
              }
              fehSaved = { hadType: Object.prototype.hasOwnProperty.call(T.types, st.varName), type: T.types[st.varName],
                           hadDecl: Object.prototype.hasOwnProperty.call(T.declared, st.varName), decl: T.declared[st.varName],
                           hadBundle: Object.prototype.hasOwnProperty.call(T.bundles, st.varName), bundle: T.bundles[st.varName] };
              T.types[st.varName] = st.varType || elemType || "any";
              if (st.varType) T.declared[st.varName] = st.varType;
              delete T.bundles[st.varName];
              frame[st.varName] = true;
            }
            if (st.t === "for") {
              if (st.init) {
                if (st.init.t === "assign") {
                  checkExpr(st.init.expr, scopes, inLoop);
                  if (!isDeclared(scopes, st.init.name)) frame[st.init.name] = true;
                  T.types[st.init.name] = st.init.declType || inferCheckType(st.init.expr, T, entry, registry);
                  if (st.init.declType) T.declared[st.init.name] = st.init.declType;
                } else checkExpr(st.init.expr, scopes, inLoop);
              }
              checkExpr(st.cond, scopes.concat([frame]), true);
              if (st.step) {
                if (st.step.t === "assign") checkExpr(st.step.expr, scopes.concat([frame]), true);
                else checkExpr(st.step.expr, scopes.concat([frame]), true);
              }
            }
            if (st.t === "whl") checkExpr(st.cond, scopes, true);
            scopes.push(frame);
            walk(st.block, scopes, true);
            scopes.pop();
            if (fehSaved) {
              if (fehSaved.hadType) T.types[st.varName] = fehSaved.type; else delete T.types[st.varName];
              if (fehSaved.hadDecl) T.declared[st.varName] = fehSaved.decl; else delete T.declared[st.varName];
              if (fehSaved.hadBundle) T.bundles[st.varName] = fehSaved.bundle; else delete T.bundles[st.varName];
            }
            if (isPipp) {
              Object.keys(frame).forEach(function (n) {
                if (!isDeclared(scopes, n)) T.bodyOnly[n] = st.loopName || "the loop";
              });
              restoreT(snap, outerNames);
            }
            if (st.loopName) {
              scopes[scopes.length - 1][st.loopName] = true;
              delete T.bodyOnly[st.loopName];
              T.types[st.loopName] = "lst any";
              delete T.bundles[st.loopName];
            }
            return;
          }
          if (st.t === "brk" || st.t === "ctn") {
            if (isPipp)
              checkFail("'" + st.t + "' is not available in a pipp loop — the loop condition is the only exit (Decision 21). Express the exit in the condition, via the loop variable: turns = whl(s.is_done eq fal and …).", st.line, st.t,
                "brk / ctn stay available in mapp loops; pipp loops exit by condition so the turn record stays complete.");
            return;
          }
          if (st.t === "if") { st.arms.forEach(function (a) { annotateAsks(a.cond, "bln"); checkExpr(a.cond, scopes, inLoop); walk(a.block, scopes, inLoop); }); walk(st.elseBlock, scopes, inLoop); return; }
          if (st.t === "try") {
            walk(st.block, scopes, inLoop);
            if (st.catchName) { scopes[scopes.length - 1][st.catchName] = true; T.types[st.catchName] = "str"; }
            walk(st.catchBlock, scopes, inLoop); walk(st.finBlock, scopes, inLoop); return;
          }
          if (st.t === "swi") { annotateAsks(st.expr, null); checkExpr(st.expr, scopes, inLoop); st.cases.forEach(function (c) { checkExpr(c.value, scopes, inLoop); walk(c.block, scopes, inLoop); }); walk(st.defBlock, scopes, inLoop); return; }
          if (st.t === "listop") {
            if (st.target) checkExpr(st.target, scopes, inLoop);
            else checkIdent(st.name, st.line, scopes);
            annotateAsks(st.expr, null);
            checkExpr(st.expr, scopes, inLoop);
            return;
          }
          if (st.t === "idxassign") {
            /* Index assignment (Dec 12, 2026): items[i] as v on a
               list, r[name] as v / r[0] as v on a row. The
               checker knows the container type where it is
               declared: a list element assignment checks the
               index is numeric and the value fits the element
               type (lst Player takes a Player, not a str; the
               inner list of lst lst str takes a str); a known
               non-list, non-row target (a str, a class instance,
               a scalar) is a check error naming the form that
               does work; prev. is the frozen snapshot and
               refuses, exactly as app / prp refuse it. An any /
               row element stays permissive, as everywhere else.
               Bounds are a run-time fact (the length is not
               known here) and error in the interpreter naming
               the index and the length. */
            var idxLabel = targetLabel(st.target);
            if (targetRootName(st.target) === "prev")
              checkFail("prev. is the frozen previous-run snapshot — '" + idxLabel + " as …' cannot change it. Copy the list into a variable first (items = prev.<artifact> ?? []), set the element there, and return it as this run's artifact.", st.line, "prev",
                "prev. reads the previous run (Decision 14); index assignment mutates this run's own list in place, like app / prp.");
            checkExpr(st.target, scopes, inLoop);
            var contType = inferCheckType(st.target.obj, T, entry, registry);
            var idxType = inferCheckType(st.target.idx, T, entry, registry);
            var elemType = null;
            if (contType === "lst") elemType = "any";
            else if (contType.indexOf("lst ") === 0) elemType = contType.slice(4);
            else if (contType.indexOf("dct ") === 0) { var dparts = contType.split(" "); elemType = dparts.slice(2).join(" ") || "any"; }
            if (elemType !== null && contType.indexOf("dct") !== 0) {
              if (idxType !== "any" && idxType !== "nul" && !CHECK_INT_TYPES[checkTypeBase(idxType)] && !CHECK_FLT_TYPES[checkTypeBase(idxType)])
                checkFail("The index in '" + idxLabel + " as …' must be an int — this index is " + idxType + ". A list element is set by position: items[0] as v, items[i] as v. Setting a field by name (r[name] as v) is the row form.", st.line, null,
                  "Write an int index, or make the target a row (new d … b) to set fields by name.");
            }
            if (contType === "row" || contType.indexOf("dct") === 0) {
              if (idxType !== "any" && idxType !== "nul" && idxType !== "str" && idxType !== "chr" &&
                  !CHECK_INT_TYPES[checkTypeBase(idxType)] && !CHECK_FLT_TYPES[checkTypeBase(idxType)])
                checkFail("The field name in '" + idxLabel + " as …' must be a string (or an int position on a positional row) — this index is " + idxType + ".", st.line, null,
                  "Write r[\"cost\"] as v, r[name] as v with a string name, or r[0] as v for a positional field.");
            }
            if (elemType === null && contType !== "row" && contType !== "any" && contType !== "nul" && contType !== "bundle") {
              if (contType === "str" || contType === "chr")
                checkFail("'" + idxLabel + " as …' sets a list element — '" + targetLabel(st.target.obj) + "' is a str, and strings do not change in place. Build the new string and assign the whole value, or split it into a lst str, set the element, and join it back.", st.line, null,
                  "Index assignment needs a list (items[i] as v) or a row (r[name] as v); a str index only reads a character.");
              var contCls = resolveClassEntry(registry, contType, entry ? entry.ns : null);
              if (contCls)
                checkFail("'" + idxLabel + " as …' sets a list element or a row field — '" + targetLabel(st.target.obj) + "' is a " + contCls.id + " instance, not a list or a row. Class fields are fixed by the cls file; set one with field assignment (" + targetLabel(st.target.obj) + ".<field> as …), or set an element of a list field: " + targetLabel(st.target.obj) + ".<listField>[i] as …", st.line, null,
                  "obj.field as v is the in-place operation for fields; items[i] as v is the in-place operation for list elements; wth makes an explicit copy.");
              checkFail("'" + idxLabel + " as …' sets a list element or a row field — '" + targetLabel(st.target.obj) + "' is " + contType + ", not a list or a row. Index assignment needs a list (items[i] as v) or a row (r[name] as v); assign a scalar with a plain name as value.", st.line, null,
                "Add to a list with app / prp, set an element with items[i] as v, set a row field with r[name] as v.");
            }
            annotateAsks(st.target.obj, null);
            annotateAsks(st.target.idx, elemType !== null && contType.indexOf("dct") !== 0 ? "int" : (contType === "row" || contType.indexOf("dct") === 0 ? "str" : null));
            annotateAsks(st.expr, elemType);
            checkExpr(st.expr, scopes, inLoop);
            if (st.op) checkCompoundTarget(st, idxLabel, elemType, inferCheckType(st.expr, T, entry, registry));
            if (elemType !== null) {
              var valType = inferCheckType(st.expr, T, entry, registry);
              if (st.op) valType = compoundResultType(st.op, elemType, valType);
              if (!typesFit(elemType, valType))
                throw CSError("Type mismatch — the element set by '" + idxLabel + " as …' is declared " + elemType + " (the list is " + contType + "), but this value is " + valType + ". Expected: a " + elemType + " value; found: a " + valType + " value.", st.line,
                  { stage: "check", fileId: entry.id, expected: elemType + " for the element of '" + targetLabel(st.target.obj) + "'", found: valType,
                    hint: "Change the value to a " + elemType + ", cast it (`value as " + checkTypeBase(elemType) + "`), or change the declared element type of the list." });
            }
            return;
          }
          if (st.t === "fieldassign") {
            /* Field assignment (Dec 13, 2026): obj.field as v sets
               a declared class field in place on the instance in
               scope — nested through indexes too
               (gameState.players[i].name as v) — or a row field,
               consistent with r[name] as v. The field must be
               declared on the class (unknown-field check error
               naming the fields), the value type is checked
               against the declaration, a get field is read-only,
               and prev. / ask. / parm. / in. roots refuse: those
               are inputs and snapshots, not scope. Copy-in purity
               is what makes this safe: the instance here is this
               invocation's own copy, never the caller's. */
            var faLabel = targetLabel(st.target);
            var faRoot = targetRootName(st.target);
            if (faRoot === "prev")
              checkFail("prev. is the frozen previous-run snapshot — '" + faLabel + " as …' cannot change it. Copy the value into a variable first (state = prev.<artifact>), set the field there, and return it as this run's artifact.", st.line, "prev",
                "prev. reads the previous run (Decision 14); field assignment mutates this run's own instance in place.");
            if (faRoot === "ask" || faRoot === "parm" || faRoot === "in")
              checkFail("'" + faLabel + " as …' sets a field on an input — " + faRoot + ". values are read, not changed. Copy it into a variable first (value = " + faRoot + "." + st.target.name + "), set fields on the copy, and return that.", st.line, faRoot,
                faRoot + ". is an input source; field assignment needs an instance or row in scope.");
            checkExpr(st.target.obj, scopes, inLoop);
            var faContType = inferCheckType(st.target.obj, T, entry, registry);
            var faFieldType = null;
            var faCls = resolveClassEntry(registry, faContType, entry ? entry.ns : null);
            if (faCls) {
              var faFld = null, faGet = null;
              faCls.fields.forEach(function (f) { if (f.name === st.target.name) faFld = f; });
              faCls.gets.forEach(function (g) { if (g.name === st.target.name) faGet = g; });
              if (faGet)
                checkFail("'" + st.target.name + "' is a get field on " + faCls.id + " — computed from the other fields, so it is read-only and '" + faLabel + " as …' cannot set it. Change the fields it reads instead.", st.line, st.target.name,
                  "get fields are read, not assigned; the declared fields of " + faCls.id + " are: " + (faCls.fields.map(function (f) { return f.name; }).join(", ") || "(none)") + ".");
              if (!faFld)
                checkFail("'" + st.target.name + "' is not a field of " + faCls.id + " — '" + faLabel + " as …' sets a declared field, and class fields are fixed by the cls file. The fields of " + faCls.id + " are: " + (faCls.fields.map(function (f) { return f.name; }).join(", ") || "(none)") + (faCls.gets.length ? "; its get fields (read-only) are: " + faCls.gets.map(function (g) { return g.name; }).join(", ") : "") + ".", st.line, st.target.name,
                  "Add 'in <type> " + st.target.name + "' to the " + faCls.id + " class file to declare it, or set one of the declared fields.");
              faFieldType = faFld.type;
            } else if (faContType === "row" || faContType.indexOf("dct") === 0 || faContType === "any" || faContType === "nul" || faContType === "bundle") {
              faFieldType = null; /* row field: set/create, like r[name] as v */
            } else if (st.target.name === "len") {
              checkFail("'" + faLabel + " as …' sets a field — len is the length read, not a field, and it is read-only. Grow or shrink the list with app / prp / pop / pul instead.", st.line, "len",
                "words.len reads a length; it cannot be assigned.");
            } else {
              checkFail("'" + faLabel + " as …' sets a field — '" + targetLabel(st.target.obj) + "' is " + faContType + ", not a class instance or a row. Field assignment needs an instance (obj.field as v) or a row (r.field as v); assign a scalar with a plain name as value.", st.line, null,
                "Set a list element with items[i] as v, a field with obj.field as v, a whole value with name as v.");
            }
            annotateAsks(st.target.obj, null);
            annotateAsks(st.expr, faFieldType);
            checkExpr(st.expr, scopes, inLoop);
            if (st.op) checkCompoundTarget(st, faLabel, faFieldType, inferCheckType(st.expr, T, entry, registry));
            if (faFieldType !== null) {
              var faValType = inferCheckType(st.expr, T, entry, registry);
              if (st.op) faValType = compoundResultType(st.op, faFieldType, faValType);
              if (!typesFit(faFieldType, faValType))
                throw CSError("Type mismatch — the field set by '" + faLabel + " as …' is declared " + faFieldType + " (on " + faCls.id + "), but this value is " + faValType + ". Expected: a " + faFieldType + " value; found: a " + faValType + " value.", st.line,
                  { stage: "check", fileId: entry.id, expected: faFieldType + " for '" + faLabel + "'", found: faValType,
                    hint: "Change the value to a " + faFieldType + ", cast it (`value as " + checkTypeBase(faFieldType) + "`), or change the declared field type in the " + faCls.id + " class file." });
            }
            return;
          }
          if (st.t === "dynassign") {
            checkIdent(st.name, st.line, scopes);
            if (st.idx) checkExpr(st.idx, scopes, inLoop);
            annotateAsks(st.expr, null);
            checkExpr(st.expr, scopes, inLoop);
            return;
          }
          ["expr", "idx", "values"].forEach(function (k) { if (st[k]) { annotateAsks(st[k], null); checkExpr(st[k], scopes, inLoop); } });
        });
      }
      var rootFrame = {};
      entry.inPorts.forEach(function (p) { rootFrame[p.name] = true; });
      entry.outPorts.forEach(function (p) { rootFrame[p.name] = true; });
      if (entry.className) rootFrame.ths = true;
      walk(entry.body, [rootFrame], false);
    }

    /* Decisions 14, 16, 19: prev. snapshot plumbing. A snapshot
       is a plain JSON-shaped object — out ports by name, step
       bundles by step name, named-loop iteration records by loop
       name — cloned at run start (frozen for the whole run) and
       cloned again when stored, so neither the run nor later
       mutation can reach back into history. Instance identity is
       workbench + call path; the store is supplied by the caller
       (the workbench manifest in the app, a memory store in
       tests) through ctx.getPrev / ctx.putPrev. */
    function cloneValue(v) {
      if (v === null || v === undefined || typeof v !== "object") return v === undefined ? null : v;
      return JSON.parse(JSON.stringify(v));
    }
    /* Copy-in purity (Dec 13, 2026, Tom approved): every mapp /
       pipp invocation deep-copies its mutable in-port values (and
       a method's receiver) before binding, so a callee may freely
       mutate class instances, lists, and rows in its own scope —
       field assignment, app / pop, index assignment — without
       ever touching the caller's value, a step artifact, or the
       prev. snapshot. The copy is deep, not shallow: a nested
       list or instance inside the copied value is copied too, or
       gameState.players[i].name as … would leak through the
       shared players list. Scalars (str / num / bln / nul) pass
       as-is. One seen-map per invocation preserves sharing inside
       the call: the same object passed to two ports arrives as
       one copied object, and a cycle copies to a cycle instead of
       recursing forever (a cycle still cannot be stored in an
       artifact or prev. history, which are JSON-shaped — the
       existing cloneValue boundary). wth is unchanged: it stays
       the explicit, shallow copy (nested lists / instances are
       shared unless replaced) for making a variant in scope. */
    function copyInValue(v, seen) {
      if (v === null || v === undefined || typeof v !== "object") return v === undefined ? null : v;
      seen = seen || new Map();
      if (seen.has(v)) return seen.get(v);
      var out = Array.isArray(v) ? [] : {};
      seen.set(v, out);
      if (Array.isArray(v)) v.forEach(function (x) { out.push(copyInValue(x, seen)); });
      else Object.keys(v).forEach(function (k) { out[k] = copyInValue(v[k], seen); });
      return out;
    }
    function makeMemoryPrevStore() {
      var data = {};
      return {
        data: data,
        get: function (key) { var r = data[key]; return r ? cloneValue(r.snapshot) : null; },
        put: function (key, record) { data[key] = cloneValue(record); },
        clear: function (key) { delete data[key]; }
      };
    }
    function instanceLabel(workbenchName, path) {
      return (workbenchName || "Local workspace") + " \u00b7 " + (path || []).join(" \u2192 ");
    }
    function invoke(entry, argVals, ctx, line, receiver) {
      if (ctx.depth > 60) throw CSError("Calls nested too deep — a mapp is probably calling itself", line);
      checkRunDeadline(ctx, line, entry.id);
      /* sys.random with no seed (Dec 12, 2026): the one impure
         boundary in the sys library. The seeded overloads are a
         pure Park–Miller mapp; the unseeded overload's initial
         seed is the host's current time in milliseconds, supplied
         here — the same place ask. answers and prev. snapshots
         cross from the host — and from the returned seed onward
         threading is pure and deterministic. The shipped body of
         the unseeded overload shows the shape of the call with a
         placeholder 0; this intercept replaces that 0 with the
         time, exactly as the transpilers emit the native time
         call in the unseeded definition. If the seeded overload
         is not in the file (the user edited it away), there is no
         intercept and the body runs as written. */
      if (entry.id === "sys.random" && entry.overloads && entry.overloads.length > 1) {
        var pickedRandom = selectOverload(entry.overloads, argVals, line, entry.id);
        var seededRandom = entry.overloads.filter(function (e) { return e.inPorts.length === 1 && e.inPorts[0].name === "seed"; })[0];
        if (pickedRandom.inPorts.length === 0 && seededRandom)
          return invoke(entry, [{ name: "seed", value: Date.now() }], ctx, line, receiver);
      }
      if (entry.overloads && entry.overloads.length > 1) entry = selectOverload(entry.overloads, argVals, line, entry.id);
      var bound = bindArgs(entry, argVals, ctx, line);
      /* Copy-in (Dec 13, 2026): deep-copy every bound in-port
         value and the receiver under one seen-map, before
         binding, so callee mutation stays in the callee. This
         covers plain calls, shorthand / plain-form method calls
         (receiver), pipp steps passing artifacts, all multi-calls
         (one invoke per element), and parm / ask values handed in
         as ports. Out ports are not copied on the way back: the
         caller receives the callee's objects, and any later call
         copies in again, so artifacts stay safe. */
      var copySeen = new Map();
      Object.keys(bound).forEach(function (k) { bound[k] = copyInValue(bound[k], copySeen); });
      if (receiver !== undefined && receiver !== null) receiver = copyInValue(receiver, copySeen);
      var env = {};
      if (entry.className && receiver !== undefined && receiver !== null) {
        /* A method body sees its instance two ways: as ths, and as
           bare field names (the same spelling a get field uses).
           Ports bound below win over same-named fields. */
        env.ths = receiver;
        /* Bare field names are bound for instance receivers only:
           Object.keys on a primitive (Object.keys("abc") is
           ["0","1","2"]) would bind junk names. A primitive
           receiver is reached as ths itself. */
        if (isInstance(receiver)) Object.keys(receiver).forEach(function (k) { if (k !== "__cls" && k !== "__v") env[k] = receiver[k]; });
      }
      Object.keys(bound).forEach(function (k) { env[k] = bound[k]; });
      env.ask = ctx.ask; env.parm = ctx.parm; env["in"] = ctx.imports;
      /* Decision 16: each pipp call is a fresh instance —
         identity is workbench + call path (the parent path, the
         step name that called it, then this pipp). The prev.
         snapshot is read once, here at run start, and frozen:
         steps rerunning during the run never change what prev.
         reads (Decision 14). Fresh run (Decision 19) reads an
         empty snapshot for the root instance only; history is
         untouched and this run's artifacts become the new prev. */
      var isPipp = entry.kind === "pipp";
      var parentPath = ctx.instancePath || [];
      var instancePath = parentPath;
      var instanceKey = ctx.pippInstanceKey || null;
      var prevSnapshot = {};
      if (isPipp) {
        instancePath = parentPath.length && ctx.currentStepName
          ? parentPath.concat([ctx.currentStepName, entry.id])
          : parentPath.concat([entry.id]);
        instanceKey = (ctx.workbenchId || "local") + "|" + instancePath.join("/");
        if (ctx.freshPrev) prevSnapshot = {};
        else if (typeof ctx.getPrev === "function") prevSnapshot = cloneValue(ctx.getPrev(instanceKey)) || {};
        env.prev = prevSnapshot;
      }
      var sub = { registry: ctx.registry, ask: ctx.ask, parm: ctx.parm, imports: ctx.imports,
                  depth: ctx.depth + 1, currentNs: entry.ns, trace: ctx.trace, topLevel: entry.kind === "pipp", lastValue: undefined,
                  runDeadline: ctx.runDeadline, entryId: entry.id, warnings: ctx.warnings,
                  entryKind: entry.kind, workbenchId: ctx.workbenchId, workbenchName: ctx.workbenchName,
                  instancePath: instancePath, pippInstanceKey: instanceKey,
                  getPrev: ctx.getPrev, putPrev: ctx.putPrev,
                  freshPrev: false, loopAllowance: ctx.loopAllowance || {},
                  askAnswers: ctx.askAnswers || {}, askLog: ctx.askLog || (ctx.askLog = []),
                  exceptionLog: ctx.exceptionLog || (ctx.exceptionLog = []), stepSkips: ctx.stepSkips || {},
                  instances: ctx.instances || (ctx.instances = []),
                  currentStepName: null, iterationRecord: null, loopLabelStack: [], loopSeq: 0,
                  /* For "did you mean…?" suggestions: the names this
                     entry declares, including out ports env does not
                     hold until they are assigned. */
                  declaredNames: entry.inPorts.concat(entry.outPorts).map(function (pp) { return pp.name; }) };
      /* Decision 10: the declared types are checked, not just
         documentation — a value of the wrong type assigned to a
         typed local or port is a check error, raised before the
         body runs (once per entry; the transpiler runs the same
         check). */
      if (!entry._d10checked) { checkDeclaredTypes(entry, ctx.registry); entry._d10checked = true; }
      var retVals = null;
      try {
        execBlock(entry.body, env, sub);
      } catch (e) {
        if (e instanceof RetSignal) {
          /* Decision 11: a bare ret returns all declared outs, in
             declared order, with their values so far — an out
             that was never assigned is nul. */
          retVals = entry.outPorts.map(function (p) { return Object.prototype.hasOwnProperty.call(env, p.name) ? env[p.name] : null; });
        } else {
          if (e && e.isCSError && !e.fileId) e.fileId = entry.id;
          throw e;
        }
      }
      if (retVals === null) {
        /* Falling off the end is an implicit bare ret: the outs
           as assigned so far (unassigned = nul). The one legacy
           shape kept: a single-out body whose last expression
           statement produced the value. */
        retVals = entry.outPorts.map(function (p) {
          if (Object.prototype.hasOwnProperty.call(env, p.name)) return env[p.name];
          if (entry.outPorts.length === 1 && sub.lastValue !== undefined) return sub.lastValue;
          return null;
        });
      }
      var bundle = {};
      entry.outPorts.forEach(function (p, i) { bundle[p.name] = retVals[i]; });
      entry.outPorts.forEach(function (p) {
        var v = bundle[p.name];
        if (Array.isArray(v) && v.length > RUN_LIMITS.maxOutputRows)
          throw CSError("Stopped in " + entry.id + " -- its output \"" + p.name + "\" has " + v.length + " rows, over the " + RUN_LIMITS.maxOutputRows + "-row output limit for one run (product plan p. 12). Nothing was saved from this step.", line);
      });
      if (isPipp) {
        /* The run succeeded: its artifacts become this instance's
           new prev. (Decision 14). Steps and named loops first,
           out ports last so the short form prev.<out> wins a name
           collision the checker would have flagged ambiguous. A
           failed run records nothing — state does not advance on
           a failure. */
        var snapshot = {};
        (ctx.trace || []).forEach(function (rec) {
          if (!rec || rec.instanceKey !== instanceKey || rec.status !== "done") return;
          if (rec.loopName) snapshot[rec.loopName] = cloneValue(rec.iterationData || []);
          else if (rec.outputs && typeof rec.outputs === "object") snapshot[rec.step] = cloneValue(rec.outputs);
        });
        entry.outPorts.forEach(function (p) { snapshot[p.name] = cloneValue(bundle[p.name]); });
        var record = { key: instanceKey, workbenchId: ctx.workbenchId || "local",
          workbenchName: ctx.workbenchName || "Local workspace",
          path: instancePath.slice(), pippId: entry.id,
          label: instanceLabel(ctx.workbenchName, instancePath), snapshot: snapshot };
        sub.instances.push(record);
        if (typeof ctx.putPrev === "function") ctx.putPrev(instanceKey, cloneValue(record));
      }
      return bundle;
    }

    function execBlock(stmts, env, ctx) {
      for (var i = 0; i < stmts.length; i++) execStmt(stmts[i], env, ctx);
    }

    /* Decision 21: pipp loop execution. The body is its own
       scope: it reads outer names, assignments to variables
       declared before the loop carry out (that is how state
       escapes, rebound each iteration), and names created inside
       stay inside. Every iteration is recorded — loop-variable
       state plus body-step artifacts — collapsed in the UI as a
       turn-by-turn list, referenceable next run as
       prev.<loop>[i].<step>.<artifact>. The threshold (default
       1,000,000, or the loop's max argument) pauses the run:
       the pause error carries the allowance key, and continuing
       re-runs with one more threshold's worth allowed — pipps
       are pure and prev. is frozen, so the re-run reaches the
       same state deterministically and goes further. */
    function execPippLoop(stmt, env, ctx) {
      var parentLabel = (ctx.loopLabelStack || []).length ? ctx.loopLabelStack[ctx.loopLabelStack.length - 1] : null;
      var label = stmt.loopName || (parentLabel ? parentLabel + " \u00b7 inner " + (++ctx.loopSeq) : "Loop " + (++ctx.loopSeq));
      var rec = { step: stmt.loopName || label, loopName: stmt.loopName || null, label: label,
                  target: "loop", status: "running", error: null, line: stmt.line,
                  iterations: [], iterationData: [],
                  instanceKey: ctx.pippInstanceKey || null,
                  instancePath: (ctx.instancePath || []).slice(),
                  instanceLabel: instanceLabel(ctx.workbenchName, ctx.instancePath || []) };
      if (ctx.iterationRecord) ctx.iterationRecord.steps.push(rec);
      else ctx.trace.push(rec);
      var threshold = 1000000;
      if (stmt.maxExpr) {
        var mv = evalExpr(stmt.maxExpr, env, ctx);
        if (typeof mv !== "number" || !(mv > 0))
          throw CSError("A loop max threshold needs a positive number — got " + display(mv) + " (turns = whl(condition, max 5000))", stmt.line);
        threshold = Math.floor(mv);
      }
      var allowanceKey = (ctx.pippInstanceKey || ctx.entryId || "") + "|" + label + "|" + stmt.line;
      var allowed = threshold * (1 + ((ctx.loopAllowance && ctx.loopAllowance[allowanceKey]) || 0));
      var outerKeys = Object.keys(env);
      var shadowNames = {};
      (stmt.block || []).forEach(function (bs) {
        if (bs.t === "assign" && bs.declType && outerKeys.indexOf(bs.name) >= 0) shadowNames[bs.name] = true;
      });
      var count = 0;
      function pauseError() {
        rec.status = "paused";
        var e = CSError("Loop " + label + " paused at its threshold of " + threshold.toLocaleString("en-US") +
          " iteration" + (threshold === 1 ? "" : "s") + " (" + count + " done) — stop here, or continue for another " +
          threshold.toLocaleString("en-US") + ". Raise it in the loop header with max if this simulation legitimately needs more turns (Decision 21).", stmt.line,
          { hint: "Continue runs another threshold's worth of iterations; Stop ends the run with the iterations recorded so far in the step trace." });
        e.fileId = ctx.entryId || null;
        e.isLoopThreshold = true;
        e.loopAllowanceKey = allowanceKey;
        e.loopLabel = label;
        e.threshold = threshold;
        e.iterationsDone = count;
        e.trace = ctx.trace;
        return e;
      }
      function runIteration(setup) {
        if (count >= allowed) throw pauseError();
        if ((count & 255) === 0) checkRunDeadline(ctx, stmt.line, ctx.entryId);
        var index = count;
        var bodyEnv = {};
        Object.keys(env).forEach(function (k) { bodyEnv[k] = env[k]; });
        if (setup) setup(bodyEnv);
        var iterRec = { index: index, status: "running", steps: [], vars: {}, error: null };
        var bodyCtx = childCtx(ctx);
        bodyCtx.iterationRecord = iterRec;
        bodyCtx.loopLabelStack = (ctx.loopLabelStack || []).concat([label]);
        bodyCtx.loopSeq = 0;
        var before = {};
        outerKeys.forEach(function (k) { before[k] = env[k]; });
        function copyBack(extra) {
          outerKeys.concat(extra || []).forEach(function (k) {
            if (k === "prev" || k === "ask" || k === "parm" || k === "in") return;
            if (shadowNames[k] && !(extra && extra.indexOf(k) >= 0)) return;
            if (Object.prototype.hasOwnProperty.call(bodyEnv, k)) env[k] = bodyEnv[k];
          });
        }
        function finishVars(extra) {
          var vars = {};
          outerKeys.concat(extra || []).forEach(function (k) {
            if (k === "prev" || k === "ask" || k === "parm" || k === "in") return;
            if (shadowNames[k]) return;
            var assigned = iterRec.steps.some(function (sr) { return sr.step === k && sr.status === "done"; });
            if (bodyEnv[k] !== before[k] || assigned || (extra && extra.indexOf(k) >= 0))
              vars[k] = cloneValue(bodyEnv[k]);
          });
          iterRec.vars = vars;
          var data = {};
          Object.keys(vars).forEach(function (k) { data[k] = cloneValue(vars[k]); });
          iterRec.steps.forEach(function (sr) {
            if (sr.status !== "done") return;
            if (sr.target === "loop" && sr.loopName) data[sr.loopName] = cloneValue(sr.iterationData || []);
            else if (sr.outputs !== undefined) data[sr.step] = cloneValue(sr.outputs);
          });
          return data;
        }
        try {
          execBlock(stmt.block, bodyEnv, bodyCtx);
        } catch (e) {
          if (e instanceof RetSignal) {
            copyBack(setup && setup.extra);
            iterRec.status = "done";
            rec.iterations.push(iterRec);
            rec.iterationData.push(finishVars(setup && setup.extra));
            count++;
            rec.status = "done";
            if (stmt.loopName) env[stmt.loopName] = rec.iterationData;
            throw e;
          }
          if (e instanceof BrkSignal || e instanceof CtnSignal)
            throw CSError("'" + (e instanceof BrkSignal ? "brk" : "ctn") + "' is not available in a pipp loop — the loop condition is the only exit (Decision 21)", stmt.line, { stage: "check" });
          iterRec.status = "failed";
          iterRec.error = e;
          var dataF = finishVars(setup && setup.extra);
          rec.iterations.push(iterRec);
          rec.iterationData.push(dataF);
          rec.status = "failed";
          rec.error = e;
          if (e && e.isCSError && !e.loopIteration && e.loopIteration !== 0) {
            var failedStep = null;
            iterRec.steps.forEach(function (sr) { if (sr.status === "failed") failedStep = sr.step; });
            e.loopLabel = label;
            e.loopIteration = index;
            e.stateSummary = Object.keys(iterRec.vars).map(function (k) {
              var v = iterRec.vars[k];
              return k + " = " + (v && typeof v === "object" ? JSON.stringify(v) : display(v));
            }).join(", ");
            e.message = "Loop " + label + " iteration " + index +
              (failedStep ? ", step " + failedStep : "") + " failed: " + e.message +
              (e.stateSummary ? " State at iteration " + index + ": " + e.stateSummary + "." : "");
            e.trace = ctx.trace;
          }
          throw e;
        }
        copyBack(setup && setup.extra);
        iterRec.status = "done";
        rec.iterations.push(iterRec);
        rec.iterationData.push(finishVars(setup && setup.extra));
        count++;
      }
      try {
        if (stmt.t === "whl") {
          while (truthy(evalExpr(stmt.cond, env, ctx))) runIteration(null);
        } else if (stmt.t === "feh") {
          var list = evalExpr(stmt.list, env, ctx);
          if (!Array.isArray(list)) throw CSError("feh loops over a list — got a " + typeName(list), stmt.line);
          var items = list.slice();
          for (var fi = 0; fi < items.length; fi++) {
            (function (item) {
              var setup = function (bodyEnv) { bodyEnv[stmt.varName] = item; };
              setup.extra = [stmt.varName];
              runIteration(setup);
            })(items[fi]);
          }
        } else if (stmt.t === "for") {
          var counterName = stmt.init && stmt.init.t === "assign" ? stmt.init.name : null;
          var counterOuter = counterName && outerKeys.indexOf(counterName) >= 0;
          if (stmt.init) execStmt(stmt.init, env, ctx);
          try {
            while (truthy(evalExpr(stmt.cond, env, ctx))) {
              var setup2 = function () {};
              setup2.extra = counterName ? [counterName] : [];
              runIteration(setup2);
              if (stmt.step) execStmt(stmt.step, env, ctx);
            }
          } finally {
            if (counterName && !counterOuter) delete env[counterName];
          }
        }
      } catch (e) {
        if (e instanceof RetSignal) throw e;
        if (rec.status === "running") { rec.status = e && e.isLoopThreshold ? "paused" : "failed"; rec.error = e; }
        throw e;
      }
      rec.status = "done";
      if (stmt.loopName) env[stmt.loopName] = rec.iterationData;
      return;
    }

    /* Decision 18a: pause-on-exception is runner policy, not pipp
       syntax — nobody writes it in the pipp. A pipp step that
       throws pauses the run with retry / skip-and-continue /
       stop, instead of simply failing. Retry re-runs (the user
       may have fixed the mapp meanwhile; a deterministic failure
       pauses again). Skip is recorded under the step's key and
       the re-run gives the step nul artifacts — a call step's
       bundle with every out port nul, so downstream
       auto.decision ?? ask.review still works; a downstream step
       that cannot cope throws and pauses in its turn. Stop ends
       the run. The dialog answer is recorded in the run record
       (exceptionLog here, the UI's dialog log for retry/stop).
       Check/parse errors never pause — the code must be fixed —
       and neither do the ask pause (18b, a deliberate step) or
       the loop threshold (its own Stop / Continue). */
    function stepPauseKey(ctx, stmt, name) {
      return (ctx.pippInstanceKey || ctx.entryId || "parm") + "|" + (ctx.entryId || "") + "|" + name + "|" + (stmt.line || 0);
    }
    function isPausableStep(ctx) {
      return ctx.entryKind === "pipp" && ctx.topLevel && !ctx.iterationRecord;
    }
    function maybeStepPause(e, ctx, stmt, name, target) {
      if (!isPausableStep(ctx)) return e;
      if (!e || e.isAskPause || e.isLoopThreshold) return e;
      if (e instanceof RetSignal || e instanceof BrkSignal || e instanceof CtnSignal) return e;
      if (e.stage === "check" || e.stage === "parse") return e;
      /* Breadcrumb for the paused card (Dec 18, 2026): every pipp
         step the error unwinds through is recorded outermost
         first, so a nested pipp-in-pipp pause can show the chain
         down to the innermost mapp — whose fileId/csLine the error
         already carries from invoke(). The pause itself (retry /
         skip / stop) stays bound to the innermost step, exactly
         as before; outer steps only add their frame. */
      var frame = { step: name, target: target || null, fileId: ctx.entryId || null, line: stmt.line || null };
      if (e.isStepPause) {
        e.stepChain = [frame].concat(e.stepChain || []);
        return e;
      }
      e.isStepPause = true;
      e.stepKey = stepPauseKey(ctx, stmt, name);
      e.stepName = name;
      e.stepTarget = target || null;
      e.stepChain = [frame];
      e.trace = ctx.trace;
      e.askLog = ctx.askLog || [];
      e.exceptionLog = ctx.exceptionLog || [];
      return e;
    }
    function skippedStepValue(stmt, ctx) {
      if (!stmt.expr || stmt.expr.t !== "call") return null;
      var parts = flattenCallee(stmt.expr.callee), entry = null;
      if (parts) entry = resolveCallParts(ctx.registry, parts, ctx.currentNs || null).entry;
      if (!entry || entry.kind === "cls") return null;
      var bundle = {};
      entry.outPorts.forEach(function (p) { bundle[p.name] = stmt.expr.all ? [] : null; });
      return bundle;
    }
    function logStepSkip(ctx, stmt, name, target) {
      ctx.exceptionLog = ctx.exceptionLog || [];
      var key = stepPauseKey(ctx, stmt, name);
      if (ctx.exceptionLog.some(function (x) { return x.key === key && x.action === "skip"; })) return;
      var rec = ctx.stepSkips && ctx.stepSkips[key];
      ctx.exceptionLog.push({ key: key, step: name, target: target || null, action: "skip",
                              error: rec && rec.error ? rec.error : "", line: stmt.line || null, fileId: ctx.entryId || null });
    }

    function execStmt(stmt, env, ctx) {
      switch (stmt.t) {
        case "assign": {
          /* Decision 18b: a connector step (an ask. in a pipp top-
             level assign) is a step on the bench like a call step,
             so it traces — paused while it waits for its answer. */
          var isConnector = ctx.topLevel && ctx.entryKind === "pipp" && collectAskNodes(stmt.expr, false, []).length > 0;
          var isStep = ctx.topLevel && (stmt.expr.t === "call" || isConnector);
          var rec = null, stepTargetName = null;
          if (isStep) {
            var parts = stmt.expr.t === "call" ? flattenCallee(stmt.expr.callee) : null;
            /* Decision 9: an unqualified step call is labelled
               with the full name it resolved to (own namespace,
               then the default), so run records and artifacts
               name the file that actually ran. */
            var stepTarget = parts ? parts.join(".") : isConnector ? "ask" : "call";
            if (parts) {
              var resStep = resolveCallParts(ctx.registry, parts, ctx.currentNs || null);
              if (resStep.id) stepTarget = resStep.id;
            }
            stepTargetName = stepTarget;
            rec = { step: stmt.name, target: stepTarget, status: "running", error: null, line: stmt.line,
                    instanceKey: ctx.pippInstanceKey || null,
                    instancePath: (ctx.instancePath || []).slice(),
                    instanceLabel: instanceLabel(ctx.workbenchName, ctx.instancePath || []) };
            ctx.trace.push(rec);
          }
          /* Decision 21: every body assignment is recorded in its
             iteration — call steps with their bundle, plain
             assignments with their value — so the turn-by-turn
             record is complete and prev.<loop>[i].<step> can read
             it next run. */
          var iterRec = null;
          if (ctx.iterationRecord) {
            iterRec = { step: stmt.name, target: stmt.expr.t === "call" ? (function () {
                          var pp3 = flattenCallee(stmt.expr.callee);
                          if (!pp3) return "call";
                          var resIter = resolveCallParts(ctx.registry, pp3, ctx.currentNs || null);
                          return resIter.id || pp3.join(".");
                        })() : null,
                        status: "running", error: null, line: stmt.line, declType: stmt.declType || null };
            ctx.iterationRecord.steps.push(iterRec);
          }
          try {
            /* Decision 18a skip: this step was skipped at the
               pause dialog — its artifacts are nul and the run
               continues past it. */
            if (isPausableStep(ctx) && ctx.stepSkips && ctx.stepSkips[stepPauseKey(ctx, stmt, stmt.name)]) {
              var skippedVal = skippedStepValue(stmt, ctx);
              env[stmt.name] = skippedVal;
              if (rec) { rec.status = "skipped"; rec.outputs = copyInValue(skippedVal); }
              if (iterRec) { iterRec.status = "skipped"; iterRec.outputs = cloneValue(skippedVal); }
              logStepSkip(ctx, stmt, stmt.name, stepTargetName);
              return;
            }
            var stepCtx = ctx;
            if (stmt.expr.t === "call" || isConnector) {
              stepCtx = {};
              Object.keys(ctx).forEach(function (k) { stepCtx[k] = ctx[k]; });
              stepCtx.currentStepName = stmt.name;
            }
            var v = evalExpr(stmt.expr, env, stepCtx);
            /* The += trap (sys-migration v2 §3.3/§5a.1): a bare
               `list += value` used to fall into compoundApply's
               string branch and silently turn the list into text
               ("[a, b]z"). It is now an error naming the append
               syntax — never a silent string. (Any compound op on
               a list errors; ad gets the append guidance.) */
            if (stmt.op && Array.isArray(env[stmt.name])) {
              if (stmt.op === "ad")
                throw CSError("'" + stmt.name + "' is a list — '" + stmt.name + " += …' does not append to it (it would turn the list into text). To add one item at the end write '" + stmt.name + " app …' or '" + stmt.name + "[] += …'; to add at the front write '" + stmt.name + " prp …'", stmt.line);
              throw CSError("'" + stmt.name + "' is a list — compound assignment does not work on a list. Add with '" + stmt.name + " app …' / '" + stmt.name + " prp …', remove with '" + stmt.name + " pop' / '" + stmt.name + " pul'", stmt.line);
            }
            if (stmt.op) v = compoundApply(stmt.op, env[stmt.name], v, stmt.line);
            env[stmt.name] = v;
            /* The artifact record holds its own copy: later steps
               mutating the variable in scope (or a callee, though
               copy-in already covers that) cannot rewrite the
               artifact this step produced. */
            if (rec) { rec.status = "done"; rec.outputs = copyInValue(v); }
            if (iterRec) { iterRec.status = "done"; iterRec.outputs = cloneValue(v); }
          } catch (e) {
            e = maybeStepPause(e, ctx, stmt, stmt.name, stepTargetName);
            if (rec) { rec.status = (e.isAskPause || e.isStepPause) ? "paused" : "failed"; rec.error = e; }
            if (iterRec) { iterRec.status = "failed"; iterRec.error = e; }
            throw e;
          }
          return;
        }
        case "listop": {
          /* Decision 6: items app x (end) / items prp x (front) —
             the desktop spelling items[] += x parses to this same
             node. The target may be a member / index chain
             (gameState.players app p, grid[0] app 2 — Dec 12,
             2026). In place; returns nothing. Semantics: the
             list object itself is mutated, exactly as a bare
             items app x mutates items — so appending to a list
             field of an instance changes that instance's list,
             and any other reference to the same list sees it.
             wth is the copying operation; app/prp/pop/pul are
             the in-place ones, on fields as on variables. To
             advance state purely, build the new list and wth it
             in, or append to a fresh instance's list (the Setup
             shape: gameState as new GameState(), then append). */
          var lst, lstLabel;
          if (stmt.target && stmt.target.t !== "ident") {
            var rootT = stmt.target;
            while (rootT && (rootT.t === "member" || rootT.t === "index")) rootT = rootT.obj;
            if (rootT && rootT.t === "ident" && rootT.name === "prev")
              throw CSError("prev. is the frozen previous-run snapshot — '" + stmt.op + "' cannot change it. Copy the list into a variable first, or append to this run's own list", stmt.line);
            lst = evalExpr(stmt.target, env, ctx);
            lstLabel = "the list here";
          } else {
            if (!Object.prototype.hasOwnProperty.call(env, stmt.name))
              throw CSError("Unknown name '" + stmt.name + "' — it is not a port, a local, or a step", stmt.line);
            lst = env[stmt.name];
            lstLabel = "'" + stmt.name + "'";
          }
          if (!Array.isArray(lst))
            throw CSError(lstLabel + " " + stmt.op + " … needs " + lstLabel + " to be a list — it is a " + typeName(lst) + ". " + (stmt.op === "app" ? "app adds one item at the end of a list" : "prp adds one item at the front of a list"), stmt.line);
          var lval = evalExpr(stmt.expr, env, ctx);
          if (stmt.op === "app") lst.push(lval); else lst.unshift(lval);
          return;
        }
        case "idxassign": {
          /* Index assignment (Dec 12, 2026): items[i] as v sets
             one list element in place — the list object itself
             changes, exactly as app / prp / pop / pul mutate it,
             so an alias sees the new element and a wth copy
             (which shares the list unless the field is replaced
             with a fresh list) is the copying operation. The
             same statement on a row is the older dynamic field
             form: r[name] as v sets/creates the named field,
             r[0] as v replaces an existing positional field
             (matching the r.0 read; a position that does not
             exist is an error, never a sparse row). Bounds,
             a non-int list index, and a non-list/non-row target
             are errors naming the index, the length, and this
             line. prev. is the frozen snapshot and refuses,
             matching app / prp. */
          var iaLabel = targetLabel(stmt.target);
          if (targetRootName(stmt.target) === "prev")
            throw CSError("prev. is the frozen previous-run snapshot — '" + iaLabel + " as …' cannot change it. Copy the list into a variable first, set the element there, and return it as this run's artifact", stmt.line);
          var iaCont = evalExpr(stmt.target.obj, env, ctx);
          var iaIdx = evalExpr(stmt.target.idx, env, ctx);
          if (Array.isArray(iaCont)) {
            if (typeof iaIdx !== "number" || !Number.isInteger(iaIdx))
              throw CSError("The index in '" + iaLabel + " as …' must be an int — got " + display(iaIdx) + " (a " + typeName(iaIdx) + "). A list element is set by position: items[0] as v, items[i] as v. Setting a field by name (r[name] as v) is the row form", stmt.line);
            if (iaIdx < 0 || iaIdx >= iaCont.length)
              throw CSError("Index " + iaIdx + " is outside the list in '" + iaLabel + " as …' — the list has length " + iaCont.length + (iaCont.length ? " (positions 0 to " + (iaCont.length - 1) + ")" : ", so there is no element to set") + ". Index assignment replaces an existing element; to grow the list write app / prp", stmt.line);
            var iaCur = iaCont[iaIdx];
            var iaVal = evalExpr(stmt.expr, env, ctx);
            if (stmt.op) {
              if (Array.isArray(iaCur))
                throw CSError("'" + iaLabel + "' is a list — compound assignment does not append to it. To add one item write '" + iaLabel + " app …' or '" + iaLabel + "[] += …'", stmt.line);
              iaVal = compoundApply(stmt.op, iaCur, iaVal, stmt.line);
            }
            iaCont[iaIdx] = iaVal;
            return;
          }
          if (typeof iaCont === "string")
            throw CSError("'" + iaLabel + " as …' sets a list element — '" + targetLabel(stmt.target.obj) + "' is a str, and strings do not change in place. Build the new string and assign the whole value, or split it into a lst str, set the element, and join it back", stmt.line);
          if (isInstance(iaCont))
            throw CSError("'" + iaLabel + " as …' sets a list element or a row field — '" + targetLabel(stmt.target.obj) + "' is a " + iaCont.__cls + " instance, not a list or a row. Class fields are fixed by the cls file; set one with field assignment (" + targetLabel(stmt.target.obj) + ".<field> as …), or set an element of a list field: " + targetLabel(stmt.target.obj) + ".<listField>[i] as …", stmt.line);
          if (iaCont && typeof iaCont === "object") {
            if (typeof iaIdx === "string") {
              var iaRowVal = evalExpr(stmt.expr, env, ctx);
              if (stmt.op) {
                if (!Object.prototype.hasOwnProperty.call(iaCont, iaIdx))
                  throw CSError("'" + iaLabel + "' has no field '" + iaIdx + "' yet — compound assignment reads the current value first. Set it with '" + iaLabel + " as …', then compound-assign", stmt.line);
                iaRowVal = compoundApply(stmt.op, iaCont[iaIdx], iaRowVal, stmt.line);
              }
              iaCont[iaIdx] = iaRowVal; return;
            }
            if (typeof iaIdx === "number" && Number.isInteger(iaIdx)) {
              if (Object.prototype.hasOwnProperty.call(iaCont, String(iaIdx))) {
                var iaPosVal = evalExpr(stmt.expr, env, ctx);
                if (stmt.op) iaPosVal = compoundApply(stmt.op, iaCont[String(iaIdx)], iaPosVal, stmt.line);
                iaCont[String(iaIdx)] = iaPosVal; return;
              }
              var iaNf = Object.keys(iaCont).length;
              throw CSError("Row position " + iaIdx + " is out of range in '" + iaLabel + " as …' — this row has " + iaNf + (iaNf === 1 ? " field" : " fields") + " and no positional field " + iaIdx + ". A positional assignment replaces an existing position (r[0] as v, like the r.0 read); to add a field write r[name] as v with a string name", stmt.line);
            }
            throw CSError("The field name in '" + iaLabel + " as …' must be a string (or an int position on a positional row) — got " + display(iaIdx) + " (a " + typeName(iaIdx) + ")", stmt.line);
          }
          throw CSError("'" + iaLabel + " as …' sets a list element or a row field — '" + targetLabel(stmt.target.obj) + "' is a " + typeName(iaCont) + ", not a list or a row. Index assignment needs a list (items[i] as v) or a row (r[name] as v)", stmt.line);
        }
        case "fieldassign": {
          /* Field assignment (Dec 13, 2026): obj.field as v sets
             the field in place on the instance (or row) in scope,
             nested through indexes (gameState.players[i].name
             as v). A class field must be declared — unknown and
             get fields error naming the declared fields, matching
             the checker; a row field is set or created, consistent
             with r[name] as v. prev. / ask. / parm. / in. roots
             refuse. Copy-in purity keeps this local: the instance
             mutated here is this invocation's copy. */
          var faLabel2 = targetLabel(stmt.target);
          var faRoot2 = targetRootName(stmt.target);
          if (faRoot2 === "prev")
            throw CSError("prev. is the frozen previous-run snapshot — '" + faLabel2 + " as …' cannot change it. Copy the value into a variable first, set the field there, and return it as this run's artifact", stmt.line);
          if (faRoot2 === "ask" || faRoot2 === "parm" || faRoot2 === "in")
            throw CSError("'" + faLabel2 + " as …' sets a field on an input — " + faRoot2 + ". values are read, not changed. Copy it into a variable first, set fields on the copy, and return that", stmt.line);
          var faCont = evalExpr(stmt.target.obj, env, ctx);
          if (isInstance(faCont)) {
            var faCls2 = classDef(ctx, faCont.__cls);
            if (!faCls2)
              throw CSError("'" + faCont.__cls + "' is not a class in the library — '" + faLabel2 + " as …' cannot set a field on an instance of a missing class", stmt.line);
            var faFld2 = null, faGet2 = null;
            faCls2.fields.forEach(function (f) { if (f.name === stmt.target.name) faFld2 = f; });
            faCls2.gets.forEach(function (g) { if (g.name === stmt.target.name) faGet2 = g; });
            if (faGet2)
              throw CSError("'" + stmt.target.name + "' is a get field on " + faCls2.id + " — computed from the other fields, so it is read-only and '" + faLabel2 + " as …' cannot set it. Change the fields it reads instead", stmt.line);
            if (!faFld2)
              throw CSError("'" + stmt.target.name + "' is not a field of " + faCls2.id + " — '" + faLabel2 + " as …' sets a declared field, and class fields are fixed by the cls file. The fields of " + faCls2.id + " are: " + (faCls2.fields.map(function (f) { return f.name; }).join(", ") || "(none)") + (faCls2.gets.length ? "; its get fields (read-only) are: " + faCls2.gets.map(function (g) { return g.name; }).join(", ") : ""), stmt.line);
            var faVal2 = evalExpr(stmt.expr, env, ctx);
            if (stmt.op) {
              if (Array.isArray(faCont[stmt.target.name]))
                throw CSError("'" + faLabel2 + "' is a list — compound assignment does not append to it. To add one item write '" + faLabel2 + " app …' or '" + faLabel2 + "[] += …'", stmt.line);
              faVal2 = compoundApply(stmt.op, faCont[stmt.target.name], faVal2, stmt.line);
            }
            faCont[stmt.target.name] = faVal2;
            return;
          }
          if (faCont && typeof faCont === "object" && !Array.isArray(faCont)) {
            var faRowVal = evalExpr(stmt.expr, env, ctx);
            if (stmt.op) {
              if (!Object.prototype.hasOwnProperty.call(faCont, stmt.target.name))
                throw CSError("'" + faLabel2 + "' has no field '" + stmt.target.name + "' yet — compound assignment reads the current value first. Set it with '" + faLabel2 + " as …', then compound-assign", stmt.line);
              faRowVal = compoundApply(stmt.op, faCont[stmt.target.name], faRowVal, stmt.line);
            }
            faCont[stmt.target.name] = faRowVal;
            return;
          }
          if (stmt.target.name === "len")
            throw CSError("'" + faLabel2 + " as …' sets a field — len is the length read, not a field, and it is read-only. Grow or shrink the list with app / prp / pop / pul instead", stmt.line);
          throw CSError("'" + faLabel2 + " as …' sets a field — '" + targetLabel(stmt.target.obj) + "' is a " + typeName(faCont) + ", not a class instance or a row. Field assignment needs an instance (obj.field as v) or a row (r.field as v)", stmt.line);
        }
        case "dynassign": {
          /* Dynamic field assignment (sys-migration v2 §5a.3):
             r[name] as val — set the field named by a string
             expression on a row, in place; the field is created
             if it does not exist and replaced if it does. Rows
             only, and the name must be a string: both failures
             are errors naming this CShort line. (The parser now
             produces idxassign for every index assignment,
             list and row alike; this case is kept only so an
             older AST shape still executes the same way.) */
          if (!Object.prototype.hasOwnProperty.call(env, stmt.name))
            throw CSError("Unknown name '" + stmt.name + "' — it is not a port, a local, or a step", stmt.line);
          var drow = env[stmt.name];
          if (isInstance(drow))
            throw CSError("'" + stmt.name + "[name] as …' sets a field on a row — '" + stmt.name + "' is a " + drow.__cls + " instance, not a row. Class fields are fixed by the cls file; set one with '" + stmt.name + ".field as …', copy with '" + stmt.name + " wth field as …', or build a row with new d … b", stmt.line);
          if (Array.isArray(drow))
            throw CSError("'" + stmt.name + "[name] as …' sets a field on a row — '" + stmt.name + "' is a list, so its index must be an int position: '" + stmt.name + "[i] as …' sets an element. Add an item with '" + stmt.name + " app …' / '" + stmt.name + " prp …'; to set fields by name, the target must be a row (new d … b)", stmt.line);
          if (!drow || typeof drow !== "object")
            throw CSError("'" + stmt.name + "[name] as …' sets a field on a row — '" + stmt.name + "' is a " + typeName(drow) + ", not a row. Build the row first, e.g. '" + stmt.name + " = new d b'", stmt.line);
          var dname = evalExpr(stmt.idx, env, ctx);
          if (typeof dname !== "string")
            throw CSError("The field name in '" + stmt.name + "[…] as …' must be a string — got " + display(dname) + " (a " + typeName(dname) + "). The name says which field to set: '" + stmt.name + "[\"cost\"] as …' or a string variable holding the name", stmt.line);
          drow[dname] = evalExpr(stmt.expr, env, ctx);
          return;
        }
        case "expr": ctx.lastValue = evalExpr(stmt.expr, env, ctx); return;
        case "ret": throw new RetSignal();
        case "thr": throw CSError(display(evalExpr(stmt.expr, env, ctx)), stmt.line);
        case "brk": throw new BrkSignal();
        case "ctn": throw new CtnSignal();
        case "if": {
          for (var i = 0; i < stmt.arms.length; i++) {
            if (truthy(evalExpr(stmt.arms[i].cond, env, ctx))) {
              execBlock(stmt.arms[i].block, env, childCtx(ctx));
              return;
            }
          }
          if (stmt.elseBlock) execBlock(stmt.elseBlock, env, childCtx(ctx));
          return;
        }
        case "feh": {
          if (ctx.entryKind === "pipp") {
            /* Decision 18a: a loop step that throws pauses like
               any step (the threshold keeps its own Stop /
               Continue); skipping it gives the named loop an
               empty turn record and continues. */
            var loopStepName = stmt.loopName || stmt.t;
            if (isPausableStep(ctx) && ctx.stepSkips && ctx.stepSkips[stepPauseKey(ctx, stmt, loopStepName)]) {
              if (stmt.loopName) env[stmt.loopName] = [];
              logStepSkip(ctx, stmt, loopStepName, "loop");
              return;
            }
            try { execPippLoop(stmt, env, ctx); }
            catch (e) { throw maybeStepPause(e, ctx, stmt, loopStepName, "loop"); }
            return;
          }
          var list = evalExpr(stmt.list, env, ctx);
          if (!Array.isArray(list)) throw CSError("feh loops over a list — got a " + typeName(list), stmt.line);
          var had = Object.prototype.hasOwnProperty.call(env, stmt.varName), old = env[stmt.varName];
          for (var k = 0; k < list.length; k++) {
            if ((k & 255) === 0) checkRunDeadline(ctx, stmt.line, ctx.entryId);
            env[stmt.varName] = list[k];
            try { execBlock(stmt.block, env, childCtx(ctx)); }
            catch (e) { if (e instanceof BrkSignal) break; if (e instanceof CtnSignal) continue; throw e; }
          }
          if (had) env[stmt.varName] = old; else delete env[stmt.varName];
          return;
        }
        case "for": {
          if (ctx.entryKind === "pipp") {
            /* Decision 18a: a loop step that throws pauses like
               any step (the threshold keeps its own Stop /
               Continue); skipping it gives the named loop an
               empty turn record and continues. */
            var loopStepName = stmt.loopName || stmt.t;
            if (isPausableStep(ctx) && ctx.stepSkips && ctx.stepSkips[stepPauseKey(ctx, stmt, loopStepName)]) {
              if (stmt.loopName) env[stmt.loopName] = [];
              logStepSkip(ctx, stmt, loopStepName, "loop");
              return;
            }
            try { execPippLoop(stmt, env, ctx); }
            catch (e) { throw maybeStepPause(e, ctx, stmt, loopStepName, "loop"); }
            return;
          }
          execStmt(stmt.init, env, ctx);
          var guard = 0;
          while (truthy(evalExpr(stmt.cond, env, ctx))) {
            if (++guard > (stmt.maxExpr ? Math.max(1, Math.floor(evalExpr(stmt.maxExpr, env, ctx)) || 200000) : 200000)) throw CSError("Loop ran " + guard.toLocaleString("en-US") + " times — stopped it at its limit", stmt.line);
            checkRunDeadline(ctx, stmt.line, ctx.entryId);
            try { execBlock(stmt.block, env, childCtx(ctx)); }
            catch (e) { if (e instanceof BrkSignal) break; if (e instanceof CtnSignal) { /* fall through to step */ } else throw e; }
            execStmt(stmt.step, env, ctx);
          }
          return;
        }
        case "whl": {
          if (ctx.entryKind === "pipp") {
            /* Decision 18a: a loop step that throws pauses like
               any step (the threshold keeps its own Stop /
               Continue); skipping it gives the named loop an
               empty turn record and continues. */
            var loopStepName = stmt.loopName || stmt.t;
            if (isPausableStep(ctx) && ctx.stepSkips && ctx.stepSkips[stepPauseKey(ctx, stmt, loopStepName)]) {
              if (stmt.loopName) env[stmt.loopName] = [];
              logStepSkip(ctx, stmt, loopStepName, "loop");
              return;
            }
            try { execPippLoop(stmt, env, ctx); }
            catch (e) { throw maybeStepPause(e, ctx, stmt, loopStepName, "loop"); }
            return;
          }
          var g2 = 0;
          while (truthy(evalExpr(stmt.cond, env, ctx))) {
            if (++g2 > (stmt.maxExpr ? Math.max(1, Math.floor(evalExpr(stmt.maxExpr, env, ctx)) || 200000) : 200000)) throw CSError("Loop ran " + g2.toLocaleString("en-US") + " times — stopped it at its limit", stmt.line);
            checkRunDeadline(ctx, stmt.line, ctx.entryId);
            try { execBlock(stmt.block, env, childCtx(ctx)); }
            catch (e) { if (e instanceof BrkSignal) break; if (e instanceof CtnSignal) continue; throw e; }
          }
          return;
        }
        case "try": {
          try { execBlock(stmt.block, env, childCtx(ctx)); }
          catch (e) {
            if (e instanceof RetSignal || e instanceof BrkSignal || e instanceof CtnSignal) throw e;
            if (stmt.catchBlock) {
              if (stmt.catchName) env[stmt.catchName] = e.message;
              execBlock(stmt.catchBlock, env, childCtx(ctx));
            } else throw e;
          } finally {
            if (stmt.finBlock) execBlock(stmt.finBlock, env, childCtx(ctx));
          }
          return;
        }
        case "swi": {
          var sv = evalExpr(stmt.expr, env, ctx), matched = false;
          for (var c = 0; c < stmt.cases.length; c++) {
            if (compare("eq", sv, evalExpr(stmt.cases[c].value, env, ctx), stmt.line)) {
              execBlock(stmt.cases[c].block, env, childCtx(ctx)); matched = true; break;
            }
          }
          if (!matched && stmt.defBlock) execBlock(stmt.defBlock, env, childCtx(ctx));
          return;
        }
      }
      throw CSError("Internal: unknown statement", stmt.line);
    }
    function childCtx(ctx) {
      var c = {};
      Object.keys(ctx).forEach(function (k) { c[k] = ctx[k]; });
      c.topLevel = false;
      return c;
    }
    function compoundApply(op, cur, v, line) {
      if (typeof cur === "string" || typeof v === "string") {
        if (op === "ad") return display(cur) + display(v);
        throw CSError("That compound assignment needs numbers", line);
      }
      if (typeof cur !== "number" || typeof v !== "number") throw CSError("Compound assignment needs numbers", line);
      switch (op) {
        case "ad": return cur + v;
        case "sb": return cur - v;
        case "mu": return cur * v;
        case "dv": if (v === 0) throw CSError("Division by zero", line); return cur / v;
        case "mod": return cur % v;
      }
      throw CSError("Internal: bad compound op", line);
    }

    /* ---------------- parm runner ---------------- */
    function runParmSource(src, overrides, registry) {
      var parm = parseFile(src);
      if (parm.kind !== "parm") throw CSError("That file is not a parm", 1);
      var values = {}, imports = {}, asks = {}, i;
      for (i = 0; i < parm.imports.length; i++) {
        var imp = parm.imports[i];
        var content = overrides.imports && overrides.imports[imp.name] !== undefined ? overrides.imports[imp.name]
          : (Object.prototype.hasOwnProperty.call(SAMPLE_FILES, imp.path) ? SAMPLE_FILES[imp.path] : undefined);
        if (content === undefined)
          throw CSError("Import \"" + imp.path + "\" isn't one of the built-in sample files — paste its contents into the import field to run this parm", imp.line);
        if (typeof byteLength === "function" && byteLength(content) > RUN_LIMITS.maxCsvBytes)
          throw CSError("Import \"" + imp.path + "\" is " + byteLength(content) + " bytes, over the " + RUN_LIMITS.maxCsvBytes + "-byte (5 MB) limit for one import -- split the file and run it in parts.", imp.line);
        imports[imp.name] = content;
      }
      var baseEnv = function () { var e = {}; Object.keys(values).forEach(function (k) { e[k] = values[k]; }); e.ask = asks; e.parm = values; e["in"] = imports; return e; };
      /* Decisions 14, 16, 19, 21: the caller supplies the prev.
         store (workbench manifest in the app), the workbench
         identity that keys instances, a Fresh run flag (empty
         snapshot for the first pipp run, history intact), and
         loop-threshold allowances granted by Continue. */
      var prevStore = overrides.prevStore || null;
      var ctx = { registry: registry, ask: asks, parm: values, imports: imports, depth: 0, currentNs: null, trace: [], topLevel: false, lastValue: undefined, runDeadline: Date.now() + RUN_LIMITS.maxRunMs, warnings: [],
                  workbenchId: overrides.workbenchId || "local", workbenchName: overrides.workbenchName || "Local workspace",
                  getPrev: overrides.getPrev || (prevStore ? prevStore.get : null),
                  putPrev: overrides.putPrev || (prevStore ? prevStore.put : null),
                  freshPrev: !!overrides.freshPrev, loopAllowance: overrides.loopAllowance || {},
                  askAnswers: overrides.askAnswers || {}, askLog: [], exceptionLog: [],
                  stepSkips: overrides.stepSkips || {},
                  instances: [], instancePath: [], pippInstanceKey: null, currentStepName: null };
      for (i = 0; i < parm.values.length; i++) {
        values[parm.values[i].name] = evalExpr(parm.values[i].expr, baseEnv(), ctx);
      }
      for (i = 0; i < parm.asks.length; i++) {
        var ak = parm.asks[i];
        var av = overrides.asks ? overrides.asks[ak.name] : undefined;
        if (av === undefined || av === null)
          throw CSError("This run needs a value for \"" + ak.prompt + "\" — human inputs are collected at the start, in the form", ak.line);
        if (ak.choices) av = coerceAskAnswer(av, "str", ak.choices, ak.line, ak.name);
        asks[ak.name] = av; values[ak.name] = av;
      }
      var results = [];
      for (i = 0; i < parm.runs.length; i++) {
        var runLine = parm.runs[i];
        var parts = flattenCallee(runLine.call.callee);
        var target = parts ? parts.join(".") : "call";
        /* Decision 9: a parm has no namespace of its own, so an
           unqualified run line resolves in the default namespace
           (resolveCallParts with no caller namespace). */
        if (parts) {
          var resRun = resolveCallParts(registry, parts, null);
          if (resRun.id) target = resRun.id;
        }
        var out;
        try { out = evalExpr(runLine.call, baseEnv(), ctx); }
        catch (e) { e.trace = ctx.trace; e.instances = ctx.instances; e.askLog = ctx.askLog; e.exceptionLog = ctx.exceptionLog; throw e; }
        ctx.freshPrev = false;
        var entry = registry[target];
        results.push({ target: target, outPorts: entry ? entry.outPorts : Object.keys(out).map(function (k) { return { name: k, type: "any" }; }), bundle: out });
      }
      return { results: results, trace: ctx.trace, savs: parm.savs, parmName: parm.name, warnings: ctx.warnings, instances: ctx.instances,
               askLog: ctx.askLog, exceptionLog: ctx.exceptionLog };
    }
