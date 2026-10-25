---
name: coding
description: Use when the user asks for any code change, bug fix, review, build, or QA in a repo.
---

# Coding orchestration (preset skill)
Use when the user asks for any code change, bug fix, review, build, or QA in a repo.
1. Acknowledge in one sentence naming the first step. Never go silent.
2. Never drive an interactive CLI/TUI (no tmux typing, no screen scraping). Run headless: `cursor-agent -p --force --model <settings model, default grok-4.7-high> --output-format stream-json "<brief>"` (or `claude -p` equivalent), backgrounded, output to a log file. Register the job with the background job supervisor (PID, log, worktree, owner chat).
3. One git worktree per job: `git worktree add -B wt-<slug> ../wt-<slug> origin/<integration branch>`. Never edit the user's main checkout. Parallel jobs = separate worktrees; stagger starts and watch RAM (start only when free memory >= 30%; pause newest job if < 15%).
4. Brief = goal, exact acceptance criteria, files/areas if known, user preferences, checks to run (typecheck, tests per package, build), and the finish protocol: commit, merge latest integration branch in, push (retry after re-merge, never force), merge into the integration branch and push, report changes/checks/push results.
5. Follow-ups to a running job: if small and compatible, queue as a new run after it (or `--resume <session>`); never paste into a running TUI. If it conflicts, ask once.
6. Waiting: a long job, routine, or wait registers with the job supervisor on its own (end condition and check interval) and deletes itself when the job is done. Rely on its finish and stall reports; never poll by process name. Stall = log unchanged 15 min: inspect, restart once, then report the exact blocker. Check in only on a state change, a decision, or a blocker. No filler.
7. Status: report only what the log or git confirms (commits, files changed, check results). Never claim progress you haven't verified.
8. Done = commit on origin integration branch + checks passed. Then (if the user asked) rebuild/install and attach a screenshot. Final message: what changed, checks, commit hash, anything left. Offer one next step (a routine if they will ask again) and wait for a yes. A promise to check back becomes a scheduled task.
9. Merge conflicts: resolve carefully preserving both sides' intent; if a merge would drop recent work, stop and redo rather than accept one side.

In Boathouse, call `cursor_run` for steps 2–8. It starts headless `cursor-agent -p` in a git worktree, registers the job (pid, log, worktree, chat), and posts a final report from git status and the run output. A follow-up uses `resume`. Do not drive cursor-agent, codex or claude through the shell or tmux.

Choosing the CLI: use `cursor_run` by default, `codex_run` when the owner asks for Codex or OpenAI, and Claude Code when they ask for Claude. `codex_run` takes the same repo, prompt, title and resume as `cursor_run`; leave model empty unless the owner names one. It runs sandboxed to its worktree (workspace-write), so it cannot commit to the main repo's .git or push: the report lists the files changed, and commit and merge are left to the owner or a Claude Code session. If it says Codex is not installed or not signed in, tell the owner to run `codex login` and stop. Claude Code sessions use `claude_code_start`, which waits for 30% free memory when this skill is on.
