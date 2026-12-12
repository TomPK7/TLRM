# Spec amendment — `sys` namespace and the emitter non-leak rule

Date: 2026-11-30. Status: decided by Tom in chat, to be folded into the next
spec version (v0.6). The v0.5 baselines (Mapps Spec v0.5, CShort Syntax Spec
21 pp., frozen 2026-11-28 in `phase-0-baseline/`) are **not** edited; this
amendment is the versioned record until v0.6 is written.

## Decision 1 — the base framework namespace is `sys`

- The framework of library methods for abbreviated code, adapters, mapps
  and record/template things lives under the namespace **`sys`**.
  Examples: `sys.str.split`, `sys.lst.add`, `sys.str.format`.
- `sys` was chosen over `base`, `core`, `std`, `bcl`, `frm`, `brick`,
  `prim`, `tlkit` and `tlbx`. Deciding reasons:
  - Two letters, a palindrome, symmetrical to type — the fastest possible
    name to type on every method call. Typing friction is a first-class
    requirement for TLRM ("type less, run more"), not a nice-to-have.
  - It models C#'s `System` namespace.
  - Search is not a blocker: the namespace is found in context, paired
    with the product name ("TLRM sys", "CShort sys"), not searched bare.
  - `tlbx` was rejected on search grounds: tlbx.ai is an existing dev
    tool in the same space.
- The ".NET subset" framing of the framework was a rough description, not
  a hard definition. The framework is the abbreviated-code layer for
  mapps, adapters and record/template things, and it will grow well
  beyond the 11 host methods.
- Supersedes the class-templates v2 design note (2026-11-30) on this
  point only: that note says `base`; the namespace is now `sys`.
  Everything else in that note is unchanged and still parked.
- The boundary definition in
  `hidden_files/tlrm-underlying-vs-exposed-2026-11-30/README.md` was
  updated the same day: all `base.*` references there are now `sys.*`.

## Decision 2 — emitter rule: no namespace name may leak into generated code

**Rule: no CShort namespace name — and `sys` in particular — may ever be
emitted into generated code as an identifier.**

This exists because `sys` collides with a real name in one target:
Python's `sys` standard-library module (`import sys` — `sys.argv`,
`sys.exit`, …). The rule makes the current behaviour a requirement, not
an accident.

- The transpiler must rewrite every `sys.*` call to that target's native
  spelling, and must never emit a `sys` class, module, import, helper,
  variable or function name in any target. Today that already holds:
  `sys.str.split` / `txt.split(" ")` becomes `txt.split(" ")` in
  JavaScript and Python, `new List<string>(txt.Split(" "))` in C#, and
  `new ArrayList<>(Arrays.asList(txt.split(" ")))` in Java — no `sys`
  identifier appears in any of them.
- A generated Python file must never contain `import sys` (or any other
  `sys` binding) as a result of a CShort `sys.*` call. If a future emitter
  ever needs a Python helper, it must use a name that cannot collide with
  the stdlib — never `sys`.
- The same applies in the other targets: no emitted `sys` identifier in
  C# (where `System` is the root namespace), Java, or JavaScript.
- Generalised: no underlying name (`Cs`, `sys`, the host dispatch
  machinery) is ever a CShort-visible or generated-code-visible
  identifier unless it is pure syntax or a library mapp. This is the same
  rule as the boundary definition's rule that nothing underlying is
  directly callable from CShort, applied to the emitters.
- **Test for it:** the golden / executed transpiler tests must include a
  check that no generated output for any target contains a `sys`
  identifier introduced by a `sys.*` call. If an emitter change
  introduces one, the test fails and the change does not ship.

## Decision 3 — class thing: `cls`, split-definition, declaration required

Decided 2026-11-30, at Tom's confirmation. Supersedes the class-templates
v2 note (2026-11-30) on the file-kind question: the kind is **`cls`
(class)**, not `rcd` (record) and not `template`/`tmpl`.

