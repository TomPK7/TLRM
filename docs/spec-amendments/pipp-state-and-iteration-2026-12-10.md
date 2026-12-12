# Spec amendment — pipp state and iteration: `prev.`, variables, instance rules

Date: 2026-12-10. Status: decided by Tom in chat (Dec 10, 2026), design
only — **nothing in this note is built**. To be folded into the next
spec version (v0.6). The v0.5 baselines (Mapps Spec v0.5, CShort Syntax
Spec, Mapps Full Product Plan, frozen 2026-11-28 in
`phase-0-baseline/`) are **not** edited; this amendment is the
versioned record until v0.6 is written.

Update: 2026-12-11. Tom asked (Dec 11, 2026) that this note also
record the pausing ask connector as a spec example, and that the
fully qualified `prev.` reference follow the spelling the language
already has. The additions below — the `source.step.artifact` form
in Decision 14 and the `check_deck_review` example in Decision 18 —
are that update, in the same design-only status: still nothing built.

Settlement: 2026-12-11–12. Tom worked through the remaining open
questions and settled them: `prev.` is a run-start snapshot of
artifact history, regardless of arguments, with no new view needed
(Decisions 14–15); the constructor model behind `new` in the `??`
fallback (Decision 20); indented choice lines attaching only to a
connector step, and how a paused connector renders (Decision 18b);
block calls queued for the next build round (Decision 22);
**Fresh run** as the primary fresh-start action and **Clear
history** as the destructive one (Decision 19); the pipp loop
construct, hashed out and decided Dec 12, 2026 (Decision 21),
including per-iteration state recording; bracket blocks for all
block constructs (Decision 22); and instance identity
as workbench + call path, labelled in the UI (Decision 16). What
genuinely remains open is listed in Decision 19.

Build settlements: 2026-12-12. Before starting the build round,
Tom settled the remaining build questions: primitive defaults
plus a check-time error for constructor fields defaults cannot
cover (Decision 20); a native transpiler host class for `prev.`
and connector `ask.` (Decision 23); `prev.` history living in
the workspace manifest and everywhere it already goes
(Decision 14); a paused connector restarting the run across a
reload (Decision 18b); a variable loop threshold with an
optional `max` argument (Decision 21); and the example files,
autostyle bracket conversion, and Fresh run / Clear history
placement as proposed (Decision 19).

Built: 2026-12-12. Decisions 12–17, 19, 21, and the `prev.` half
of Decision 23 are built (Tom approved Dec 12, 2026): `prev.`
short and fully qualified forms with run-start snapshot, instance
identity as workbench + call path, history in the workspace
manifest (`pippInstances`) mirrored on the bench artifacts,
Fresh run next to Run, Clear history per labelled instance in
Artifacts, shipped `demo.Counter` / `demo.Counter.add` /
`demo.play` / `demo.play_game`, named and unnamed pipp loops
(`whl` / `feh` / `for`, bracket and indented bodies) with body
scope, per-iteration recording, `prev.turns[3].move.step`, and
the threshold pause (Stop / Continue; generated code throws at
the threshold instead). As built, two notes: a failed run does
not advance `prev.` (state changes only on success), and
`ask.` inside a loop body is a check error — per-turn input is a
list or a generated value, as Decision 21 requires. The ask
connector (18b), general pause-on-exception UI (18a), and the
ask host class remain later pieces. A class method's single out
still reads through its bundle (`s.add(step: m).next`), as
everywhere else in the language.

Built: 2026-12-12, final build-round piece (Tom approved Dec 12,
2026). Decisions 18a, 18b, and the `ask.` half of Decision 23 are
built, completing the build round (Decisions 12-23): the ask
connector as a deliberate pipp step (`decision = auto.decision ??
ask.review`, prompted only when the left side is `nul`), indented
choice lines attaching only to a connector step (choice-in-call
is a check error naming the pull-out fix; in-call `ask.` is a
port-typed free prompt), the prompt type from the type-first
declaration with the answer checked against it, the Workbench
paused-step card (choices or typed input with keyboard toggle,
artifacts so far, Resume gated on a valid answer, Stop run,
answer in the run record; a reload restarts the run - no
persisted paused state), pause-on-exception as runner policy
(retry / skip-and-continue with `nul` artifacts / stop, dialog
answer in the run record; check/parse errors never pause), the
native ask host helper in all four targets (only when a file
reads `ask.`; validation loop accepting only a valid choice or a
value parsing as the declared type), and the shipped
`cards.auto_review` + `cards.check_deck_review` example below.
As built, three notes: resuming re-runs with the recorded
answers/skips (pure steps + frozen `prev.` reach the same point
deterministically - the loop-threshold Continue mechanism);
an `opt` primitive port is boxed/nullable in generated Java/C#
so `count ?? ask.iterationCount` can actually prompt there; and
a missing `ask.` inside a mapp is now a run error naming the
up-front collection, since no mapp prompts mid-run.

Refinement: 2026-12-11. Tom refined Decision 18 later the same day:
pause-on-exception and the ask connector were conflated and are now
split into Decision 18a (pause-on-exception: runner error handling)
and Decision 18b (the ask connector: a deliberate pipp step). The
connector takes no conditional syntax — no `when`; the pattern is
null-coalescing (`auto ?? ask.name`) instead. Defining choices for
an `ask.` is optional, and the prompt type comes from the variable
declaration. `??` (`nco`) is short-circuiting in all contexts
(Decision 14). Decision 19 keeps its number; the split is 18a/18b.

