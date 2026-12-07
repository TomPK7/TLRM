# CShort Syntax Specification - Outline

Section: Cover and status conventions
Claim: Every form in this spec is labelled Yours (from Tom's matrices), Completed (proposed to fill a gap in his inventory), or New (needed only by mapps/pipps/parms) - nothing proposed is passed off as his.
Source: CShort-Language-Mapping-Matrix.csv (43 mappings); Complete_CSharp_Specifications_to_CShort_Mapping_Matrix.csv (209 rows, C# inventory with CShort column largely unfilled).

Section: Design principles
Claim: An alpha-only option exists for everything; forms are 1-3 letters where possible, systematic, and collision-checked.
Source: User request Nov 25, 2026; File 1 patterns.

Section: Lexical rules
Claim: Identifiers, numbers, strings, comments, indentation and paired letter delimiters (q p, d b, u n) make symbol-free typing possible without banning symbols.
Source: File 1 punctuation rows; Mapps spec v0.5 literal rules.

Section: Types
Claim: Tom's 18 type forms stand; a small completed set plus mapps port types (lst, dct, fil, any) finish the table.
Source: File 1 type rows.

Section: Operators and precedence
Claim: Every operator category in the 209-row inventory gets an alpha form, in a stated precedence order.
Source: File 1 operator rows; File 2 operator categories (Primary through Assignment/Lambda).

Section: Keywords completed
Claim: All C# reserved and contextual keywords from the inventory get a CShort form, derived by stated shortening rules and checked for collisions.
Source: File 2 keyword lists; File 1 keyword rows; MEMORY examples (abstract->abs, foreach->feh).

Section: Grammar for mapps
Claim: A mapp file is header (ns, name, in/out ports) plus an indented body of a small statement set.
Source: Mapps spec v0.5; assistant's Nov 25 syntax sketch in parent chat.

Section: Calls and input binding
Claim: Sources live at the call site and are read off the value (ask., parm., in., step name, literal); calls are positional or named, generated templates always named.
Source: Mapps spec v0.5 decisions.

Section: Pipps syntax
Claim: A pipp is wiring only: named steps, calls, branch/filter, multi-call; pipps call pipps and mapps, mapps never call pipps.
Source: Mapps spec v0.5 calling rule.

Section: Parms syntax
Claim: A parm file holds imports, values and ask prompts and maps them to initial calls; human input only at run start.
Source: Mapps spec v0.5.

Section: Transpilation and export
Claim: CShort transpiles from one AST to C#, Java, and JavaScript (ES6+) per the Guide, and to Python as a fourth target added at the author's request; the transpiled export is generated, read-only, line-mapped. Python is not the hard case: it needs only a new emitter on the shared AST (indentation and newline structure already match, types become annotations), and the constructs with no Python equivalent are already out of scope for mapps v1.
Source: Mapps spec v0.4/v0.5 export feature; Guide v1.0 target list; author's decision Nov 25, 2026 to keep Python as a target if the transpiler cost is low - Section 13 assesses that cost as low for the mapps subset.

Section: Collisions and the le/ge question
Claim: Known collisions (as, in, ush, sel, ns/nsp, dt in decimals) each have a stated resolution; the source's >= le / <= ge pairing looks swapped and is flagged, not silently fixed.
Source: File 1 rows; parent agent flagged le/ge Nov 25.

Section: Completeness audit
Claim: Every category in the 209-row inventory is either specified, or named out of scope for mapps v1 with a form still assigned.
Source: File 2 categories.

Section: Worked examples
Claim: count_words, validate_cards, and the card-generator pipp + parm all work in both symbol form and fully alpha-only form.
Source: Parent chat examples; Mapps spec worked example.

Section: Open decisions
Claim: Six decisions are Tom's to ratify, each with a recommendation; the spec is usable before he decides.
Source: Collisions and proposals above.

## Revision: Guide v1.0 incorporated (this build)

Section: Source hierarchy (cover, Sections 1, 14, 15, 17)
Claim:   The CShort Language Specification & Guide v1.0 is now the primary source; the mapping matrix is second, the 209-row C# listing remains the completeness inventory. Earlier Completed proposals that conflict with the Guide are superseded, not kept.
Source:  CShort-Language-Specification-Guide.txt (v1.0).

Section: Corrected forms (Sections 4-7, 16, 18)
Claim:   The Guide's forms stand: lte/gte (not le/ge), neq (not ne), not (not nt), cth for catch, itl for internal, rcd for record; stt, stc, vrt, ovr, rdo, cns, asy, awt, nul confirmed as Guide forms.
Source:  Guide Sections 3-5.

Section: The as rule (Sections 4, 5, 14)
Claim:   as is context-sensitive per the Guide: assignment in statements, cast in expressions. The invented cst form is dropped.
Source:  Guide Section 4.

Section: Dual syntax as architecture (Sections 1, 2, 13)
Claim:   Mobile Mode (alphabetic delimiters d/b, q/p, u/n or v/^, no parens after if/whl/for, newline terminators) and Desktop Mode (classic symbols, same keywords) are two spellings of one language over a single AST; targets are C#, Java, JavaScript (ES6+).
Source:  Guide Sections 1, 2, 6.

Section: Queries, async, errors (Sections 6, 7, 8)
Claim:   LINQ-style query words frm/inn/whr/ord/sel/asc and the asy/awt + try/cth patterns from the Guide's examples are first-class in the spec.
Source:  Guide Section 5, Example 5.

Section: The dec double use (Sections 4, 14, 17)
Claim:   The Guide uses dec for both the decimal type and the decrement operator, context-sensitive. The spec calls this out explicitly rather than leaving it quiet; dcr stays reserved as an escape hatch (Decision D4).
Source:  Guide Sections 3-4.

## Revision: Python target added (this build)

Section: Python as a fourth target (Cover, Sections 13, 17, 18)
Claim:   Python joins C#, Java, and JavaScript (ES6+) as a transpilation target, clearly marked as the author's addition rather than a Guide target. Section 13 gives the difficulty assessment the decision was conditional on: for the mapps subset Python is a new emitter on the shared AST, not a new transpiler - indentation/newline structure matches, feh/cth/asy/awt map directly, types become annotations, queries become comprehensions; member operations need the same per-target mapping the other targets already need; pointers, ref/out, unsigned types, and chk/unc have no Python equivalent but are already out of scope for mapps v1, so the Python emitter rejects them plainly. dec maps to Decimal. Section 17 records the decision as settled; the cheat sheet names Python among the targets.
Source:  Author's message Nov 25, 2026: Python can remain a target if a transpiler for it is not too challenging.

## Revision: All decisions settled + ns keyword (this build)

Section: Decisions D1-D7 (Cover, Sections 14, 17, 18)
Claim:   The author accepted every recommendation on the open decisions, and then confirmed D2 as wholesale acceptance. D2: all remaining Completed keyword and operator forms accepted as specified, in full - no batch review, no staged sign-off; the mapps subset (Section 8) is implementation order only. D3: qu...qu defined but optional. D4: Guide's dec stands, dcr reserved. D5: to stands. D6: mixing allowed inside a statement. Section 17 is retitled "Decisions - all settled"; no open decision remains.
Source:  Author's messages Nov 25, 2026 accepting all recommendations, then confirming wholesale acceptance for D2.

Section: Namespace keyword ns (Sections 3, 6, 7, 14, 17)
Claim:   ns causes no clash - checked against every table: no other token is ns; cns (const) and uns (unsafe) are distinct whole tokens and the tokeniser matches whole words. By the author's decision ns replaces the Guide's nsp everywhere (headers and full CShort declarations); nsp is superseded and retired, recorded as Decision D7 and as an author override alongside the Python target.
Source:  Author's message Nov 25, 2026; Guide v1.0 lines giving nsp (core.accounts examples).

Section: Buildability verdict (Section 14)
Claim:   No collision in the register blocks building a working version from the spec as-is. Each resolves mechanically: superseded forms are not recognised; token shape decides (dt in decimals, digit vs letter after the point); grammar position decides (as, dec, in - never the same position); file kind decides (imp). Residual work is parser tests for as and dec first, not new syntax; dcr stays reserved; Section 15 v1 scope cuts shrink the surface.
Source:  Author's question Nov 25, 2026; Section 14 register entries.

## Revision: Multiple returns + batch mapping, and the in-app interpreter (this build)

Section: Multiple returns and batch runs (Section 13, pages 14-15)
Claim:   Neither feature needs native support in a target. ret with several values returns one bundle with named fields, in declared order: C# value tuple, Python tuple, JavaScript array/object destructured, Java a generated record per mapp (e.g. ValidateCardsResult). The all multi-call is a generated loop - one call per input set, each out port collected into its own list, in input order - and batching adds one list level per port (lst row -> lst lst row), which is transpiler type bookkeeping. Same loop form for pipps.
Source:  Author's question Nov 25, 2026 on whether targets lacking native multiple returns / batch running would block runnable/compilable transpiled code, and his "Yes please" to writing the mapping into Section 13.

Section: The in-app interpreter (Section 13 continued, page 16)
Claim:   The first runnable path is a tree-walking interpreter in the app over the same tokeniser/parser/AST as the transpiler, executing mapps directly (Run Now) instead of generating C#/Python/Java/JavaScript first. It walks the mapps subset (variables, if/feh/whl, calls to other mapps returning in-memory bundles, member calls, the all loop; pipps/parms as step wiring), maps member calls to host equivalents once in a host mapping table, suspends/resumes at awt for host async operations, and reports errors against the CShort source line carried on each AST node. Limits stated: slower than compiled output, and no standalone program - that is the transpiler's job. Build order settled: interpreter first, transpiler second for export/debugging/running outside the app.
Source:  Author's follow-up request Nov 25, 2026 to fold the interpreter into this same spec update.
