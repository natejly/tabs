# P108 full pass: PR extras

No first PR existed. Built on feat/parity-p108.

## Rows built
- git-review-46 (strip agent credits on merge). The setting (`removeAgentCredits`, default off, P40) and the squash-only approximation existed. Added: merge commits and auto-merge as well as squash, using GitHub's own `viewerMergeBodyText` (graphql) instead of rebuilding the message from commits; head pinned with `--match-head-commit`; merge queue left alone; link-form footers ("Generated with [Claude Code](https://claude.com/claude-code)") recognised, text untouched when nothing is removed (T3 mergeMessage.ts behaviour); the agent `code_pr merge` path strips too.
- git-review-56 (PR artifacts tab). New `GET /api/pulls/artifacts` (gh api repos/o/r/pulls/N/artifacts, 5 a page, current head), allowlisted in ghrun.ts; Artifacts tab on the PR page with Markdown inline, HTML artifacts with Source/Preview (Preview only after a press, sandbox="allow-scripts", T3's CSP wrapper), paging.

## Left out
None.

## Settings
No new settings. `removeAgentCredits` default false.

## QA later
- Real merge/squash on a throwaway PR with the setting on: trailer gone, human co-author kept, head-moved merge refused.
- Artifacts tab against a real PR with artifacts (endpoint shape taken from T3, unverified against live GitHub). HTML Preview: the renderer CSP is `script-src 'self'`, so inline scripts inside a preview may be blocked; the "Open on GitHub" link path is a guess.
- iOS PR page has no Artifacts tab (not built).
