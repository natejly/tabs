# QA baseline 1220

- Commit: ecfb03ec1b3d687a76d368389a8e693a4723eb53 (origin/build, merge of #1768)
- Date: 2026-12-20
- Worktree: /Users/natejly/Desktop/personal-agent/wt.noindex/qa-base (detached, built: pnpm install --frozen-lockfile exit 0; build-canvas-kit + electron-vite build exit 0)
- Recipes: ../HARNESS.md

Files this folder will hold:
- typecheck.log: pnpm typecheck per package on this SHA
- unit-<pkg>.log: unit test runs per package (protocol, daemon, desktop, server), with failing test names
- smoke.log: smoke project result
- e2e-<project>.log: Playwright runs (large-dark first), per-spec pass/fail lists
- failures.md: every red test with a same-step re-run result, so later QA can tell baseline reds from regressions
