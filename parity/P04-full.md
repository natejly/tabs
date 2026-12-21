# P04 (second pass) PR watching, agent PR/CI tools and forge status

Branch feat/parity-p04-rest, built on top of merged #1603. Verified against the code first: #1603's watch, `code_pr` (list/read/comment/review/ci_logs/ci_rerun/link/unlink/watch), linked PRs and read-only provider list were present; everything else below was missing.

## Rows built in this pass
- git-review-51: merge-queue drop wake (gh has no isInMergeQueue field; `autoMergeRequest` going from set to null while open wakes), 30 s polling while checks are pending (2 min otherwise), the eye toggle in the coding tab header (PrChip), watch on GitLab, Azure DevOps and Forgejo (forge `read`, through their CLIs).
- git-review-52: `code_pr` gains diff, threads, reply, resolve (on:false reopens), create (labels, draft, links the new PR), update (title, body, labels), merge (squash/merge/rebase, auto, delete_branch; refused when the head moved since read), review with line_comments, and the head-moved check on merge. GitLab, Azure DevOps and Forgejo get read, comment, review (approve; request_changes on Forgejo and Azure), merge and update through glab, az and tea.
- git-review-53: ci_logs and ci_rerun for GitLab (glab ci get/trace/retry), on top of GitHub.
- git-review-50: PR state (number, state, checks, title) kept on every link and shown in the header chip, the Details panel and the session list rows; the PR Tabs opened can be dismissed (and linked back); links across repos and hosts.
- git-review-59: per-provider "Offer" switch (off = not offered when a PR is opened; forgeProblem says so), provider list shows watch/CI support, Rescan kept.
- git-review-60: `ghUser` per repo and `ghOwners` (owner -> login) in the config; `gh auth token --user` read at use (5 min memory cache, never stored); the chosen login acts for code_pr and its token is handed to that repo's sessions as GH_TOKEN. Off unless a login is chosen. Unverified against two real gh logins.

## Left out
- git-review-59 (Bitbucket PR/CI/watch): reason 3, Bitbucket has no official CLI and T3 reaches it with a stored API token plus a live Bitbucket account; none exists here and a token store is outside the "never stores a token" design (forge/bitbucket.ts).
- git-review-59 (GitCafe, Cursor Origin, TanStack Source hosts): reason 3, each is a hosted service with its own client or token, none reachable here.
- git-review-52/53 (threads, reply, resolve, create, line comments, diff on GitLab, Azure, Forgejo): reason 3, glab/az/tea have no thread or line-comment command (only the GraphQL/REST API of the service); create goes through code finish. CI logs and re-run on Azure and Forgejo: reason 3, az and tea have no command that prints CI logs or re-runs a job.
- Azure DevOps comment: reason 3, `az repos pr` has no comment command.

## Settings added
- claude-code config `forgesOff` (default none), `ghOwners` (default none), repo `ghUser` (default none). On Settings > Claude Code > Repos: Source control block (Offer switch per provider, GitHub account per owner) and a GitHub account select per repo.

## Fix on the way
- origin/build registered `GET /api/claude-code/sessions/:id/prs` twice (P74's `#` list and #1603's linked list), so createApp threw. The linked list is now `GET .../prs/linked`.
- tools.test.ts pinned the tool list without `code_pr`.

## QA later
GitHub with two gh logins (repo ghUser, owner map, session `gh auth status` shows the chosen account); code_pr create/update/merge/threads/reply/resolve/line_comments on a throwaway PR; auto-merge then dequeue wakes the Bot; checks pending polls every 30 s; header eye toggles and the chip shows state; Dismiss then link the same PR back; GitLab/Azure/Forgejo against real accounts (only fake CLIs so far); Offer switch off blocks PR opening for that provider.
