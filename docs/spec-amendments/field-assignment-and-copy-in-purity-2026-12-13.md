# Field assignment + copy-in purity — Dec 13, 2026

Design decision by Tom, built the same day. To be folded into spec
v0.6; the v0.5 baselines are not edited.

## The decision

Tom's words, in substance: use the field-assignment syntax
(`gameState.players[i].name as …`) generally; keep purity by having
mapps copy in ports by default, without `wth`; `wth` still works for
copying classes explicitly; class instances in scope may be modified
freely. Objects are passed as copies / new instances.

Before this, lists mutated in place (`app` / `pop` / `items[i] as v`)
but class fields changed only on a `wth` copy, and a callee mutating
a list it was passed *did* reach the caller's list. Now mutation is
uniform in scope, and purity lives at the call boundary.

## Field assignment

- Forms: `obj.field as v`, `obj.field = v`, alpha `obj dt field as v`,
  nested through indexes and members:
  `gameState.players[i].name as sys.str.format("player{0}", i)`.
  (That call is single-out, so it is already the bare formatted
  string — writing `.formatted` on it errors, "No member .formatted
  on a string".)
- The field must be declared in the `cls` file. An unknown field is
  a check error naming the declared fields (and the get fields).
  The value's type is checked against the declaration, like a port.
- A `get` field is read-only: assigning to it errors naming the
  fields it is computed from.
- A row field works the same way: `r.name as v` sets or creates the
  field, consistent with `r[name] as v`.
- `prev.` refuses (frozen snapshot), as do `ask.` / `parm.` / `in.`
  roots — inputs are read, not changed; copy into a variable first.
  `.len` is a read, not a field, and refuses. Compound assignment
  (`obj.field += v`) is not a form; write the value out.
- `obj.field as str` is still a cast read (Decision 7), not an
  assignment — the cast guard decides, exactly as for
  `items[i] as str`.

## Copy-in purity

- Every mapp/pipp invocation deep-copies its mutable in-port values
  before binding: class instances, lists, rows, and everything
  nested inside them. Deep, not shallow — a nested
  `players[i].name` mutation must not leak through a shared list.
  Scalars (`str` / number / `bln` / `nul`) pass as-is.
- A method's receiver (`ths`) is copied the same way, in both
  spellings (`card.rename(…)` and `cards.Card.rename(card, …)`).
  Mutating `ths` and returning it is how a method "changes" an
  instance; the caller's instance never changes.
- One seen-map per invocation preserves sharing *inside* the call:
  the same object passed to two ports arrives as one copied object,
  and a cycle copies to a cycle instead of recursing forever. (A
  cycle still cannot be stored in an artifact or `prev.` history —
  those are JSON-shaped, the existing boundary.)
- Out ports are not copied on the way back: the caller receives the
  callee's objects, and any later call copies in again, so step
  artifacts are immutable by later steps. The artifact record also
  holds its own copy, so later in-scope mutation of the step
  variable does not rewrite the recorded artifact.
- `prev.` reads hand scope a deep copy, so `s = prev.state` then
  mutating `s` never reaches the snapshot — a later `prev.` read in
  the same run still sees the frozen value. `ask.` answers and
  `parm.` / `in.` values copy in the same way.
- Aliasing is intentionally broken at the call boundary. There is
  no reference-equality semantics to break: `eq` is value equality
  (rows/lists/instances compare field by field). Sharing state
  between calls is by returning and threading values, as before.
- Performance: a large list (a big CSV's rows) is copied on every
  call that takes it. There is no opt-out syntax this round; pass
  the rows once and work in scope rather than calling per row with
  the whole list. Noted in the quick reference.

## `wth` unchanged

`wth` stays the explicit copy for making a variant inside one scope.
It is **shallow**, as it always was: top-level fields are copied,
nested lists/instances are shared with the original unless the `wth`
replaces them. In ports no longer need `wth` for safety — they
arrive as deep copies already.

## Transpilers

Generated code copies in too: a deep-copy helper per target
(`csCopyIn` / `cs_copy_in` / `CsCopy.copyIn` / `CsCopy.CopyIn`),
emitted only when the file actually copies something (a mutable in
port or receiver, a mutable `ask.` answer, a `parm.`/`in.` read, or
a `prev.` read) — the same only-when-used rule as the prev/ask
hosts. Copy lines run at the top of the generated function under one
seen-map, mirroring the interpreter. No CShort namespace name is
emitted (Decision 2). Field assignment emits the native field set on
the instance/row representation: JS `.name =`, Python `["name"] =`,
C# `["name"] =`, Java `.put("name", …)`, with the value converted to
the declared field type in Java/C#.

Known divergences, stated plainly:

- A multi-out bundle variable is an immutable record/tuple in
  Java/Python/C#, so setting a field on it is a transpile-time error
  naming the fix (read the port into a variable first). JS bundles
  are objects and set natively, as the interpreter's bundle row does.
- An `any`-typed container's field assignment is checked at run time
  in the interpreter (declared fields only); generated code sets the
  map/dict field without that check. Declared container types are
  fully checked before emission in both back ends.
- Each transpiled file carries its own copy helper (like the
  prev/ask hosts and the general helper block), so manually merging
  several generated files duplicates it — the existing assembly
  caveat.

## Verification

Golden 111/111 (new field-assignment + copy-in test: Tom's nested
line shape with probe names, `=`/alpha/row/cast forms, unknown/get/
type/root errors, deep isolation for instance/list/row/receiver/
ask/parm/prev/artifact, `wth` shallow, shared ports, cycles,
transpiled spellings in all four targets). Executed 43/43
(interpreter vs generated JavaScript on callee-mutation isolation).
External execution: generated JavaScript (Node) and Python (Python 3)
agree on the isolation probe; Java/C# string-verified only (no JDK /
.NET SDK on this machine).
