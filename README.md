# TLRM

Type Less Run More — Mobile Programming. Make your phone your own computer again.

TLRM ("type less, run more") is a shorthand programming language called
**CShort** plus **mapps** — small, chainable micro-apps that run on a
workbench. A mapp is a single function written in a few terse lines; mapps
chain together into pipelines (**pipps**), and the workbench runs them,
shows the results as artifacts, and can transpile them to C#, Python, Java,
and JavaScript.

This GitHub repo is TLRM's **primary home**: the latest, most up-to-date
version of the app lives here.

## Run it

TLRM is a static web app — no build step, no server code, no install.

- **Online:** <https://tompk7.github.io/TLRM/> (GitHub Pages serves this repo)
- **Locally, just open it:** double-click `index.html`, or open it in any
  modern browser. Everything runs in the browser; your library, workspaces,
  and settings are stored in that browser's local storage.
- **Locally, served:** from this folder, run e.g.
  `python3 -m http.server` and open <http://localhost:8000/>.

## Layout

```
index.html            Markup only. Links css/ and js/ with relative paths.
css/
  styles.css          All of the app's CSS (single file, by design).
js/                   Plain classic scripts, loaded in numbered order.
  00-brand.js         BRAND config — the single source of truth for the
                      product name. To rename the product, change this
                      one object; storage keys and file formats are
                      product-neutral on purpose.
  01-first-run-guide.js   Dismissible first-run guide card.
  02-language-core.js     Layer 1 — Language Core: CShort tokeniser,
                          parser, and AST.
  03-transpilers.js       Layer 2 — Execution: C#, Python, Java, and
                          JavaScript emitters.
  04-workbench-app.js     Layer 3 — Workbench App: views, starter
                          library, editor, Run form.
  05-workbench-continued.js  Layer 3 continued: tabs, library tools,
                          bench artifacts, manifest, autosave.
  06-bundle-export-import.js  Workspace bundle export/import (one ZIP
                          archive per workspace, manifest at the root).
  07-library-refinement.js    Library subtabs + library export/import.
  08-branding-views.js        Branding fill + view navigation.
  09-autostyle.js         Decision 8 — per-name-type casing styles,
                          with Mapps / Pipps split and the syntax
                          form (alpha / symbol / leave as is).
  10-golden-tests.js      Golden tests (the frozen spec examples, run
                          against the same functions Run uses).
  11-executed-transpiler-tests.js  Executed transpiler tests.
  12-sync-adapter.js      Synced-folder adapter (library as a plain
                          folder of text files; Git on the desktop).
  13-history-snapshots.js  History and named snapshots per workspace.
  14-private-sharing.js   Private sharing (workspace and single-file
                          shares; no public sharing).
  15-large-csv-import.js  Large CSV import card.
  16-expl-toggles.js     Collapsible explanation headers.
  17-dismissed-explanations.js  Dismissed explanations (Docs):
                          persistent dismissal under
                          app.dismissedExplanations.v1, with
                          Restore back to the original place.
docs/                 Specs and decisions: the frozen v0.5 spec PDFs
                      (Mapps, CShort syntax, full product plan) with
                      their readable HTML sources, plus the
                      spec-amendments record (Decisions 1–7). See
                      docs/README.md.
```

Script load order matters: the files are plain classic scripts that share
one global scope, and they must load in numbered order — exactly the order
the blocks appeared in the original single-file build. Do not reorder them
or load them with `defer`/`async`/`type="module"`.

## What is in the app

- **Library** (default view): your mapps, pipps, parameter sets, classes,
  and workspaces, plus a shipped starter library (including `demo.pick`
  with four overloads, `cards.*`, `sys.*`, and `text.*`).
- **Workbench**: edit a file, run it with a form, see the step trace and
  the artifacts it produces, and transpile it to C#, Python, Java, or JS.
- **Artifacts**: everything a run produced, and the manifest behind it.
- **Docs**: the CShort quick reference, plus any explanations you
  dismissed elsewhere in the app — readable there, and restorable to
  where they were.
- **Settings**: Autostyle — per-name-type casing (Mapps and Pipps style
  separately), the syntax form (letters only / special characters /
  leave as is), and when it applies.
- **Tests**: golden tests and executed transpiler tests run in the app,
  against the same code the Run button uses.
- **docs/**: the specs and decisions behind the app — the frozen v0.5
  spec PDFs with their readable sources, plus the spec-amendments
  record (Decisions 1–7). See `docs/README.md`.

Data stays in the browser (local storage keys such as
`app.workspace.autosave.v1`, `app.library.v1`, `app.workspaces.v1`,
`app.sync.v1`, `app.shares.v1`). Export a workspace bundle (`.zip`) or a
sync-folder snapshot to take your work elsewhere; nothing is uploaded
anywhere by the app itself.

## Status

Current build state: golden tests 61/61, executed transpiler tests 28/28
(JS). Language decisions 1–11 are in force, including the `sys` base
namespace, the `cls` class model, access modifiers, list operations,
casting, case rules, type-first declarations, and bare `ret`.
