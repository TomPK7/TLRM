# Adapters and WASM — design note (PARKED)

**Status: PARKED.** Recorded 2026-12-12 at Tom's direction. Nothing in
this note is built, and nothing here is a decision to build it. It
records the model Tom described and the assessment that followed, so
the thinking is not lost; `sys.random` (seeded, pure) was built
instead meanwhile, which covers the immediate need — a random number
in a mapp — without any of this machinery.

## Tom's model: the adapter as a black box

- An **adapter** is a black box around an outside framework. Its
  declaration file is like a class file — a declaration, not bodies —
  except that instead of declaring method bodies it gives a
  **reference to the framework** (for .NET, its dlls).
- The adapter's name is how CShort code reaches in: through it, you
  access the framework's classes and methods **in CShort syntax**.
- Calls into the box **return values, and those values become
  artifacts** like any other mapp output.
- **Everything outside the box in TLRM remains pure.** The impurity
  is contained at the boundary: the returned value is recorded (it is
  an artifact, with the usual history), and the insides of the box
  are not worried about — no attempt to make the framework itself
  pure, replayable, or inspectable from CShort.
- The motivating example is .NET's `System.Random`: a framework class
  Tom would like to call from a mapp, with the number it returns
  recorded as an artifact and the rest of the pipeline staying pure.
- Ideally the same mapp **runs the same everywhere**, and the idea
  generalizes beyond .NET — JavaScript, Java, and Python libraries
  are the same shape of problem.

## Why the browser is the hard part

- The TLRM interpreter runs in a browser. A browser **cannot load a
  dll** and cannot execute `System.Random`; there is no .NET runtime
  in the page to call into.
- **Transpiled C# on the desktop can** use it natively — a generated
  program referencing the framework is ordinary C#. So a
  transpile-only adapter is easy in exactly the environment where it
  is least needed, and impossible in the environment (phone browser)
  where TLRM is meant to run.
- The options considered for closing that gap:
  - a **JS shim** — a hand-written JavaScript stand-in behind the
    same declaration, so the browser runs the shim and the desktop
    runs the real framework (two implementations to keep agreeing);
  - a **desktop bridge** — the browser asks a companion process on
    the desktop to make the call (needs the desktop present and
    reachable, which breaks the phone-only workflow);
  - **transpile-only** — adapter calls are a check/transpile-time
    feature and an error (or a recorded-value replay) in the
    interpreter;
  - **WASM** — compile the framework code to WebAssembly and run it
    in the page (assessed below).

## WASM assessment

- In this shape an adapter is a **`.wasm` module plus declaration
  signatures**: the declaration file states the classes/methods and
  their port types in CShort terms, and the module is the black box
  behind them.
- WASM is **sandboxed** by construction. Anything the module needs
  from the host — entropy, the clock — comes through **host imports**,
  and those host-supplied values can be **recorded the way `ask.`
  answers are recorded**: the run record shows what the box was fed,
  so a run can be understood (and potentially replayed) without
  opening the box.
- **WASI file and network access are denied by default.** An adapter
  gets no filesystem and no network unless a future decision grants
  them explicitly, per adapter, with the grant visible.
- Per-language reality:
  - **C#** reaches WASM through the **.NET WASM** runtime — it works,
    but the runtime is large and startup is not free; AOT compilation
    trades build time and size for speed. Whether that is acceptable
    on a phone is a measurement, not an assumption.
  - **Java** reaches WASM through **TeaVM** (ahead-of-time compiled
    bytecode), with its own subset limits.
  - **Python** reaches it through **Pyodide**, which is heavy — a
    whole CPython interpreter in the page.
  - **JavaScript** needs no WASM at all; it is already native in the
    browser, so a JS adapter is just the shim shape with a
    declaration in front of it.
  - **C / C++ / Rust** compile to tiny, fast WASM modules — the best
    fit for the mechanism, though not where Tom's motivating
    libraries live.
- **Reuse is a build step per adapter.** An existing dll, jar, or
  package cannot be dropped in as-is; it must be compiled to WASM
  together with its runtime, per adapter, before TLRM can load it.
  The declaration file references the result of that build, not the
  original artifact.

## Possible phasing (if this is ever unparked)

1. **Adapter interface first** — the declaration form, checker
   support, an **impurity badge** wherever an adapter is used,
   run-record logging of what crossed the boundary, and transpiler
   behaviour that is either native or a clear error per target.
   No WASM yet; this layer is what makes the black box honest.
2. **WASM host in the interpreter** — load a module, wire its host
   imports (entropy/clock recorded), deny WASI file/network.
3. **Measure the motivating case** — a `System.Random` wrapper
   compiled to WASM, measured on a phone (size, startup, call cost)
   against a JS shim behind the **identical interface**, so the
   choice between them is evidence, not preference.
4. **Java / Python later, opt-in** — TeaVM and Pyodide adapters only
   if a real need shows up; their runtimes are not carried by
   default.

## Open decisions (none made)

- The **declaration form**: how a declaration file names the
  framework/module, its classes and methods, and their types — and
  how much of a framework's surface one declaration may claim.
- **Impurity marking**: how adapter use is badged in the Library,
  Workbench, and run record, and **where adapter calls are allowed**
  (mapps? pipps only? never inside a pure mapp that others depend
  on?).
- **Replay vs re-call**: on a rerun, does an adapter call re-enter
  the box, or replay the recorded returned value (and recorded host
  inputs) from the previous run?
- **Transpilation per target**: native call, shim, or clear error —
  decided per target language, including what a generated program
  must reference to build.
- **Host implementation per environment**: browser interpreter,
  desktop transpiled program, and any future native shell each need
  their own host side of the boundary.
- **Scope, security, and sharing warnings**: what an adapter may
  reach, what a shared workspace containing one must warn about
  before it runs someone else's box, and how that warning reads.

## Parked

Parked 2026-12-12 at Tom's direction, after the model and the WASM
assessment above were talked through. `sys.random` — a seeded PRNG
written as a pure library mapp, with the current time as the default
initial seed only when no seed is given — was built instead
meanwhile. Unparking this note means starting from the open
decisions, not from code.