Numbering continues the sequence in
`sys-namespace-and-emitter-rule-2026-11-30.md` (Decisions 1–7) and
Decisions 8–11 (case rules, default namespace `user`, type-first
declarations, bare `ret` — decided Dec 2–3, 2026, recorded in the
app's code and golden tests, not yet in a spec file). The decisions
below are therefore Decisions 12–23. Decisions 21 (the pipp loop
construct) and 22 (paired brackets: block calls and bracket
blocks) were settled Dec 12, 2026, after the rest; they appear at
the end of this note, in decision order. Both are design only —
nothing in this note is built — and block calls and bracket
blocks are queued for the next build round.

## Background

Tom has started writing real things in TLRM and kept wanting to make
use of state. Mapps stay pure — that is not in question. The pattern
this note builds on already exists and was demonstrated Dec 4, 2026
as a chat example (not shipped): a class holds the state, a mapp
advances it, and one Run per turn feeds the previous run's output
back as the next run's input.

The Counter example:

```
cls Counter
  in int total = 0
  in int turns = 0
  use mapp add
  get is_done
    ret total gte 10
```

Method file (`ns user Counter`, `mapp add`): takes `in int step`,
returns `out user.Counter next`, advancing the instance with `wth`
(copy-with-changed-fields) — `next = ths wth total as ths.total + step`,
then `next = next wth turns as ths.turns + 1` — and `ret`. The pipp
(`pipp play`) takes the state and a fresh step and returns the
updated instance. Run 1 with state total 0 / turns 0 and step 3
returns total 3, turns 1; Run 2 feeds that returned instance back
in as `state` with step 4 and returns total 7, turns 2; `is_done`
reads true once total reaches 10.

What this note decides is how to make that pattern automatic and
writable in the language, instead of manual across runs — without
making state a special case, and without breaking the properties
that make pipps easy to reason about (steps run in order, once;
dependencies form a one-way, acyclic graph; a run is reproducible
from its inputs).

## Decision 12 — mapps stay pure; state is a value threaded through as an input

- A mapp receives everything it needs through its inputs and returns
  everything it produces through its outputs. No shared state inside
  mapps, no hidden state a mapp reads or writes on the side.
- State is a value, held in a class instance (or any user-defined
  type), passed in as an input and returned as an output. A mapp
  advances state by returning a **new** instance — via `wth`, never
  by assigning to a field of the instance it was given. Instances
  are immutable-update only: the original is unchanged, the
  returned instance is a copy with the changed fields.
- This is what makes state safe to thread: the state at each point
  is a value you can point at, inspect, and pass on — not a place
  that changes underneath you.

## Decision 13 — no `state` keyword: a general variable, not a special case

- There is **no `state` keyword** and no state-specific syntax.
  State does not need one: a variable is a named binding of a
  user-defined type, assigned from an artifact like any other
  input or step. A variable holding state is written the same way
  as a variable holding anything else.
- The mechanism for persistent state is therefore a *source* for
  the variable's value (Decision 14), not a declaration. If a
  future need turns up that genuinely cannot be expressed as a
  variable assigned from an artifact, that need is a new decision,
  not a reason to add a keyword now.
- This decision was Tom's pushback (Dec 10, 2026) on an earlier
  proposal for an explicit `state` slot: an explicit slot was too
  specific for something the base system can already express.

## Decision 14 — the `prev.` source prefix: the previous run's artifact of the same pipp instance

- A new input source in the existing binding system, alongside
  `ask.`, `parm.`, `in.`, a step name, and a literal (spec v0.5 §1):
  **`prev.<artifact>`** refers to that artifact from the previous
  run of the *same pipp instance* (Decision 16 defines "same
  instance").
- **`prev.` is the previous run's artifacts regardless of the
  arguments that run was called with (settled Dec 11, 2026).**
  There is no keying by argument values: a game turn always has a
  different step input, and the state has to carry across anyway.
  The pipp author owns consistency — if a pipp's state only makes
  sense for one deck, say, it is the author's job to pass the same
  deck or start fresh (Decision 19).
- **`prev.` is a run-start snapshot of artifact history (settled
  Dec 11, 2026).** During a run, `prev.<artifact>` reads the
  artifact as it was at the start of the run, frozen — not the
  updated copy after its step reruns. So `checked.bad` is this
  run's bad list and `prev.checked.bad` is last run's, even after
  the `checked` step has run again; without the freeze, `prev.`
  would collapse into an alias for the current artifact and a
  this-run/last-run comparison would compare a value to itself.
  Between runs, the artifacts as they are now *are* the previous
  run's — there is no separate `prev.` store and no new view is
  needed; the existing artifact/history view is how `prev.` values
  are inspected. The mechanism underneath is the existing bench
  rule (an artifact is replaced only by the step that produced
  it, version increments on rerun): `prev.` is the previous
  version.
- `prev.<artifact>` is absent — `nul` — on the first run, when
  there is no previous run. The fallback to a default state is
  therefore written with `??` (`nco`, null-coalescing, already in
  the language), not with a special first-run construct. Example:
  ```
  pipp play
    in int step
    out user.Counter next
    s as prev.next ?? new user.Counter()
    next = s.add(step: step)
    ret
  ```
  On the first run `prev.next` is `nul`, so `s` is a fresh
  `Counter`; on every later run `s` is the `next` artifact the
  previous run returned, and the pipp iterates on it.
- **Fully qualified form (settled Dec 11, 2026): `source.step.artifact`.**
  A `prev.` reference uses the spelling the language already has:
  the existing `step.artifact` reference with a source prefix in
  front, the same dot pattern as `sys.str.split` and
  `cards.Card.label`. The reference table:
  - `checked.bad` — this run, step `checked`, artifact `bad`
    (what `cards.check_deck` already does)
  - `prev.checked.bad` — previous run, step `checked`, artifact
    `bad`
  - `ask.review` — a human value, no step involved (source.name,
    like `ask.template`, `parm.limits`)
  - `in.deck` — an import, same shape
  - `prev.next` — the short form, where the artifact is the
    pipp's own `out` port rather than a step's artifact, so no
    step name is needed
  The fallback on a first run is the existing `??` (`nco`):
  `prev.checked.bad ?? []` is an empty list when there is no
  previous run, not an error. No new spelling is introduced by
  this form; `prev.` slots in exactly where `ask.` / `parm.` /
  `in.` already sit.
- `prev.` is a *source*, like `ask.` — it says where a value comes
  from. It does not change what a variable is, and it does not
  make the pipp stateful in the hidden sense: the previous run's
  artifact is a recorded, inspectable value, and a Fresh run
  (Decision 19) can always start from default state for testing.
  Golden tests must run fresh, or they become order-dependent on
  prior runs.
- **`??` (`nco`) is short-circuiting in all contexts (settled
  Dec 11, 2026).** The right-hand side is evaluated only if the
  left-hand side is `nul`; if the left side has a value, the right
  side is not evaluated at all. This is a general rule of the
  operator, not a special case for `prev.` or for `ask.`. In
  particular, an `ask.` on the right of `??` is prompted only if
  the left side is `nul` at run time — it is not collected up
  front (see Decision 18b, which depends on this). Current state,
  checked Dec 11, 2026: the interpreter already short-circuits
  `nco` (and `and`/`or`), and the JS and C# emitters emit `??`,
  which short-circuits. The two emitter gaps found then — Java's
  `Cs.nco(l, r)` evaluating both arguments, and Python's
  conditional expression evaluating the left side twice — were
  closed Dec 12, 2026 (approved that day): Java emits the ternary
  `(l != null ? l : r)` (the `Cs.nco` helper is removed; a
  statically primitive left side boxes its condition, and an
  `Object`-typed side is cast to the other side's known reference
  type so the ternary lands in a typed variable), Python binds
  the left side once with a walrus
  `(_cs_nco if (_cs_nco := l) is not None else r)`, and a
  primitive left side takes the same boxed ternary in C#, whose
  `??` also rejects primitives (and an empty-list side there
  takes the other side's element type, so `items ?? []` assigns
  to a `List<string>`). Generated code now matches the
  interpreter in all four targets.

- **Storage (settled Dec 12, 2026):** `prev.` history is the
  existing artifact history, so it lives in the workspace
  manifest and everywhere the manifest already goes — bundle,
  sync, and sharing follow the existing artifact rules. There
  is no separate `prev.` store and no special channel decision
  to make per export path.

## Decision 15 — scope: "available" means already produced, nothing else

- At any point in a pipp, the artifacts a variable or step may
  reference are exactly the ones **already produced**: earlier
  steps in the same run, plus the previous run's artifacts of
  this pipp instance (via `prev.`). Not later steps, not other
  pipps, not other workbenches.
- This narrowing is what keeps the `prev.` mechanism from
  reintroducing the ambiguities a free variable would have. The
  workbench analogy behind it: opening a pipp is laying out a
  flowchart on the bench, and a copy of what has been done remains
  at each node — those copies are the artifacts. You can carry an
  artifact from an earlier node (or from the previous time you ran
  this flowchart) forward; you cannot carry one from a node you
  have not reached yet.
- The previous run's artifacts are available only through the
  frozen run-start snapshot (Decision 14): a step may read
  `prev.checked.bad` at any point in the run and always gets last
  run's value, never the copy the current run has just produced.
- **Name resolution follows a fixed order** (earlier step, then
  `prev.` artifact of this instance, then the pipp's own `in`
  ports, then the default namespace — consistent with Decision 9),
  and ambiguity is a **check-time error naming the candidates,
  never a guess**.

## Decision 16 — instance rules: each call to a pipp is a fresh instance by default

- Opening a pipp is laying out a flowchart on the bench. A step
  inside pipp2 that calls pipp1 lays out pipp1's flowchart
  *inside* pipp2's — a different bench, a different set of
  artifacts. So **`pipp2.pipp1`'s artifacts are separate from a
  top-level `pipp1`'s**, and `prev.` inside that call refers to
  the previous run of *that* call, not to the top-level one.
- **Each call to a pipp is a fresh instance by default**, with its
  own artifacts and its own `prev.`. A pipp called from two places
  does not secretly share state between them. This is the only
  reading consistent with the workbench analogy, and it keeps the
  default pure and reproducible: the same pipp, called with the
  same inputs, behaves the same way wherever it is called from.
- **Instance identity is workbench + call path (settled
  Dec 12, 2026); no extra per-workbench rule is needed.** The same
  pipp run top-level in two workbenches is two instances, with two
  histories and two `prev.` snapshots; `pipp2.pipp1` versus a
  top-level `pipp1` in the same workbench is two instances; and
  the same pipp called from two steps in one parent is two
  instances, distinguished by step name. One rule covers all three
  cases: a different bench, or a different flowchart laid out on
  the same bench, is a different set of artifacts.
- **UI obligation:** artifact and history views label the instance
  path (workbench, then call path), so when `prev.` values are
  inspected it is visible *whose* previous run they are. Fresh run
  and Clear history (Decision 19) act on that labelled instance,
  never on the pipp in general.

## Decision 17 — sharing: by explicitly passing the state value in as a port

- If a parent pipp wants two calls to share state, it **passes
  the same state value into both as an input port** — sharing by
  value, visible in the wiring, not by a hidden global or a
  shared slot.
- Tom decided Dec 10, 2026 that **passing it in is enough: no
  separate syntax or qualifier for sharing a callee's internal
  state**. There is no `shared` marker on a call, no way to say
  "this call shares the callee's internal `prev.`" — if the
  callee's internal state needs to be shared, the state is passed
  in as a port instead, and the callee's `prev.` stays private to
  each call.

## Rejected — forward references: an earlier step reading a later step's artifact

- **Rejected.** The idea was to let an earlier step access an
  artifact from a later step, `nul` if it had not been run yet.
  It was considered Dec 10, 2026 and rejected for these reasons:
  - It turns the pipp from a pipeline into a reactive graph:
    execution order stops being obvious — when the later step
    finally runs, does the earlier step run again, and then the
    later step again? There is no visible loop and no clear
    termination.
  - `nul` would mean two different things — "not run yet" and
    "ran and produced nothing" — which is hard to debug ("why is
    this null — did the step fail, or just not run yet?").
  - It is hard to transpile: C#, Java, Python and JavaScript have
    no native "read a future value" concept.
  - It costs the one thing that makes pipps easy to reason about:
    steps run in order, once. The `prev.` mechanism (Decision 14)
    gives the same iterative power with ordering by run instead
    of by step, and is the accepted alternative.

## Decision 18 — mid-run input: two separate things, not one

Decision 18 as first drafted conflated two behaviours. Tom split
them Dec 11, 2026. They have different causes, different authors,
and different homes, and are recorded separately as 18a and 18b:

- **18a — pause-on-exception** is runtime error handling: what the
  runner does when code fails. Nobody writes it in the pipp.
- **18b — the ask connector** is a deliberate step in the pipp:
  what a pipp may ask for on purpose. It is a second, separate
  exception (not in the error sense) to the up-front inputs rule.

The up-front rule both sit against, restated from spec v0.5 §1 and
§3, unchanged by this note: **`ask.` values are prompted once, at
run start, and a mapp never prompts mid-run.** Every up-front
`ask.` value is collected before anything runs; the run then
proceeds unattended. Writing `ask.` at a mid-pipp step's call site
is already allowed and conflicts with nothing: the `ask.` may
appear anywhere in the text, but the *collection* is still up
front — except where Decision 18b says otherwise.

**General mid-run prompting is not adopted.** Apart from 18a and
18b, there is no prompting after the run starts. It would
complicate run records, transpilation (generated code cannot
prompt), and the "decide up front" principle that keeps runs
unattended and reproducible. In particular, a pipp loop does not
get fresh `ask.` prompts per iteration (see Decision 21);
per-turn input in a loop is a list or a generated value.

### Decision 18a — pause-on-exception: runner error handling (retry / skip / stop)

- **Pause-on-exception is what happens when the code hits an
  exception** — an error that prevents the run from continuing as
  written. A step throws, and instead of the run simply failing,
  the runner pauses and shows a dialog asking the user what to do:
  **retry** the step, **skip** it and continue, or **stop** the
  run (the retry / skip / stop set already in spec v0.5), or
  whatever choices are relevant to the situation.
- **Nobody writes this in the pipp.** It is not a step, not a
  connector, and not syntax. It is a policy of the runner, applied
  wherever a failure happens. The pipp author does not declare
  where pauses-on-exception occur, because exceptions are by
  definition the points the author did not plan for.
- The answer given at the dialog is recorded in the run record, so
  a run that was retried or skipped past a failure is still
  reproducible and auditable: what failed, what the user chose,
  and what ran afterwards are all visible.

### Decision 18b — the ask connector: a deliberate pipp step, a second exception to up-front inputs

- **The ask connector is a deliberate step in the pipp.** Nothing
  has gone wrong. The pipp is designed to need a human decision at
  that point, because the information needed to decide only exists
  after earlier steps have run — so the decision cannot be
  collected up front. Connectors are their own steps: the
  connector's result is a named value like any step's output, and
  later steps read it like any other artifact. No mapp prompts
  mid-run; the pipp itself pauses at the connector step.
- **No conditional syntax on connectors.** There is no `when`
  clause on a connector, and general conditionals are not being
  added to pipps at this point — a conditional on the connector
  would be branching creeping in through the connector door, and
  conditional behaviour belongs to general conditionals if and
  when pipps get them. Instead, the pattern is null-coalescing:

  ```
  decision = autoDecision ?? ask.manualDecision
  ```

  An earlier pure mapp tries to decide automatically and returns
  `nul` when it cannot; only then is the right-hand side of `??`
  evaluated, and only then is the ask prompted. This depends on
  `??` being short-circuiting in all contexts (Decision 14): an
  `ask.` on the right of `??` is not collected up front, and is
  prompted only if the left side is `nul` at run time. The pipp
  stays linear wiring; the "only ask when needed" behaviour comes
  from the operator, not from a conditional construct.
- **`ask.name` is the same syntax in every context.** The spelling
  is `ask.name` — dot, no space; there is no second spelling. It
  works the same up front (parm / run form, collected at run
  start) and mid-pipp (connector, prompted at the connector step);
  only the timing of collection differs. One syntax, two timings —
  the same principle as `prev.` being just another source
  (Decision 14).
- **Defining choices is optional, in all contexts `ask.` is
  allowed.** With choices defined, the prompt is a picker and the
  answer is the chosen choice's name. Without choices, the prompt
  asks for a free input value. Choices are not mandatory: plenty
  of asks are just "give me a number."
- **Choice-line spelling (settled Dec 12, 2026): indented
  `choice` lines under the connector step**, as in the example
  below. The label is optional per choice — `choice keep` alone
  shows "keep" as the button. Omitting the block entirely is what
  makes choices optional: no choice lines, free input prompt. The
  same form works for an up-front `ask.` in a parm, rendering as
  the same picker in the run form. Indented lines were chosen
  over inline choices (`ask.review(keep, fix, stop)`), which
  would make `ask.` look like a call and leave nowhere natural
  for the human-readable button labels.
- **Choice lines attach only to a connector step, never inside a
  call (settled Dec 12, 2026).** An `ask.` can be an argument in
  a call — typed by the mapp's port declaration, prompted as a
  free input, no type annotation in the argument — but it cannot
  carry a choice list there. Carrying choices requires pulling
  the ask out into its own connector step first, then passing
  the result in:

  ```
  str decision = ask.decision
    choice one "one"
    choice two "two"
  stepOne = MyMapp(decision: decision)
  ```

  Rationale: the parser is line-based (multi-line calls did not
  exist when this was settled; block calls, Decision 22, do not
  change this restriction), a choice list must attach to exactly
  one ask with no ambiguity if a call had two, and the decision
  stays visible as its own step on the bench — which is the
  connector idea in the first place.
- **Paused-connector rendering (settled Dec 12, 2026):** the run
  stops at the connector step, and the Workbench shows a
  paused-step card — the prompt, the choice buttons with their
  labels (or a typed input field with the keyboard toggle, for a
  free ask), the artifacts produced so far visible for context,
  and a Resume that enables only once an answer is picked, plus
  a Stop run alternative. The answer is recorded in the run
  record and the run continues from that step. Nothing later has
  run yet, so there is nothing to undo.
- **The prompt type comes from the variable declaration.** The
  declaration mirrors the typed-variable form (type-first,
  Decision 10), and the declared type *is* the prompt type — no
  extra type annotation on the `ask.` itself:

  ```
  int iterationCount = count ?? ask.iterationCount
  ```

  If `count` was supplied, no prompt happens; if it is `nul`, the
  run pauses at this step and prompts for an `int`. An `int` gets
  a numeric prompt, a `str` gets text, a class type gets its
  fields. The checker verifies the answer fits the declared type
  the same way it verifies any assignment. A typed variable in a
  pipp uses the same form as a typed local in a mapp — build from
  the base system, as with `prev.`.
- **Example — the ask connector (spec example, added Dec 11, 2026;
  refined the same day; choice-line spelling settled Dec 12, 2026;
  built Dec 12, 2026 - shipped as `cards.check_deck_review` with `cards.auto_review`).** This is the first real pipp that needs a
  mid-run decision, so it is the example the connector is built
  against:
  ```
  ns cards
  pipp check_deck_review
    in str deck
    out lst row valid, lst row bad, int total, str decision

    parsed = cards.parse_cards(csv: deck)
    checked = cards.validate_cards(csv: deck)
    valid = checked.valid
    bad = checked.bad
    total = parsed.count
    bad_before = prev.checked.bad ?? []
    auto = cards.auto_review(bad: bad)
    decision = auto.decision ?? ask.review
      choice keep "Keep valid only"
      choice fix "Fix bad cards first, then rerun"
      choice stop "Stop here"
    ret
  ```
  What the example shows:
  - The pause is a **connector step, not a mapp** — `decision`
    is a named value like any step's output, and later steps read
    it like any other artifact. No mapp prompts mid-run; the pipp
    itself pauses. And nothing has failed: this is Decision 18b,
    not pause-on-exception (18a).
  - It only fires when there is something to decide, and that is
    expressed with `??`, not a conditional: `cards.auto_review`
    is a pure mapp that returns `"keep"` when there are no bad
    cards and `nul` when a human must decide. The ask is prompted
    only if `auto.decision` is `nul`; otherwise the run carries
    on unattended and `ask.review` is never collected.
  - The choices (`keep` / `fix` / `stop`) are a small, named set,
    shown here as optional choice lines under the connector step.
    The same step without the choice lines would prompt for a
    free `str` value instead. Either way, the answer is recorded
    in the run record alongside the start-of-run `ask.` values,
    so the run stays reproducible — what was decided, and when,
    is visible.
  - The `bad_before` line is the fully qualified `prev.` form
    (Decision 14) doing real work: this run's bad list next to
    the previous run's, so the reviewer can see whether the deck
    got better or worse.
  - The example went into the specs first and became a shipped
    example in the build round (Dec 12, 2026), rather than a
    library pipp that could not run yet.

- **Paused connector across reload (settled Dec 12, 2026):**
  reopening restarts the run from the beginning; there is no
  persisted paused state. Everything before the pause is pure
  steps, so the artifacts-so-far context is reproducible by
  rerunning.

## Decision 19 — Fresh run / Clear history, what this does not change, and what is still open

- **Fresh run (primary action, next to Run; settled
  Dec 12, 2026):** run once with an empty `prev.` snapshot, so
  the run behaves like a first run and the `??` fallback fires —
  but artifact history stays intact, and the new run's artifacts
  become the new `prev.`. Nothing is destroyed, so it is an
  everyday action. It acts on the labelled pipp instance
  (Decision 16), never on the pipp in general.
- **Clear history (destructive; settled Dec 12, 2026):** clears
  the whole artifact history for that pipp instance, completely
  fresh, with no previous versions left to inspect. It is a good
  thing to have but not something to afford using frequently:
  confirmed with a dialog, tucked away (e.g. in the history
  view) rather than sitting next to Run.
- **Naming:** "Fresh run" says what happens — this run starts
  fresh. "Restart" was rejected because it reads as running the
  same thing again, which a plain rerun already does; "Refresh"
  was rejected because it sounds like reloading the page/UI.
  "Clear history" says what it destroys, which is the point of
  its confirmation; a bare "Reset" was vaguer — reset what, to
  what?
- **Not changed by this note:** no code was changed; mapps stay
  pure (Decision 12); the binding system, the acyclic step graph,
  the `wth` immutable-update rule, Decisions 1–11, and the
  spec v0.5 rule that `ask.` is collected up front all stand.
  The Counter example remains a chat example, not a shipped
  library file — shipping it is a separate decision.
- **What genuinely remains open:**
  - Shipping the Counter example and the `check_deck_review`
    example as library files, in the next build round, once the
    mechanisms they exercise exist. This includes writing
    `cards.auto_review` and the Counter class/method/pipp files
    as shipped library entries when their mechanisms land
    (confirmed Dec 12, 2026). **Done Dec 12, 2026:**
    `demo.Counter` / `demo.Counter.add` / `demo.play` /
    `demo.play_game` shipped with `prev.` + loops, and
    `cards.auto_review` / `cards.check_deck_review` with the ask
    connector; the shipped-seed auto-merge delivers both to
    existing saved libraries.
  - Autostyle conversion between indentation and bracket blocks
    under Syntax form is mapping work in the existing mechanism
    (confirmed Dec 12, 2026), and Fresh run sits next to Run
    with Clear history in the history view, as proposed above.

## Decision 20 — constructors: inferred from the `in` list, declared signatures replace them

This arose Dec 11–12, 2026 from revisiting `new` in the `prev.`
`??` fallback (`prev.next ?? new user.Counter()`): what makes
that fallback valid is a property of the class, not a special
meaning of empty parentheses.

- **`new` itself does not change.** It always means "call a
  constructor of this class with these arguments." What varies is
  which constructors the class offers. Empty parens has no
  special meaning of its own.
- **A class has two inferred constructors.** The `in` list already
  declares the fields, so a full parameterized constructor is
  inferred from it — that is what current named-field
  construction already is:

  ```
  new cards.Card(name: r.name, cost: r.cost)
  ```

  And a parameterless constructor is inferred alongside it, with
  field defaults filling in — that is what makes
  `new user.Counter()` valid, not an empty-parens rule in `new`.
  Together the inferred pair covers all current cases with no
  new syntax, and nothing existing changes.
- **Declared constructor signatures replace both inferred ones:
  declare any, declare all you want** (the C# rule). Once a class
  declares constructor signatures, neither inferred constructor
  exists unless it is declared — including the parameterless one,
  which must be declared explicitly if it is still wanted.
  Declaration syntax uses the `new` prefix in the class file,
  mirroring the call site and distinguishing a constructor
  signature from a method declaration:

  ```
  cls myClass
    in int a
    in str b
    new myClass()
    new myClass(int a)
    new myClass(int a, str b)
  ```

  So a class declaring only `new myClass(int a)` cannot be
  constructed parameterless or with both fields, even though the
  fields are right there — a deliberate restriction the author
  is choosing, which is exactly what makes it useful.
- **Signature parameters are a subset of the fields, type-first**
  (Decision 10). The inferred body assigns those fields; the
  remaining fields take their defaults. Overloads are matched
  like mapp overloads — by argument types/names at check time,
  ambiguity a check-time error; no new mechanism. Calling a
  constructor the class does not offer (e.g. parameterless when
  only parameterized signatures are declared) is a check-time
  error naming the constructors that exist, the same shape as
  calling a method that is not declared.
- **Complex construction is a factory mapp, not a `use mapp`
  constructor; `use mapp` constructors are parked.** Construction
  logic — validation, derived fields, normalization — is real
  logic, and real logic in TLRM is a mapp; but a constructor
  mapp is a poor micro-app: it can only ever be called from one
  place, it cannot be reused as a tool on the bench, and its
  whole job is producing one class. The same logic as an
  ordinary factory mapp returning an instance (e.g.
  `cards.make_card(...)` returning a `cards.Card`) is reusable,
  testable on its own, and needs no new syntax. Constructors
  stay simple and inferred; anything complex is a factory.
  Revisit only if a real case turns up where that does not work.
- **Adding the first declared signature to a class is a breaking
  change** for callers relying on the inferred constructors —
  the same shape as `pub` → `pri` in Decision 5 — and should be
  treated (version bump, Library warning) the same way.
- **Primitive defaults, then a check-time error (settled
  Dec 12, 2026):** every primitive type has a default —
  `int`/`num`/`dbl`/`lng`/`flt` → 0, `str` → `""`,
  `bln` → `fal`, `lst` → empty list, `row` → empty row — so a
  field omitted from a declared signature almost always fills
  in cleanly. The check-time error remains for the case
  defaults cannot cover: a field whose type is a class with no
  parameterless constructor and no explicit default. That error
  names the field and the class, at check time. There are no
  silent `nul` fields and no half-built instances.

**Built Dec 12, 2026** (build piece 3, Tom approved). As built:
one shared constructor selection runs in the checker, the
interpreter, and all four transpilers, so an unoffered or
ambiguous construction and an uncoverable omitted field are
check-time errors in every back end, naming the constructors
that exist. A partial construction against the inferred pair
keeps the missing-required-field error. A class-typed field
omitted by a constructor fills from that class's parameterless
constructor when it has a usable one (itself defaultable all
the way down; a self-holding cycle is not usable). Generated
code: inline `new` still emits the fields-only instance with
omitted fields defaulted; a transpiled cls file emits one
factory per offered constructor (the full constructor keeps the
factory name it always had) plus the constructor type — a
nested class with real constructors in C# / Java (signatures
that erase to the same parameter types, e.g. `new Thing(int a)`
and `new Thing(int b)`, go through their factories there, since
those targets cannot tell them apart by field name), a class
whose `__init__` dispatches over the signatures in Python, and
a class whose constructor dispatches in JavaScript, each
bridging to the fields-only instance (`ToMap` / `toMap` /
`to_dict`). An inferred parameterless constructor whose fields
cannot all default is not emitted, with a comment saying why; a
declared signature in that state is a class error instead.
`use mapp` constructors remain parked, as decided above.

## Decision 21 — loops in pipps: mirror the mapp loop types, loop variable threaded through

Settled Dec 12, 2026. The loop construct is decided design, no
longer merely proposed — still design only, nothing built. It
exists for **automated simulation**: run a pattern a set number
of turns, or until the game is complete, and view the results.
Persistent state (`prev.`, Decisions 14–17) is for **interactive
turns** — one Run per turn, fresh human input at run start,
state carried over. The loop is for many turns inside one run.
Same state mechanics (a class instance advanced with `wth`),
different tempo.

- **Pipps mirror all mapp loop types, with the same syntax:
  `whl`, `feh`, and `for`.** `for` is the C#-style form already
  in mapps — counter declaration, continue condition, counter
  manipulation: `for i as 0, i lt n, i inc`. No new loop
  spelling to learn, and transpilation emits the same
  while / for-each / for in each target that mapps already emit,
  with the loop variable as a local.
- **The loop variable is a general variable** (Decision 13):
  type-first, declared before the loop, assigned from an
  artifact, rebound each iteration. No `state` keyword, no
  loop-specific variable syntax. Example:

  ```
  pipp play_game
    in int max_turns
    out user.Counter final
    user.Counter s as prev.next ?? new user.Counter()
    turns = whl(s.is_done eq fal and s.turns lt max_turns)
      move = next_move(state: s)
      s = s.add(step: move.step)
    final = s
    ret
  ```

  The other forms, same pattern:

  ```
  turns = feh(move in moves)
    s = s.add(step: move)

  turns = for(i as 0, i lt n, i inc)
    s = s.add(step: i)
  ```

- **A named loop uses ordinary step syntax: `name = loop form`**
  — `turns = whl(...)`, `turns = feh(...)`, `turns = for(...)` —
  with the condition/parts in parens like call arguments, and
  the body as an indented block or a bracket block
  (Decision 22). A named loop is literally a step, same syntax
  as every other step. **The name is optional to run and view:**
  an unnamed loop is just `whl(...)` with its body, and the UI
  auto-labels unnamed loops by position (e.g. "Loop 1", nested
  "Loop 1 · inner 1") as a display label only, never as code
  spelling. **The name is required to reference the loop via
  `prev.`** (below). Positional qualifiers in code are rejected:
  inserting a loop would renumber the ones below it and a
  `prev.` reference would silently point at a different loop,
  and nested positional paths collide with iteration numbers in
  the same path. The checker errors on a `prev.` reference that
  would need an unnamed loop, telling the user to name it — a
  one-word fix at check time instead of a silent renumbering at
  run time.
- **No `brk`, and no continue/skip step: the loop condition is
  the only exit.** `brk` relies on conditional logic inside the
  body and would just afford workarounds that simulate
  conditionals in pipps, which are deliberately kept out
  (Decision 18b). If the exit is discovered mid-body, it is
  expressed in the condition, via the loop variable.
- **Nesting is allowed** — loops inside loops, indented or
  bracket blocks as in mapps. Each nested loop has its own
  scope inside its parent's.
- **The loop body is its own scope.** Body names do not conflict
  with later steps outside the loop, so a name can be reused
  inside and outside without collision. Reading outer names
  inside the body is fine (inputs, earlier steps, the `prev.`
  snapshot); creating new names inside stays inside. **Only
  variables declared before the loop carry values out** —
  assignment to the outer loop variable is the one deliberate
  exception, how state escapes, by a name declared before the
  loop for exactly that purpose. Body step names are **not
  referenceable by name after the loop in the same run**: that
  would mean "the last iteration's value", ambiguous if the
  loop ran zero times. If a body value is needed afterwards,
  assign it to a variable declared before the loop, same as `s`.
- **Body-step artifacts are viewable per iteration, and
  referenceable next run via `prev.`.** Viewing is not
  referencing, and the two line up: every iteration's
  loop-variable state and body-step artifacts are recorded in
  the run record, shown collapsed in the UI as a turn-by-turn
  list that can be expanded, with the failed iteration
  highlighted and its state inspectable; the error message
  names the step, the iteration number, and a state summary,
  with drill-in for the full value, in the same style as
  existing step errors. For a simulated game the per-turn
  record is also the feature, not just debugging — viewing
  results turn by turn. And anything viewable in the history is
  referenceable next run with a full enough path, fully
  qualified by loop and iteration, for consistency with how
  artifacts are referenced generally (Decision 14):

  ```
  prev.turns[3].move.step
  ```

  — previous run, loop `turns`, iteration 3, body step `move`,
  artifact `step`. Iteration spelling is **index brackets**,
  matching list indexing (`items[0]`; alpha equivalent uses
  `u`/`n` indexing), keeping numbers out of the dot name path.
  Numbering is **0-based** like list indexing
  (`prev.turns[0]` is the first turn), and an iteration that
  did not happen — loop ran twice, reference asks for `[5]` —
  is `nul`, so the `??` fallback works the same as first-run
  `prev.`. Same-run body scope (above) is unaffected: the
  reference is through `prev.`, next run, never by bare body
  name after the loop.
- **`prev.` inside a loop still reads the run-start snapshot**,
  frozen (Decision 14). The loop variable is how state advances
  within the run; `prev.` is how it arrived from the last run.
  They compose without interfering.
- **No fresh `ask.` prompts per iteration** (Decision 18).
  Per-turn input inside the loop is generated by another pure
  mapp (an AI move, a dice roll, a rule — `next_move` above)
  or consumed from a list supplied up front (the `feh` form).
- **Variable loop threshold (settled Dec 12, 2026):** not a
  fixed cap. The threshold defaults to 1,000,000 iterations and
  can be set per loop with an optional last loop argument
  spelled `max`:

  ```
  turns = for(i as 0, i lt 100, i inc, max 2000000) {
    ...
  }
  turns = whl(s.is_done eq fal, max 5000)
  ```

  The threshold is a safety net against a condition that never
  goes false hanging the run (and bounds the per-iteration
  record size) without interrupting a legitimate long
  simulation unnecessarily. Hitting the threshold is
  pause-on-exception (Decision 18a): stop, or continue for
  another threshold's worth of iterations.

## Decision 22 — paired brackets define a block: block calls and bracket blocks

Settled Dec 12, 2026; **queued for the next build round** (block
calls were queued that day, bracket blocks settled the same day
— both are in the next build's scope). Design only, not yet
built. One rule, two forms: **paired brackets define a
block/scope.**

- **Expression brackets join lines (block calls).** Inside
  `()` / `[]` / `{}` and their alpha equivalents `q`/`p`,
  `u`/`n`, newlines are whitespace, so arguments or items can
  each be on a line:

  ```
  stepOne = MyMapp(
    arg1,
    arg2
  )

  items = [
    item1,
    item2
  ]
  ```

  The alpha equivalents (`MyMapp q arg1, arg2 p`,
  `u item1, item2 n` across lines) work the same way, since
  `q`/`p` and `u`/`n` are already the bracket words the
  tokenizer knows. One rule gives multi-line calls, lists, and
  rows at once instead of special-casing calls — and it helps
  the phone use case directly: a long argument list is easier
  to read and edit one-per-line than as one scrolling line.
  This arose from the choice-line discussion in Decision 18b:
  multi-line calls did not exist, and Tom wanted arguments each
  on their own line for readability when there are a lot of
  them.
- **Bracket blocks: scope/block can be defined by brackets
  rather than indentation, for all block constructs** — `if`,
  `feh`, `whl`, `for`, `try`, `swi`, `get` bodies in class
  files, loop bodies — **with indentation still allowed**. One
  rule everywhere a block appears: a block is either an
  indented block or a bracket block. Symbol `{ }` and alpha
  `d`/`b` are the two spellings of the same block, as symbol
  vs alpha syntax is treated generally (autostyle converts
  between them):

  ```
  turns = whl(s.is_done eq fal and s.turns lt max_turns) {
    move = next_move(state: s)
    s = s.add(step: move.step)
  }
  ```

  ```
  turns = whl q s.is_done eq fal and s.turns lt max_turns p d
    move = next_move(state: s)
    s = s.add(step: move.step)
  b
  ```

  Inside a bracket block statements are still one per line,
  nesting is nested brackets, and the scope rules (Decision 21
  for loop bodies, block scope generally) apply identically
  either way. This revises the earlier block-calls note that
  `d`/`b` scope blocks should not join lines: a bracket block
  defines the block explicitly by its bracket, not by dedent,
  so the parser knows where it ends from the bracket. That is
  more robust on a phone, where indentation is fiddly to type
  and easy to get wrong. Row literals
  (`new d name as value b`) are expressions, so multi-line rows
  come free under the expression-bracket rule above.
- **Implementation note:** the change is contained in the
  `splitLines`/tokenizer and block-parser layer. The parser is
  line-based today; when a line ends with bracket depth above
  zero, accumulate following lines' tokens until the depth
  returns to zero, then hand the merged token list to the
  existing statement parser as one statement, with the first
  line's number and indent; bracket blocks are recognised by
  the block parser as the explicit-bracket alternative to an
  indented block. The AST is identical to the single-line /
  indented form, so the checker, interpreter, and all four
  transpilers need no changes. Brackets inside string literals
  are already safe — they are tokenized as a single string
  token and never counted.
- **An unbalanced bracket must error clearly**, naming the line
  where the bracket opened, rather than silently swallowing
  following lines looking for its close.
- **Block calls and bracket blocks do not change the
  choice-line restriction** (Decision 18b): a `choice` line
  inside an argument list is not an argument, and choices still
  attach only to a connector step.

## Decision 23 — transpiler host class for `prev.` and connector `ask.`

Settled Dec 12, 2026. Generated code has no artifact history
and cannot pause for a human on its own, so each target gets a
small native host helper emitted with the generated code —
**only when the pipp actually uses `prev.` or a connector
`ask.`**. Plain mapps and pipps generate exactly what they
generate today; silent wrong code for the stateful cases is
not an option.

- **Connector `ask.` emits a host call** that prompts using
  native console options and validates in a loop, accepting
  only a valid choice or a value that parses as the declared
  type, re-prompting otherwise:
  - C#: `Console.WriteLine` displays the prompt and numbered
    choices; `Console.ReadLine` reads the answer.
  - Java: `System.out.println` plus `Scanner` /
    `BufferedReader`, same validation loop.
  - Python: `print` plus `input`, same loop.
  - JavaScript: `prompt` in the browser, `readline` in Node —
    the one target where the native option differs by host, so
    the helper picks at runtime.
- **`prev.` emits host calls** owning artifact-history
  persistence in generated code: read the previous run's
  artifacts at start (the run-start snapshot, Decision 14),
  write this run's artifacts at end, keyed by instance path
  (workbench + call path, Decision 16).
- **One helper class per target**, with a target-native name.
  The emitter non-leak rule (Decision 2) applies: never a
  `sys` identifier in generated code.

**Built Dec 12, 2026** (both halves). As built: the `prev.` host
(`prevHost*` / `prev_host_*` / `PrevHost`) and the `ask.` host
(`askHost` / `ask_host` / `AskHost`) are each emitted only into a
file that uses them; plain files are unchanged. The ask host
prompts with the native option per target (C#
`Console.WriteLine`/`Console.ReadLine`, Java
`System.out.println` + `Scanner`, Python `print` + `input`,
JavaScript `prompt` in the browser / stdin lines under Node,
picked at runtime) and validates in a loop - a choice by number
or name, or a value parsing as the declared type - re-prompting
otherwise, and throwing on end of input. Typed entry points
(`AskInt` / `askInt`, ...) keep generated Java/C# typed.


## As-built note — shipped-seed auto-merge (Dec 12, 2026)

Live verification of the prev./loops build found existing saved
libraries (25 files) missing the new shipped seeds
(demo.Counter, demo.Counter.add, demo.play, demo.play_game):
shipped updates only arrived via the manual Re-import card, and
the test suites depended on the saved library containing seeds.

Fix: on load, a saved library automatically gains shipped seed
files it has never had. The library payload records
`shippedSeen` (seed ids ever had); a seed is added only when
absent from the library, absent from the Trash, and not in
`shippedSeen`. User-modified copies are never overwritten,
trashed/permanently-deleted shipped files stay deleted,
user-only files are untouched, and different-version shipped
files remain the manual re-import choice. Additions are noted
in the Library status line; nothing runs. Libraries saved
before `shippedSeen` existed treat missing untrashed seeds as
never-had (added once, then recorded). Golden/executed tests
also fill missing seeds from the shipped seed registry, so
they no longer depend on saved-library state.
