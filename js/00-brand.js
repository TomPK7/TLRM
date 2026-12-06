
      /* ============================================================
         PHASE 0 BASELINE — FROZEN
         Mapps Spec v0.5 (19 pages, SHA-256
         fa251f5edb1bb12b977319eea7f9d0d5deed41f9a42ee8bed1fcb09ae535b64e)
         and CShort Syntax Spec (21 pages, SHA-256
         67ff676f03a7087d386a38574aed50f662cc82ad4045096b3e65f48d123a7344)
         are frozen. Manifest schema v1 is drafted under the goal
         workspace. Phase 1, piece 1 adds one storage adapter: a
         local autosave working cache (see Layer 3, autosave
         section). Phase 1, piece 2 adds the saved library: a
         durable, versioned library store under its own generic
         key (see Layer 3, saved library section), with
         write-through saves, run records that note the library
         versions used, and a soft-delete trash. Phase 1, piece 3
         adds named workspaces: a local registry under its own
         generic key (see Layer 3, workspaces section) holding
         one manifest-v1 record per workspace — open tabs,
         drafts, artifacts, and runs — while workspaces only
         reference the shared library, never copy it. Phase 1,
         piece 4 adds workspace bundle export/import (see Layer 3,
         bundle section): one archive per workspace with a
         manifest.json at the root (manifest schema v1), files/,
         artifacts/, exports/, and library/ copies, plus an
         import flow that previews before confirming and never
         runs anything on import. Phase 2, piece 1 adds the
         synced-folder adapter (see the Sync section in the
         Library view): a sync-folder snapshot ZIP / folder
         export with the D2/D3 layout, sync-in with a
         confirm-first preview, and conflict copies — never a
         silent overwrite. No sharing yet. This version records
         that live-verified synced-folder adapter build as an
         artifact version; no behaviour change. It also records
         the tab-close and library "Open" refinements, already
         present and live-verified in the file, with no behaviour
         change: a close (×) on each editor tab in renderTabs(),
         closeTab() flushing first via commitLibraryChange()
         before removing the tab, closing the active tab
         activating a neighbour tab, the last open tab's ×
         disabled so the editor never ends up with no tab,
         generated transpiled tabs closing via
         closeGeneratedTab() back to the source tab, and library
         item buttons in renderLibrary() (all subtabs) reading
         "Open" — the same openEntry() behaviour, no new mode or
         button — with Run staying at the top of the Workbench
         view. Phase 2, piece 2 adds history and snapshots (see
         the Snapshots section in the Library view, Workspaces
         subtab): named snapshots per workspace stored as full
         manifest captures in the manifest's snapshots array
         (schema v1, snapshots never nest), restore that first
         saves an automatic pre-restore snapshot and writes
         captured contents back into the shared library as
         version-bumped edits, run history in the same card,
         snapshots riding in bundle and sync exports, and a
         sync pre-merge snapshot taken on any conflicting
         sync-in. Phase 2, piece 3 adds private sharing (see
         the Private sharing card in the Library view,
         Workspaces subtab): workspace shares carry the existing
         workspace bundle, and single-file shares carry a
         one-file library bundle, each inside a tlrm-share
         package with a separate share code — the package stores
         only a SHA-256 hash verifier of the code, never the
         code itself. Parms are excluded by default (per-parm
         opt-in; secret-looking parms are flagged and need a
         second confirmation). A local share registry under the
         generic key app.shares.v1 records sent and received
         shares, with revocation enforced in this app on this
         server and no public sharing anywhere. Phase 3, piece 4
         adds onboarding and the expanded starter library plus the
         accessibility pass (see the First-run guide card in the
         Library view, the Run now button in renderLibrary(), the
         new text.* / cards.names_only / demo.celsius_to_fahrenheit /
         cards.deck_names starters, and the :focus-visible / sr-only
         / step-status-text accessibility additions): a short,
         dismissible, non-modal first-run guide (5 steps, each naming
         the exact control), per-example Run now buttons that open a
         file and run it with its sample inputs, visible focus on
         every control, and text equivalents for every status dot.
         Sys migration, Step 1 adds cls class files (spec amendment
         Decisions 3–4): a Classes subtab in the Library, class
         declarations (in fields, use mapp method references, get
         computed fields), method mapps whose ns line carries the
         class (ths implied), shorthand and plain method calls as
         one call, overloads mandated in a single file with
         signature matching, new construction with named fields,
         and wth copies — proven on cards.Card, used by
         cards.names_only. The sys.* migration itself (Step 3) and
         the 11 host methods are untouched.
         Sys migration v2, Step 11 adds Decision 5 access
         modifiers on classes: pub / pri / pro / itl before cls
         (default pub, existing files unchanged), one gate
         (checkClassGate / emitClassGate) enforced identically
         for the shorthand and the plain form in the interpreter
         and the transpiler, the modifier as a badge on the
         Classes subtab and a choice in the + New cls template,
         a version bump plus a Library warning when a class is
         closed (pub → pri / pro / itl), and the modifier emitted
         where each transpiled target supports it. The modifier
         gates extension only — not construction, port use, or
         field reads. Nothing else changes in this step.
         Decision 9 adds the default namespace "user": the ns
         line of a mapp / pipp / cls file is optional, and a file
         without one is in the default namespace (its identity is
         still the full ns.name — a file starting "mapp
         count_words" is user.count_words; shipped files keep
         their explicit namespaces, untouched). The Library,
         tabs, and editor show default-namespace files by their
         short name with a small "user" badge; bundles, sync, and
         storage keep the full name, so an imported count_words
         cannot silently overwrite one. The file name follows its
         content on save: editing the name or the ns line renames
         the file automatically, and a rename whose new full name
         is already taken is refused with the conflict named —
         never an overwrite, never a duplicate. An unqualified
         call (count_words(...)) resolves in the calling file's
         own namespace first, then the default namespace, in the
         interpreter, the transpiler, and the dependency
         checkers alike; if it is still ambiguous after those two
         steps it is a check-time error naming the candidates —
         never a guess. Fully qualified calls work as before, and
         no other language behaviour changes.
         ============================================================ */
      /* ============================================================
         BRAND — the single source of truth for product branding.
         TO RENAME THE PRODUCT: change this one object (name,
         tagline, fullName) and the artifact display name. Nothing
         else needs to change and no data migration is needed:
         every UI title, header, breadcrumb, and help text reads
         the product name from here, and file formats, manifest
         records, storage keys, library paths, and run records
         deliberately use generic, versioned, product-neutral
         keys — none of them embeds the product name.
         ============================================================ */
      const BRAND = { name: "TLRM", tagline: "Type less, run more", fullName: "TLRM — Type less, run more" };
      document.title = BRAND.fullName;
    