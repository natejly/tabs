# P109 Stacked pull requests (full)

Rows built: git-review-54.
- Server (plugins/pulls/stack.ts): reads GET repos/o/r/stacks?pull_request=N; Merge stack (PUT merge-async, polled to 5 min, heads pinned to what the owner saw); auto-merge for a stack (enablePullRequestAutoMerge with includeStack, falls back to merge when "already mergeable"); Rebase stack (bottom to top in a throwaway git repo in tmpdir, force-with-lease pushes, gh as credential helper, local checkout untouched, stops and reports at a conflict). All gh shapes added to the allowlist; routes GET /api/pulls/stack, POST /api/pulls/stack-action (owner only).
- Desktop (pulls/PrStack.tsx in PrDetail): layer position, layer list with jump to each layer, Merge stack, Auto-merge stack, Rebase stack (top layer only), confirms.
Left out: none. Notes: no fork-maintainer permission pre-check (push failure is reported with a permissions hint); Rebase stack refuses when the Pulls "GitHub computer" is another machine. Settings added: none.
QA later: real GitHub stack (API shape of /stacks and merge-async is from T3, unverified live), Rebase stack with a conflict, auto-merge on a stack.
