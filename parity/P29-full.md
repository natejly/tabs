## P29 Pull requests page, summary and PR actions (full pass)

New plugin `pulls` (server `plugins/pulls`, desktop `plugins/pulls`), off by default, owner-only routes. gh calls go through its own allowlist (`ghrun.ts`); nothing reaches a Bot or a worker.

### Rows built in this pass
- git-review-37: Pull requests page with Review requested / Authored / Others groups (one GraphQL search per group), state and involvement filters, drafts / review-state / checks / label / author filters, text search with qualifiers (`label:`, `author:`, `repo:`, `is:`, `checks:`, `review:`, `reviewer:`, `-` negation), seven sorts (recently / least recently updated, newest, oldest, blocked on me, merge readiness, largest), checks / review / draft / size badges, pasting a PR address opens it. GitLab merge requests listed read-only through glab (opens in the browser).
- git-review-38: saved views (save current, update, delete), per device.
- git-review-39: row Merge / Ready / Close / Reopen with confirmation, Shift-drag across rows to close several (Esc cancels).
- git-review-40: summary: Markdown description with write/preview editing, title edit, label picker, user and team reviewer pickers, checks popover, change breakdown (code, tests, mocks, generated, docs), comments with bot / resolved / dismissed filters, sort order, reactions, comment editing.
- git-review-41: timeline tab (commits, reviews, comments), newest or oldest first, links to the host, comment editing, "before the latest commits" marks on stale reviews.
- git-review-45: merge with method, delete branch after merge, auto-merge on/off, remove from merge queue, ready/draft, close and reopen with comment, update branch by merge or rebase, delete branch, revert PR, approve fork workflow runs, allow maintainer edits, copy link / number / branch / checkout command, Mod+Shift+C and Mod+Shift+K (scoped to the open PR page, not an app chord). Default merge method plus per-repository override in Settings.
- git-review-49: PR links in chat (Bot chat, and GitHub PR addresses in coding transcripts) show a hover card, open on the Pull requests page (Cmd/Ctrl-click: browser), right-click menu with link / unlink for the open coding session. The `#` picker already existed.
- git-review-57: Settings row to read (or read and act) on pull requests through a paired computer, off by default, over the existing daemon exec path.

### Left out
- Fast-forward merge method (git-review-45): reason 2, `gh pr merge` has only --merge, --squash, --rebase.
- Merge queue state is not shown, only the "Remove from merge queue" action: `gh pr view --json` has no merge queue field.
- Bitbucket, Azure DevOps and Forgejo lists (git-review-37 "every host"): reason 3, no accounts here; GitLab is built as the unverified read-only list.

### Settings added
- `pulls.merge-method` (default squash, per-repo overrides), `pulls.routing` (machine + mode, default off). Stored by the plugin (kv `pulls.config`), validated server side; rows on the Coding settings section of Connections.

### QA should check later
Everything is unverified against a real account (gh and glab faked in tests only). Check gh GraphQL search output shape, reactions (gh does not say which reactions are the owner's, so chips toggle per view), comment editing, revert / dequeue mutations, Shift-drag close, hover card in Bot chat and coding transcripts, routing through a paired computer, light and dark, Liquid Glass.

Merged during the owner's QA skip (2026-12-19); QA pending before install.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