- **Split definition.** A class file is a declaration, written much like
  an abstract class or an interface: it lists the fields (data, with
  types and optional defaults) and declares the methods (name, ports,
  out ports — signatures only, **no bodies**). Each declared method is
  implemented by its own mapp file (e.g. `cards.Card.label`), one method
  per file, keeping "every micro app is a single method".
- **Declaration required.** A method can only be called on a class (in
  the shorthand form) if the class file declares it. If it is not
  declared, the shorthand is a check-time error with a line number,
  naming the missing declaration. This is what makes the shorthand
  checkable, and what gives the Library a single place to read "what can
  a Card do?". *Refined by Decision 5 (2026-12-02): declaration is
  required only where the class's access modifier says so — `pri` /
  `pro` / `itl` classes require it, `pub` classes (the default) do
  not, and both spellings are gated the same way.*
- **Method = mapp with receiver as first port.** A method must always
  have access to an instance of its class, so it always takes one as its
  first in port (`in ths cards.Card`). A method with no receiver is not
  a method — it is a plain mapp (factory, helper), callable only in the
  plain form.
- **One call, two spellings.** `card.label()` (shorthand) desugars to
  `cards.Card.label(card)` (plain form): the receiver is omitted in the
  shorthand because it is already there, and is passed explicitly in the
  plain form as the first argument. The shorthand is not a different
  dispatch or a special case — it is the receiver inferred from the
  thing before the dot. The checker and transpiler only understand the
  plain form; the shorthand is rewritten to it first. This generalises
  to `sys` for free: `txt.split(" ")` desugars to `sys.str.split(txt,
  " ")`, resolved by (receiver type, method name), with no method name
  special-cased.
- **No inheritance in v1.** A class file is a single flat declaration.
  The abstract-class shape does not imply extension; that is explicitly
  out of scope for now.
- **`get` computed fields stay reads**, not calls (`card.is_expensive`,
  no parens). The shorthand is for calls only.

## Decision 4 — class/method file syntax: `ns` carries the class, `use mapp` in the class, overloads in one file

Decided 2026-12-01, at Tom's confirmation. Alpha-only throughout; no
`->`, no symbols. No `ext cls` line anywhere.

- **Class file.** `ns <namespace>` + `cls <name>`. Fields as `in` lines
  (types, optional defaults). Methods as `use mapp <name>` lines — a
  reference, not a definition: the class file points at a mapp, the
  signature lives in the mapp file, so there is only one copy of the
  ports to maintain. `get` computed fields as `get <name>` + a `ret`
  line. Example:
  ```
  ns cards
  cls Card
    in name str
    in cost int = 0
    use mapp label
    get is_expensive
      ret cost gte 100
  ```
- **Method mapp file.** The `ns` line carries the class context:
  `ns <namespace> <class>`, so the full name is
  `<namespace>.<class>.<mappname>` and that is also how it is called in
  the plain form (`cards.Card.label(card)`). No `ext cls` line — the
  class name on the `ns` line is the link, and the file's context is
  what makes `ths` accessible: inside the file, `ths` is an instance of
  the class named on the `ns` line, implied, never listed as a port.
  Example:
  ```
  ns cards Card
  mapp label
    out label str
    ...
  ```
- **Nested namespaces later.** Alpha-only separator `dt` ("dot"):
  `ns mynamespace dt mysubspace myclass` = namespace
  `mynamespace.mysubspace`, class `myclass`. Parser rule: `ns`
  <namespace parts separated by `dt`> <class>; the last token is
  always the class, the tokens before it are always the namespace.
  Ordinary (non-method) mapps keep the `ns` line as just the namespace.
