GP-3: the Bot's coding tools and prompt follow coding on

## Summary
- A Bot without Claude Code sees none of the seven coding tools and no coding wording in the base prompt (`prompt.ts` only lost text; the coding rule moved into the claude-code guide).
- A Bot that takes part in an open coding session (live, queued or needs_you) gets the tools for that turn only. The stored plugin list is unchanged, and a discarded, stopped or done session adds nothing.
- `code_pr` refuses with a plain sentence when the Bot has no git-backed session (scratch, discarded, no vcs, repo gone from config, or no session).
- A Bot with coding off and a configured repo gets a one-line hint.
- Everything lives in the claude-code plugin. `snapshot.ts` and `loop.ts` are untouched. Findings 1 to 7 of `audit-1219/qa/fix-GP-3.md` (finding 2 narrower than designed, finding 5 refuted).

## Tests
- New `plugins/claude-code/gate.test.ts` (9 tests). `oneguide.test.ts` now pins seven tools, and the `quickfile.test.ts` pin moved off the prompt.
- Fail-without-fix: the fixer reports 6 of 9 fail on the parent. Review 2, with the fix partly reverted by hand (the tool guard blocked `git checkout <ref> -- <files>`): gate and quickfile 8 pass, 5 fail (gate tests 2, 4, 6, 7 and 9).
- Prompt budget (chars/4), claude-cli and openai: before 18126 and 18057, after 18106 and 18037.
- `pnpm -C packages/server typecheck`: exit 0.
- `pnpm test:scoped --no-e2e`: 19 tests, 19 pass, 0 fail.

## Review
- `audit-1219/qa/reviews/GP-3-1.md`: round 1, verdict changes. The only blocker was that the fail-without-fix check was blocked by the tool guard.
- `audit-1219/qa/reviews/GP-3-2.md`: round 2, verdict pass, no blocking items, covering 185dd8aee59ff70c1262c15c55c08d09b3645baa. The branch already holds a merge of `origin/build` (0 behind, clean).
- The branch head is 185dd8aee, which equals the head the passing review covered.

## Notes
- **Golden file:** `snapshot.golden.json` was already stale on `build`, so regenerating it also carries the `html_render` and `execute` drift. GP-3's own hunks are the rung 7 text, the removed coding phrases and the claude-code guide sentence.
- **Owner-visible:** Bots with coding off carry a shorter prompt and no coding tools. A Bot in an open session can read and steer it with coding off. `code_pr` on a bare PR address with no session is now refused with an explanation. The guide says the owner can start a session from the Coding pane (Cmd+Shift+C).
- Known red tests, both baseline: the prompt budget test (its 16965 constant was already out of date) and toolrefs on `set_title` in `canvas_edit` and `ui_edit`.
- The e2e spec was left out (justified in the spec). The tool guard rule `git-owner-checkout` blocked the proof step from a worktree and looks like a misfire; the main session should fix it.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
