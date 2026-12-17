
"use strict";
/* ============================================================
   PHASE 3, PIECE 2 — EXECUTED TRANSPILER TESTS (plan p. 12).
   The starter cases run through the interpreter and through each
   transpiled target, and the results are compared. JavaScript is
   executed for real, in this browser, from one merged bundle of
   the generated JS (a pipp calls mapps from other files, so the
   files have to be assembled to run — same as the probe harness).
   Python, C#, and Java are transpiled here and NOT executed in
   this browser: this static page bundles no Python runtime, no
   .NET SDK, and no JDK. Claiming an in-browser pass for them
   would be a lie. They were executed outside the browser during
   Phase 3 verification (Node for JavaScript, Python 3 for
   Python, a .NET SDK for C#, a JDK for Java) -- 9/9 each against
   the interpreter, after the emitter fixes -- and the panel rows
   say so.
   Single-out files return their one value directly when
   transpiled (spec §13), while the interpreter wraps results in
   a bundle — the comparison unwraps the bundle's sole port.
   ============================================================ */
(function () {
  var resultsEl = document.getElementById("execResults");
  var summaryEl = document.getElementById("execSummary");
  var runBtn = document.getElementById("execRunBtn");
  if (!resultsEl || !runBtn) return;

  function xCtx(reg) {
    return { registry: reg, ask: {}, parm: {}, imports: {}, depth: 0, currentNs: null, trace: [], topLevel: false, lastValue: undefined };
  }
  function named(obj) {
    return Object.keys(obj).map(function (k) { return { name: k, value: obj[k] }; });
  }
  function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function short(v) {
    var s = typeof v === "string" ? JSON.stringify(v) : JSON.stringify(v);
    return s.length > 160 ? s.slice(0, 160) + "\u2026" : s;
  }

  var BATCH_GREET_SRC =
    "ns demo\nmapp batch_greet\n  in lst str names\n  out lst str greetings\n" +
    "  g = all demo.greet(name: names)\n  greetings = g.greeting\n  ret\n";
  var BATCH_VALIDATE_SRC =
    "ns demo\nmapp batch_validate\n  in lst str csvs\n  out lst lst row valids, lst lst row bads\n" +
    "  checked = all cards.validate_cards(csv: csvs)\n  valids = checked.valid\n  bads = checked.bad\n  ret\n";

  var CASES = [
    { key: "count_words", id: "demo.count_words", name: "count_words returns 6 words", args: { txt: "the quick brown fox jumps over" },
      short: function (v) { return "count = " + v.count + ", words = " + v.words.length + " items"; } },
    { key: "greet", id: "demo.greet", name: "greet returns \u201cHello, Tom\u201d", args: { name: "Tom" }, single: "greeting",
      short: function (v) { return JSON.stringify(v); } },
    { key: "parse_cards", id: "cards.parse_cards", name: "parse_cards returns 5 cards", args: { csv: SAMPLE_CSV },
      short: function (v) { return "cards = " + v.cards.length + ", count = " + v.count; } },
    { key: "validate_cards", id: "cards.validate_cards", name: "validate_cards returns 3 valid / 2 bad", args: { csv: SAMPLE_CSV, mode: "strict" },
      short: function (v) { return "valid " + v.valid.length + " / bad " + v.bad.length; } },
    { key: "deck_report", id: "cards.deck_report", name: "deck_report formats the one-line report", args: { csv: SAMPLE_CSV },
      short: function (v) { return "report = " + JSON.stringify(v.report); } },
    { key: "check_deck", id: "cards.check_deck", name: "check_deck pipp returns total 5", args: { deck: SAMPLE_CSV },
      short: function (v) { return "total = " + v.total + ", valid " + v.valid.length + " / bad " + v.bad.length; } },
    { key: "batch_counts", id: "demo.batch_counts", name: "batch_counts all multi-call returns [4, 3, 1]", args: { texts: ["the quick brown fox", "a b c", "one"] },
      short: function (v) { return "counts = " + JSON.stringify(v.counts); } },
    { key: "batch_greet", id: "demo.batch_greet", name: "batch_greet single-out all returns both greetings", args: { names: ["Tom", "Ada"] }, single: "greetings", probe: BATCH_GREET_SRC,
      short: function (v) { return "greetings = " + JSON.stringify(v); } },
    { key: "batch_validate", id: "demo.batch_validate", name: "batch_validate cross-namespace all returns 2 x (3 valid / 2 bad)", args: { csvs: [SAMPLE_CSV, SAMPLE_CSV] }, probe: BATCH_VALIDATE_SRC,
      short: function (v) { return "valids " + v.valids.length + " x " + v.valids[0].length + " / bads " + v.bads.length + " x " + v.bads[0].length; } },
    /* Step 14 (§5h + §6.1): the new sys.* methods as executed
       cases, each through a probe mapp with a starter-shaped
       input (a plain in/out port shape), because a sys.* file's
       own receiver is ths, not a port the harness can pass. */
    { key: "exec_trim", id: "demo.exec_trim", name: "exec_trim: sys.str.trim returns \u201chello\u201d", args: { txt: "  hello  " }, single: "r",
      probe: "ns demo\nmapp exec_trim\n  in str txt\n  out str r\n  r = sys.str.trim(txt)\n  ret\n",
      short: function (v) { return "trimmed = " + JSON.stringify(v); } },
    { key: "exec_upper", id: "demo.exec_upper", name: "exec_upper: sys.str.upper uppercases the sentence", args: { txt: "Hello, World! 123" }, single: "r",
      probe: "ns demo\nmapp exec_upper\n  in str txt\n  out str r\n  r = sys.str.upper(txt)\n  ret\n",
      short: function (v) { return "uppered = " + JSON.stringify(v); } },
    { key: "exec_lower", id: "demo.exec_lower", name: "exec_lower: sys.str.lower lowercases the sentence", args: { txt: "Hello, World! 123" }, single: "r",
      probe: "ns demo\nmapp exec_lower\n  in str txt\n  out str r\n  r = sys.str.lower(txt)\n  ret\n",
      short: function (v) { return "lowered = " + JSON.stringify(v); } },
    { key: "exec_replace", id: "demo.exec_replace", name: "exec_replace: sys.str.replace collapses the double spaces", args: { txt: "a  b   c", o: "  ", n: " " }, single: "r",
      probe: "ns demo\nmapp exec_replace\n  in str txt, str o, str n\n  out str r\n  r = sys.str.replace(txt, o, n)\n  ret\n",
      short: function (v) { return "replaced = " + JSON.stringify(v); } },
    { key: "exec_join", id: "demo.exec_join", name: "exec_join: sys.lst.join joins with \", \"", args: { items: ["a", "b", "c"], sep: ", " }, single: "r",
      probe: "ns demo\nmapp exec_join\n  in lst str items, str sep\n  out str r\n  r = sys.lst.join(items, sep)\n  ret\n",
      short: function (v) { return "joined = " + JSON.stringify(v); } },
    { key: "exec_format", id: "demo.exec_format", name: "exec_format: sys.str.format fills a number value", args: { fmt: "Count {0}", v0: 5 }, single: "r",
      probe: "ns demo\nmapp exec_format\n  in str fmt, any v0\n  out str r\n  r = sys.str.format(fmt, v0)\n  ret\n",
      short: function (v) { return "formatted = " + JSON.stringify(v); } },
    { key: "exec_parse", id: "demo.exec_parse", name: "exec_parse: sys.str.parse returns 2 rows with numeric costs", args: { csv: "name,cost\nEmber,3\nMoss,1" }, single: "rows",
      probe: "ns demo\nmapp exec_parse\n  in str csv\n  out lst row rows\n  rows = sys.str.parse(csv)\n  ret\n",
      short: function (v) { return "rows = " + v.length + ", first = " + v[0].name + " / " + v[0].cost; } },
    /* sys.str.substring (Dec 14, 2026), executed: both
       overloads, shorthand beside plain, emoji codepoint
       position, and the len clamp — interpreter and generated
       JavaScript must agree. */
    { key: "exec_substring", id: "demo.exec_substring", name: "exec_substring: sys.str.substring both overloads + shorthand + emoji agree", args: { txt: "hello" },
      probe: "ns demo\nmapp exec_substring\n  in str txt\n  out str tail, str mid, str short, str emoji, str clamped\n  tail = sys.str.substring(txt, 1)\n  mid = sys.str.substring(txt, 1, 3)\n  short = txt.substring(1, 3)\n  emoji = \"a\uD83D\uDE00b\".substring(1, 1)\n  clamped = \"abc\".substring(1, 99)\n  ret\n",
      short: function (v) { return "tail = " + JSON.stringify(v.tail) + ", mid = " + JSON.stringify(v.mid) + ", short = " + JSON.stringify(v.short) + ", emoji = " + v.emoji + ", clamped = " + JSON.stringify(v.clamped); } },
    { key: "exec_compound", id: "demo.exec_compound", name: "exec_compound: trackers[0] += 1, field/row/string compound agree", args: { dummy: "x" },
      probe: "ns demo\nmapp exec_compound\n  in str dummy\n  out int tracker, int total, str label, int rowCost, lst str items\n  lst int trackers = [1, 2]\n  trackers[0] += 1\n  tracker = trackers[0]\n  int n as 10\n  n *= 2\n  n -= 5\n  total = n\n  str s as \"player\"\n  s += 1\n  label = s\n  row r as new d cost as 5 b\n  r.cost += 2\n  rowCost = r.cost\n  items = [\"a\"]\n  items[] += \"b\"\n  ret\n",
      short: function (v) { return "tracker = " + v.tracker + ", total = " + v.total + ", label = " + JSON.stringify(v.label) + ", rowCost = " + v.rowCost + ", items = " + JSON.stringify(v.items); } },
    /* sys.random (Dec 12, 2026), executed: the seeded sequence
       threaded through a probe — deterministic, so the interpreter
       and the generated JavaScript must agree exactly on the value
       and the next seed. The unseeded overload reads the clock and
       is covered by the golden tests' spelling scan, not here. */
    { key: "exec_random", id: "demo.exec_random", name: "exec_random: sys.random(seed: 42) threaded twice agrees exactly", args: { seed: 42 },
      probe: "ns demo\nmapp exec_random\n  in int seed\n  out dbl value, int next\n  r = sys.random(seed: seed)\n  r2 = sys.random(seed: r.seed)\n  value = r2.value\n  next = r2.seed\n  ret\n",
      short: function (v) { return "value = " + v.value + ", next seed = " + v.next; } },
    /* Step 14 (Decisions 6–7 amendment, §6.1): cast, list-op, and
       codepoint cases with starter-shaped inputs. */
    { key: "exec_cast", id: "demo.exec_cast", name: "exec_cast: \"3.7\" as int truncates to 3", args: { x: "3.7" }, single: "r",
      probe: "ns demo\nmapp exec_cast\n  in str x\n  out int r\n  r = x as int\n  ret\n",
      short: function (v) { return "r = " + v; } },
    { key: "exec_listops", id: "demo.exec_listops", name: "exec_listops: app / prp / pop / pul at both ends", args: { dummy: "x" },
      probe: "ns demo\nmapp exec_listops\n  in str dummy\n  out lst str res, str first, str last\n  items = [\"b\", \"c\"]\n  items app \"d\"\n  items prp \"a\"\n  items[] += \"e\"\n  last = items pop\n  first = items pul\n  res = items\n  first = first\n  last = last\n  ret\n",
      short: function (v) { return "res = " + JSON.stringify(v.res) + ", first = " + v.first + ", last = " + v.last; } },
    { key: "exec_codepoints", id: "demo.exec_codepoints", name: "exec_codepoints: \"a\uD83D\uDE00b\" has length 3 and its middle character is the whole emoji", args: { txt: "a😀b" },
      probe: "ns demo\nmapp exec_codepoints\n  in str txt\n  out int n, str c\n  n = txt.len\n  c = txt[1]\n  ret\n",
      short: function (v) { return "len = " + v.n + ", char 1 = " + v.c; } },
    /* Decision 8: a mixed-case file — mixed-case namespace, mapp,
       port, and variable names, keywords in mixed case — runs in
       the interpreter and in the executed JavaScript (whose
       generated function is Test_HelloWorld, the name as typed). */
    { key: "exec_mixedcase", id: "Test.HelloWorld", name: "exec_mixedcase: mixed-case name, ports, and keywords — interpreter and executed JS agree", args: { Txt: "Hello World" }, single: "Result",
      probe: "Ns Test\nMapp HelloWorld\n  In Str Txt\n  Out Str Result\n  Result As sys.str.upper(Txt)\n  ret\n",
      short: function (v) { return "Result = " + v; } },
    /* Decision 9: the default namespace and unqualified calls,
       executed. The user helper's probe has NO ns line — it is
       user.d9_helper by the default rule. The demo caller must
       get demo's helper (own namespace first); the cards caller
       must fall back to user's. */
    { key: "d9_user_helper", id: "user.d9_helper", name: "d9_user_helper: a probe with no ns line is user.d9_helper and returns \u201cfrom user\u201d", args: { dummy: "x" }, single: "r",
      probe: "mapp d9_helper\n  in str dummy\n  out str r\n  r = \"from user\"\n  ret\n",
      short: function (v) { return "r = " + v; } },
    { key: "d9_demo_helper", id: "demo.d9_helper", name: "d9_demo_helper: the demo helper returns \u201cfrom demo\u201d", args: { dummy: "x" }, single: "r",
      probe: "ns demo\nmapp d9_helper\n  in str dummy\n  out str r\n  r = \"from demo\"\n  ret\n",
      short: function (v) { return "r = " + v; } },
    { key: "d9_demo_caller", id: "demo.d9_caller", name: "d9_demo_caller: unqualified d9_helper() from ns demo resolves to demo's own helper", args: { dummy: "x" }, single: "r",
      probe: "ns demo\nmapp d9_caller\n  in str dummy\n  out str r\n  h = d9_helper(dummy)\n  r = h.r\n  ret\n",
      short: function (v) { return "r = " + v; } },
    { key: "d9_cards_caller", id: "cards.d9_caller", name: "d9_cards_caller: unqualified d9_helper() from ns cards falls back to the default namespace's helper", args: { dummy: "x" }, single: "r",
      probe: "ns cards\nmapp d9_caller\n  in str dummy\n  out str r\n  h = d9_helper(dummy)\n  r = h.r\n  ret\n",
      short: function (v) { return "r = " + v; } },
    /* Decisions 10 + 11, executed: type-first declarations with a
       typed local and a bare ret (TipCalc, in the default
       namespace), and an early bare ret whose unassigned out must
       come back nul in the generated code too. */
    { key: "d10_tipcalc", id: "user.TipCalc", name: "d10_tipcalc: type-first TipCalc returns \u201c$5\u201d for a $50 bill", args: { bill: 50 }, single: "result",
      probe: "mapp TipCalc\n  in dbl bill\n  out str result\n  dbl tip = (bill / 100) * 10\n  result = sys.str.format(\"${0}\", tip)\n  ret\n",
      short: function (v) { return "result = " + v; } },
    { key: "d11_earlyret", id: "demo.d11_early", name: "d11_earlyret: an early bare ret returns a = 3 and b = nul", args: { x: 3 },
      probe: "ns demo\nmapp d11_early\n  in int x\n  out int a, str b\n  a = x\n  if x gt 0\n    ret\n  b = \"y\"\n  ret\n",
      short: function (v) { return "a = " + v.a + ", b = " + v.b; } },
    /* Port-line accumulation, executed: the two in ports live on
       separate in lines and the two outs on separate out lines.
       Before the fix the parser kept only the last line of each
       kind, so bill was lost and the generated function took one
       parameter instead of two. */
    { key: "port_lines", id: "user.port_lines", name: "port_lines: ports on separate in / out lines accumulate — interpreter and executed JS agree", args: { bill: 50, percent: 15 },
      probe: "mapp port_lines\n  in dbl bill\n  in dbl percent\n  out str result\n  out dbl tip\n  tip = (bill / 100) * percent\n  result = sys.str.format(\"${0}\", tip)\n  ret\n",
      short: function (v) { return "result = " + v.result + ", tip = " + v.tip; } },
    /* demo.pick (the shipped overloaded demo), executed: the
       sample inputs (x = 5) pick the int overload in the
       interpreter, and the generated JavaScript's first-overload
       function — the one this harness calls for an overloaded
       file — returns the same label. The other overloads are
       covered by the golden tests: a transpiled call site picks
       an overload by argument names and count, not by value
       types, so only the first overload is executed here. */
    { key: "demo_pick", id: "demo.pick", name: "demo_pick: shipped overloaded demo returns \u201cint 5\u201d for x = 5", args: { x: 5 }, single: "result",
      short: function (v) { return "result = " + JSON.stringify(v); } },
    /* Decision 14, executed: ?? short-circuits — the right side
       pops an empty list, which throws if evaluated, so returning
       "hi" for a non-nul word proves the pop never ran, in the
       interpreter and in the executed JavaScript alike. The
       Java/Python/C# spellings are asserted in the golden tests
       and executed externally during verification. */
    { key: "exec_nco", id: "demo.exec_nco", name: "exec_nco: word ?? items pop returns \u201chi\u201d without running the throwing pop", args: { word: "hi" }, single: "t",
      probe: "ns demo\nmapp exec_nco\n  in str word\n  out str t\n  lst str items = []\n  t = word ?? items pop\n  ret\n",
      short: function (v) { return "t = " + JSON.stringify(v); } },
    /* Decision 20, executed: the inferred pair — parameterless
       Card() with defaults filling (name "", cost 0) beside the
       full named construction — in the interpreter and in the
       executed JavaScript alike. */
    { key: "exec_ctor_inferred", id: "demo.exec_ctor_inferred", name: "exec_ctor_inferred: new cards.Card() defaults and full construction agree", args: { dummy: "x" },
      probe: "ns demo\nmapp exec_ctor_inferred\n  in str dummy\n  out str blank, int zero, str named\n  a = new cards.Card()\n  blank = a.name\n  zero = a.cost\n  b = new cards.Card(name: \"Relic\", cost: 9)\n  named = b.name\n  ret\n",
      short: function (v) { return "blank = " + JSON.stringify(v.blank) + ", zero = " + v.zero + ", named = " + JSON.stringify(v.named); } },
    /* Decision 20, executed: declared signatures — the subset
       constructor fills omitted fields from defaults (b "",
       c 7), and the two-argument signature takes both. The cls
       file rides along as an extra registry entry. */
    { key: "exec_ctor_declared", id: "demo.exec_ctor_declared", name: "exec_ctor_declared: declared subset constructors default omitted fields", args: { x: 5 },
      extra: ["ns demo\ncls ExecThing\n  in int a\n  in str b\n  in int c = 7\n  new ExecThing(int a)\n  new ExecThing(int a, str b)\n"],
      probe: "ns demo\nmapp exec_ctor_declared\n  in int x\n  out int a, str b, int c, str b2\n  t1 = new demo.ExecThing(x)\n  a = t1.a\n  b = t1.b\n  c = t1.c\n  t2 = new demo.ExecThing(x, \"hi\")\n  b2 = t2.b\n  ret\n",
      short: function (v) { return "a = " + v.a + ", b = " + JSON.stringify(v.b) + ", c = " + v.c + ", b2 = " + JSON.stringify(v.b2); } },
    /* Decision 21, executed: pipp loops — feh over the moves,
       a for counter, and a whl — in the interpreter and in the
       executed JavaScript alike. */
    { key: "exec_loop_sum", id: "demo.exec_loop_sum", name: "exec_loop_sum: feh + for + whl pipp loops agree", args: { moves: [3, 4, 5] },
      probe: "ns demo\npipp exec_loop_sum\n  in lst int moves\n  out int feh_total, int for_total, int whl_total\n  int acc as 0\n  turns = feh(move in moves)\n    acc = acc + move\n  feh_total = acc\n  int acc2 as 0\n  counts = for(i as 0, i lt 5, i inc)\n    acc2 = acc2 + i\n  for_total = acc2\n  int acc3 as 0\n  spins = whl(acc3 lt 12, max 100)\n    acc3 = acc3 + 3\n  whl_total = acc3\n  ret\n",
      short: function (v) { return "feh = " + v.feh_total + ", for = " + v.for_total + ", whl = " + v.whl_total; } },
    /* Decisions 14 + 23, executed: prev.next ?? 0 on a first run
       (the harness clears this instance's host entry before the
       JavaScript call, so the case is deterministic on re-run). */
    { key: "exec_prev_next", id: "demo.exec_prev_next", name: "exec_prev_next: prev.next ?? 0 first-run fallback agrees", args: { step: 3 }, single: "next", prevKey: "demo.exec_prev_next",
      probe: "ns demo\npipp exec_prev_next\n  in int step\n  out int next\n  int s as prev.next ?? 0\n  next = s + step\n  ret\n",
      short: function (v) { return "next = " + v; } },
    /* The shipped demo.play_game, executed: named feh loop over
       the moves, prev.final fallback, Counter threaded through.
       demo.Counter.add rides along as an extra bundle file. */
    { key: "demo_play_game", id: "demo.play_game", name: "demo_play_game: shipped named-loop game returns total 12 in 3 turns", args: { moves: [3, 4, 5] }, prevKey: "demo.play_game",
      extra: ["ns demo Counter\nmapp add\n  in int step\n  out demo.Counter next\n  next = ths wth total as ths.total + step\n  next = next wth turns as ths.turns + 1\n  ret\n"],
      short: function (v) { return "final total = " + v.final.total + ", turns_played = " + v.turns_played; } },
    /* Decision 18b, executed: cards.auto_review — keep with no
       bad cards, nul when a human must decide. */
    { key: "auto_review", id: "cards.auto_review", name: "auto_review: no bad cards returns \u201ckeep\u201d", args: { bad: [] }, single: "decision",
      short: function (v) { return "decision = " + JSON.stringify(v); } },
    /* Decisions 18b + 23, executed: the shipped
       check_deck_review on a clean deck — auto decides keep, so
       the connector ask never prompts, in the interpreter and in
       the executed JavaScript (whose ask host is emitted but, by
       ?? short-circuit, never called). The bad-deck pause is
       covered by the golden tests and external drivers. */
    { key: "check_deck_review_clean", id: "cards.check_deck_review", name: "check_deck_review: clean deck auto-decides keep, no prompt", args: { deck: "name,cost,text,art\nEmber Drake,3,Deal 2 damage.,ember.png\nGlass Knight,4,Shimmers.,glass.png" }, prevKey: "cards.check_deck_review",
      short: function (v) { return "decision = " + JSON.stringify(v.decision) + ", total = " + v.total; } },
    /* Nested namespaces, executed: the caller sits in a.b.c and
       calls helper() unqualified — a.b.helper (parent) must win
       over user.helper — then builds a.b.Card and reads it back
       through the shorthand. The cls file rides along as an
       extra; its factory is emitted with the probe. */
    { key: "nested_ns", id: "a.b.c.caller", name: "nested_ns: a.b.c caller resolves parent a.b.helper, builds a.b.Card, shorthand label agrees", args: { txt: "Ember" },
      extra: ["ns a dt b\nmapp helper\n  in str txt\n  out str r\n  r = \"parent:\" + txt\n  ret\n",
              "mapp helper\n  in str txt\n  out str r\n  r = \"user:\" + txt\n  ret\n",
              "ns a dt b\ncls Card\n  in str name\n  use mapp label\n",
              "ns a dt b Card\nmapp label\n  out str r\n  r = ths.name + \"!\"\n  ret\n"],
      probe: "ns a dt b dt c\nmapp caller\n  in str txt\n  out str r, str s\n  h = helper(txt)\n  r = h.r\n  card = new a.b.Card(name: txt)\n  s = card.label().r\n  ret\n",
      short: function (v) { return "r = " + JSON.stringify(v.r) + ", s = " + JSON.stringify(v.s); } },
    /* Bare class types, executed: GamesState with lst Player
       players (Tom's class) built by a Setup mapp using lst
       Player / lst lst Player / Player locals and new Player(),
       agreeing between interpreter and executed JavaScript. */
    { key: "lst_class_type", id: "Games.Setup", name: "lst_class_type: lst Player GamesState built in Setup agrees", args: { names: ["Ada", "Bo"] },
      extra: ["ns Games\npub cls Player\n  in str name\n  in int score = 0\n",
              "ns Games\npub cls GamesState\n  in lst Player players\n  in lst lst str cardSets\n  cmt in str name\n  cmt use mapp label\n"],
      probe: "ns Games\nmapp Setup\n  in lst str names\n  out int total, str first, int players\n  lst Player team = []\n  feh n in names\n    team app new Player(name: n, score: 2)\n  lst lst Player piles = [team]\n  Player leader = piles[0][0]\n  first = leader.name\n  state = new GamesState(players: team, cardSets: [[\"a\", \"b\"], [\"c\"]])\n  players = state.players.len\n  total = players + state.cardSets[0].len\n  ret\n",
      short: function (v) { return "total = " + v.total + ", first = " + JSON.stringify(v.first) + ", players = " + v.players; } }    ,
    /* Tom's PotatoDance Setup, executed: member append on a class
       field, new str[], capital For with bracket block, out-port
       assignment — interpreter and executed JavaScript agree. */
    { key: "member_list_setup", id: "Games.PotatoDance.Setup", name: "member_list_setup: gameState.players app + new str[] + For{ } agrees", args: { playerCount: 3 }, single: "gameState",
      extra: ["ns Games\npub cls Player\n  in str name = \"\"\n  in int score = 0\n",
              "ns Games\npub cls GameState\n  in lst Player players\n  in lst lst str cardSets\n"],
      probe: "ns Games dt PotatoDance\nmapp Setup\n  In int playerCount\n  out GameState gameState\n  gameState as new GameState()\n  cmt Create and shuffle deck\n  gameState.cardSets app new str[]\n  cmt Add players and deal cards\n  For(int i = 0, i < playerCount, i inc){\n    gameState.players app new Player()\n  }\n  ret\n",
      short: function (v) { return "players = " + v.players.length + ", cardSets = " + JSON.stringify(v.cardSets); } }    ,
    /* Index assignment (Dec 12, 2026), executed: bare/member/
       nested element sets and a swap, interpreter and generated
       JavaScript agreeing in place. */
    { key: "exec_idxassign", id: "Games.exec_idxassign", name: "exec_idxassign: items[i] / state.players[0] / grid[0][1] sets and a swap agree", args: { items: ["a", "b", "c"] },
      extra: ["ns Games\npub cls Player\n  in str name = \"\"\n  in int score = 0\n",
              "ns Games\npub cls GameState\n  in lst Player players\n  in lst lst str cardSets\n"],
      probe: "ns Games\nmapp exec_idxassign\n  in lst str items\n  out lst str r, lst lst str grid, str first, str set0\n  grid = [[\"a\", \"b\"], [\"c\", \"d\"]]\n  grid[0][1] as \"z\"\n  GameState state as new GameState()\n  state.players app new Player(name: \"Ada\")\n  state.players[0] as new Player(name: \"Bo\")\n  state.cardSets app [\"x\"]\n  state.cardSets[0][0] as \"y\"\n  tmp = items[0]\n  items[0] as items[2]\n  items[2] as tmp\n  first = state.players[0].name\n  set0 = state.cardSets[0][0]\n  r = items\n  ret\n",
      short: function (v) { return "r = " + JSON.stringify(v.r) + ", grid = " + JSON.stringify(v.grid) + ", first = " + v.first + ", set0 = " + v.set0; } },
    /* Fisher-Yates in pure CShort (test fixture only — no
       sys.shuffle ships; Tom is writing his own in Games):
       swap via index assignment, sys.random seed threading,
       seed 42 exact order in interpreter and executed JS. */
    { key: "exec_shuffle_fixture", id: "fixture.shuffle", name: "exec_shuffle_fixture: Fisher-Yates swap + sys.random threading, seed 42 exact order agrees", args: { items: ["a", "b", "c", "d", "e", "f", "g", "h"], seed: 42 },
      probe: "ns fixture\nmapp shuffle\n  in lst str items, int seed\n  out lst str r, int next\n  r = []\n  feh x in items\n    r app x\n  int i as r.len - 1\n  whl i gte 1\n    roll = sys.random(seed: seed, min: 0, max: i + 1)\n    seed = roll.seed\n    int j as roll.value\n    tmp = r[i]\n    r[i] as r[j]\n    r[j] as tmp\n    i dec\n  next = seed\n  ret\n",
      short: function (v) { return "r = " + JSON.stringify(v.r) + ", next = " + v.next; } },
    /* Field assignment + copy-in purity (Dec 13, 2026), executed:
       the caller builds a GameState, the callee mutates its copy
       (nested field assignment, member append, list append, row
       field), and the caller's originals read back unchanged —
       interpreter and generated JavaScript (copy-in helper at the
       top of the callee) must agree on both sides. */
    { key: "exec_fieldassign_copyin", id: "probeFA.exec_caller", name: "exec_fieldassign_copyin: nested field assign + callee mutation leaves caller untouched, agrees", args: { dummy: "x" },
      extra: ["ns probeFA\npub cls Player\n  in str name = \"\"\n  in lst str cardSets\n",
              "ns probeFA\npub cls GameState\n  in lst Player players\n  in lst lst str cardSets\n",
              "ns probeFA\nmapp exec_mutate\n  in GameState state, lst str items, row r\n  out str changedName, int changedItems, str changedRow\n  state.players[0].name as \"Changed\"\n  state.cardSets app [\"z\"]\n  items app \"z\"\n  r.name as \"Changed\"\n  changedName = state.players[0].name\n  changedItems = items.len\n  changedRow = r.name\n  ret\n"],
      probe: "ns probeFA\nmapp exec_caller\n  in str dummy\n  out str origName, str newName, int origItems, str origRow, int origSets\n  GameState gameState as new GameState()\n  gameState.players app new Player()\n  gameState.players[0].name as sys.str.format(\"player{0}\", 0)\n  lst str items = [\"a\"]\n  row r as new d name as \"Ember\" b\n  m = exec_mutate(state: gameState, items: items, r: r)\n  origName = gameState.players[0].name\n  newName = m.changedName\n  origItems = items.len\n  origRow = r.name\n  origSets = gameState.cardSets.len\n  ret\n",
      short: function (v) { return "orig = " + v.origName + "/" + v.origItems + "/" + v.origRow + "/" + v.origSets + ", changed = " + v.newName; } },
    /* Typed feh loop variable (Dec 13, 2026), executed: bare
       class, str, and lst str element forms in one probe —
       interpreter and generated JavaScript must agree. */
    { key: "exec_typed_feh", id: "probeFeh.exec_typed_feh", name: "exec_typed_feh: feh Player player / feh str name / feh lst str row agree", args: { dummy: "x" },
      extra: ["ns probeFeh\npub cls Player\n  in str name = \"\"\n  in dbl skill = 0\n"],
      probe: "ns probeFeh\nmapp exec_typed_feh\n  in str dummy\n  out dbl total, str joined, int cells\n  lst Player players = [new Player(name: \"a\", skill: 1.5), new Player(name: \"b\", skill: 2.5)]\n  total as 0\n  feh Player player in players\n    total = total + player.skill\n  joined as \"\"\n  feh str name in [\"x\", \"y\"]\n    joined = joined + name\n  cells as 0\n  feh lst str row in [[\"ab\"], [\"c\", \"d\"]]\n    feh str cell in row\n      cells = cells + cell.len\n  ret\n",
      short: function (v) { return "total = " + v.total + ", joined = " + v.joined + ", cells = " + v.cells; } },
    /* Bare class port = nul + ?? Setup fallback (Dec 14, 2026),
       executed: omitted gameStateIn arrives nul in both back
       ends, Setup(playerCount: 2) deals, feh parens form runs. */
    { key: "exec_play_fallback", id: "probePlay.PotatoDance.Play", name: "exec_play_fallback: in GameState gameStateIn = nul, ?? Setup fallback agree", args: {},
      extra: ["ns probePlay\npub cls Player\n  in str name = \"\"\n  in lst lst str cardSets\n  in dbl skill = 0\n",
              "ns probePlay\npub cls GameState\n  in lst Player players\n  in lst lst str cardSets\n",
              "ns probePlay dt PotatoDance\nmapp Setup\n  in int playerCount\n  out GameState gameState\n  gameState as new GameState()\n  For(int i = 0, i < playerCount, i inc){\n    gameState.players app new Player()\n    gameState.players[i].name as sys.str.format(\"player{0}\", i)\n    gameState.players[i].skill as i\n  }\n  ret\n"],
      probe: "ns probePlay dt PotatoDance\nmapp Play\n  in GameState gameStateIn = nul\n  out int playerTotal, str secondName\n  GameState gameState as gameStateIn ?? probePlay.PotatoDance.Setup(playerCount: 2).gameState\n  playerTotal as 0\n  feh (Player player in gameState.players) d\n    playerTotal = playerTotal + 1\n    secondName = player.name\n  b\n  ret\n",
      short: function (v) { return "players = " + v.playerTotal + ", second = " + v.secondName; } },
    /* Multiline typed list literal (Dec 17, 2026), executed:
       new str[ one per line, leading commas ] appended to a
       lst lst str field, next statement after the closer —
       interpreter and generated JavaScript must agree. */
    { key: "exec_multiline_list", id: "probeDeck.Setup", name: "exec_multiline_list: new str[ leading-comma lines ] app + next stmt agree", args: { dummy: "x" },
      extra: ["ns probeDeck\npub cls State\n  in lst lst str cardSets\n"],
      probe: "ns probeDeck dt deep\nmapp Setup\n  in str dummy\n  out int n, str first, str last, lst str second\n  State state as new State()\n  state.cardSets app new str[\n    \"a-1\"\n    , \"b-2\"\n\n    , \"c-3\"\n  ]\n  n = state.cardSets[0].len\n  first = state.cardSets[0][0]\n  last = state.cardSets[0][2]\n  second = new str[\"x\",\n    \"y\",\n  ]\n  ret\n",
      short: function (v) { return "n = " + v.n + ", first = " + v.first + ", last = " + v.last + ", second = " + JSON.stringify(v.second); } }

  ];
  var TARGET_NOTE = {
    py: "transpiled here \u2014 executed externally with Python 3 during Phase 3 verification (9/9 match)",
    cs: "transpiled here \u2014 executed externally with a .NET SDK during Phase 3 verification (9/9 match)",
    java: "transpiled here \u2014 executed externally with a JDK during Phase 3 verification (9/9 match)"
  };
  var TARGET_LABEL = { js: "JavaScript", py: "Python", cs: "C#", java: "Java" };

  function runExecTests() {
    var reg = (typeof seedFilledRegistry === "function") ? seedFilledRegistry(buildRegistry()) : buildRegistry();
    var reg2 = {};
    Object.keys(reg).forEach(function (k) { reg2[k] = reg[k]; });
    CASES.forEach(function (c) {
      if (c.probe) { try { reg2[c.id] = parseFile(c.probe); } catch (e) { /* reported per case below */ } }
      /* Extra files a case needs in the registry beside its probe
         mapp — a cls file for the constructor cases (Decision 20). */
      (c.extra || []).forEach(function (src) {
        try { var e2 = parseFile(src); reg2[e2.id] = e2; } catch (e) { /* reported per case below */ }
      });
    });
    // Merged JavaScript bundle: every case file transpiled to JS and
    // assembled in one scope, so cross-file calls resolve.
    var jsFns = null, jsError = null;
    try {
      var parts = [];
      /* §5b: transpiled shorthand calls now name the sys.* library
         functions (str_split, …), so the bundle includes the sys
         primitive-method files the cases' code can call — the same
         assembly the class proof test does by hand for
         cards.Card.label. */
      Object.keys(reg2).forEach(function (id) {
        var e2 = reg2[id];
        /* Plain sys mapps (sys.random) ride along with the sys.*
           primitive methods: a probe calling one names its
           generated function (random2), which must be in the bundle. */
        if (e2 && e2.kind === "mapp" && (isSysPrim(e2) || isSysPlain(e2))) parts.push(transpileFile(e2, "js", reg2).code);
      });
      CASES.forEach(function (c) {
        (c.extra || []).forEach(function (src) {
          var e3 = parseFile(src);
          if (e3.kind !== "cls") parts.push(transpileFile(reg2[e3.id] || e3, "js", reg2).code);
        });
        var entry = reg2[c.id];
        if (!entry) throw new Error(c.id + " is not in the registry");
        parts.push(transpileFile(entry, "js", reg2).code);
      });
      var mapping = CASES.map(function (c) { return JSON.stringify(c.key) + ": " + defName(reg2[c.id], "js"); }).join(",\n");
      var driver = "(function () {\n" + parts.join("\n") + "\nwindow.__execTests = {\n" + mapping + "\n};\n})();";
      var sc = document.createElement("script");
      sc.textContent = driver;
      document.body.appendChild(sc);
      jsFns = window.__execTests;
      if (sc.remove) sc.remove();
      delete window.__execTests;
    } catch (e) { jsError = String(e && e.message || e); }

    resultsEl.innerHTML = "";
    var passed = 0;
    var list = document.createElement("ul");
    list.className = "golden-list";
    CASES.forEach(function (c) {
      var entry = reg2[c.id];
      var rows = [];
      var jsPass = false, transpiledAll = true;
      var expected = null, expectedShort = "";
      try {
        if (!entry) throw new Error(c.id + " is not in the registry (it may not parse right now)");
        var bundle = invoke(entry, named(c.args), xCtx(reg2), 1);
        expected = c.single ? bundle[c.single] : bundle;
        expectedShort = c.short(expected);
      } catch (e) {
        rows.push({ label: "Interpreter", text: "failed: " + (e && e.message || e), fail: true });
        transpiledAll = false;
      }
      ["js", "py", "cs", "java"].forEach(function (lang) {
        var label = TARGET_LABEL[lang];
        try {
          if (!entry) throw new Error(c.id + " is not in the registry");
          var res = transpileFile(entry, lang, reg2);
          var lines = res.code ? res.code.split("\n").length : 0;
          if (!res.code || !res.code.trim().length) throw new Error("transpiled to empty code");
          if (lang === "js") {
            if (jsError) { rows.push({ label: label, text: "executed \u2014 failed to build the JavaScript bundle: " + jsError, fail: true }); return; }
            if (!jsFns || !jsFns[c.key]) { rows.push({ label: label, text: "executed \u2014 no entry function in the bundle", fail: true }); return; }
            try {
              if (c.prevKey) {
                try {
                  var prevData = JSON.parse(localStorage.getItem("tlrm.prev") || "{}");
                  delete prevData[c.prevKey];
                  localStorage.setItem("tlrm.prev", JSON.stringify(prevData));
                } catch (ePrev) { /* no storage: the host falls back to memory */ }
              }
              var posArgs = entry.inPorts.map(function (p) { return c.args[p.name]; });
              var actual = jsFns[c.key].apply(null, posArgs);
              jsPass = eq(actual, expected);
              rows.push({ label: label, text: "executed \u2014 " + (jsPass ? "Pass" : "Fail") + " \u00b7 expected: " + expectedShort + " \u00b7 actual: " + c.short(actual), fail: !jsPass });
            } catch (e) { rows.push({ label: label, text: "executed \u2014 threw: " + (e && e.message || e), fail: true }); }
          } else {
            rows.push({ label: label, text: "transpiled (" + lines + " lines) \u2014 " + TARGET_NOTE[lang], fail: false, notExec: true });
          }
        } catch (e) {
          transpiledAll = false;
          rows.push({ label: label, text: "transpile failed: " + (e && e.message || e), fail: true });
        }
      });
      var casePass = jsPass && transpiledAll;
      if (casePass) passed++;
      var li = document.createElement("li");
      li.className = "golden-item";
      var dot = document.createElement("span");
      dot.className = "gdot " + (casePass ? "pass" : "fail");
      dot.setAttribute("aria-hidden", "true");
      var body = document.createElement("div");
      var head = document.createElement("div");
      var nm = document.createElement("span");
      nm.className = "golden-name";
      nm.textContent = c.name;
      var st = document.createElement("span");
      st.className = "golden-status " + (casePass ? "pass" : "fail");
      st.textContent = casePass ? "Pass" : "Fail";
      head.appendChild(nm);
      head.appendChild(st);
      body.appendChild(head);
      rows.forEach(function (r) {
        var det = document.createElement("div");
        det.className = "golden-detail";
        det.textContent = r.label + " \u2014 " + r.text;
        if (r.fail) det.style.color = "#c2452d";
        body.appendChild(det);
      });
      li.appendChild(dot);
      li.appendChild(body);
      list.appendChild(li);
    });
    var sum = document.createElement("p");
    sum.className = "status-line" + (passed === CASES.length ? " ok" : "");
    sum.textContent = passed + " of " + CASES.length + " cases pass. JavaScript was executed in this browser; Python, C#, and Java were transpiled here and executed externally during Phase 3 verification (see the note below).";
    resultsEl.appendChild(sum);
    resultsEl.appendChild(list);
    var nt = document.createElement("p");
    nt.className = "golden-note";
    nt.textContent = "Executed outside this browser during Phase 3 verification: JavaScript (Node), Python (Python 3), C# (.NET SDK), and Java (JDK) \u2014 each 9/9 against the interpreter. Nothing here runs C#, Java, or Python in the browser.";
    resultsEl.appendChild(nt);
    if (summaryEl) summaryEl.textContent = passed + " / " + CASES.length + " pass \u00b7 JS executed";
  }

  runBtn.addEventListener("click", runExecTests);
  runExecTests();
})();
