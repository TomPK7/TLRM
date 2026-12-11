# Spec amendment — pipp state and iteration: `prev.`, variables, instance rules

Date: 2026-12-10. Status: decided by Tom in chat (Dec 10, 2026), design
only — **nothing in this note is built**. To be folded into the next
spec version (v0.6). The v0.5 baselines (Mapps Spec v0.5, CShort Syntax
Spec, Mapps Full Product Plan, frozen 2026-11-28 in
`phase-0-baseline/`) are **not** edited; this amendment is the
versioned record until v0.6 is written.

Numbering continues the sequence in
`sys-namespace-and-emitter-rule-2026-11-30.md` (Decisions 1–7) and
Decisions 8–11 (case rules, default namespace `user`, type-first
declarations, bare `ret` — decided Dec 2–3, 2026, recorded in the
app's code and golden tests, not yet in a spec file). The decisions
below are therefore Decisions 12–19. The loop variable (§ "Proposal")
is not numbered as a decision: it is proposed design, not decided.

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
- `prev.<artifact>` is absent — `nul` — on the first run, when
  there is no previous run. The fallback to a default state is
  therefore written with `??` (`nco`, null-coalescing, already in
  the language), not with a special first-run construct. Example
  (exact spelling of the `prev.` reference and of `new` in this
  position is illustrative — see Open questions):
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
- `prev.` is a *source*, like `ask.` — it says where a value comes
  from. It does not change what a variable is, and it does not
  make the pipp stateful in the hidden sense: the previous run's
  artifact is a recorded, inspectable value, and a run can always
  be forced fresh (default state) for testing. Golden tests must
  run fresh, or they become order-dependent on prior runs.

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

## Proposal — a loop variable in pipps (proposed, not decided, not built)

- For **automated simulation** — run a pattern a set number of
  turns, or until the game is complete, and view the results —
  the proposed design is a **loop variable**: a variable
  initialized early and rebound each iteration of a pipp loop,
  e.g. a state variable advanced once per turn until a `get` like
  `is_done` is true, with a **max-iterations guard** so a bad
  exit condition cannot hang the run.
- Per-turn input inside the loop comes from a list supplied up
  front (one element consumed per iteration) or is generated
  inside the loop by another pure mapp (an AI move, a dice roll,
  a rule). It does **not** come from fresh `ask.` prompts per
  iteration — see Decision 19.
- Persistent state (`prev.`, Decisions 14–17) is for **interactive
  turns** — one Run per turn, fresh human input at run start,
  state carried over. The loop variable is for **automated
  simulation** — many turns inside one run. Same state mechanics
  (a class instance advanced with `wth`), different tempo.
- Status: proposed design only. No loop construct is decided, and
  none is built by this note. Before building, the loop needs the
  open questions below settled — in particular how the Workbench
  shows per-iteration state and how a failure names its iteration.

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

## Decision 18 — mid-run input: `ask.` is collected up front; pause-on-exception is the only exception

- Restates spec v0.5 §1 and §3, unchanged by this note:
  **`ask.` values are prompted once, at run start, and a mapp
  never prompts mid-run.** Every `ask.` value is collected up
  front; the run then proceeds unattended.
- Writing `ask.` at a mid-pipp step's call site is already allowed
  and conflicts with nothing: the `ask.` may appear anywhere in
  the text, but the *collection* is still up front, before
  anything runs.
- The existing narrow exception is **pause-on-exception**: if
  something genuinely needs a person mid-run, that item or step
  pauses and asks, with a small set of choices, and the answer is
  recorded alongside the start-of-run human inputs. Prompt
  connectors are specified as that exception path, to be built
  only when a real pipp needs a mid-run decision.
- **General mid-run prompting is not adopted.** It would
  complicate run records, transpilation (generated code cannot
  prompt), and the "decide up front" principle that keeps runs
  unattended and reproducible. In particular, a pipp loop does
  not get fresh `ask.` prompts per iteration (see Proposal
  above); per-turn input in a loop is a list or a generated value.

## Decision 19 — what this does not change, and what is still open

- **Not changed by this note:** no code was changed; mapps stay
  pure (Decision 12); the binding system, the acyclic step graph,
  the `wth` immutable-update rule, Decisions 1–11, and the
  spec v0.5 rule that `ask.` is collected up front all stand.
  The Counter example remains a chat example, not a shipped
  library file — shipping it is a separate decision.
- **Open questions** (to settle before building `prev.` or the
  loop):
  - Exact `prev.` spelling and syntax details — the example in
    Decision 14 is illustrative; the checker, transpiler and
    quick reference need the settled form, including what
    `prev.<artifact>` means for a pipp called with different
    arguments on different runs.
  - How the Workbench shows the previous run's artifacts and the
    current variable values, and how a user resets a pipp's
    `prev.` (a visible reset, and a forced-fresh run) without
    that looking like a bug.
  - Debugging a loop: a failure must name **which iteration**
    failed and the state at that point, not just the final
    result; run history must record per-iteration state or at
    least the iteration count.
  - Whether `prev.` needs a per-workbench scope rule beyond
    Decision 16 (a pipp reused from two workbenches is two
    instances, but the Workbench UI must make that visible).
