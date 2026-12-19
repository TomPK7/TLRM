
    "use strict";
    /* ============================================================
       LAYER 3 — WORKBENCH APP
       Responsibility: the three-view interface (Workbench
       default, Artifacts, Library), the starter library and
       sample data, editor tabs, Run forms, the step trace, the
       artifact viewer, and manifest handling.
       Boundary: the live state is held in memory
       (sessionOverrides, benchArtifacts, runRecords) and mirrored
       to a local autosave working cache by the autosave section
       in the continuation script (Phase 1, piece 1) — the cache
       is Layer 1 only, never the sole copy. This
       layer assembles the registry and calls Layers 1-2; they
       never call back into the UI.
       ============================================================ */

    /* ---------------- sample data ---------------- */
    var SAMPLE_CSV = [
      "name,cost,text,art",
      "Ember Drake,3,Deal 2 damage when it enters play.,ember-drake.png",
      "Moss Sprite,1,,moss-sprite.png",
      "Broken Relic,-2,Ancient and cracked.,broken-relic.png",
      ",2,No name at all.,nameless.png",
      "Glass Knight,4,Shimmers in the light.,glass-knight.png"
    ].join("\n");

    var SAMPLE_FILES = { "cards.csv": SAMPLE_CSV };

    /* ---------------- starter library ----------------
       Sys migration v2, Step 10 (§5d): every starter call site is
       migrated to the plain form — sys.str.split / format / parse /
       trim / lower / replace called by their full dotted names, and
       list appends written with the desktop append syntax
       (items[] += x) — exactly as §5d's table specifies, one line
       per call site, results unchanged. The starters prove the
       plain form works; the shorthand (txt.split(" "), csv.parse,
       …) is proven separately by the §5b switch tests. (The host
       itself was removed afterwards, in §5e / Step 12 — no starter
       depends on it, which is what this migration made true.) */
    var LIBRARY = [
      { id: "demo.count_words", kind: "mapp", group: "Mapp files",
        desc: "The spec's first mapp: splits a text and counts its words.",
        source:
"ns demo\n" +
"mapp count_words\n" +
"  in str txt\n" +
"  out int count, lst str words\n" +
"  words = sys.str.split(txt, \" \")\n" +
"  count = words.len\n" +
"  ret\n" },
      { id: "demo.greet", kind: "mapp", group: "Mapp files",
        desc: "The Guide's greet example (string.format) written as a mapp.",
        source:
"ns demo\n" +
"mapp greet\n" +
"  in str name\n" +
"  out str greeting\n" +
"  greeting = sys.str.format(\"Hello, {0}\", name)\n" +
"  ret\n" },
      { id: "cards.parse_cards", kind: "mapp", group: "Mapp files",
        desc: "CSV text in, card rows out — step one of the card pipeline.",
        source:
"ns cards\n" +
"mapp parse_cards\n" +
"  in str csv\n" +
"  out lst row cards, int count\n" +
"  cards = sys.str.parse(csv)\n" +
"  count = cards.len\n" +
"  ret\n" },
      { id: "cards.validate_cards", kind: "mapp", group: "Mapp files",
        desc: "The card pipeline's checker: rows with a name and a cost of 0 or more are valid, the rest are bad.",
        source:
"ns cards\n" +
"mapp validate_cards\n" +
"  in str csv, str mode = \"strict\"\n" +
"  out lst row valid, lst row bad\n" +
"  rows = sys.str.parse(csv)\n" +
"  valid = []\n" +
"  bad = []\n" +
"  feh r in rows\n" +
"    if r.name and r.cost >= 0\n" +
"      valid[] += r\n" +
"    els\n" +
"      bad[] += r\n" +
"  ret\n" },
      { id: "cards.deck_report", kind: "mapp", group: "Mapp files",
        desc: "A mapp calling mapps: parses and validates, then formats a one-line report.",
        source:
"ns cards\n" +
"mapp deck_report\n" +
"  in str csv\n" +
"  out str report, lst row valid, lst row bad\n" +
"  parsed = cards.parse_cards(csv: csv)\n" +
"  checked = cards.validate_cards(csv: csv)\n" +
"  report = sys.str.format(\"Checked {0} cards: {1} valid, {2} need fixes\", parsed.count, checked.valid.len, checked.bad.len)\n" +
"  valid = checked.valid\n" +
"  bad = checked.bad\n" +
"  ret\n" },
      { id: "cards.check_deck", kind: "pipp", group: "Pipp files",
        desc: "Wiring only: parse the deck, validate it, read the outputs off the steps.",
        source:
"ns cards\n" +
"pipp check_deck\n" +
"  in str deck\n" +
"  out lst row valid, lst row bad, int total\n" +
"  parsed = cards.parse_cards(csv: deck)\n" +
"  checked = cards.validate_cards(csv: deck)\n" +
"  valid = checked.valid\n" +
"  bad = checked.bad\n" +
"  total = parsed.count\n" +
"  ret\n" },
      { id: "demo.batch_counts", kind: "pipp", group: "Pipp files",
        desc: "The all multi-call: count_words runs once per text, and each out port collects a list.",
        source:
"ns demo\n" +
"pipp batch_counts\n" +
"  in lst str texts\n" +
"  out lst int counts, lst lst str all_words\n" +
"  counted = all demo.count_words(txt: texts)\n" +
"  counts = counted.count\n" +
"  all_words = counted.words\n" +
"  ret\n" },
      { id: "text.clean_text", kind: "mapp", group: "Mapp files",
        desc: "Text cleanup: trims, lowercases, and collapses double spaces, then counts the words.",
        source:
"ns text\n" +
"mapp clean_text\n" +
"  in str txt\n" +
"  out str cleaned, int words\n" +
"  t = sys.str.trim(txt)\n" +
"  l = sys.str.lower(t)\n" +
"  cleaned = sys.str.replace(l, \"  \", \" \")\n" +
"  ws = sys.str.split(cleaned, \" \")\n" +
"  words = ws.len\n" +
"  ret\n" },
      { id: "sys.str.split", kind: "mapp", group: "Mapp files",
        desc: "The first sys framework method: split a string on a separator, written as a pure library mapp. txt.split(\" \") is the shorthand; sys.str.split(txt, \" \") is the plain form. An empty separator returns the whole string as one piece.",
        source:
"ns sys str\n" +
"mapp split\n" +
"  in str sep = \" \"\n" +
"  out lst str parts\n" +
"  parts = []\n" +
"  cur = \"\"\n" +
"  i = 0\n" +
"  tlen = ths.len\n" +
"  slen = sep.len\n" +
"  if slen eq 0\n" +
"    parts[] += ths\n" +
"    ret\n" +
"  whl i lt tlen\n" +
"    match = true\n" +
"    if i + slen gt tlen\n" +
"      match = false\n" +
"    els\n" +
"      j = 0\n" +
"      whl j lt slen\n" +
"        if ths[i + j] neq sep[j]\n" +
"          match = false\n" +
"        j = j + 1\n" +
"    if match\n" +
"      parts[] += cur\n" +
"      cur = \"\"\n" +
"      i = i + slen\n" +
"    els\n" +
"      cur = cur + ths[i]\n" +
"      i = i + 1\n" +
"  parts[] += cur\n" +
"  ret\n" },
      { id: "sys.str.trim", kind: "mapp", group: "Mapp files",
        desc: "Trim spaces, tabs, and line breaks off both ends of a string, written as a pure library mapp. txt.trim() is the shorthand; sys.str.trim(txt) is the plain form.",
        source:
"ns sys str\n" +
"mapp trim\n" +
"  out str trimmed\n" +
"  start = 0\n" +
"  end = ths.len\n" +
"  whl start lt end\n" +
"    c = ths[start]\n" +
"    if c neq \" \" and c neq \"\\t\" and c neq \"\\n\" and c neq \"\\r\"\n" +
"      brk\n" +
"    start = start + 1\n" +
"  whl end gt start\n" +
"    c = ths[end - 1]\n" +
"    if c neq \" \" and c neq \"\\t\" and c neq \"\\n\" and c neq \"\\r\"\n" +
"      brk\n" +
"    end = end - 1\n" +
"  trimmed = \"\"\n" +
"  i = start\n" +
"  whl i lt end\n" +
"    trimmed = trimmed + ths[i]\n" +
"    i = i + 1\n" +
"  ret\n" },
      { id: "sys.str.upper", kind: "mapp", group: "Mapp files",
        desc: "Uppercase a string, a–z only, written as a pure library mapp (an alphabet lookup, one character at a time). txt.upper() is the shorthand; sys.str.upper(txt) is the plain form.",
        source:
"ns sys str\n" +
"mapp upper\n" +
"  out str uppered\n" +
"  lo = \"abcdefghijklmnopqrstuvwxyz\"\n" +
"  hi = \"ABCDEFGHIJKLMNOPQRSTUVWXYZ\"\n" +
"  uppered = \"\"\n" +
"  i = 0\n" +
"  whl i lt ths.len\n" +
"    c = ths[i]\n" +
"    j = 0\n" +
"    found = false\n" +
"    whl j lt lo.len\n" +
"      if lo[j] eq c\n" +
"        uppered = uppered + hi[j]\n" +
"        found = true\n" +
"        j = lo.len\n" +
"      els\n" +
"        j = j + 1\n" +
"    if found eq false\n" +
"      uppered = uppered + c\n" +
"    i = i + 1\n" +
"  ret\n" },
      { id: "sys.str.lower", kind: "mapp", group: "Mapp files",
        desc: "Lowercase a string, A–Z only, written as a pure library mapp (an alphabet lookup, one character at a time). txt.lower() is the shorthand; sys.str.lower(txt) is the plain form.",
        source:
"ns sys str\n" +
"mapp lower\n" +
"  out str lowered\n" +
"  hi = \"ABCDEFGHIJKLMNOPQRSTUVWXYZ\"\n" +
"  lo = \"abcdefghijklmnopqrstuvwxyz\"\n" +
"  lowered = \"\"\n" +
"  i = 0\n" +
"  whl i lt ths.len\n" +
"    c = ths[i]\n" +
"    j = 0\n" +
"    found = false\n" +
"    whl j lt hi.len\n" +
"      if hi[j] eq c\n" +
"        lowered = lowered + lo[j]\n" +
"        found = true\n" +
"        j = hi.len\n" +
"      els\n" +
"        j = j + 1\n" +
"    if found eq false\n" +
"      lowered = lowered + c\n" +
"    i = i + 1\n" +
"  ret\n" },
      { id: "sys.str.contains", kind: "mapp", group: "Mapp files",
        desc: "True when the string holds x as a substring, written as a pure library mapp (the same scan as sys.str.split). txt.contains(x) is the shorthand; sys.str.contains(txt, x) is the plain form. An empty x is true.",
        source:
"ns sys str\n" +
"mapp contains\n" +
"  in str x\n" +
"  out bln has\n" +
"  has = false\n" +
"  if x.len eq 0\n" +
"    has = true\n" +
"    ret\n" +
"  i = 0\n" +
"  tlen = ths.len\n" +
"  xlen = x.len\n" +
"  whl i lt tlen\n" +
"    match = true\n" +
"    if i + xlen gt tlen\n" +
"      match = false\n" +
"    els\n" +
"      j = 0\n" +
"      whl j lt xlen\n" +
"        if ths[i + j] neq x[j]\n" +
"          match = false\n" +
"        j = j + 1\n" +
"    if match\n" +
"      has = true\n" +
"      i = tlen\n" +
"    els\n" +
"      i = i + 1\n" +
"  ret\n" },
      { id: "sys.lst.contains", kind: "mapp", group: "Mapp files",
        desc: "True when the list holds x as an item (strict equality), written as a pure library mapp. items.contains(x) is the shorthand; sys.lst.contains(items, x) is the plain form.",
        source:
"ns sys lst\n" +
"mapp contains\n" +
"  in any x\n" +
"  out bln has\n" +
"  has = false\n" +
"  i = 0\n" +
"  whl i lt ths.len\n" +
"    if ths[i] eq x\n" +
"      has = true\n" +
"      i = ths.len\n" +
"    els\n" +
"      i = i + 1\n" +
"  ret\n" },
      { id: "sys.str.replace", kind: "mapp", group: "Mapp files",
        desc: "Replace every occurrence of old with repl, written as a pure library mapp (the same scan as sys.str.split). txt.replace(old, repl) is the shorthand; sys.str.replace(txt, old, repl) is the plain form. An empty old leaves the string unchanged.",
        source:
"ns sys str\n" +
"mapp replace\n" +
"  in str old, str repl\n" +
"  out str replaced\n" +
"  replaced = \"\"\n" +
"  if old.len eq 0\n" +
"    replaced = ths\n" +
"    ret\n" +
"  i = 0\n" +
"  tlen = ths.len\n" +
"  olen = old.len\n" +
"  whl i lt tlen\n" +
"    match = true\n" +
"    if i + olen gt tlen\n" +
"      match = false\n" +
"    els\n" +
"      j = 0\n" +
"      whl j lt olen\n" +
"        if ths[i + j] neq old[j]\n" +
"          match = false\n" +
"        j = j + 1\n" +
"    if match\n" +
"      replaced = replaced + repl\n" +
"      i = i + olen\n" +
"    els\n" +
"      replaced = replaced + ths[i]\n" +
"      i = i + 1\n" +
"  ret\n" },
      { id: "sys.str.substring", kind: "mapp", group: "Mapp files",
        desc: "Take part of a string, written as a pure library mapp (an indexing loop, one character at a time). txt.substring(start) is the shorthand and txt.substring(start, len) takes len characters; sys.str.substring(txt, start) and sys.str.substring(txt, start, len) are the plain forms. Positions count characters (codepoints), so an emoji is one character and is never split. Bounds: start below 0 or past the end is an error naming the start and the length; start at the end gives \"\"; a negative len is an error; a len that runs past the end clamps to the end.",
        source:
"ns sys str\n" +
"mapp substring\n" +
"  in int start\n" +
"  out str result\n" +
"  cmt From start to the end. Positions count characters\n" +
"  cmt (codepoints): ths[i] is a whole character, so an\n" +
"  cmt emoji counts once and is never split. Bounds: a\n" +
"  cmt start below 0 or past the end is an error naming\n" +
"  cmt the start and the length; start at the end (start\n" +
"  cmt eq ths.len) gives the empty string.\n" +
"  if start lt 0 or start gt ths.len\n" +
"    thr sys.str.format(\"substring start {0} is out of range — this string has length {1}, so start runs 0 to {1}\", start, ths.len)\n" +
"  result = \"\"\n" +
"  i = start\n" +
"  whl i lt ths.len\n" +
"    result = result + ths[i]\n" +
"    i = i + 1\n" +
"  ret\n" +
"mapp substring\n" +
"  in int start, int len\n" +
"  out str result\n" +
"  cmt Len characters from start, counting codepoints as\n" +
"  cmt above. Bounds: start as above; a negative len is\n" +
"  cmt an error naming the len; a len that runs past the\n" +
"  cmt end clamps to the end instead of erroring.\n" +
"  if start lt 0 or start gt ths.len\n" +
"    thr sys.str.format(\"substring start {0} is out of range — this string has length {1}, so start runs 0 to {1}\", start, ths.len)\n" +
"  if len lt 0\n" +
"    thr sys.str.format(\"substring len {0} is out of range — len counts characters from start, so it cannot be negative (this string has length {1})\", len, ths.len)\n" +
"  end = start + len\n" +
"  if end gt ths.len\n" +
"    end = ths.len\n" +
"  result = \"\"\n" +
"  i = start\n" +
"  whl i lt end\n" +
"    result = result + ths[i]\n" +
"    i = i + 1\n" +
"  ret\n" },
      { id: "sys.lst.join", kind: "mapp", group: "Mapp files",
        desc: "Join a list of strings into one string, written as a pure library mapp. items.join(sep) is the shorthand; sys.lst.join(items, sep) is the plain form. The separator is optional and defaults to \", \".",
        source:
"ns sys lst\n" +
"mapp join\n" +
"  in str sep = \", \"\n" +
"  out str joined\n" +
"  joined = \"\"\n" +
"  i = 0\n" +
"  whl i lt ths.len\n" +
"    if i gt 0\n" +
"      joined = joined + sep\n" +
"    joined = joined + ths[i]\n" +
"    i = i + 1\n" +
"  ret\n" },
      { id: "sys.str.format", kind: "mapp", group: "Mapp files",
        desc: "Fill {0}, {1}, … placeholders with the values that follow, written as a pure library mapp (three overloads, 1/2/3 values). fmt.format(v…) is the shorthand; sys.str.format(fmt, v…) is the plain form. A missing value leaves its placeholder in place; extra values are ignored.",
        source:
"ns sys str\n" +
"mapp format\n" +
"  in any v0\n" +
"  out str formatted\n" +
"  formatted = \"\"\n" +
"  i = 0\n" +
"  whl i lt ths.len\n" +
"    c = ths[i]\n" +
"    if c eq \"{\" and i + 2 lt ths.len and ths[i + 1] eq \"0\" and ths[i + 2] eq \"}\"\n" +
"      formatted = formatted + v0\n" +
"      i = i + 3\n" +
"    els\n" +
"      formatted = formatted + c\n" +
"      i = i + 1\n" +
"  ret\n" +
"mapp format\n" +
"  in any v0, any v1\n" +
"  out str formatted\n" +
"  formatted = \"\"\n" +
"  i = 0\n" +
"  whl i lt ths.len\n" +
"    c = ths[i]\n" +
"    if c eq \"{\" and i + 2 lt ths.len and ths[i + 1] eq \"0\" and ths[i + 2] eq \"}\"\n" +
"      formatted = formatted + v0\n" +
"      i = i + 3\n" +
"    els\n" +
"      if c eq \"{\" and i + 2 lt ths.len and ths[i + 1] eq \"1\" and ths[i + 2] eq \"}\"\n" +
"        formatted = formatted + v1\n" +
"        i = i + 3\n" +
"      els\n" +
"        formatted = formatted + c\n" +
"        i = i + 1\n" +
"  ret\n" +
"mapp format\n" +
"  in any v0, any v1, any v2\n" +
"  out str formatted\n" +
"  formatted = \"\"\n" +
"  i = 0\n" +
"  whl i lt ths.len\n" +
"    c = ths[i]\n" +
"    if c eq \"{\" and i + 2 lt ths.len and ths[i + 1] eq \"0\" and ths[i + 2] eq \"}\"\n" +
"      formatted = formatted + v0\n" +
"      i = i + 3\n" +
"    els\n" +
"      if c eq \"{\" and i + 2 lt ths.len and ths[i + 1] eq \"1\" and ths[i + 2] eq \"}\"\n" +
"        formatted = formatted + v1\n" +
"        i = i + 3\n" +
"      els\n" +
"        if c eq \"{\" and i + 2 lt ths.len and ths[i + 1] eq \"2\" and ths[i + 2] eq \"}\"\n" +
"          formatted = formatted + v2\n" +
"          i = i + 3\n" +
"        els\n" +
"          formatted = formatted + c\n" +
"          i = i + 1\n" +
"  ret\n" },
      { id: "sys.str.parse", kind: "mapp", group: "Mapp files",
        desc: "Parse CSV text into a list of rows, written as a pure library mapp (a quoted-field scan, then one row per line, numeric fields read as numbers). csv.parse is the member read; sys.str.parse(csv) is the plain form. Quoted fields and \"\" escapes are handled; a blank line becomes a row with an empty first field (see the spec).",
        source:
"ns sys str\n" +
"mapp parse\n" +
"  out lst row rows\n" +
"  allRows = []\n" +
"  fields = []\n" +
"  field = \"\"\n" +
"  inQ = false\n" +
"  i = 0\n" +
"  whl i lt ths.len\n" +
"    c = ths[i]\n" +
"    if inQ\n" +
"      if c eq \"\\\"\"\n" +
"        if i + 1 lt ths.len and ths[i + 1] eq \"\\\"\"\n" +
"          field = field + \"\\\"\"\n" +
"          i = i + 1\n" +
"        els\n" +
"          inQ = false\n" +
"      els\n" +
"        field = field + c\n" +
"    els\n" +
"      if c eq \"\\\"\"\n" +
"        inQ = true\n" +
"      els\n" +
"        if c eq \",\"\n" +
"          fields[] += field\n" +
"          field = \"\"\n" +
"        els\n" +
"          if c eq \"\\n\"\n" +
"            fields[] += field\n" +
"            field = \"\"\n" +
"            allRows[] += fields\n" +
"            fields = []\n" +
"          els\n" +
"            if c neq \"\\r\"\n" +
"              field = field + c\n" +
"    i = i + 1\n" +
"  if field neq \"\" or fields.len gt 0\n" +
"    fields[] += field\n" +
"    allRows[] += fields\n" +
"  rows = []\n" +
"  if allRows.len eq 0\n" +
"    ret\n" +
"  names = allRows[0]\n" +
"  r = 1\n" +
"  whl r lt allRows.len\n" +
"    vals = allRows[r]\n" +
"    row = new d b\n" +
"    j = 0\n" +
"    whl j lt names.len and j lt vals.len\n" +
"      v = vals[j]\n" +
"      if v eq \"\"\n" +
"        row[names[j]] as \"\"\n" +
"      els\n" +
"        isNum = true\n" +
"        dots = 0\n" +
"        k = 0\n" +
"        whl k lt v.len\n" +
"          ch = v[k]\n" +
"          if ch eq \"-\"\n" +
"            if k neq 0\n" +
"              isNum = false\n" +
"          els\n" +
"            if ch eq \".\"\n" +
"              dots = dots + 1\n" +
"              if dots gt 1\n" +
"                isNum = false\n" +
"            els\n" +
"              if ch lt \"0\" or ch gt \"9\"\n" +
"                isNum = false\n" +
"          k = k + 1\n" +
"        if isNum\n" +
"          row[names[j]] as v as num\n" +
"        els\n" +
"          row[names[j]] as v\n" +
"      j = j + 1\n" +
"    rows[] += row\n" +
"    r = r + 1\n" +
"  ret\n" },
      { id: "sys.random", kind: "mapp", group: "Mapp files",
        desc: "A seeded random number, written as a pure library mapp (Park–Miller: state = state * 48271 mod 2147483647, advanced three steps per call so small seeds do not all roll the minimum first). sys.random(seed: 42) is deterministic — the same seed always gives the same value and next seed, in the interpreter and in every transpiled target; thread it with r = sys.random(seed: s), s = r.seed. sys.random(seed: s, min: 1, max: 7) gives an int in [min, max). sys.random() with no seed is the one impure boundary: the host supplies the current time in milliseconds as the initial seed (a surprise the first time), and from the returned seed onward everything is pure again. Sample: seed 42; clear the seed field to run unseeded, or fill min and max for the range overload.",
        source:
"ns sys\n" +
"mapp random\n" +
"  out dbl value, int seed\n" +
"  cmt No seed given: the host supplies the current time in\n" +
"  cmt milliseconds as the initial seed — the one impure\n" +
"  cmt boundary. The body below is the shape of the call;\n" +
"  cmt the interpreter and the transpilers replace the 0\n" +
"  cmt with the native current time. From the returned\n" +
"  cmt seed onward, threading is pure and deterministic.\n" +
"  r = sys.random(seed: 0)\n" +
"  value = r.value\n" +
"  seed = r.seed\n" +
"  ret\n" +
"mapp random\n" +
"  in int seed\n" +
"  out dbl value, int seed\n" +
"  cmt Park-Miller (48271 mod 2147483647), three advances\n" +
"  cmt per call. The state lives in a dbl: the product\n" +
"  cmt stays under 2^53, so it is exact in every target\n" +
"  cmt and the sequence matches everywhere. Any int seed\n" +
"  cmt is normalised into 1..2147483646 first, so zero\n" +
"  cmt and negative seeds are valid and never stuck.\n" +
"  dbl s = seed mod 2147483646\n" +
"  if s lte 0\n" +
"    s = s + 2147483646\n" +
"  s = (s * 48271) mod 2147483647\n" +
"  s = (s * 48271) mod 2147483647\n" +
"  s = (s * 48271) mod 2147483647\n" +
"  value = s / 2147483647\n" +
"  seed = s as int\n" +
"  ret\n" +
"mapp random\n" +
"  in int seed, int min, int max\n" +
"  out int value, int seed\n" +
"  cmt An int in [min, max): min plus the seeded value\n" +
"  cmt scaled by the span, truncated. A span of zero or\n" +
"  cmt less gives min; the seed still advances. The\n" +
"  cmt mod 1 drops the fraction before the cast, so the\n" +
"  cmt cast itself is exact and warns about nothing.\n" +
"  r = sys.random(seed: seed)\n" +
"  seed = r.seed\n" +
"  if max gt min\n" +
"    dbl scaled = r.value * (max - min)\n" +
"    int offset = (scaled - (scaled mod 1)) as int\n" +
"    value = min + offset\n" +
"  els\n" +
"    value = min\n" +
"  ret\n" },
      { id: "cards.Card", kind: "cls", group: "Class files",
        desc: "The first class: a declaration — fields name and cost, a computed get is_expensive, and one declared method, label, implemented by its own mapp file (cards.Card.label).",
        source:
"ns cards\n" +
"cls Card\n" +
"  in str name\n" +
"  in int cost = 0\n" +
"  use mapp label\n" +
"  get is_expensive\n" +
"    ret cost gte 100\n" },
      { id: "cards.Card.label", kind: "mapp", group: "Mapp files",
        desc: "The label method on cards.Card, in both overloads in this one file: label() is just the name; label(style) with style \"full\" adds the cost. Inside, ths is the Card it was called on.",
        source:
"ns cards Card\n" +
"mapp label\n" +
"  out str label\n" +
"  label = ths.name\n" +
"  ret\n" +
"mapp label\n" +
"  in str style\n" +
"  out str label\n" +
"  if style eq \"full\"\n" +
"    label = sys.str.format(\"{0} ({1})\", ths.name, ths.cost)\n" +
"    ret\n" +
"  label = ths.name\n" +
"  ret\n" },
      { id: "cards.names_only", kind: "mapp", group: "Mapp files",
        desc: "CSV reshaping: builds a cards.Card from each row and pulls its label() — the name — one per row. The proof that the Card class works end to end.",
        source:
"ns cards\n" +
"mapp names_only\n" +
"  in str csv\n" +
"  out lst str names, int count\n" +
"  rows = sys.str.parse(csv)\n" +
"  names = []\n" +
"  feh r in rows\n" +
"    c = new cards.Card(name: r.name, cost: r.cost)\n" +
"    lab = c.label()\n" +
"    names[] += lab.label\n" +
"  count = names.len\n" +
"  ret\n" },
      { id: "demo.celsius_to_fahrenheit", kind: "mapp", group: "Mapp files",
        desc: "A one-off conversion: Celsius in, Fahrenheit out.",
        source:
"ns demo\n" +
"mapp celsius_to_fahrenheit\n" +
"  in num celsius\n" +
"  out num fahrenheit\n" +
"  fahrenheit = celsius * 9 / 5 + 32\n" +
"  ret\n" },
      { id: "demo.pick", kind: "mapp", group: "Mapp files",
        desc: "An overloaded demo: four overloads in one file, and the values you pass pick which one runs. Each returns a short label saying which overload ran. Sample inputs — x = 5 gives “int 5”; x = 5.5 with unit = “kg” gives “num 5.5 kg”; x = “hello” gives “str hello”; label = “apples” with count = 3 gives “pair apples x3”. The Run card lists the four signatures at the top and highlights the one your filled values would run.",
        source:
"ns demo\n" +
"mapp pick\n" +
"  in int x\n" +
"  out str result\n" +
"  result = sys.str.format(\"int {0}\", x)\n" +
"  ret\n" +
"mapp pick\n" +
"  in num x, str unit\n" +
"  out str result\n" +
"  result = sys.str.format(\"num {0} {1}\", x, unit)\n" +
"  ret\n" +
"mapp pick\n" +
"  in str x\n" +
"  out str result\n" +
"  result = sys.str.format(\"str {0}\", x)\n" +
"  ret\n" +
"mapp pick\n" +
"  in str label, int count\n" +
"  out str result\n" +
"  result = sys.str.format(\"pair {0} x{1}\", label, count)\n" +
"  ret\n" },
      { id: "cards.deck_names", kind: "pipp", group: "Pipp files",
        desc: "Wiring only: list the deck's names, then format a one-line report from the count.",
        source:
"ns cards\n" +
"pipp deck_names\n" +
"  in str csv\n" +
"  out lst str names, str report\n" +
"  listed = cards.names_only(csv: csv)\n" +
"  report = sys.str.format(\"Deck has {0} cards\", listed.count)\n" +
"  names = listed.names\n" +
"  ret\n" },
      { id: "demo.Counter", kind: "cls", group: "Class files",
        desc: "State as a value: a running total and turn count. demo.play threads it through prev.; demo.play_game loops it.",
        source:
"ns demo\n" +
"cls Counter\n" +
"  in int total = 0\n" +
"  in int turns = 0\n" +
"  use mapp add\n" +
"  get is_done\n" +
"    ret total gte 10\n" },
      { id: "demo.Counter.add", kind: "mapp", group: "Mapp files",
        desc: "Advance a Counter by one step — a new Counter out, the old one untouched (wth).",
        source:
"ns demo Counter\n" +
"mapp add\n" +
"  in int step\n" +
"  out demo.Counter next\n" +
"  next = ths wth total as ths.total + step\n" +
"  next = next wth turns as ths.turns + 1\n" +
"  ret\n" },
      { id: "demo.play", kind: "pipp", group: "Pipp files",
        desc: "One turn per Run: prev.next is last run's Counter (nul first run, so ?? starts a new one). Run again to advance; Fresh run starts over.",
        source:
"ns demo\n" +
"pipp play\n" +
"  in int step\n" +
"  out demo.Counter next\n" +
"  demo.Counter s as prev.next ?? new demo.Counter()\n" +
"  advanced = s.add(step: step)\n" +
"  next = advanced.next\n" +
"  ret\n" },
      { id: "demo.play_game", kind: "pipp", group: "Pipp files",
        desc: "A named loop over the moves: turns = feh(…) records every turn; prev.final carries the Counter between runs. Fresh run starts over.",
        source:
"ns demo\n" +
"pipp play_game\n" +
"  in lst int moves\n" +
"  out demo.Counter final, int turns_played\n" +
"  demo.Counter s as prev.final ?? new demo.Counter()\n" +
"  turns = feh(move in moves)\n" +
"    s = s.add(step: move).next\n" +
"  final = s\n" +
"  turns_played = turns.len\n" +
"  ret\n" },
      { id: "cards.auto_review", kind: "mapp", group: "Mapp files",
        desc: "The automatic half of the deck review: returns \"keep\" when there are no bad cards, and nul when a human must decide — so cards.check_deck_review only asks when it has to (decision = auto.decision ?? ask.review).",
        source:
"ns cards\n" +
"mapp auto_review\n" +
"  in lst row bad\n" +
"  out str decision\n" +
"  if bad.len eq 0\n" +
"    decision = \"keep\"\n" +
"  els\n" +
"    decision = nul\n" +
"  ret\n" },
      { id: "cards.check_deck_review", kind: "pipp", group: "Pipp files",
        desc: "The ask connector at work: parse and validate, let cards.auto_review decide when it can, and pause for a human choice (keep / fix / stop) only when there are bad cards. bad_before is last run's bad list (prev.checked.bad). Sample deck has bad cards, so it pauses; a clean deck runs unattended.",
        source:
"ns cards\n" +
"pipp check_deck_review\n" +
"  in str deck\n" +
"  out lst row valid, lst row bad, int total, str decision\n" +
"  parsed = cards.parse_cards(csv: deck)\n" +
"  checked = cards.validate_cards(csv: deck)\n" +
"  valid = checked.valid\n" +
"  bad = checked.bad\n" +
"  total = parsed.count\n" +
"  bad_before = prev.checked.bad ?? []\n" +
"  auto = cards.auto_review(bad: bad)\n" +
"  decision = auto.decision ?? ask.review\n" +
"    choice keep \"Keep valid only\"\n" +
"    choice fix \"Fix bad cards first, then rerun\"\n" +
"    choice stop \"Stop here\"\n" +
"  ret\n" },
      { id: "deck_check", kind: "parm", group: "Parm files",
        desc: "A saved run: imports cards.csv, pins the mode, and runs validate_cards by name.",
        source:
"parm deck_check\n" +
"  imp cards_csv = \"cards.csv\"\n" +
"  mode = \"strict\"\n" +
"  run cards.validate_cards(csv: in.cards_csv, mode: mode)\n" }
    ];

    var SAMPLE_INPUTS = {
      "demo.count_words": { txt: "the quick brown fox jumps over" },
      "demo.greet": { name: "Tom" },
      "cards.parse_cards": { csv: SAMPLE_CSV },
      "cards.validate_cards": { csv: SAMPLE_CSV, mode: "strict" },
      "cards.deck_report": { csv: SAMPLE_CSV },
      "cards.check_deck": { deck: SAMPLE_CSV },
      "demo.batch_counts": { texts: "the quick brown fox\na b c\none" },
      "text.clean_text": { txt: "  The  QUICK Brown  Fox  " },
      "sys.str.split": { ths: "the quick brown fox jumps over", sep: " " },
      "sys.str.trim": { ths: "  hello  " },
      "sys.str.upper": { ths: "hello" },
      "sys.str.lower": { ths: "HELLO" },
      "sys.str.contains": { ths: "the quick brown fox", x: "quick" },
      "sys.lst.contains": { ths: ["a", "b", "c"], x: "b" },
      "sys.str.replace": { ths: "a  b", old: "  ", repl: " " },
      "sys.str.substring": { ths: "the quick brown fox", start: 4, len: 5 },
      "sys.lst.join": { ths: ["a", "b", "c"], sep: ", " },
      "sys.str.format": { ths: "Hello, {0}", v0: "Tom" },
      "sys.str.parse": { ths: "name,cost\nEmber,3" },
      "sys.random": { seed: 42 },
      "cards.names_only": { csv: SAMPLE_CSV },
      "cards.Card.label": { ths: { name: "Glass Knight", cost: 150 } },
      "demo.celsius_to_fahrenheit": { celsius: 100 },
      "demo.pick": { x: 5 },
      "cards.deck_names": { csv: SAMPLE_CSV },
      "demo.Counter.add": { ths: { total: 4, turns: 2 }, step: 3 },
      "demo.play": { step: 3 },
      "demo.play_game": { moves: "3\n4\n5" },
      "cards.auto_review": { bad: "" },
      "cards.check_deck_review": { deck: SAMPLE_CSV }
    };

    /* ---------------- UI ---------------- */
    var $ = function (id) { return document.getElementById(id); };
    var editorEl = $("editor"), libraryEl = $("library"), formEl = $("inputForm"),
        parmBox = $("parmBox"), outEl = $("runOutput");
    var currentId = null, currentFile = null, sessionOverrides = {};
    /* Run now: the next buildForm() uses the sample inputs instead of
       values carried over from the previously open file's form. */
    var runNowSample = false;
    var viewingTranspiled = false;

    function buildRegistry() {
      var reg = {};
      LIBRARY.forEach(function (e) {
        if (e.kind === "parm") return;
        try { var f = parseFile(sessionOverrides[e.id] || e.source); reg[f.id] = f; } catch (err) { /* status shown in library */ }
      });
      if (currentFile && currentFile.kind !== "parm") reg[currentFile.id] = currentFile;
      return reg;
    }
    function entryStatus(e) {
      try { parseFile(sessionOverrides[e.id] || e.source); return null; }
      catch (err) { return err; }
    }

    /* Former built-in methods (sys-migration v2 §5e, Step 12):
       there are no built-in methods any more — the host dispatch
       is deleted from both back ends, and every former built-in
       lives in the Library as a sys.* mapp (or is syntax: .len,
       append). The dependency checkers (depStatus here,
       committedStatus later in the page) no longer skip a two-part
       call whose method name is in this set: they report it as a
       warning naming the replacement (formerHostUseText, with the
       interpreter — one wording for checker, run, and transpile),
       so the Library status shows the warning instead of "parses
       cleanly, dependencies OK". A library entry with the exact
       id still wins (demo.split(...) is a library call, not a
       shorthand), and the tail of a sys.* plain-form call
       (sys.str.split(...) itself) is a library call, not a
       warning. A file whose only entries are warnings still
       runs — the warning is guidance toward the plain form, and
       the shorthand itself resolves through the §5b switch; what
       no longer runs is a call with no library entry at all
       (len(), add, string.format), which errors naming the same
       replacement when it is run or transpiled. */
    var FORMER_HOST_METHODS = { split: true, parse: true, len: true, trim: true,
      upper: true, lower: true, contains: true, replace: true,
      format: true, join: true, add: true };

    /* Class-aware dependency issues (cls, Step 1 of the sys
       migration): a cls file's use mapp lines must resolve to
       method mapp files in the library, and a new ns.Class(...)
       must name a class that is in the library. A receiver call
       like card.label() is class shorthand when some class in the
       library declares that method name — the interpreter checks
       the receiver's own class, and its declaration, when it runs. */
    /* Nested-aware dependency scanning (Dec 12, 2026): a dotted
       call chain may be any depth — a.b.foo(...), a.b.Card.label
       (...), alpha a dt b dt foo q ... p — and resolves by the
       one rule (resolveCallParts: full name as written, then
       relative to the caller's namespace chain, then user).
       Strings and comments are blanked first so a call-shaped
       string is not a dependency. Shared by depStatus (live
       drafts) and committedStatus (saved content) so both
       checkers agree. */
    function blankStringsAndComments(src) {
      return String(src).replace(/"(?:\\.|[^"\\])*"|\bqu\b[\s\S]*?\bqu\b|#[^\n]*/gi, function (m) {
        return m.replace(/[^\n]/g, " ");
      });
    }
    function scanDottedCalls(src) {
      var clean = blankStringsAndComments(src), out = [], seen = {};
      var re = /\b([A-Za-z][A-Za-z0-9_]*(?:\s*(?:\.|\bdt\b)\s*[A-Za-z][A-Za-z0-9_]*)+)\s*(?:\(|\bq\b)/gi, m;
      while ((m = re.exec(clean))) {
        var parts = m[1].split(/\s*(?:\.|\bdt\b)\s*/i).filter(Boolean);
        if (parts.length < 2) continue;
        var first = parts[0].toLowerCase();
        if (first === "ask" || first === "parm" || first === "in" || first === "prev") continue;
        if (/\bnew\s+$/i.test(clean.slice(0, m.index))) continue; /* constructor — scanNewClassIds */
        var id = parts.join(".");
        if (seen[id]) continue;
        seen[id] = true;
        out.push({ parts: parts, id: id, index: m.index });
      }
      return out;
    }
    function scanNewClassIds(src) {
      var clean = blankStringsAndComments(src), out = [], seen = {};
      var re = /\bnew\s+([A-Za-z][A-Za-z0-9_]*(?:\s*(?:\.|\bdt\b)\s*[A-Za-z][A-Za-z0-9_]*)+)/gi, m;
      while ((m = re.exec(clean))) {
        var id = m[1].split(/\s*(?:\.|\bdt\b)\s*/i).filter(Boolean).join(".");
        if (!seen[id]) { seen[id] = true; out.push(id); }
      }
      return out;
    }
    function depRegistry(useSession) {
      var reg = {};
      LIBRARY.forEach(function (x) {
        if (x.kind === "parm") return;
        try { var f = parseFile((useSession && sessionOverrides[x.id]) || x.source); reg[f.id] = f; } catch (err) { /* parse status reported separately */ }
      });
      return reg;
    }
    function dependencyIssues(e, src, useSession) {
      var missing = [];
      var srcOf = function (x) { return (useSession && sessionOverrides[x.id]) || x.source; };
      var parseBad = function (x) { try { parseFile(srcOf(x)); return false; } catch (err) { return true; } };
      if (e.kind === "cls") {
        try {
          parseFile(src).methods.forEach(function (mm) {
            var mid = e.id + "." + mm;
            var dep = LIBRARY.filter(function (x) { return x.id === mid; })[0];
            if (!dep) missing.push(mid + " (declared by 'use mapp " + mm + "' in " + e.id + ", but not in the library)");
            else if (parseBad(dep)) missing.push(mid + " (doesn't parse)");
          });
        } catch (err) { /* the parse error itself is the status */ }
        return missing;
      }
      scanNewClassIds(src).forEach(function (cid) {
        if (!LIBRARY.some(function (x) { return x.id === cid; })) missing.push(cid + " (class not in the library)");
      });
      var declared = {};
      LIBRARY.forEach(function (x) {
        try {
          var f = parseFile(srcOf(x));
          if (x.kind === "cls") f.methods.forEach(function (mm) { declared[mm] = true; });
          if (x.kind === "mapp" && f.className) declared[f.name] = true;
        } catch (err) { /* reported on the file itself */ }
      });
      var reg = depRegistry(useSession);
      var ownNs = null;
      try { var pf = parseFile(src); ownNs = pf.kind === "parm" ? null : pf.ns; } catch (err2) { /* parse status already shown */ }
      scanDottedCalls(src).forEach(function (call) {
        var resolved = resolveCallParts(reg, call.parts, ownNs);
        if (resolved.entry) {
          if (resolved.id === e.id) return;
          var dep = LIBRARY.filter(function (x) { return x.id === resolved.id; })[0];
          if (dep && parseBad(dep)) missing.push(resolved.id + " (doesn't parse)");
          return;
        }
        var last = call.parts[call.parts.length - 1];
        if (call.parts.length === 2 && FORMER_HOST_METHODS[last.toLowerCase()]) {
          missing.push("Warning: " + formerHostUseText(call.parts[0], last.toLowerCase()));
          return;
        }
        if (call.parts.length === 2 && declared[last]) return; /* class shorthand — checked against the receiver's class when it runs */
        if (call.id !== e.id) missing.push(call.id + " (not in the library)");
      });
      bareCallIssues(src, ownNs, reg).forEach(function (iss) { if (missing.indexOf(iss) < 0) missing.push(iss); });
      return missing;
    }
    function classDepIssues(e, src) {
      /* Kept name for the class/constructor half; dependencyIssues
         is the full shared checker now. */
      if (e.kind === "cls") return dependencyIssues(e, src, true);
      return scanNewClassIds(src).filter(function (cid) {
        return !LIBRARY.some(function (x) { return x.id === cid; });
      }).map(function (cid) { return cid + " (class not in the library)"; });
    }

    /* Decision 9 + nested namespaces: unqualified (bare-name)
       calls in a source, checked with the one resolution rule
       (own namespace, then parents up the chain, then user
       last). A bare call is a word directly followed by "(" and
       not preceded by "." — dotted calls are the other checker's
       job, member calls are not calls to a file, and syntax
       words can never be a file's name. Returns issue strings in
       the same shape as the dotted checker: an ambiguous call
       names its candidates, a call that only exists elsewhere
       names the full name to write, and a call that exists
       nowhere is reported missing. */
    function bareCallIssues(src, ownNs, regIn) {
      var issues = [], seenBare = {};
      var bareNames = [];
      var clean = blankStringsAndComments(src);
      var reB = /\b([A-Za-z][A-Za-z0-9_]*)\s*(?:\(|\bq\b)/g, mb;
      while ((mb = reB.exec(clean))) {
        var nm = mb[1];
        if (clean[mb.index - 1] === ".") continue; /* member / dotted tail */
        if (/\bdt\s+$/i.test(clean.slice(0, mb.index))) continue; /* alpha dotted tail */
        if (/\bnew\s+$/i.test(clean.slice(0, mb.index))) continue; /* constructor */
        if (CS_SYNTAX_WORDS[nm.toLowerCase()]) continue; /* a syntax word (any case) is never a file name */
        if (seenBare[nm]) continue;
        seenBare[nm] = true;
        bareNames.push(nm);
      }
      if (!bareNames.length) return issues;
      var reg = regIn || depRegistry(true);
      bareNames.forEach(function (nm2) {
        var res = resolveUnqualified(reg, nm2, ownNs || null);
        if (res.id) {
          var depE = LIBRARY.filter(function (x) { return x.id === res.id; })[0];
          if (depE && entryStatus(depE)) issues.push(res.id + " (doesn't parse)");
          return;
        }
        if (res.candidates.length) issues.push(unqualifiedProblemText(nm2, ownNs || null, res.candidates));
        else issues.push(nm2 + " (not in the library)");
      });
      return issues;
    }

    function depStatus(e) {
      /* Which library files does this source call, and are any missing/broken? */
      return dependencyIssues(e, sessionOverrides[e.id] || e.source, true);
    }

    /* Which Library subtab is in front: "mapp" | "cls" | "pipp" | "parm" |
       "workspaces" | "sync" (labelled I/O) | "trash". The subtab state and its renderer live in the
       Library refinement script near the end of the page; this
       default applies until that script runs. */
    var librarySubtab = "mapp";
    var LIB_SUBTAB_LABELS = { mapp: "micro apps (mapps)", pipp: "pipelines (pipps)", parm: "parameter sets (parms)", cls: "classes (cls)" };


    /* New parm for a mapp/pipp (Tom, Dec 16, 2026): expanded
       library card button creates a parm prefilled to run that
       file — sample inputs where shipped, defaults omitted,
       type placeholders otherwise — opens it in the editor. */
    function parmLiteralForValue(v, type) {
      if (v === undefined || v === null) return null;
      if (typeof v === "string") return csString(v);
      if (typeof v === "number") return String(v);
      if (typeof v === "boolean") return v ? "tru" : "fal";
      if (Array.isArray(v)) return "[" + v.map(function (x) { return parmLiteralForValue(x, null) || '""'; }).join(", ") + "]";
      if (typeof v === "object") {
        var reg = buildRegistry();
        var cls = (typeof classDefForType === "function") ? classDefForType(type, reg) : null;
        if (cls) {
          var parts = [];
          Object.keys(v).forEach(function (k) { var lit = parmLiteralForValue(v[k], null); if (lit !== null) parts.push(k + ": " + lit); });
          return "new " + cls.id + "(" + parts.join(", ") + ")";
        }
        return null;
      }
      return null;
    }
    function parmPlaceholderForType(type) {
      if (!type) return '""';
      if (type.indexOf("lst") === 0) return "[]";
      if (type === "int" || type === "num" || type === "dbl" || type === "lng" || type === "flt") return "0";
      if (type === "bln") return "fal";
      if (type === "row") return "new d b";
      if (type === "str" || type === "any") return '""';
      var reg = buildRegistry();
      var cls = (typeof classDefForType === "function") ? classDefForType(type, reg) : null;
      if (cls) return "new " + cls.id + "()";
      return '""';
    }
    function uniqueParmId(base) {
      var clean = String(base || "run").replace(/[^A-Za-z0-9_]/g, "_");
      if (!/^[A-Za-z]/.test(clean)) clean = "run_" + clean;
      var candidate = clean + "_parm", n = 2;
      function taken(id) {
        return LIBRARY.some(function (x) { return x.id === id; }) ||
          (typeof LIBRARY_TRASH !== "undefined" && LIBRARY_TRASH.some(function (x) { return x.id === id; }));
      }
      while (taken(candidate)) { candidate = clean + "_parm" + n; n++; }
      return candidate;
    }
    function createParmForEntry(e) {
      try {
        if (typeof libraryStorePaused !== "undefined" && libraryStorePaused)
          throw new Error("Library saving is paused because the saved library could not be read, so new files cannot be saved yet.");
        var parsed = parseFile(sessionOverrides[e.id] || e.source);
        var sample = (typeof SAMPLE_INPUTS !== "undefined" && SAMPLE_INPUTS[e.id]) || {};
        var parmId = uniqueParmId(parsed.name);
        var lines = ["parm " + parmId, "  cmt Runs " + e.id + " — edit the values, then Run."];
        var argParts = [];
        if (parsed.className && parsed.clsId) {
          var thsLit = parmLiteralForValue(sample.ths, parsed.clsId);
          if (thsLit === null) thsLit = parmPlaceholderForType(parsed.clsId);
          lines.push("  ths = " + thsLit);
          argParts.push("ths");
        } else if (typeof primReceiverOf === "function") {
          var prim = null;
          try { prim = primReceiverOf(parsed, buildRegistry()); } catch (primErr) { prim = null; }
          if (prim) {
            var primLit = parmLiteralForValue(sample.ths, prim);
            lines.push("  ths = " + (primLit === null ? parmPlaceholderForType(prim) : primLit));
            argParts.push("ths");
          }
        }
        (parsed.inPorts || []).forEach(function (port) {
          var lit = parmLiteralForValue(sample[port.name], port.type);
          if (lit === null && (port.def || port.opt)) return;
          if (lit === null) lit = parmPlaceholderForType(port.type);
          lines.push("  " + port.name + " = " + lit);
          argParts.push(port.name + ": " + port.name);
        });
        lines.push("  run " + e.id + "(" + argParts.join(", ") + ")");
        var source = lines.join("\n") + "\n";
        LIBRARY.push({ id: parmId, kind: "parm", group: "Mine", desc: "Runs " + e.id + ".", source: source, originalSource: source, version: 1, lastModified: new Date().toISOString(), status: null });
        if (typeof commitLibraryChange === "function") commitLibraryChange();
        if (typeof setLibrarySubtab === "function") setLibrarySubtab("parm");
        else if (typeof librarySubtab !== "undefined") librarySubtab = "parm";
        openEntry(parmId, "edit");
        return parmId;
      } catch (err) {
        if (typeof setLibraryNotice === "function")
          setLibraryNotice("Could not create a parm for " + e.id + ": " + (err && err.message ? err.message : String(err)));
        return null;
      }
    }

    function renderLibrary() {
      libraryEl.innerHTML = "";
      var q = ($("libSearch") ? $("libSearch").value : "").trim().toLowerCase();
      var sub = (librarySubtab === "pipp" || librarySubtab === "parm" || librarySubtab === "cls") ? librarySubtab : "mapp";
      var shown = LIBRARY.filter(function (e) {
        if (e.kind !== sub) return false;
        return !q || e.id.toLowerCase().indexOf(q) >= 0 || (e.desc || "").toLowerCase().indexOf(q) >= 0 || e.kind.indexOf(q) >= 0;
      });
      if (typeof renderLibrarySubtabs === "function") renderLibrarySubtabs();
      if (!shown.length) {
        var none = document.createElement("p");
        none.className = "empty-note";
        none.textContent = q
          ? "No " + LIB_SUBTAB_LABELS[sub] + " match that search."
          : "No " + LIB_SUBTAB_LABELS[sub] + " in the library yet — use + New to create one.";
        libraryEl.appendChild(none);
        return;
      }
      var groups = {};
      shown.forEach(function (e) { (groups[e.group] = groups[e.group] || []).push(e); });
      /* The user's own files ("Mine") list first, above the shipped
         library groups; the items in each group are unchanged, only
         the group order differs. */
      var groupNames = Object.keys(groups);
      if (groupNames.indexOf("Mine") >= 0) {
        groupNames.splice(groupNames.indexOf("Mine"), 1);
        groupNames.unshift("Mine");
      }
      groupNames.forEach(function (g) {
        var h = document.createElement("div");
        h.className = "lib-group"; h.textContent = g;
        libraryEl.appendChild(h);
        groups[g].forEach(function (e) {
          var err = entryStatus(e);
          var missing = err ? [] : depStatus(e);
          var wrap = document.createElement("div");
          wrap.className = "lib-item lib-collapsed" + (e.id === currentId ? " active" : "");
          /* UI streamline (Dec 2026): one line by default — the name
             row is a button that expands the card; only Open shows
             while collapsed. The rest lives in .lib-details. */
          var nm = document.createElement("button");
          nm.type = "button"; nm.className = "nm lib-head";
          nm.setAttribute("aria-expanded", "false");
          var chev = document.createElement("span");
          chev.className = "lib-chev"; chev.setAttribute("aria-hidden", "true");
          chev.textContent = "▸";
          nm.appendChild(chev);
          var dot = document.createElement("span");
          dot.className = "dot " + (err ? "bad" : missing.length ? "dep" : "ok");
          dot.setAttribute("aria-hidden", "true");
          dot.title = err ? ("Parse error: " + err.message)
            : missing.length ? ("Dependencies missing or broken: " + missing.join(", "))
            : "Parses cleanly, dependencies present";
          var chip = document.createElement("span"); chip.className = "chip " + e.kind; chip.textContent = e.kind;
          var nameSpan = document.createElement("span");
          /* Every namespace displays the same (Tom, Dec 14 2026):
             short name in the name, namespace — single, nested,
             or default user — on a badge beside it. Full name in
             tooltip, aria-label, and search. Parms have no
             namespace. Unparsed files keep the full id. */
          var parsedDisp = null;
          try { parsedDisp = parseFile(sessionOverrides[e.id] || e.source); } catch (dispErr) { /* status shown on the card */ }
          var disp9 = (typeof displayNameFor === "function") ? displayNameFor(e.id, parsedDisp) : { full: e.id, short: e.id, ns: null, isDefault: false };
          var hasNsDisp = !!(parsedDisp && disp9.ns && e.kind !== "parm");
          nameSpan.textContent = hasNsDisp ? disp9.short : e.id;
          if (hasNsDisp) nameSpan.title = "Full name: " + disp9.full + " — namespace " + disp9.ns + (disp9.isDefault ? " (default)" : "") + ". The full name is what is stored and searched.";
          nm.setAttribute("aria-label", e.id + " (" + e.kind + ")");
          nm.appendChild(dot); nm.appendChild(nameSpan);
          if (hasNsDisp) {
            var nsBadge = document.createElement("span");
            nsBadge.className = "chip ns-user";
            nsBadge.textContent = disp9.ns;
            nsBadge.title = "Namespace: " + disp9.ns + (disp9.isDefault ? " (default namespace)" : disp9.ns.indexOf(".") >= 0 ? " (nested namespace)" : "") + " — full name " + disp9.full;
            nm.appendChild(nsBadge);
          }
          nm.appendChild(chip);
          if (e.kind === "cls" && !err) {
            /* Decision 5: the Classes subtab shows the class's
               access modifier as a badge (default pub). */
            var clsAcc2 = "pub";
            try { clsAcc2 = parseFile(sessionOverrides[e.id] || e.source).access || "pub"; } catch (accErr) { /* parse status already shown */ }
            var accChip = document.createElement("span");
            accChip.className = "chip access-" + clsAcc2;
            accChip.textContent = clsAcc2;
            accChip.title = clsAcc2 === "pub"
              ? "Access: pub — open. Any mapp whose file states this class can be called on it, with no use mapp line needed."
              : "Access: " + clsAcc2 + " — closed. A method can be called on this class only when the class file declares it with use mapp (both spellings, interpreter and transpiler).";
            nm.appendChild(accChip);
          }
          var headRow = document.createElement("div"); headRow.className = "lib-head-row";
          var openWrap = document.createElement("span"); openWrap.className = "lib-actions lib-actions-open";
          var details = document.createElement("div"); details.className = "lib-details"; details.hidden = true;
          nm.addEventListener("click", function () {
            var willOpen = details.hidden;
            details.hidden = !willOpen;
            nm.setAttribute("aria-expanded", willOpen ? "true" : "false");
            chev.textContent = willOpen ? "▾" : "▸";
            wrap.classList.toggle("lib-collapsed", !willOpen);
            wrap.classList.toggle("lib-expanded", willOpen);
          });
          var ds = document.createElement("span"); ds.className = "ds";
          ds.textContent = e.desc;
          var meta = document.createElement("div"); meta.className = "lib-meta";
          var ver = (typeof e.version === "number" && e.version >= 1) ? e.version : 1;
          var mod = (typeof fmtLibraryDateTime === "function" && e.lastModified) ? fmtLibraryDateTime(e.lastModified) : (e.lastModified || "");
          meta.textContent = "v" + ver + (mod ? " · Modified " + mod : "");
          var statusEl = document.createElement("div");
          statusEl.className = "status-text " + (err ? "bad" : missing.length ? "dep" : "ok");
          statusEl.textContent = err ? ("Status: parse error — " + err.message)
            : missing.length ? ("Status: dependencies missing or broken — " + missing.join(", "))
            : "Status: parses cleanly, dependencies OK";
          var actions = document.createElement("span"); actions.className = "lib-actions";
          var openBtn = document.createElement("button");
          openBtn.type = "button"; openBtn.className = "btn small"; openBtn.textContent = "Open";
          openBtn.addEventListener("click", function () { openEntry(e.id, "edit"); });
          openWrap.appendChild(openBtn);
          if (e.kind !== "cls") {
            var runNowBtn = document.createElement("button");
            runNowBtn.type = "button"; runNowBtn.className = "btn small"; runNowBtn.textContent = "Run now";
            runNowBtn.title = "Open " + e.id + " in the Workbench and run it with the sample inputs";
            runNowBtn.addEventListener("click", function () { runNow(e.id); });
            actions.appendChild(runNowBtn);
          }
          if (typeof openShareForFile === "function") {
            var shareBtn = document.createElement("button");
            shareBtn.type = "button"; shareBtn.className = "btn small"; shareBtn.textContent = "Share";
            shareBtn.title = "Share " + e.id + " privately — opens the Private sharing card with this file selected";
            shareBtn.addEventListener("click", function () { openShareForFile(e.id); });
            actions.appendChild(shareBtn);
          }
          if (typeof openRenameForm === "function") {
            var renameBtn = document.createElement("button");
            renameBtn.type = "button"; renameBtn.className = "btn small"; renameBtn.textContent = "Rename";
            renameBtn.addEventListener("click", function () { openRenameForm(e.id); });
            actions.appendChild(renameBtn);
          }
          if (typeof deleteLibraryItem === "function") {
            var delBtn = document.createElement("button");
            delBtn.type = "button"; delBtn.className = "btn small"; delBtn.textContent = "Delete";
            delBtn.title = "Move " + e.id + " to the Library Trash (restorable for 30 days)";
            delBtn.addEventListener("click", function () { deleteLibraryItem(e.id); });
            actions.appendChild(delBtn);
          }
          if (e.kind !== "parm" && e.kind !== "cls") {
            var addBtn = document.createElement("button");
            addBtn.type = "button"; addBtn.className = "btn small"; addBtn.textContent = "Insert";
            addBtn.title = "Insert a named-form call to " + e.id + " at the cursor in the editor";
            addBtn.addEventListener("click", function () { addToBench(e.id); });
            actions.appendChild(addBtn);
            var newParmBtn = document.createElement("button");
            newParmBtn.type = "button"; newParmBtn.className = "btn small"; newParmBtn.textContent = "New parm";
            newParmBtn.title = "Create a parm file prefilled to run " + e.id + ", and open it";
            newParmBtn.addEventListener("click", function () { createParmForEntry(e); });
            actions.appendChild(newParmBtn);
          }
          headRow.appendChild(nm); headRow.appendChild(openWrap);
          details.appendChild(ds); details.appendChild(meta); details.appendChild(statusEl); details.appendChild(actions);
          wrap.appendChild(headRow); wrap.appendChild(details);
          libraryEl.appendChild(wrap);
        });
      });
    }

    var openTabs = [];
    /* Per-example "run it now" (Phase 3, piece 4): open the file in
       the Workbench — its run form is pre-filled with the sample
       inputs — and run it at once. */
    /* Scroll targets for Library "Open" / "Run now" (scroll-target
       fix): the Workbench used to keep whatever scroll position the
       Library had, so both buttons landed below the editor. The
       target panel is expanded first (if collapsed), then scrolled
       so its top sits just below the sticky view-nav — never below
       the panel, and never hidden under the nav. Internal
       openEntry() callers (tab clicks, restore, init) pass no
       target and scroll nothing. */
    function scrollToWorkbenchSection(bodyId) {
      var body = document.getElementById(bodyId);
      if (!body) return;
      var toggle = document.querySelector('.section-toggle[aria-controls="' + bodyId + '"]');
      if (body.hidden) {
        body.hidden = false;
        if (toggle) { toggle.setAttribute("aria-expanded", "true"); toggle.textContent = "Hide"; }
      }
      var target = (body.closest && body.closest("section.card")) || body;
      function doScroll() {
        var y = target.getBoundingClientRect().top + window.scrollY - 72;
        window.scrollTo({ top: y > 0 ? y : 0, behavior: "auto" });
      }
      if (window.requestAnimationFrame) requestAnimationFrame(function () { requestAnimationFrame(doScroll); });
      else doScroll();
    }

    function runNow(id) {
      runNowSample = true;
      openEntry(id, "run");
      var rb = $("runBtn");
      if (rb) rb.click();
      scrollToWorkbenchSection("wbBodyRun");
    }

    function openEntry(id, scrollTarget) {
      var entry0 = LIBRARY.filter(function (x) { return x.id === id; })[0];
      if (!entry0) {
        /* Never fail silently (Dec 13, 2026): a tab/library id with
           no library entry (stale autosave, renamed file) used to
           throw on e.source inside the click handler, leaving Run
           and Close looking dead with no message. Say so under the
           editor and keep the current file open. */
        if (typeof renderEditorError === "function")
          renderEditorError(CSError("Could not open " + id + " — it is not in the library (it may have been renamed or deleted). The current file stays open; pick the file from the Library instead.", null, { stage: "ui" }), null);
        return;
      }
      currentId = id;
      if (typeof switchView === "function") switchView("workbench");
      viewingTranspiled = false;
      editorEl.readOnly = false;
      if (openTabs.indexOf(id) < 0) openTabs.push(id);
      var e = LIBRARY.filter(function (x) { return x.id === id; })[0];
      editorEl.value = sessionOverrides[id] || e.source;
      onEditorChange(true);
      renderLibrary();
      if (typeof renderTabs === "function") renderTabs();
      if (scrollTarget === "run") scrollToWorkbenchSection("wbBodyRun");
      else if (scrollTarget === "edit") scrollToWorkbenchSection("wbBodyEdit");
    }

    var lastEditorError = null;
    function renderEditorError(err, src) {
      var el = $("editorError");
      if (!el) return;
      el.innerHTML = "";
      if (err) el.appendChild(buildErrorBox(err, src));
    }
    function onEditorChange(fromOpen) {
      if (viewingTranspiled) return;
      var src = editorEl.value;
      if (currentId) {
        var orig = LIBRARY.filter(function (x) { return x.id === currentId; })[0];
        if (orig && src !== orig.source) sessionOverrides[currentId] = src;
        else if (orig) delete sessionOverrides[currentId];
      }
      try {
        currentFile = parseFile(src);
        /* Decision 9: the header shows the short name for a
           default-namespace file (full name in the tooltip), and
           the foot says plainly when the file has no ns line and
           is therefore in the default 'user' namespace. */
        var dispF = (typeof displayNameFor === "function" && currentFile.kind !== "parm") ? displayNameFor(currentFile.id, currentFile) : null;
        var fnEl = $("fileName");
        fnEl.textContent = currentFile.kind === "parm" ? currentFile.name : (dispF ? dispF.short : currentFile.id);
        fnEl.title = currentFile.kind === "parm" ? "" : ("Full name: " + currentFile.id + (currentFile.nsImplicit ? " — no ns line, so this file is in the default '" + DEFAULT_NS + "' namespace" : ""));
        fnEl.setAttribute("aria-label", currentFile.kind === "parm" ? currentFile.name : currentFile.id);
        var fnNs = $("fileNs");
        if (fnNs) {
          var showFnNs = !!(dispF && dispF.ns && currentFile.kind !== "parm");
          fnNs.hidden = !showFnNs;
          fnNs.textContent = showFnNs ? dispF.ns : "";
          fnNs.title = showFnNs ? ("Namespace: " + dispF.ns + " — full name " + currentFile.id) : "";
        }
        var chip = $("fileKind");
        chip.textContent = currentFile.kind;
        chip.className = "chip " + currentFile.kind;
        var footBase = currentFile.kind === "parm"
          ? "A parm: imports, pinned values, ask prompts, and the run line. Inputs are collected at run start."
          : currentFile.kind === "cls"
          ? "A class file: declaration only — fields as in lines, methods as use mapp lines, computed fields as get + ret. Not run itself; mapps construct it with new and call its methods."
          : (currentFile.kind === "pipp" ? "A pipp: wiring only — named steps calling mapps and pipps." : currentFile.className
            ? "A method mapp: the ns line names its class, so ths is the instance. Call it as card." + currentFile.name + "(...) or " + currentFile.id + "(card, ...)."
            : "A mapp: ports in the header, CShort statements in the body.");
        $("editorFoot").textContent = footBase + (currentFile.nsImplicit
          ? " No ns line — this file is in the '" + DEFAULT_NS + "' (default) namespace; its full name is " + currentFile.id + ". Changing the name or adding an ns line renames it to match."
          : (dispF && dispF.isDefault ? " This file is in the '" + DEFAULT_NS + "' (default) namespace; its full name is " + currentFile.id + "."
            : (currentFile.ns && currentFile.ns.indexOf(".") >= 0 ? " Nested namespace " + currentFile.ns + "; its full name is " + currentFile.id + "." : "")));
        var rtEl = $("runTargetName");
        rtEl.textContent = currentFile.kind === "parm" ? currentFile.name : (dispF && dispF.ns ? dispF.short + " · " + dispF.ns : currentFile.id);
        rtEl.title = currentFile.kind === "parm" ? "" : ("Full name: " + currentFile.id);
        rtEl.setAttribute("aria-label", currentFile.kind === "parm" ? currentFile.name : currentFile.id);
        lastEditorError = null;
        renderEditorError(null, null);
      } catch (err) {
        currentFile = null;
        $("fileName").textContent = currentId || "untitled";
        if ($("fileNs")) $("fileNs").hidden = true;
        $("editorFoot").textContent = "";
        $("runTargetName").textContent = "";
        /* Tom, Dec 12 2026: the parse/check error for the open
           file belongs under the editor, live as he types — not
           only on the Library card. Same box as the Run card
           (stage, file · line, tap to jump, Details with code /
           caret / expected / hint); the Library display stays. */
        if (err && !err.fileId && currentId) err.fileId = currentId;
        lastEditorError = err;
        renderEditorError(err, src);
      }
      try {
        buildForm(fromOpen);
        updateParmPreview();
        renderLibrary();
        if (typeof renderFileMeta === "function") renderFileMeta();
      } catch (formErr) {
        /* A form/render throw must not vanish inside the input
           handler (Dec 13, 2026 silent-failure rule): the editor
           error box is where Tom looks now. */
        if (!lastEditorError) renderEditorError(formErr, src);
      }
    }

    function fieldId(name) { return "f_" + name.replace(/[^A-Za-z0-9_]/g, "_"); }

    /* --- Run UI for class-typed inputs ---
       A port whose type is a dotted class id (e.g. cards.Card), and the
       implicit ths receiver of a method mapp, get one input per class
       field. Values are stored under "<port>__cls__<field>" so
       collectForm()/generateParm() can rebuild the instance as
       new <Class>(field: value, ...) in the generated parm. */
    function classKey(portName, fieldName) { return portName + "__cls__" + fieldName; }
    function registryForForm() { try { return buildRegistry(); } catch (e) { return {}; } }
    /* Primitive receiver (sys migration, Step 2): a method on a
       primitive type (sys.str.split — class str, no cls file) gets
       a plain input for ths instead of class fields, and the parm
       passes that value as the first positional argument, the
       plain form sys.str.split(ths, ...). */
    var PRIM_FORM_TYPES = { str: true, chr: true, int: true, num: true, dbl: true, flt: true, lng: true, dec: true, bool: true, bln: true, lst: true, row: true };
    function primReceiverOf(file, reg) {
      if (!file || !file.className || !file.clsId) return null;
      var c = reg && reg[file.clsId];
      if (c && c.kind === "cls") return null;
      return PRIM_FORM_TYPES[file.className] ? file.className : null;
    }
    function classDefForType(type, reg) {
      if (!type || typeof type !== "string") return null;
      var base = type.split(" ")[0];
      if (PRIM_FORM_TYPES[base] || base === "any" || base === "obj" || base === "var" || base === "dyn" || base === "dct") return null;
      /* A bare class type (in GameState gameStateIn) resolves up
         the open file's namespace chain, then user — the same
         rule the language uses (resolveClassEntry). Before this,
         only dotted types got class fields in the Run form; a
         bare class port fell back to a plain text field, so a
         blank field generated gameStateIn = "" and ?? never fell
         back (Dec 14, 2026 Play bug: .players on a string). */
      var callerNs = currentFile ? currentFile.ns : null;
      var c = resolveClassEntry(reg || registryForForm(), base, callerNs);
      return c && c.kind === "cls" ? c : null;
    }
    function defaultText(def) {
      if (!def) return "";
      if (def.t === "str") return def.value;
      if (def.t === "num") return String(def.value);
      if (def.t === "bool") return def.value ? "tru" : "fal";
      return "";
    }
    function runPortsUnion() {
      if (!currentFile) return [];
      var out = [], seen = {};
      var lists = [];
      if (currentFile.overloads && currentFile.overloads.length) lists = currentFile.overloads;
      else lists = [currentFile];
      lists.forEach(function (e) {
        (e.inPorts || []).forEach(function (p) {
          if (!seen[p.name]) { seen[p.name] = true; var cp = { name: p.name, type: p.type, def: p.def, opt: p.opt, unionOnly: e !== currentFile && (currentFile.inPorts || []).indexOf(p) < 0 }; out.push(cp); }
        });
      });
      /* Mark ports that only appear in non-first overloads. */
      var firstNames = {};
      (currentFile.inPorts || []).forEach(function (p) { firstNames[p.name] = true; });
      out.forEach(function (p) { p.unionOnly = !firstNames[p.name]; });
      return out;
    }
    function sampleFieldValue(sample, fieldName) {
      if (sample === undefined || sample === null) return undefined;
      if (typeof sample === "object" && !Array.isArray(sample)) {
        return sample[fieldName] !== undefined ? String(sample[fieldName]) : undefined;
      }
      if (typeof sample === "string" && sample.trim().charAt(0) === "{") {
        try { var o = JSON.parse(sample); if (o && o[fieldName] !== undefined) return String(o[fieldName]); } catch (e) { /* not JSON */ }
      }
      return undefined;
    }
    function addClassFieldGroup(portName, labelText, cls, prev, sample, isReceiver, portOptional) {
      var wrap = document.createElement("div");
      wrap.className = "field class-field";
      wrap.dataset.portName = portName;
      wrap.dataset.classId = cls.id;
      if (isReceiver) wrap.dataset.receiver = "ths";
      var lab = document.createElement("label");
      lab.textContent = labelText;
      var s = document.createElement("span"); s.className = "ptype"; s.textContent = cls.id; lab.appendChild(s);
      wrap.appendChild(lab);
      var hint = document.createElement("div"); hint.className = "hint";
      hint.textContent = isReceiver
        ? "The " + cls.id + " this method is called on (ths). Fill in its fields — Run builds the instance, so both card." + currentFile.name + "() and " + cls.id + "." + currentFile.name + "(card) work from it."
        : portOptional
          ? "Optional — leave every field blank to use the default (nul), or fill in the " + cls.id + " fields and Run builds a " + cls.id + " from them."
          : "Fill in the " + cls.id + " fields — Run builds a " + cls.id + " from them.";
      wrap.appendChild(hint);
      var inner = document.createElement("div"); inner.className = "class-fields";
      cls.fields.forEach(function (f) {
        var key = classKey(portName, f.name);
        var sub = document.createElement("div"); sub.className = "class-subfield";
        var slab = document.createElement("label");
        slab.setAttribute("for", fieldId(key));
        slab.textContent = f.name;
        var fs = document.createElement("span"); fs.className = "ptype"; fs.textContent = f.type + (f.def ? " = " + defaultText(f.def) : ""); slab.appendChild(fs);
        if (f.opt && !f.def) { var ot2 = document.createElement("span"); ot2.className = "opt-tag"; ot2.textContent = "Optional"; slab.appendChild(ot2); }
        var inp = document.createElement("input");
        inp.type = (f.type === "int" || f.type === "num" || f.type === "dbl" || f.type === "lng" || f.type === "flt") ? "number" : "text";
        inp.id = fieldId(key);
        inp.name = portName + "." + f.name;
        inp.dataset.portName = key;
        inp.dataset.classPort = portName;
        inp.dataset.classField = f.name;
        inp.dataset.classId = cls.id;
        var v = prev[key] !== undefined ? prev[key] : sampleFieldValue(sample, f.name);
        if (v === undefined) v = defaultText(f.def);
        inp.value = v === undefined ? "" : v;
        if (f.def) inp.placeholder = "Leave blank for the default (" + defaultText(f.def) + ")";
        sub.appendChild(slab); sub.appendChild(addKbToggle(inp, f.type));
        if (f.def) { var hh = document.createElement("div"); hh.className = "hint"; hh.textContent = "Leave blank to use the default"; sub.appendChild(hh); }
        inner.appendChild(sub);
      });
      wrap.appendChild(inner);
      formEl.appendChild(wrap);
    }
    function classAllEmpty(cls, vals, portName) {
      return cls.fields.every(function (f) { var r = vals[classKey(portName, f.name)]; return r === undefined || String(r).trim() === ""; });
    }
    function classLiteral(cls, vals, portName) {
      var parts = [];
      cls.fields.forEach(function (f) {
        var raw = vals[classKey(portName, f.name)];
        if (raw === undefined || String(raw).trim() === "") return;
        parts.push(f.name + ": " + literalFor({ type: f.type }, raw));
      });
      return "new " + cls.id + "(" + parts.join(", ") + ")";
    }

    /* --- Overload display in the Run card ---
       Presentation only: when the open mapp or pipp has
       overloads, the Run card lists each overload's signature —
       the same "(type name, …)" spelling the interpreter's
       overload errors use (Layer 1's overloadSig, fed from
       entry.overloads). As the user fills in (or clears) the
       form fields, the signature the filled values would run
       is highlighted and the others dimmed, computed with the
       interpreter's own scoring (overloadScore, the scoring
       half of selectOverload): blank fields count as not
       filled, a value is converted the way the generated parm
       converts it (literalFor's rules, via the union form's
       port type), no fit highlights nothing, and a tie
       highlights nothing rather than guessing. Nothing here
       changes how an overload is chosen: selectOverload and
       the generated-parm path (generateParm) are untouched. */
    function overloadDisplayInfo(file) {
      if (!file || !file.overloads || file.overloads.length < 2) return null;
      var sigs = file.overloads.map(function (e) { return overloadSig(e); });
      var typesByName = {}, order = [];
      file.overloads.forEach(function (e) {
        (e.inPorts || []).forEach(function (p) {
          if (!typesByName[p.name]) { typesByName[p.name] = []; order.push(p.name); }
          if (typesByName[p.name].indexOf(p.type) < 0) typesByName[p.name].push(p.type);
        });
      });
      var conflicts = [];
      order.forEach(function (n) { if (typesByName[n].length > 1) conflicts.push({ name: n, types: typesByName[n] }); });
      return { signatures: sigs, conflicts: conflicts };
    }
    /* The typed value a filled form field would reach the
       interpreter as, mirroring literalFor's conversion: list
       fields split into lines (numeric elements become
       numbers), numeric fields become numbers (non-numeric
       text stays a string, as literalFor's fallback), bln
       fields become booleans, everything else stays the raw
       string. An already-typed value (a class-port instance
       sentinel from updateOverloadHighlight) passes through. */
    function formValueForOverload(port, raw) {
      if (raw !== null && typeof raw === "object") return raw;
      raw = raw === undefined || raw === null ? "" : String(raw);
      if (port.type.indexOf("lst") === 0) {
        var items = raw.split("\n").map(function (x) { return x.trim(); }).filter(function (x) { return x !== ""; });
        var elemIsNum = /lst (int|num|dbl|lng)/.test(port.type);
        return items.map(function (x) { return elemIsNum && !isNaN(Number(x)) ? Number(x) : x; });
      }
      if (port.type === "int" || port.type === "num" || port.type === "dbl" || port.type === "lng" || port.type === "flt") {
        var n = Number(raw);
        return raw.trim() === "" || isNaN(n) ? raw : n;
      }
      if (port.type === "bln") return raw.trim() === "true" || raw.trim() === "tru";
      return raw;
    }
    /* Which overload the filled values would run: the index
       into file.overloads, or -1 when nothing is filled, no
       overload fits, or the best fit is tied (ambiguous).
       vals maps port names to raw field strings (class ports
       may carry an instance sentinel object instead). Scoring
       is Layer 1's overloadScore — the same scoring
       selectOverload uses — so the highlight cannot drift
       from the selection a real run would make. */
    function overloadHighlightIndex(file, vals) {
      if (!file || !file.overloads || file.overloads.length < 2) return -1;
      vals = vals || {};
      var seen = {}, union = [];
      file.overloads.forEach(function (e) {
        (e.inPorts || []).forEach(function (p) {
          if (!seen[p.name]) { seen[p.name] = true; union.push(p); }
        });
      });
      var argVals = [];
      union.forEach(function (p) {
        var raw = vals[p.name];
        if (raw === undefined || raw === null) return;
        if (typeof raw === "string" && raw.trim() === "") return;
        argVals.push({ name: p.name, value: formValueForOverload(p, raw) });
      });
      if (!argVals.length) return -1;
      var best = -1, bestScore = -1, tied = false;
      file.overloads.forEach(function (e, i) {
        var s = overloadScore(e, argVals);
        if (s < 0) return;
        if (s > bestScore) { best = i; bestScore = s; tied = false; }
        else if (s === bestScore) tied = true;
      });
      return tied ? -1 : best;
    }
    function addOverloadDisplay() {
      var info = overloadDisplayInfo(currentFile);
      if (!info) return;
      var box = document.createElement("div");
      box.className = "overload-box";
      box.id = "overloadBox";
      var title = document.createElement("div");
      title.className = "ov-title";
      title.textContent = "Overloads — " + currentFile.id + " has " + info.signatures.length;
      box.appendChild(title);
      info.signatures.forEach(function (s, i) {
        var d = document.createElement("div");
        d.className = "ov-sig";
        d.dataset.index = String(i);
        d.textContent = s;
        box.appendChild(d);
      });
      formEl.appendChild(box);
    }
    /* Live highlight: recompute from the current field values
       and restyle the signature rows. A class-typed port with
       any subfield filled counts as an instance of its class,
       the value a run would build from those subfields. */
    function updateOverloadHighlight() {
      var box = document.getElementById("overloadBox");
      if (!box || !currentFile) return;
      var vals = collectForm();
      var reg = registryForForm();
      runPortsUnion().forEach(function (p) {
        var cls = classDefForType(p.type, reg);
        if (cls && !classAllEmpty(cls, vals, p.name)) vals[p.name] = { __cls: cls.id };
      });
      var idx = overloadHighlightIndex(currentFile, vals);
      box.dataset.selectedIndex = String(idx);
      box.querySelectorAll(".ov-sig").forEach(function (el, i) {
        el.classList.toggle("ov-selected", idx >= 0 && i === idx);
        el.classList.toggle("ov-dim", idx >= 0 && i !== idx);
        if (idx >= 0 && i === idx) el.setAttribute("aria-current", "true");
        else el.removeAttribute("aria-current");
      });
    }

    /* fresh: rebuild from the file's sample inputs. That is the
       default — building the form (opening a file, or a direct
       buildForm() call) shows the file as its author left it, with
       the sample inputs filled in. Only a re-parse after an edit
       (fresh === false) carries the previous form's values over,
       so typing in the editor never loses what the user entered
       in the Run card — including a field they deliberately
       cleared. Before this, every rebuild carried the old values
       over, so a cleared field in the open file blanked out the
       sample on the next build and the overload highlight went
       dark; the failure only showed on a second golden run in
       the same session, once the open file was demo.pick. */
    function buildForm(fresh) {
      var prev = collectForm();
      if (runNowSample) { prev = {}; runNowSample = false; }
      if (fresh !== false) prev = {};
      formEl.innerHTML = "";
      if (!currentFile) {
        formEl.innerHTML = "<p class='empty-note'>The source doesn't parse yet — fix it and the run form will appear here.</p>";
        return;
      }
      if (currentFile.kind === "parm") {
        var any = false;
        currentFile.imports.forEach(function (imp) {
          any = true;
          addField(imp.name, "import · in." + imp.name, "textarea", prev[imp.name] !== undefined ? prev[imp.name] : (SAMPLE_FILES[imp.path] || ""),
            "Contents used for in." + imp.name + " (the built-in sample \"" + imp.path + "\" — edit to use your own)");
        });
        currentFile.asks.forEach(function (ak) {
          any = true;
          /* Decision 18b: choice lines under an up-front parm ask
             render as the same picker the connector pause shows;
             no choices is the free prompt it always was. */
          if (ak.choices && ak.choices.length) addChoiceField(ak.name, "ask · " + ak.prompt, ak.choices, prev[ak.name], "Collected once, at the start of the run");
          else addField(ak.name, "ask · " + ak.prompt, "text", prev[ak.name] !== undefined ? prev[ak.name] : "", "Collected once, at the start of the run");
        });
        if (!any) {
          var p = document.createElement("p");
          p.className = "empty-note";
          p.textContent = "This parm needs no input — its values are pinned in the file. Just run it.";
          formEl.appendChild(p);
        }
        return;
      }
      addOverloadDisplay();
      var samples = SAMPLE_INPUTS[currentId] || {};
      var regForForm = registryForForm();
      if (currentFile.className && currentFile.clsId) {
        var thsCls = regForForm[currentFile.clsId];
        if (thsCls && thsCls.kind === "cls") {
          addClassFieldGroup("ths", "ths", thsCls, prev, samples.ths !== undefined ? samples.ths : samples.card, true);
        } else if (primReceiverOf(currentFile, regForForm)) {
          var primType = primReceiverOf(currentFile, regForForm);
          /* §5c: a list sample (sys.lst.*) is an array in
             SAMPLE_INPUTS — render it one item per line, the form
             literalFor reads back; String(array) would comma-join
             it into a single item. A string sample holding a
             newline (sys.str.parse's CSV) needs a textarea — a
             one-line text input strips the newline and the run
             silently sees one line. */
          var thsVal = prev.ths !== undefined ? prev.ths : (samples.ths === undefined ? "" : (Array.isArray(samples.ths) ? samples.ths.join("\n") : String(samples.ths)));
          var thsKind = primType === "lst" || primType === "row" ? "textarea" : (primType === "int" || primType === "num" || primType === "dbl" || primType === "lng" || primType === "flt") ? "number" : (String(thsVal).indexOf("\n") >= 0 ? "textarea" : "text");
          addField("ths", "ths", thsKind, thsVal, "The " + primType + " this method is called on (ths) — Run passes it as the first argument: " + currentFile.id + "(ths, …).", primType);
        }
      }
      runPortsUnion().forEach(function (p) {
        var clsForPort = classDefForType(p.type, regForForm);
        if (clsForPort) {
          addClassFieldGroup(p.name, p.name, clsForPort, prev, samples[p.name], false, !!(p.opt || p.def));
          return;
        }
        var sample = prev[p.name] !== undefined ? prev[p.name] : (samples[p.name] !== undefined ? samples[p.name] : (p.def && p.def.t === "str" ? p.def.value : p.def && p.def.t === "num" ? String(p.def.value) : ""));
        var kind = p.type.indexOf("lst") === 0 ? "textarea" : (p.type === "int" || p.type === "num" || p.type === "dbl" || p.type === "lng") ? "number" : (String(sample).indexOf("\n") >= 0 || p.name === "csv" || p.name === "deck" || p.name === "txt") ? "textarea" : "text";
        var hint = p.type.indexOf("lst") === 0 ? "One item per line" : (p.def ? "Leave as-is to use the default" : p.unionOnly ? "Optional" : "");
        addField(p.name, p.name, kind, sample, hint, p.type);
      });
      formEl.querySelectorAll("input, textarea").forEach(function (el) {
        el.addEventListener("input", updateParmPreview);
        el.addEventListener("input", updateOverloadHighlight);
      });
      updateOverloadHighlight();
    }

    /* --- Keyboard toggle on Run-card fields ---
       Every single-line numeric or text field in the Run form
       gets a small 123 / ABC button beside the input. The field
       still opens on the keyboard appropriate for the type it
       displays: numeric types (int / num / dbl / lng / flt)
       start in numeric mode, everything else (str included) in
       alpha mode — the same keyboard each field opened with
       before the toggle existed. Tapping the button flips the
       mode: it changes only how the next keystrokes are entered
       (the input's type and inputmode), never the value — the
       typed text is carried across the switch and focus returns
       to the field so typing can continue. Parsing is
       untouched: collectForm still reads the raw string and
       literalFor converts it by the port's declared type, so
       overload selection and the generated parm see exactly
       what was typed, whichever keyboard typed it. */
    function kbIsNumericType(t) {
      return t === "int" || t === "num" || t === "dbl" || t === "lng" || t === "flt";
    }
    function kbDefaultMode(typeStr) {
      return kbIsNumericType(typeStr) ? "num" : "alpha";
    }
    function applyKbMode(input, mode) {
      var v = input.value;
      input.dataset.kbMode = mode;
      if (mode === "num") {
        input.setAttribute("inputmode", input.dataset.kbDecimal === "1" ? "decimal" : "numeric");
        /* A number input cannot hold non-numeric text; if the
           field currently holds some (typed in alpha mode), keep
           it a text input with the numeric keyboard hinted, so
           the value survives the switch. */
        input.type = (v === "" || !isNaN(Number(v))) ? "number" : "text";
      } else {
        input.setAttribute("inputmode", "text");
        input.type = "text";
      }
      if (input.value !== v) input.value = v;
      var btn = input.kbToggleBtn;
      if (btn) {
        btn.textContent = mode === "num" ? "ABC" : "123";
        var lbl = mode === "num" ? "Switch to the letters keyboard" : "Switch to the numeric keyboard";
        btn.setAttribute("aria-label", lbl);
        btn.title = lbl;
      }
    }
    function addKbToggle(input, typeStr) {
      input.dataset.kbDecimal = (typeStr === "dbl" || typeStr === "num" || typeStr === "flt") ? "1" : "0";
      var row = document.createElement("div");
      row.className = "kb-row";
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "kb-toggle";
      input.kbToggleBtn = btn;
      /* Keep the field's focus (and the phone keyboard) in place
         when the button is pressed; the click then flips the
         mode and focus is set back explicitly. */
      btn.addEventListener("mousedown", function (ev) { ev.preventDefault(); });
      btn.addEventListener("click", function () {
        applyKbMode(input, input.dataset.kbMode === "num" ? "alpha" : "num");
        input.focus();
      });
      applyKbMode(input, kbDefaultMode(typeStr));
      row.appendChild(input);
      row.appendChild(btn);
      return row;
    }

    function addField(name, label, kind, value, hint, ptype) {
      var wrap = document.createElement("div");
      wrap.className = "field";
      var lab = document.createElement("label");
      lab.setAttribute("for", fieldId(name));
      lab.textContent = label;
      if (ptype) { var s = document.createElement("span"); s.className = "ptype"; s.textContent = ptype; lab.appendChild(s); }
      /* The Optional tag sits inline with the port name and
         type on the label line, not on its own line below. */
      var isOptional = hint === "Optional";
      if (isOptional) { var ot = document.createElement("span"); ot.className = "opt-tag"; ot.textContent = "Optional"; lab.appendChild(ot); }
      var input;
      if (kind === "textarea") {
        input = document.createElement("textarea");
        input.rows = String(value).split("\n").length > 3 ? 7 : 3;
      } else {
        input = document.createElement("input");
        input.type = kind;
      }
      input.id = fieldId(name);
      input.dataset.portName = name;
      input.value = value;
      wrap.appendChild(lab);
      /* Single-line fields get the keyboard toggle, defaulting
         to the keyboard the field's kind already implies (a
         number field opens numeric, a text field alpha);
         textareas keep their plain full-width input. */
      if (kind === "textarea") wrap.appendChild(input);
      else wrap.appendChild(addKbToggle(input, kind === "number" ? (ptype || "int") : "str"));
      if (hint && !isOptional) { var h = document.createElement("div"); h.className = "hint"; h.textContent = hint; wrap.appendChild(h); }
      formEl.appendChild(wrap);
    }

    function addChoiceField(name, label, choices, prevVal, hint) {
      var wrap = document.createElement("div");
      wrap.className = "field";
      var lab = document.createElement("label");
      lab.textContent = label;
      wrap.appendChild(lab);
      var hidden = document.createElement("input");
      hidden.type = "hidden";
      hidden.id = fieldId(name);
      hidden.dataset.portName = name;
      var initial = choices.some(function (c) { return c.name === prevVal; }) ? prevVal : choices[0].name;
      hidden.value = initial;
      var row = document.createElement("div");
      row.className = "lib-actions pause-choices";
      choices.forEach(function (c) {
        var b = document.createElement("button");
        b.type = "button"; b.className = "btn small choice-btn"; b.textContent = c.label;
        b.title = "Answer: " + c.name;
        b.dataset.choiceName = c.name;
        var on = c.name === initial;
        b.setAttribute("aria-pressed", on ? "true" : "false");
        b.classList.toggle("primary", on);
        b.addEventListener("click", function () {
          hidden.value = c.name;
          row.querySelectorAll(".choice-btn").forEach(function (x) {
            var sel = x.dataset.choiceName === c.name;
            x.setAttribute("aria-pressed", sel ? "true" : "false");
            x.classList.toggle("primary", sel);
          });
          updateParmPreview();
        });
        row.appendChild(b);
      });
      wrap.appendChild(row);
      wrap.appendChild(hidden);
      if (hint) { var h = document.createElement("div"); h.className = "hint"; h.textContent = hint; wrap.appendChild(h); }
      formEl.appendChild(wrap);
    }

    function collectForm() {
      var vals = {};
      formEl.querySelectorAll("input, textarea").forEach(function (el) { vals[el.dataset.portName] = el.value; });
      return vals;
    }

    function csString(s) {
      return "\"" + String(s).replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/\n/g, "\\n").replace(/\t/g, "\\t") + "\"";
    }
    function literalFor(port, raw) {
      raw = raw === undefined || raw === null ? "" : String(raw);
      if (port.type.indexOf("lst") === 0) {
        var items = raw.split("\n").map(function (x) { return x.trim(); }).filter(function (x) { return x !== ""; });
        var elemIsNum = /lst (int|num|dbl|lng)/.test(port.type);
        return "[" + items.map(function (x) { return elemIsNum ? (isNaN(Number(x)) ? csString(x) : String(Number(x))) : csString(x); }).join(", ") + "]";
      }
      if (port.type === "int" || port.type === "num" || port.type === "dbl" || port.type === "lng" || port.type === "flt") {
        var n = Number(raw);
        return raw.trim() === "" || isNaN(n) ? csString(raw) : String(n);
      }
      if (port.type === "bln") return raw.trim() === "true" || raw.trim() === "tru" ? "tru" : "fal";
      return csString(raw);
    }

    function generateParm() {
      if (!currentFile || currentFile.kind === "parm" || currentFile.kind === "cls") return null;
      var vals = collectForm();
      var lines = ["parm run_now"];
      var argParts = [];
      var reg = registryForForm();
      /* Method mapp: the receiver (ths) is built from its class fields
         and passed as the first, positional argument — the plain form
         cards.Card.label(card). The shorthand card.label() inside a
         mapp resolves to exactly this call. */
      if (currentFile.className && currentFile.clsId) {
        var thsCls = reg[currentFile.clsId];
        if (thsCls && thsCls.kind === "cls") {
          lines.push("  ths = " + classLiteral(thsCls, vals, "ths"));
          argParts.push("ths");
        } else if (primReceiverOf(currentFile, reg)) {
          /* Primitive receiver: the ths field value itself is the
             first positional argument — no new literal. */
          lines.push("  ths = " + literalFor({ type: primReceiverOf(currentFile, reg) }, vals.ths));
          argParts.push("ths");
        }
      }
      runPortsUnion().forEach(function (p) {
        var clsForPort = classDefForType(p.type, reg);
        if (clsForPort) {
          if ((p.opt || p.def) && classAllEmpty(clsForPort, vals, p.name)) return;
          lines.push("  " + p.name + " = " + classLiteral(clsForPort, vals, p.name));
          argParts.push(p.name + ": " + p.name);
          return;
        }
        if (p.unionOnly && (vals[p.name] === undefined || String(vals[p.name]).trim() === "")) return;
        /* An opt port left blank is omitted, so it arrives nul —
           count ?? ask.iterationCount then prompts (Decision
           18b) instead of receiving an empty string. A port with
           a default left blank is omitted too, so the default
           applies — in GameState gameStateIn = nul must arrive
           nul for ?? to fall back, never "" (Dec 14, 2026). */
        if ((p.opt || p.def) && (vals[p.name] === undefined || String(vals[p.name]).trim() === "")) return;
        lines.push("  " + p.name + " = " + literalFor(p, vals[p.name]));
        argParts.push(p.name + ": " + p.name);
      });
      lines.push("  run " + currentFile.id + "(" + argParts.join(", ") + ")");
      return lines.join("\n") + "\n";
    }

    function updateParmPreview() {
      if (!currentFile) { parmBox.value = ""; return; }
      if (currentFile.kind === "parm") { parmBox.value = editorEl.value; return; }
      parmBox.value = generateParm() || "";
    }

    /* Decisions 14, 16, 19, 21: every run carries the workbench
       identity and the manifest-backed prev. store, so a pipp
       instance is workbench + call path and prev. reads its
       previous run. Fresh run passes an empty snapshot (history
       intact); a loop-threshold Continue re-runs with one more
       threshold's worth allowed for that loop. */
    /* Decisions 18a/18b/21: a paused run resumes by re-running
       with everything decided so far carried over — connector
       answers, skipped steps, loop allowances, Fresh run — so
       the pure steps reach the same point and go further. The
       dialog log rides along into the final run record. */
    function rerunOpts(opts, extra) {
      var out = { freshPrev: !!(opts && opts.freshPrev), loopAllowance: (opts && opts.loopAllowance) || {},
                  askAnswers: (opts && opts.askAnswers) || {}, stepSkips: (opts && opts.stepSkips) || {},
                  dialogLog: ((opts && opts.dialogLog) || []).slice(),
                  /* The exact parm text + form overrides that started
                     this run (Dec 18, 2026): jumping from a pause
                     card into the failing mapp changes currentFile,
                     so Retry/Skip/Resume must re-run the captured
                     run, not whatever file is open now. */
                  rerunSrc: (opts && opts.rerunSrc) || null,
                  rerunOverrides: (opts && opts.rerunOverrides) || null };
      Object.keys(extra || {}).forEach(function (k) { out[k] = extra[k]; });
      return out;
    }
    function pauseArtifacts(trace) {
      var done = (trace || []).filter(function (r) { return r.status === "done" || r.status === "skipped"; });
      if (!done.length) return null;
      var det = document.createElement("details");
      det.className = "edetails pause-artifacts";
      var sum = document.createElement("summary");
      sum.textContent = "Artifacts so far (" + done.length + " step" + (done.length === 1 ? "" : "s") + ")";
      det.appendChild(sum);
      done.forEach(function (r) {
        var line = document.createElement("div");
        line.className = "eline";
        var val = r.outputs === undefined ? "" : (r.outputs && typeof r.outputs === "object" ? JSON.stringify(r.outputs) : display(r.outputs));
        if (val.length > 220) val = val.slice(0, 220) + "…";
        line.textContent = r.step + (r.target && r.target !== "ask" ? " → " + r.target : "") + (r.status === "skipped" ? " (skipped)" : "") + (val ? ": " + val : "");
        det.appendChild(line);
      });
      return det;
    }
    function pauseStopped(box, text, err, dialogEntry) {
      box.remove();
      var stopped = document.createElement("p");
      stopped.className = "status-line";
      stopped.textContent = text;
      outEl.appendChild(stopped);
      if (typeof recordRun === "function") recordRun("stopped", null, err, { dialog: [dialogEntry] });
      renderLibrary();
    }
    /* Paused-card error detail (Dec 18, 2026): a step pause used
       to show only the message + retry/skip/stop — a wall when
       debugging from a pipp, since the mapp's own error line was
       nowhere on it. The inner error already carries fileId +
       csLine (invoke stamps the innermost file), so reuse the
       direct-run error box (where line, tap-to-jump, Details with
       the code line / caret / hint) inside the pause card, add
       the step breadcrumb for nested pipps, and an Open button
       for the failing file. Jumping opens the editor tab; the
       pause card stays in the Run output, so fix-then-Retry
       works from the same card. Errors with no line/file degrade
       to whatever detail exists — never a dead button. */
    function appendPauseErrorDetails(box, err) {
      var e2 = {};
      Object.keys(err || {}).forEach(function (k) { e2[k] = err[k]; });
      function known(id) { return id && LIBRARY.some(function (x) { return x.id === id; }); }
      if (!known(e2.fileId) && known(e2.stepTarget)) e2.fileId = e2.stepTarget;
      var chain = (err && err.stepChain) || [];
      if (chain.length > 1) {
        var crumb = document.createElement("div");
        crumb.className = "eline ewhere pause-chain";
        crumb.textContent = chain.map(function (f) {
          return (f.fileId ? f.fileId + " " : "") + "step " + f.step +
            (f.target && f.target !== "loop" ? " (" + f.target + ")" : "");
        }).join(" \u2192 ") + (e2.fileId ? " \u2192 " + e2.fileId + (e2.csLine ? " line " + e2.csLine : "") : "");
        box.appendChild(crumb);
      }
      var inner = buildErrorBox(e2, null, { omitMessage: true, className: "inner-error" });
      if (inner.childNodes.length) box.appendChild(inner);
      if (known(e2.fileId)) {
        var entry = LIBRARY.filter(function (x) { return x.id === e2.fileId; })[0];
        var row = document.createElement("div");
        row.className = "lib-actions pause-open";
        var openBtn = document.createElement("button");
        openBtn.type = "button"; openBtn.className = "btn small";
        openBtn.textContent = "Open " + (entry && entry.kind === "pipp" ? "pipp" : "mapp");
        openBtn.title = "Open " + e2.fileId + " in the editor — this pause stays here for Retry";
        openBtn.addEventListener("click", function () { openEntry(e2.fileId, "edit"); });
        row.appendChild(openBtn);
        box.appendChild(row);
      }
    }
    /* Decision 18b paused-step card: prompt, choice buttons with
       labels (or a typed input with the keyboard toggle for a
       free ask), artifacts so far, Resume gated on a valid
       answer, Stop run alternative. */
    function renderAskPause(err, useParmText, opts) {
      var ask = err.ask || {};
      var box = document.createElement("div");
      box.className = "err-box pause-card ask-pause";
      var m = document.createElement("div");
      m.className = "emsg";
      m.textContent = "Paused" + (ask.step ? " at step " + ask.step : "") + " — ask." + ask.name +
        (ask.choices && ask.choices.length ? " needs a choice." : " needs a " + (ask.type || "any") + " value.");
      box.appendChild(m);
      var sub = document.createElement("div");
      sub.className = "ehint";
      sub.textContent = "Nothing later has run yet. Answer and Resume to continue from this step, or Stop the run.";
      box.appendChild(sub);
      var arts = pauseArtifacts(err.trace);
      if (arts) box.appendChild(arts);
      var selected = null, input = null;
      var resumeBtn = document.createElement("button");
      resumeBtn.type = "button"; resumeBtn.className = "btn small primary"; resumeBtn.textContent = "Resume";
      resumeBtn.disabled = true;
      var validMsg = document.createElement("div");
      validMsg.className = "ehint pause-valid";
      function currentRaw() { return ask.choices && ask.choices.length ? selected : (input ? input.value : null); }
      function refreshGate() {
        var raw = currentRaw(), ok = false, msg = "";
        if (raw !== null && raw !== undefined && String(raw).trim() !== "") {
          try { coerceAskAnswer(raw, ask.type, ask.choices, ask.line, ask.name); ok = true; }
          catch (e) { msg = e.message; }
        }
        resumeBtn.disabled = !ok;
        validMsg.textContent = msg;
      }
      if (ask.choices && ask.choices.length) {
        var choiceRow = document.createElement("div");
        choiceRow.className = "lib-actions pause-choices";
        ask.choices.forEach(function (c) {
          var b = document.createElement("button");
          b.type = "button"; b.className = "btn small choice-btn"; b.textContent = c.label;
          b.title = "Answer: " + c.name;
          b.setAttribute("aria-pressed", "false");
          b.dataset.choiceName = c.name;
          b.addEventListener("click", function () {
            selected = c.name;
            choiceRow.querySelectorAll(".choice-btn").forEach(function (x) {
              var on = x.dataset.choiceName === c.name;
              x.setAttribute("aria-pressed", on ? "true" : "false");
              x.classList.toggle("primary", on);
            });
            refreshGate();
          });
          choiceRow.appendChild(b);
        });
        box.appendChild(choiceRow);
      } else {
        var fieldWrap = document.createElement("div");
        fieldWrap.className = "field pause-field";
        var lab = document.createElement("label");
        lab.textContent = "ask." + ask.name;
        var ts = document.createElement("span"); ts.className = "ptype"; ts.textContent = ask.type || "any";
        lab.appendChild(ts);
        fieldWrap.appendChild(lab);
        input = document.createElement("input");
        input.type = "text";
        input.className = "pause-input";
        input.setAttribute("aria-label", "Answer for ask." + ask.name + " (" + (ask.type || "any") + ")");
        input.addEventListener("input", refreshGate);
        fieldWrap.appendChild(addKbToggle(input, ask.type || "str"));
        box.appendChild(fieldWrap);
      }
      box.appendChild(validMsg);
      var actions = document.createElement("div");
      actions.className = "lib-actions pause-actions";
      var stopBtn = document.createElement("button");
      stopBtn.type = "button"; stopBtn.className = "btn small"; stopBtn.textContent = "Stop run";
      stopBtn.addEventListener("click", function () {
        pauseStopped(box, "Stopped at ask." + ask.name + " — steps so far are in the trace above. Run again to restart from the beginning.",
          err, { kind: "ask", action: "stop", name: ask.name, step: ask.step || null });
      });
      resumeBtn.addEventListener("click", function () {
        var raw = currentRaw();
        var answers = {};
        Object.keys(opts.askAnswers || {}).forEach(function (k) { answers[k] = opts.askAnswers[k]; });
        answers[ask.key] = raw;
        var next = rerunOpts(opts, { askAnswers: answers });
        next.dialogLog.push({ kind: "ask", action: "answer", name: ask.name, answer: raw, step: ask.step || null });
        doRun(useParmText, next);
      });
      actions.appendChild(resumeBtn);
      actions.appendChild(stopBtn);
      box.appendChild(actions);
      outEl.appendChild(box);
      if (input) { try { input.focus(); } catch (e) { /* focus is a nicety */ } }
    }
    /* Decision 18a dialog: a step threw — retry it, skip it and
       continue (nul artifacts), or stop. Same card shape as the
       connector pause and the loop-threshold pause. */
    function renderStepPause(err, useParmText, opts) {
      var box = document.createElement("div");
      box.className = "err-box pause-card step-pause";
      var m = document.createElement("div");
      m.className = "emsg";
      m.textContent = "Paused — step " + err.stepName + (err.stepTarget && err.stepTarget !== "loop" ? " (" + err.stepTarget + ")" : "") + " failed: " + err.message;
      box.appendChild(m);
      appendPauseErrorDetails(box, err);
      var sub = document.createElement("div");
      sub.className = "ehint";
      sub.textContent = "Retry the step (fix the mapp first if it needs it — jumping to the line keeps this pause), skip it and continue with nul artifacts — a downstream ?? can cope, and a step that cannot will pause in its turn — or stop the run.";
      box.appendChild(sub);
      var arts = pauseArtifacts(err.trace);
      if (arts) box.appendChild(arts);
      var actions = document.createElement("div");
      actions.className = "lib-actions pause-actions";
      var retryBtn = document.createElement("button");
      retryBtn.type = "button"; retryBtn.className = "btn small primary"; retryBtn.textContent = "Retry step";
      retryBtn.addEventListener("click", function () {
        var next = rerunOpts(opts, {});
        next.dialogLog.push({ kind: "exception", action: "retry", step: err.stepName, error: err.message });
        doRun(useParmText, next);
      });
      var skipBtn = document.createElement("button");
      skipBtn.type = "button"; skipBtn.className = "btn small"; skipBtn.textContent = "Skip step";
      skipBtn.addEventListener("click", function () {
        var skips = {};
        Object.keys(opts.stepSkips || {}).forEach(function (k) { skips[k] = opts.stepSkips[k]; });
        skips[err.stepKey] = { error: err.message };
        var next = rerunOpts(opts, { stepSkips: skips });
        next.dialogLog.push({ kind: "exception", action: "skip", step: err.stepName, error: err.message });
        doRun(useParmText, next);
      });
      var stopBtn = document.createElement("button");
      stopBtn.type = "button"; stopBtn.className = "btn small"; stopBtn.textContent = "Stop run";
      stopBtn.addEventListener("click", function () {
        pauseStopped(box, "Stopped at step " + err.stepName + " — steps so far are in the trace above.",
          err, { kind: "exception", action: "stop", step: err.stepName, error: err.message });
      });
      actions.appendChild(retryBtn);
      actions.appendChild(skipBtn);
      actions.appendChild(stopBtn);
      box.appendChild(actions);
      outEl.appendChild(box);
    }
    /* No silent Run failures (Dec 13, 2026): the pre-run steps
       (flushLibrarySave, buildRegistry, generateParm/collectForm)
       used to sit outside the try, so a throw there — e.g. the
       manifest render inside the save — aborted the click handler
       before anything was shown: Run looked dead, no message.
       The wrapper catches anything the inner run did not already
       turn into a visible error and shows it in the Run card. */
    function doRun(useParmText, opts) {
      try { doRunInner(useParmText, opts); }
      catch (err) {
        try {
          outEl.innerHTML = "";
          showError(err && err.message ? err : CSError("Run failed: " + String(err), null), null);
        } catch (showErr) {
          outEl.textContent = "Run error — " + (err && err.message ? err.message : String(err));
        }
        if (typeof renderLibrary === "function") { try { renderLibrary(); } catch (e2) { /* error already shown */ } }
      }
    }
    function doRunInner(useParmText, opts) {
      opts = opts || {};
      /* Commit any pending library edit first, so the run uses the
         current saved library and its record can note the exact
         library versions that ran. */
      if (typeof flushLibrarySave === "function") flushLibrarySave();
      outEl.innerHTML = "";
      if (!useParmText && currentFile && currentFile.kind === "cls") {
        showError(CSError("A class file is a declaration, not a runnable mapp — open a mapp that constructs it (cards.names_only builds cards.Card) and run that instead", null), null);
        return;
      }
      var registry = buildRegistry();
      var src, runOpts = opts, overrides = { asks: {}, imports: {},
        workbenchId: (typeof activeWorkspaceId !== "undefined" && activeWorkspaceId) || (typeof autosaveWorkspaceId !== "undefined" && autosaveWorkspaceId) || "local",
        workbenchName: (typeof workspaceName !== "undefined" && workspaceName) || "Local workspace",
        getPrev: (typeof getPrevSnapshot === "function") ? getPrevSnapshot : null,
        putPrev: (typeof putPrevSnapshot === "function") ? putPrevSnapshot : null,
        freshPrev: !!opts.freshPrev, loopAllowance: opts.loopAllowance || {},
        askAnswers: opts.askAnswers || {}, stepSkips: opts.stepSkips || {} };
      if (opts.rerunSrc) {
        src = opts.rerunSrc;
        if (opts.rerunOverrides) {
          overrides.asks = opts.rerunOverrides.asks || {};
          overrides.imports = opts.rerunOverrides.imports || {};
        }
      } else if (useParmText) {
        src = parmBox.value;
      } else if (currentFile && currentFile.kind === "parm") {
        src = editorEl.value;
        var vals = collectForm();
        currentFile.imports.forEach(function (imp) { if (vals[imp.name] !== undefined) overrides.imports[imp.name] = vals[imp.name]; });
        currentFile.asks.forEach(function (ak) { overrides.asks[ak.name] = vals[ak.name]; });
      } else {
        src = generateParm();
        if (!src) {
          if (lastEditorError) showError(lastEditorError, editorEl.value);
          else showError(CSError("Nothing to run — the source doesn't parse yet", null), null);
          return;
        }
        parmBox.value = src;
      }
      runOpts = rerunOpts(opts, { rerunSrc: src,
        rerunOverrides: { asks: overrides.asks, imports: overrides.imports } });
      var outcome;
      try {
        outcome = runParmSource(src, overrides, registry);
      } catch (err) {
        if (err && err.trace && err.trace.length) renderTrace(err.trace);
        if (err && err.isLoopThreshold) {
          /* Decision 21 threshold pause: Stop ends the run;
             Continue re-runs the same inputs with another
             threshold's worth allowed for this loop (pipps are
             pure and prev. is frozen, so the re-run reaches the
             same state and goes further). */
          var pauseBox = document.createElement("div");
          pauseBox.className = "err-box loop-pause";
          var pm = document.createElement("div");
          pm.className = "emsg";
          pm.textContent = "Paused — loop " + err.loopLabel + " hit its threshold of " +
            err.threshold.toLocaleString("en-US") + " iterations (" + err.iterationsDone + " done).";
          pauseBox.appendChild(pm);
          appendPauseErrorDetails(pauseBox, err);
          var stopBtn = document.createElement("button");
          stopBtn.type = "button"; stopBtn.className = "btn small"; stopBtn.textContent = "Stop";
          stopBtn.addEventListener("click", function () {
            pauseBox.remove();
            var stopped = document.createElement("p");
            stopped.className = "status-line";
            stopped.textContent = "Stopped at the loop threshold — iterations so far are in the step trace above.";
            outEl.appendChild(stopped);
          });
          var contBtn = document.createElement("button");
          contBtn.type = "button"; contBtn.className = "btn small primary"; contBtn.textContent = "Continue";
          contBtn.title = "Run another " + err.threshold.toLocaleString("en-US") + " iterations";
          contBtn.addEventListener("click", function () {
            var allowance = {};
            Object.keys(opts.loopAllowance || {}).forEach(function (k) { allowance[k] = opts.loopAllowance[k]; });
            allowance[err.loopAllowanceKey] = (allowance[err.loopAllowanceKey] || 0) + 1;
            doRun(useParmText, rerunOpts(runOpts, { loopAllowance: allowance }));
          });
          var pauseActions = document.createElement("div");
          pauseActions.className = "lib-actions";
          pauseActions.appendChild(stopBtn); pauseActions.appendChild(contBtn);
          pauseBox.appendChild(pauseActions);
          outEl.appendChild(pauseBox);
          if (typeof recordRun === "function") recordRun("paused", null, err);
          renderLibrary();
          return;
        }
        if (err && err.isAskPause) {
          /* Decision 18b: the run stops at the connector step.
             The paused-step card shows the prompt, the artifacts
             so far, and Resume gated on an answer; resuming
             re-runs with the answer recorded (pure steps + frozen
             prev. reach the same step). A reload restarts the run
             — there is no persisted paused state. */
          renderAskPause(err, useParmText, runOpts);
          if (typeof recordRun === "function") recordRun("paused", null, err);
          renderLibrary();
          return;
        }
        if (err && err.isStepPause) {
          /* Decision 18a: pause-on-exception — retry the step,
             skip it (nul artifacts, downstream ?? can cope), or
             stop. Runner policy; nothing in the pipp declares it. */
          renderStepPause(err, useParmText, runOpts);
          if (typeof recordRun === "function") recordRun("paused", null, err);
          renderLibrary();
          return;
        }
        showError(err, src);
        if (typeof recordRun === "function") recordRun("failed", null, err);
        renderLibrary();
        return;
      }
      renderOutcome(outcome, opts);
      renderLibrary();
    }

    /* Better debug messages: one short line up front — the
       stage label (Parse error / Check error / Run error) and the
       message — then where it happened (file · line, tap to jump
       to that line in the editor), with the code line, a caret
       under the offending token, what was expected vs. found, and
       the likely-fix hint in an expandable Details section, so
       the Run panel stays phone-friendly. */
    function jumpToErrorLine(err) {
      if (!err || !err.csLine) return;
      var fid = err.fileId || currentId;
      var known = fid && LIBRARY.some(function (x) { return x.id === fid; });
      if (known && fid !== currentId) openEntry(fid, "edit");
      else if (typeof scrollToWorkbenchSection === "function") scrollToWorkbenchSection("wbBodyEdit");
      var lines = String(editorEl.value).split("\n"), off = 0, i;
      for (i = 0; i < err.csLine - 1 && i < lines.length; i++) off += lines[i].length + 1;
      var endOff = off + (lines[err.csLine - 1] || "").length;
      try { editorEl.focus(); editorEl.setSelectionRange(off, endOff); } catch (e) { /* selection is a nicety */ }
      editorEl.scrollTop = Math.max(0, (err.csLine - 3) * 19);
    }

    function buildErrorBox(err, src, opts) {
      opts = opts || {};
      var box = document.createElement("div");
      box.className = "err-box" + (opts.className ? " " + opts.className : "");
      var stageLabel = err && err.stage === "parse" ? "Parse error" : err && err.stage === "check" ? "Check error" : err && err.stage === "ui" ? "Note" : "Run error";
      var m = document.createElement("div");
      m.className = "emsg";
      m.textContent = stageLabel + " — " + (err && err.message ? err.message : String(err));
      /* omitMessage: the paused-step card already headlines the
         message; it reuses only the where/jump/Details part. */
      if (!opts.omitMessage) box.appendChild(m);
      var fileId = (err && err.fileId) || currentId || null;
      var srcText = null;
      if (err && err.fileId) {
        var fe = LIBRARY.filter(function (x) { return x.id === err.fileId; })[0];
        if (fe) srcText = (typeof sessionOverrides !== "undefined" && sessionOverrides[err.fileId]) || fe.source;
      }
      if (srcText == null) srcText = src;
      if (err && err.csLine) {
        var where = document.createElement("div");
        where.className = "eline ewhere ejump";
        where.textContent = (fileId ? fileId + " · " : "") + "line " + err.csLine + " — tap to jump there";
        where.setAttribute("role", "button");
        where.tabIndex = 0;
        box.appendChild(where);
        m.classList.add("ejump");
        var jump = function () { jumpToErrorLine(err); };
        m.addEventListener("click", jump);
        where.addEventListener("click", jump);
        where.addEventListener("keydown", function (ev) {
          if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); jump(); }
        });
      }
      var det = document.createElement("details");
      det.className = "edetails";
      var sum = document.createElement("summary");
      sum.textContent = "Details";
      det.appendChild(sum);
      var hasDetails = false;
      if (srcText != null && err && err.csLine) {
        var lineText = String(srcText).split("\n")[err.csLine - 1];
        if (lineText != null) {
          var trimmed = lineText.replace(/\t/g, "  ").trim();
          var pre = document.createElement("pre");
          pre.className = "ecode";
          var cpos = -1, span = 1;
          if (err.csCol && err.csCol > 0) { cpos = err.csCol - 1; span = err.csToken ? String(err.csToken).length : 1; }
          else if (err.csToken) { var ti = trimmed.indexOf(String(err.csToken)); if (ti >= 0) { cpos = ti; span = String(err.csToken).length; } }
          var caret = "";
          if (cpos >= 0) { for (var ci = 0; ci < cpos; ci++) caret += " "; for (var cj = 0; cj < Math.max(1, span); cj++) caret += "^"; }
          pre.textContent = trimmed + (caret ? "\n" + caret : "");
          det.appendChild(pre);
          hasDetails = true;
        }
      }
      if (err && (err.expected || err.found)) {
        var ef = document.createElement("div");
        ef.className = "eef";
        ef.textContent = (err.expected ? "Expected: " + err.expected : "") + (err.expected && err.found ? "  ·  " : "") + (err.found ? "Found: " + err.found : "");
        det.appendChild(ef);
        hasDetails = true;
      }
      if (err && err.hint) {
        var h = document.createElement("div");
        h.className = "ehint";
        h.textContent = "Likely fix: " + err.hint;
        det.appendChild(h);
        hasDetails = true;
      }
      if (hasDetails) box.appendChild(det);
      return box;
    }
    function showError(err, src) {
      outEl.appendChild(buildErrorBox(err, src));
    }

    function renderOutcome(outcome, opts) {
      if (typeof recordRun === "function") recordRun("done", outcome, null, { dialog: (opts && opts.dialogLog) || [] });
      var ok = document.createElement("p");
      ok.className = "status-line ok";
      ok.textContent = "Run finished — " + outcome.results.map(function (r) { return r.target; }).join(", ") + ".";
      outEl.appendChild(ok);

      /* Cast warnings (Decision 7): a lossy cast (a truncation to
         int) still runs, but its warning is shown here in the run
         output, under the result line — and kept on the run
         record — naming the cast, the source value, the target
         type, and what was lost. */
      /* Decisions 18a/18b: what the human decided mid-run, in
         the output and the run record — connector answers and
         skipped steps, so the run stays reproducible. */
      (outcome.askLog || []).forEach(function (a) {
        var ap = document.createElement("p");
        ap.className = "status-line";
        ap.textContent = "ask." + a.name + " = " + display(a.answer) + (a.source === "connector" ? " (answered at the connector step" + (a.step ? " " + a.step : "") + ")" : " (collected up front)");
        outEl.appendChild(ap);
      });
      (outcome.exceptionLog || []).forEach(function (x) {
        var xp = document.createElement("p");
        xp.className = "status-line";
        xp.textContent = "Step " + x.step + " skipped after an error" + (x.error ? ": " + x.error : "") + " — its artifacts are nul.";
        outEl.appendChild(xp);
      });
      (outcome.warnings || []).forEach(function (w) {
        var wp = document.createElement("p");
        wp.className = "status-line";
        wp.style.cssText = "color:var(--err-ink);font-weight:600";
        wp.textContent = w;
        outEl.appendChild(wp);
      });

      if (outcome.trace && outcome.trace.length) renderTrace(outcome.trace);

      outcome.results.forEach(function (r) {
        var t = document.createElement("div");
        t.className = "run-target";
        var strong = document.createElement("strong"); strong.textContent = r.target;
        t.appendChild(strong);
        t.appendChild(document.createTextNode(" outputs"));
        outEl.appendChild(t);
        r.outPorts.forEach(function (p) {
          var block = document.createElement("div");
          block.className = "out-block";
          var h3 = document.createElement("h3");
          h3.textContent = p.name;
          var ts = document.createElement("span"); ts.className = "ptype"; ts.textContent = p.type;
          h3.appendChild(ts);
          block.appendChild(h3);
          block.appendChild(renderValue(r.bundle[p.name]));
          outEl.appendChild(block);
        });
      });
    }

    /* Step trace, with Decision 21 loops: a loop is one trace
       entry, collapsed, expanding to its turn-by-turn iteration
       list; each iteration expands to its variables and body
       steps (nested loops recurse). A failed iteration is
       highlighted and open. Instance labels (Decision 16) show
       which pipp instance a step belongs to. */
    function renderTrace(trace) {
        var h = document.createElement("div");
        h.className = "run-target";
        h.textContent = "Steps";
        outEl.appendChild(h);
        outEl.appendChild(traceList(trace));
    }
    function traceList(records) {
        var ul = document.createElement("ul");
        ul.className = "step-list";
        (records || []).forEach(function (rec) { ul.appendChild(traceItem(rec)); });
        return ul;
    }
    function traceItem(rec) {
          var li = document.createElement("li");
          if (rec.target === "loop") li.className = "loop-trace";
          var dot = document.createElement("span");
          dot.className = "sdot " + rec.status;
          dot.setAttribute("aria-hidden", "true");
          var nm = document.createElement("span"); nm.className = "sname";
          nm.textContent = rec.target === "loop" ? (rec.label || rec.step) : rec.step;
          var tg = document.createElement("span"); tg.className = "starget";
          tg.textContent = rec.target === "loop"
            ? "loop · " + (rec.iterations ? rec.iterations.length : 0) + " iteration" + ((rec.iterations || []).length === 1 ? "" : "s")
            : rec.target ? "→ " + rec.target : "assigned";
          var stTxt = document.createElement("span"); stTxt.className = "step-status-text";
          stTxt.textContent = rec.status === "done" ? "Done" : rec.status === "failed" ? "Failed" : rec.status === "paused" ? "Paused" : "Skipped";
          li.appendChild(dot); li.appendChild(nm); li.appendChild(tg); li.appendChild(stTxt);
          if (rec.instanceLabel && rec.target !== "loop") {
            var inst = document.createElement("span"); inst.className = "starget";
            inst.textContent = rec.instanceLabel;
            li.appendChild(inst);
          }
          if (rec.target === "loop" && rec.iterations) {
            var det = document.createElement("details");
            det.className = "loop-iterations";
            if (rec.status === "failed" || rec.status === "paused") det.open = true;
            var sum = document.createElement("summary");
            sum.textContent = (rec.loopName ? "prev." + rec.loopName + "[i] · " : "") + "turn by turn";
            det.appendChild(sum);
            var iul = document.createElement("ul");
            iul.className = "step-list iteration-list";
            rec.iterations.forEach(function (it) {
              var ili = document.createElement("li");
              if (it.status === "failed") ili.className = "iteration-failed";
              var idet = document.createElement("details");
              if (it.status === "failed") idet.open = true;
              var isum = document.createElement("summary");
              var varText = Object.keys(it.vars || {}).map(function (k) {
                var v = it.vars[k];
                return k + " = " + (v && typeof v === "object" ? JSON.stringify(v) : display(v));
              }).join(", ");
              isum.textContent = "Iteration " + it.index + (it.status === "failed" ? " — failed" : "") + (varText ? " · " + varText : "");
              idet.appendChild(isum);
              if (it.steps && it.steps.length) idet.appendChild(traceList(it.steps));
              ili.appendChild(idet);
              iul.appendChild(ili);
            });
            det.appendChild(iul);
            li.appendChild(det);
          }
          if (rec.status === "failed" && rec.error && rec.target !== "loop") {
            var det2 = document.createElement("details");
            var sum2 = document.createElement("summary");
            sum2.textContent = rec.error.message;
            var detBody = document.createElement("div");
            detBody.textContent = "Failed in " + rec.target + (rec.error.csLine ? ", line " + rec.error.csLine + " of that file" : "") +
              (rec.error.stage ? " (" + rec.error.stage + " error)" : "") +
              (rec.error.hint ? " Likely fix: " + rec.error.hint : "") +
              ". Fix the mapp and re-run — steps before this one don't need to change.";
            det2.appendChild(sum2); det2.appendChild(detBody);
            li.appendChild(det2);
          }
          return li;
    }

    function renderValueRaw(v) {
      var box = document.createElement("div");
      if (Array.isArray(v)) {
        box.className = "out-val";
        if (!v.length) { box.innerHTML = "<span class='empty-note'>empty list</span>"; return box; }
        if (v.every(function (x) { return x && typeof x === "object" && !Array.isArray(x); })) {
          var keys = [];
          v.forEach(function (row) { Object.keys(row).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); }); });
          var table = document.createElement("table");
          table.className = "rows";
          var thead = document.createElement("tr");
          keys.forEach(function (k) { var th = document.createElement("th"); th.textContent = k; thead.appendChild(th); });
          table.appendChild(thead);
          v.forEach(function (row) {
            var tr = document.createElement("tr");
            keys.forEach(function (k) {
              var td = document.createElement("td");
              td.textContent = row[k] === undefined ? "" : display(row[k]);
              tr.appendChild(td);
            });
            table.appendChild(tr);
          });
          box.appendChild(table);
          return box;
        }
        if (v.every(function (x) { return !x || typeof x !== "object"; })) {
          var ul = document.createElement("ul");
          ul.className = "scalars";
          v.forEach(function (x) { var li = document.createElement("li"); li.textContent = display(x); ul.appendChild(li); });
          box.appendChild(ul);
          return box;
        }
        var pre = document.createElement("div");
        pre.className = "mono";
        pre.style.whiteSpace = "pre-wrap";
        pre.textContent = JSON.stringify(v, null, 1);
        box.appendChild(pre);
        return box;
      }
      box.className = "out-val scalar";
      box.textContent = display(v);
      return box;
    }

    /* Formatted viewer (Dec 14, 2026): nested results (class
       instances, lists, rows) render as the foldable coloured
       tree from js/18, with the previous view kept as Raw.
       Scalars render exactly as before. */
    function renderValue(v) {
      if (typeof valueViewer === "function" && typeof isNestedValue === "function" && isNestedValue(v))
        return valueViewer(v, renderValueRaw(v));
      return renderValueRaw(v);
    }

    /* ---------------- wiring ---------------- */
    editorEl.addEventListener("input", function () { onEditorChange(false); });
    editorEl.addEventListener("keydown", function (e) {
      if (e.key === "Tab") {
        e.preventDefault();
        var s = editorEl.selectionStart;
        editorEl.setRangeText("  ", s, editorEl.selectionEnd, "end");
        onEditorChange(false);
      }
    });
    $("resetBtn").addEventListener("click", function () {
      if (!currentId) return;
      delete sessionOverrides[currentId];
      var e = LIBRARY.filter(function (x) { return x.id === currentId; })[0];
      if (!e) return;
      /* Step 15 (§10.1.4): for a shipped file, Reset source returns
         to the CURRENT shipped source — the seed source built into
         this artifact version (starterBaseSources) — not the saved
         originalSource, which may be an older build's shipped
         source. For a user-created file, Reset keeps its meaning:
         back to its as-created source. Either way the reset text
         is a fresh edit: onEditorChange turns it into a draft and
         the saved-library write-through commits it as the next
         version. */
      var shippedSrc = (typeof starterBaseSources !== "undefined") ? starterBaseSources[currentId] : undefined;
      var isShipped = typeof shippedSrc === "string";
      editorEl.value = isShipped ? shippedSrc : (e.originalSource || e.source);
      onEditorChange(false);
      if (typeof setLibraryNotice === "function") {
        setLibraryNotice(isShipped
          ? currentId + " reset to the shipped version in this build — the source now in the editor is the one that ships with this version of the app."
          : currentId + " reset to its as-created source.");
      }
    });
    $("runBtn").addEventListener("click", function () { doRun(false); });
    if ($("freshRunBtn")) $("freshRunBtn").addEventListener("click", function () { doRun(false, { freshPrev: true }); });
    $("runParmBtn").addEventListener("click", function () { doRun(true); });
    parmBox.addEventListener("input", function () {
      if (currentFile && currentFile.kind === "parm") { /* parm box mirrors editor; leave */ }
    });

    openEntry("cards.validate_cards");
