# docs/ — specs and decisions

The specs and decision records behind the TLRM app in this repo.
Added 2026-12-06 from the workspace copies (the repo had no `docs/`
before — nothing here overwrote a repo copy). The spec PDFs
themselves are not in this repo: uploading them is parked long-term,
so the `.txt` extractions below are the primary readable copies and
the `.html` sources are the formatted versions.

## The specs (frozen v0.5 baselines)

| File (primary) | Formatted | What it is | Pages | Dated |
|---|---|---|---|---|
| `mapps-spec-v0.5.txt` | `mapps-spec-v0.5.html` | Mapps Spec v0.5 — Workbench, Mapps, Pipps, and Parms | 19 | 2026-11-25 |
| `cshort-syntax-spec.txt` | `cshort-syntax-spec.html` | CShort Syntax Specification — for Mapps, Pipps, and Parms | 21 | 2026-11-26 |
| `mapps-full-product-plan.txt` | `mapps-full-product-plan.html` | Mapps — Full Product Plan | 15 | 2026-11-26 |

Each spec has its formatted HTML source alongside it, so the text can be
maintained without rebuilding a PDF from scratch:

- `mapps-spec-v0.5.html` + `mapps-spec-v0.5-outline.md` — the source
  HTML the spec PDF was rendered from, plus its section/claim outline.
- `cshort-syntax-spec.html` + `cshort-syntax-spec-outline.md` — same
  for the CShort syntax spec.
- `mapps-full-product-plan.html` + `mapps-full-product-plan-outline.md`
  — same for the product plan.

The `.html` sources are self-contained (no external references, no
media files). The build scaffolding that produced the PDFs (patch
scripts, render reports, page-validation screenshots) was deliberately
left out — it is build history, not the document.

The v0.5 baselines are frozen: the workspace also holds byte-identical
copies under `phase-0-baseline/`, so those were not duplicated here.

## Decisions since v0.5

`spec-amendments/sys-namespace-and-emitter-rule-2026-11-30.md` is the
versioned record of the decisions made after v0.5 froze, to be folded
into spec v0.6 (the v0.5 baselines above are not edited). It records
**Decisions 1–7**: the `sys` base-framework namespace (Decision 1),
the emitter non-leak rule (Decision 2), the `cls` class model
(Decision 3), class/method file syntax (Decision 4), access modifiers
(Decision 5, Dec 2), list operations (Decision 6, Dec 2), and casting
plus string encoding (Decision 7, Dec 2).

Note: Decisions 8–11 (case rules, default namespace, type-first
declarations, bare `ret` — all decided Dec 2–3) are **not** in that
file and were not in any workspace file at the time this folder was
assembled; they live in the app's code and golden tests
(`js/09-autostyle.js`, `js/10-golden-tests.js`) instead. If a
Decisions 8–11 record is written, it belongs in `spec-amendments/`
next to this one.

`spec-amendments/pipp-state-and-iteration-2026-12-10.md` records
Decisions 12–23 (Dec 10–12, 2026, design only, nothing built):
mapps stay pure with state threaded as a value, no `state`
keyword, the `prev.` source prefix (run-start snapshot of artifact
history) for the previous run's artifact of the same pipp
instance, instance rules (workbench + call path, each call a fresh
instance by default), sharing by passing state in as a port, the
rejected forward-reference idea, pause-on-exception (18a) vs the
pausing ask connector (18b), Fresh run / Clear history, the
constructor model, loops in pipps, and paired brackets defining a
block (block calls and bracket blocks, queued for the next build),
and the transpiler host class for `prev.` and connector `ask.`.

`spec-amendments/adapters-wasm-parked-2026-12-12.md` is a **parked**
design note (Dec 12, 2026, nothing built): Tom's adapter model — a
black-box declaration referencing an outside framework (dlls for
.NET), accessed in CShort syntax, returned values becoming artifacts
while everything outside the box stays pure — why the browser cannot
load a dll or execute `System.Random` while transpiled desktop C#
can, the JS shim / desktop bridge / transpile-only / WASM options,
the WASM assessment (module + declaration signatures, sandboxed,
host imports recorded like `ask.` answers, WASI file/network denied
by default, per-language runtime costs, reuse as a per-adapter build
step), a possible phasing, and the open decisions. `sys.random` was
built instead meanwhile.

`spec-amendments/field-assignment-and-copy-in-purity-2026-12-13.md`
records Tom's Dec 13, 2026 decision, built the same day: field
assignment generally (`obj.field as v`, nested
`gameState.players[i].name as …`, declared fields only, `get`
read-only, `prev.`/`ask.`/`parm.` refuse), and purity moved to the
call boundary — every invocation deep-copies mutable in ports and
the receiver, so instances/lists/rows mutate freely in scope and
never reach the caller, an artifact, or the `prev.` snapshot.
`wth` stays the explicit shallow copy. Transpilers emit the same
copy-in (helper only when a file copies) and native field sets.
