# Mapps Full Product Plan - Outline

Section: Cover and executive summary
Claim: The prototype proved the language and workflow; persistence is the single change that makes it a product Tom can trust with real dev tasks.
Source: Conversation Nov 25-26 - interpreter, transpiler, workbench built and confirmed working; user request for saved library + save/load workspace.

Section: What the prototype proved, and what it has not
Claim: Interpreter, transpiler, and 3-tab workbench are validated; durability, sync, sharing, and hardening are unproven and are the product work.
Source: Prototype delivery notes - in-memory only, Java all-call limit, starter library list.

Section: Vision and principles
Claim: Mapps wins by keeping files as truth, mapps pure, and the barrier to first run near zero, on phone and desktop.
Source: Mapps spec v0.5 and CShort spec decisions D1-D7, workbench model.

Section: Who it is for and the jobs it does
Claim: Primary user is a solo developer-designer working in short phone moments and longer desktop sessions; card generation is the proving workflow, not the limit.
Source: MEMORY - Tom software developer, limited time, Drive CSVs to card images, eye strain / mobile typing constraints.

Section: Core model in product terms
Claim: Library, workspace, manifest, artifacts, and open tabs are distinct objects with distinct lifetimes; confusing them caused the Add to Bench / Insert problem.
Source: Spec - central mapp files, shared library, workbench as container, manifest tracking.

Section: Persistence and sync - options and recommendation
Claim: File-first local persistence plus export/import ships first; Git/Drive sync second; account cloud only when sharing demands it.
Source: User workflow - desktop as build env, phone edits, minimal setup per project.

Section: Save and load, specified
Claim: Autosave, named workspaces, and a portable workspace bundle make reload, device switch, and backup boring and predictable.
Source: User request - manifest, artifacts, open editor tabs saved/loaded.

Section: Scope - MVP, V1, later, and non-goals
Claim: MVP is persistence and reliability only; new language features wait until Tom is using it daily.
Source: Agreed build order - interpreter first, transpiler second, pieces in order.

Section: Experience plan
Claim: Keep the reorganized 3-tab model; product work is trust cues - saved state, dirty dots, restore - not a redesign.
Source: UI reorganization Nov 26 - Workbench default, Artifacts, Library, quick reference.

Section: Technical architecture
Claim: One AST, two back ends, and a storage adapter interface let persistence change without touching the language core.
Source: Spec Section 13 - shared tokeniser/parser/AST, interpreter + transpiler.

Section: Safety, correctness, and quality
Claim: Running user code in-app needs sandboxing, golden spec tests, and executed transpiler tests before anyone else relies on it.
Source: Prototype testing - validate_cards 3 valid / 2 bad executed in JS and Python.

Section: Phased roadmap with exit gates
Claim: Each phase ends with a checkable gate in Tom's own workflow, not a feature count.
Source: Rulebook done-when style; phase order from conversation.

Section: Risks, costs, and success measures
Claim: Biggest risks are sync conflicts, scope creep into a general IDE, and phone authoring friction - all manageable if named early.
Source: Conversation constraints.

Section: Open decisions and immediate next steps
Claim: Five decisions from Tom unlock Phase 1; the rest can be decided with a working saved version in hand.
Source: Open forks raised Nov 26 - persistence backend, sharing, hosting.