- **Overloads — mandated in a single file.** One file per mapp name,
  unique filename, tiny. All overloads of a mapp live in that one file
  as multiple `mapp <name>` blocks with the same name and different
  `in` ports (different count, types, or both); `ths` is implied by the
  `ns` line in every block. The checker matches a call's argument
  types/counts against the overloads in that file; if two both match,
  that is a check-time error (ambiguous call), not a silent pick. If
  none fits, the error lists the overloads that do exist. Resolution
  order for close types (e.g. `int` against `num`) is a checker-design
  detail to specify when the checker is built ("exact match first, then
  compatible, then error"), not a file-format question.

## Decision 5 — access modifiers on classes: `pub` / `pri` / `pro` / `itl`, default `pub`, both spellings gated the same way

Decided 2026-12-02, at Tom's confirmation. Refines Decision 3's
"declaration required": declaration is required only where the class's
access modifier says so. All four access keywords already exist in the
CShort spec (`pub` public, `pri` private, `pro` protected, `itl`
internal); this decision gives them a job on the `cls` line, from the
start, even where two of them act the same way for now — because
inheritance and interfaces are coming soon, and the keywords need to
mean something stable when they arrive.

- **Syntax:** the modifier goes on the class line, before `cls`:
  `pub cls Card`, `pri cls Card`, `pro cls Card`, `itl cls Card`.
  A class line with no modifier means `pub` — that is the default,
  so existing files (including `cards.Card`, written as plain
  `cls Card`) stay open with no edit.
- **Standardisation rule: both spellings are gated the same way,
  always.** The shorthand (`card.label()`) and the plain form
  (`cards.Card.label(card)`) enforce the same check, in the
  interpreter and in the transpiler alike. No spelling is a backdoor
  around the other. (This fixes the inconsistency found Dec 1, where
  the interpreter's shorthand checked the `use mapp` declaration but
  its plain form and the transpiler's shorthand did not.)
- **The mapp file always states its class.** `ns <namespace> <class>`
  on the method mapp file, `ths` implied — unchanged. No mapp can
  attach to a class silently; the attachment is always written down
  in the mapp file. The modifier only decides whether the *class*
  file also has to agree.
- **`pub` (public) — open extension.** Any mapp whose file says
  `ns <namespace> <class>` is callable on the class, in both
  spellings, with no `use mapp` line needed. The class file's
  `use mapp` lines become a listing, not a gate: the checker warns
  if one points at a mapp that does not exist, but does not block a
  mapp that is not listed. Primitives (`str`, `lst`, `row`) and all
  `sys.*` types are `pub` by definition — no declaration file
  needed, which resolves the asymmetry that started this thread.
- **`pri` (private) — closed extension.** A mapp is callable on the
  class only if the class file declares it with `use mapp`. A mapp
  without that line is a check-time error naming the missing
  declaration, in both spellings and both back ends. The only way in
  is to edit the class file: add the `use mapp` line, or change the
  modifier to `pub`.
- **`pro` (protected) — same class + subclasses.** Defined now,
  enforced in part now: until inheritance exists there are no
  subclasses, so `pro` currently acts like `pri` for extension
  (declaration required), with its own error wording naming
  `pro`. When inheritance lands, `pro` methods/extension are
  available to subclasses as well as to the class itself, and are
  not available to unrelated callers. Do not collapse `pro` into
  `pri` in the code — keep the distinct modifier and the distinct
  error, so the behaviour can widen without renaming anything.
- **`itl` (internal) — same library.** Defined now, enforced in part
  now: `itl` currently acts like `pri` for extension (declaration
  required), with its own error wording naming `itl`. When the
  library/sharing model distinguishes "inside this library" from
  "imported from outside", `itl` means visible and extensible only
  inside the library it is declared in — not to imported/shared
  copies. Keep the distinct modifier and error for the same reason
  as `pro`.
- **Scope of v1: extension only, not use.** The modifier controls
  whether a new mapp can be *added* to the class without a
  declaration. It does not control construction (`new`), taking the
  class as a port type, or reading its fields — anyone can do those,
  for any modifier. Field-level modifiers are a separate decision,
  not smuggled in here.
- **Affordance, not security.** All code is available to the user
  for modification; a user who wants to extend a `pri` class can
  edit the class file. The modifier makes the author's intent
  visible and makes working against it a deliberate edit, not an
  accidental mapp in another namespace.
- **Breaking-change rule.** `pri` → `pub` is safe (only opens).
  `pub` → `pri` breaks every extension that relied on the open
  rule — their calls become check-time errors — so a modifier
  change is a breaking change, like reordering a mapp's ports,
  with a version bump and a warning in the Library UI. The Library
  shows the modifier as a badge on the Classes subtab.
- **Transpiler.** Emit the modifier where the target supports it
  (C#, Java: `public` / `private` / `protected`; Python: leading
  underscore convention + comment; JavaScript: approximate where
  possible). The modifier's primary job is in the interpreter and
  the checker; the transpiler preserves the intent where it can.
  The emitter non-leak rule (Decision 2) still holds.
- **Next: inheritance and interfaces, soon.** Tom wants both soon:
  they make classes more useful and easier to keep short. Access
  modifiers are the groundwork for them — `pro` gains its
  subclasses, `pub`/`pri` methods are inherited or not on the same
  rule as their extension rule, and interfaces will use the same
  modifier vocabulary. No inheritance or interface work is started
  by this decision; it only fixes the modifier meanings so that
  work does not have to rename them.

## Decision 6 — list operations: `app` / `prp` / `pop` / `pul` (locked 2026-12-02)

Decided 2026-12-02, at Tom's confirmation ("lets lock in app/prp/pop/pul").
The four list operations are a 2×2 — add vs remove, end vs front:

| | Add | Remove (returns it) |
|---|---|---|
| **End** | `app` — `items app x` (desktop `items[] += x`) | `pop` — `last = items pop` |
| **Front** | `prp` — `items prp x` | `pul` — `first = items pul` |

- `psh` is dropped: Tom's `psh` was a goof for the remove-first operation,
  and `psh` as push (add to end) is a duplicate of `app`. `app` + `pop`
  is the stack: `app` pushes, `pop` pops.
- `pul` (pull) was chosen over `shf` (from JS `shift`) for the remove-first
  keyword: `shf` has no exact keyword conflict, but sits visually next to
  the bit-shift operators `shl` / `shr` / `sru` and could be misread at a
  glance. `pul` has no conflict and no near-neighbour, and pairs plainly
  with `pop` in English: `pop` pulls from the end, `pul` pulls from the
  front. None of `app` / `prp` / `pop` / `pul` conflicts with an existing
  CShort keyword.
- Note: `pop` with an index already covers the front case
  (`items pop 0` removes the first item), so `pul` is a shortcut for
  `pop 0`, the way `app` is a shortcut for "add at the end".

## Decision 7 — casting: `as`, any-to-any principle, full cast table (locked 2026-12-02)

Decided 2026-12-02, at Tom's confirmation ("Lets do it!"). The open
items recorded in the earlier draft of this section (failed-cast
semantics, the Perl-inspired any-string-to-number idea, the string
encoding) are all decided below. Nothing in this section is open
except the overflow sub-point, noted as open with a recommendation.

- **General principle (locked):** casting should let users cast any
  type to any type in a way that makes sense. The principle guides
  the cast table, not just the specific str/num/bln cases. A cast is
  a *semantic* conversion — the converted value still means the same
  thing, in another type's terms. It is not a reinterpretation of
  bytes, and it is not parsing in disguise: parsing mapps convert a
  string *representation* to a value (`"3"` → 3, a CSV line → a
  row); casts convert a *value* where the types overlap.
- **Syntax (locked):** `as` is context-sensitive, as the Guide
  already settles it — assignment in statements, cast in
  expressions. One token, two positions, one AST node. Mobile
  (alpha) spelling is `x as type`; Desktop spelling is
  `(type) x` (C#'s form, Tom's leaning). Both spellings parse to
  the same Cast node, in interpreter and transpiler alike.
  Assignment: `name as value` (left side a bare identifier,
  right side a value). Cast: `value as type` (right side a type
  name — type names are reserved, so a variable cannot be named
  `num`). The invented `cst` keyword stays dropped as unneeded.
- **Chained `as` (locked):** Tom likes the chained form
  `myvar as mystring as int` — short and easy to type, even if it
  takes a second to parse. It works under the rule above:
  `myvar as …` is assignment (statement level), `mystring as int`
  is a cast (expression level, right side a type name), so the
  line reads `myvar = (mystring as int)`. Desktop spelling is
  `myvar = (int) mystring` — same AST, two spellings.
- **Cast table (locked).** `num` means the numeric type; `int`
  means the integer type. "Display form" is the interpreter's
  existing display coercion (what `"Count " + 5` already does).

  | Cast | Meaning | Lossy? |
  |---|---|---|
  | `str as bln` | False when the string is empty, true otherwise — including `"false" as bln` → `tru`. | — |
  | `str as num` | Parse decimal numeric text matching `/^-?\d+(\.\d+)?$/` (the same pattern `csvField` uses). `"3" as num` → `3` (integer, not `3.0`); `"3.5" as num` → `3.5`; `"-2" as num` → `-2`. | Warn + truncate when the target is `int` (see `str as int`). |
  | `str as int` | Parse as `str as num`, then truncate toward zero: `"3.7" as int` → `3`, `"-3.7" as int` → `-3`. | Warn on truncation (fraction dropped). |
  | `num as num` / `int as num` | Identity (widening). | — |
  | `num as int` | Truncate toward zero: `3.7 as int` → `3`. | Warn on truncation. |
  | `num as str` | Display form: `3 as str` → `"3"`, `3.7 as str` → `"3.7"`. | — |
  | `num as bln` | `0` → `fal`, anything else → `tru`. | — |
  | `bln as str` | `tru as str` → `"true"`, `fal as str` → `"false"`. | — |
  | `bln as num` | `tru as num` → `1`, `fal as num` → `0`. | — |
  | `lst as bln` | Empty → `fal`, non-empty → `tru` (same "is there anything here?" rule as strings). | — |
  | `lst as str` | Display form, e.g. `"[a, b]"`. | — |
  | `row as str` | Display form of the row's fields. | — |
  | `any as str` | Display form, always works. | — |

  Not in this table, not in v2: `row as <class>` / `<class> as row`
  (checked row↔class conversion) — a separate decision, not
  smuggled in here. `str as num` is NOT length (decided earlier in
  this section: length is `.len`, and `"3" as num` must be `3`,
  not `1`).
- **Failed cast (locked): error, not `nul`.** A cast with no
  sensible value is a run-time error naming the value and the
  target type, e.g. `"abc" as num` → `"abc" cannot be read as
  num`. A bad CSV field is a diagnostic, not a silent `nul` that
  fails three steps later. The checker may additionally flag a
  literal non-numeric string at check time (`"abc" as num` in
  source); that is a bonus, not required — the run-time error is
  the requirement, since the value is usually a variable.
- **Lossy-cast warnings (locked): in the run output.** A cast
  that loses information still works, but it logs a warning in
  the run output — the Run panel, under the result, and in the
  run record / run history (latest 12), next to the result and
  any errors. Not an error, not silent. Each warning names the
  cast, the source value, the target type, and what was lost,
  e.g. `3.7 as int → 3 (fraction .7 dropped)`. The interpreter
  warnings are required in v2. Transpiled-target warnings are
  best-effort in v2 (emit a console/stderr warning where trivial);
  if a target cannot warn, that is a named known gap, not parity.
- **Overflow (one sub-point still open, with a recommendation):**
  Tom's rule was "truncate if necessary and log a warning if the
  string could be too long for the numeric type". Truncation
  (fraction dropped) is covered above. What an *overflowing*
  value does — e.g. `"12345678901234567890" as int` — is not
  decided: recommendation is a run-time error naming the value
  and target type (a clamped value would be a silent wrong
  number), with the warning rule applying only to truncation.
  The builder must state which it implemented and prove it with
  a case; do not silently clamp.
- **String encoding (locked): a TLRM string is a sequence of
  Unicode scalar values (codepoints).** That is the source of
  truth for any operation needing "the value of a character"
  (case conversion, hashing, etc.). Storage encoding (UTF-8 /
  UTF-16 in a target) is an implementation detail; the codepoint
  is the definition. **Indexing gives a full character (one
  codepoint), not a code unit** — `txt[0]` on `"😀"` is the whole
  emoji, `txt.len` is `1` for it, in every target. Emitters must
  use codepoint APIs where storage is UTF-16: JS `[...str]` /
  `codePointAt`, C# `Rune` / `ConvertToUtf32` /
  `string.EnumerateRunes()`, Java `codePoints()` /
  `codePointAt`, Python `ord` / direct iteration (already
  codepoints). This is what makes the codepoint definition real:
  Python and C#/Java agree on the *value* of every character
  (verified Dec 2: `é` is 233, `€` is 8364, `😀` is 128512 in
  Python; C#/Java store `😀` as the surrogate pair 0xD83D /
  0xDE00 and must combine them to get 128512 back), and they
  agree on length and indexing only for BMP characters — above
  U+FFFF a naive `str[i]` in a UTF-16 target returns half a
  character and a length of 2. The codepoint rule closes that
  trap.
- **Unique number per string (locked: mathematically possible,
  NOT a cast).** The codepoint sequence can encode a unique
  number (positional notation, base 1,114,112 — `"ab"` →
  `97 × 1,114,112 + 98` = 108,068,962), but the number grows by
  ~×1.1M per character: 3 chars already reach ~1.2×10¹⁴, 4 chars
  exceed 64-bit, 5 chars exceed a double's exact-integer range.
  It is not a `num`, `int`, or `lng` for any real string, and
  would need a big-integer type TLRM does not have. It must
  NOT be what `str as num` does. If a numeric fingerprint is
  wanted, that is a named library mapp (`sys.str.hash`, defined
  algorithm over the codepoint sequence, fixed size, lossy, with
  stated collision behaviour) — a follow-up, not a v2 seed file.
  If certain identity is wanted, the string itself is already
  its own unique identifier.
- **Perl-inspired any-string-to-number (locked: not built).**
  Tom's idea came from Perl, where `"aaa"++` yields `"aab"`
  (alphanumeric increment via ASCII values). That operation is
  not a cast — it is a string operation returning a string — and
  Tom confirmed Dec 2 it does not need to be implemented. The
  Perl-style increment (`sys.str.inc`) and the byte-reinterpret
  cast are both parked as follow-ups, not v2 scope. Parsing
  remains a mapp: representation → value stays in `parse` /
  `sys.str.*`, and casts stay semantic value → value.

## What this does not change

- No code was changed by this amendment. The built-in host methods are
  still present in the artifact; the migration to `sys.*` library files
  (library equivalents first, starters move, checker warns, then host
  dispatch is removed) is the path in the boundary note, and it has not
  started.
- The object-method shorthand (`mytext.split(...)`) remains a future
  generalized library feature, deferred.
- The record/template file-kind name is decided: it is `cls`
  (Decision 3). The line below that said it was undecided is stale
  and superseded — do not re-add it.

## As-built: nested namespaces (Dec 12, 2026)

Decision 4's "nested namespaces later via `dt`" is built. The
frozen v0.5 baselines are untouched; this note records what
shipped.

- **Declaration.** `dt` (or a dot) joins namespace segments at
  any depth: `ns a dt b`, `ns a dt b dt c`, `ns a.b`. A class
  file is `ns a dt b` + `cls Card` → `a.b.Card`. A method mapp
  states its class as the one last space-separated word:
  `ns a dt b Card` + `mapp label` → `a.b.Card.label`. That
  space/`dt` distinction is the whole disambiguation: `ns a dt b`
  + `mapp foo` is the plain mapp `a.b.foo`, never a method on a
  class `b`. A class word on a cls file's `ns` line, a trailing
  `dt`, and extra space-separated words are check errors naming
  the rule. Segment names are case-sensitive and may mix case
  (Decision 8); `ns`/`dt` syntax is case-insensitive.
- **Resolution (Tom, Dec 12).** An unqualified call checks the
  calling file's own namespace first, then its parent, up the
  chain, then `user` last: from `a.b.c`, `a.b.c.name`, then
  `a.b.name`, then `a.name`, then `user.name`. The nearest
  definition shadows farther ones. A partially qualified call
  tries the name exactly as written first (preserving the
  pre-nesting meaning), then relative to the caller's namespace
  chain, then under `user` — `b.helper()` inside `a` reaches
  `a.b.helper` when no exact `b.helper` exists. There is no
  suffix guessing: `x.a.b.helper()` never means `a.b.helper`.
  A name found nowhere on the chain is a check error naming the
  candidates and the namespaces checked. Fully qualified calls,
  shorthand dispatch, overloads, and constructors are unchanged
  in form and work nested (`a.b.foo(...)`, `a.b.Card` port
  types, `new a.b.Card(...)`, `card.label()`).
- **`sys` stays single-level.** Only the method form
  `ns sys <Class>` may use it; `ns sys dt x`, a plain mapp/pipp
  in `sys`, and a cls declared in `sys` are check errors. This
  protects the emitter non-leak rule above: no generated code
  carries a standalone `sys` identifier, nested files included
  (scanned in the golden tests).
- **Identity and storage.** The internal full name is the dotted
  path; the file name follows the content (auto-rename on an
  `ns`/name edit, collision refusal naming the taken full id).
  Renaming preserves the file's nature — a plain file renamed to
  `a.b.c` stays plain nested, a method renamed to `a.b.c` keeps
  class `b` — because the dotted form alone cannot say which it
  is; converting plain ↔ method is an `ns`-line edit. Paths nest
  (`library/a/b/foo.mapp`, `library/a/b/Card/label.mapp`), and
  bundles, sync, library export/import, and sharing carry nested
  names; sync reads a file's identity from its header (cls files
  included) with the path as fallback. Shipped-seed auto-merge
  is unaffected. Existing files, saved libraries, and bundles
  are unchanged.
- **Library UI.** Nested files show short name plus an `a.b`
  badge (full name in the tooltip; search matches the full
  name). `+ New` accepts `a.b.my_mapp` / `a.b.Card` and writes
  the `ns a dt b` header. Library export groups by full
  namespace, so `a.b` and `a.c` are separate checkboxes.
  Autostyle applies the namespace style per segment, keeps
  namespace/class roles in dotted chains and port types, and
  converts the `ns` line between `dt` and dot forms without
  touching segment names.
- **Transpiler shape.** The namespace path is the qualifier
  path. C#: parent segments become the namespace, the last
  segment the wrapper class (`a.b.foo` → `namespace a { class b
  { foo } }`, called `a.b.foo`; `a.b.c.foo` → `namespace a.b {
  class c }`). Java: parent segments become the package, last
  segment the wrapper class (`package a; public class b`).
  Python/JS flatten with underscores, as single-level emission
  already did (`a_b_foo`, `a_b_Card_label`, `a_b_Card_make`).
  Single-segment namespaces emit exactly as before — no
  namespace/package line, wrapper class is the segment.
