# General-purpose default: design (2026-12-20)

P = /Users/natejly/Desktop/personal-agent. CODE = P/wt.noindex/int-base-1220 (origin/build f1961cda9). CODE is read only.

## What the owner wants
Tabs is a general-purpose agent by default: a Grok-like Bot that chats, researches, browses and uses its computer. Coding is something you go to. Pull-request surfaces, and the coding tools behind them, show only in coding tabs. The owner's words (2026-12-20, typos fixed): "also by default this should be a general purpose agent put pr's only in coding tabs plz".

## Read first
- P/audit-1219/design/gp-1220/1-today.md, the audit. Check any claim you rely on against CODE.
- The repo CLAUDE.md and docs/ui/REFERENCE.md in CODE.
- P/audit-1219/DECISIONS.md.
- P/audit-1219/design/model-agnostic.md (MA-1 touches onboarding and the default model).
- P/audit-1219/recovery/PACKAGES-R1.md, for in-flight packages. Do not overlap their files without saying so.

## Write P/audit-1219/design/general-purpose.md
It covers:
- **The principle,** and the rules that follow from it, as one short list.
- **The default experience after the change:**
  - first launch, the first Bot, ⌘T and ⌘N;
  - an existing owner's upgrade. Their current Bots, threads and coding sessions keep working, and nothing is deleted or rewritten without the owner's action.
- **The gate:**
  - one definition of the "coding tab" context, and where it is computed;
  - how each PR surface and coding tool checks it.

  Prefer an existing generic hook. If one is missing, add a generic hook first, in its own commit.
- **A table of every surface from the audit:** keep everywhere, coding tabs only, or remove, with the reason for each.
- **Packages GP-1, GP-2, …,** each small enough for one review. Each package gives:
  - Findings, numbered, with file:line;
  - Required change;
  - Tests: unit tests on fakes, plus the e2e spec packages/desktop/e2e/pr/<branch-slug>.spec.ts that the repo asks for;
  - Blocking in review;
  - Depends on;
  - Files touched;
  - the worktree and branch names: gp-<n> and feat/gp-<n>-<slug>.
- **Open questions for the owner,** only where no sensible default exists. Give your recommended default for each.

Return the structured result.
