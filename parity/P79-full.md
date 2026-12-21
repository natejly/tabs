# P79 Issues page and session links (full)

Branch feat/parity-p79 (first pass: no earlier PR existed). QA paused: typecheck and unit tests only.

## Rows built
- git-review-61 Issues page: Stage tab `issues` (sidebar footer link, Open issues in the command palette, Bot Details launcher). Filters: state, involvement (assigned to me, opened by me, mentioning me where the tracker has it), tracker, project, label, assignee; text search; sort by updated or created; saved views; a pasted issue address opens it. Trackers: GitHub (gh), GitLab (glab api), Forgejo (tea api), Azure DevOps (az boards), Linear (GraphQL), Jira Cloud (REST). Repositories of the coding projects show with no setup.
- git-review-62 Issue detail and editing: description, activity feed (comments plus events), linked pull requests (opens the PR page for GitHub ones), link to host. Edit title and description, state (the tracker's own workflow states), labels, assignees, comments; Jira internal note or reply to customer; GitHub reactions on the issue and its comments.
- git-review-63 Linear and Jira connections: Settings > Connections "Issue trackers": several Linear and Jira accounts (key or site, email and token sealed on disk, checked before saving), places (repo, Linear team, Jira project) bound to accounts. A Linear, Jira or git-host issue opened by full address needs no binding. Atlassian remote MCP added to the recommended connectors.
- git-review-64 Issues linked to threads: `linkedIssues` on the session record, "Linked items" in Details (link by address, unlink), the issue lists its linked sessions with open and unlink, "Link to a session" menu on the issue, `link_issue` / `unlink_issue` / `list_thread_issues` tools.
- git-review-65 Agent issue tools: `list_issues`, `read_issue`, `create_issue` (first Linear team, else Jira project, else first repo; Jira files a Task), `comment_on_issue`, `set_issue_state`, `link_issue`, `unlink_issue`, `list_thread_issues`. Writes ask the owner and gate when the turn is tainted; reads mark the turn untrusted.

## Left out
- git-review-61 (GitCafe and TanStack Source in the inventory's tracker list): reason 3, T3's own Issues doc lists six trackers (GitHub, GitLab, Azure DevOps, Forgejo, Linear, Jira); those two hosts have no CLI or API Tabs has and no account here.
- Reactions on Forgejo: the Gitea reactions endpoint is not wired (GitHub only), unverified host.

## Settings added
No new stored values with defaults. Two registry rows (issues.accounts, issues.places) on Settings > Connections. Plugin `issues` is off by default on every Bot. Accounts and places are kept in the server database (key issues.config); tokens are AES-GCM sealed with the data root key.

## QA later
- Real accounts: Linear key, Jira Cloud token, GitLab, Forgejo, Azure DevOps all ran only against fakes (unverified).
- GitHub: list, detail, edit, state, labels, assignees, comment, reactions, linked pull requests via `gh` on a throwaway repo.
- Paired-computer routing (the Pull requests page option) is not used for issues; gh runs on this computer.
- The settings registry count test is bumped by two (conflicts with other packages' bumps).
- Plugin import-closure test: session link helpers are imported lazily on purpose.
