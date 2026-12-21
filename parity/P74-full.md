# P74 full: @ mentions, model chips, thread and PR references (second pass, feat/parity-p74-rest)

Rows built in this pass (the first pass #1595 did the Models group, `#` PRs on GitHub, @model steering):
- composer-chat-35: @ list gains a Projects group (approved folders; a pick inserts the folder path, even outside the worktree) and a Computers group (`@Studio-Mac`; the agent is told which computer the owner named, validated server side against the machine list).
- composer-chat-36: thread references by drag (a Sessions list row dropped on the composer adds the `@title` mention) and by pasted `boathouse://chat/<id>` link (resolved to that Bot's newest session of this repo, `GET /mentions?agent=`); sessions owned by a linked server appear in the @ list and attach a snapshot transcript (events fetched once from the peer, fenced as data, session marked tainted).
- composer-chat-37: `#` list now works on GitLab (glab), Azure DevOps (az) and Forgejo/Gitea (tea) through read-only allowlisted list commands. Bitbucket has no CLI, so its list stays empty.
- providers-37, automation-35: already done in the first pass; checked in code, unchanged.

Left out: none. (Bitbucket PR list: no official CLI exists, see forge/bitbucket.ts; this is the same existing limitation as every other Bitbucket row.)

Settings added: none.

QA later: `@` in a coding session shows Projects and Computers; picking a project inserts its path, a computer inserts `@Name` and the sent turn carries one line naming it; drag a session row from the Sessions list onto the composer; paste a copied "Copy link to this chat" link; with a linked server, type words of one of its session titles after `@` and send (agent sees a snapshot); `#` in a GitLab/Azure/Forgejo repo with the CLI signed in.

Tests: server mentionctx.test.ts (computers line, forge list parsing), desktop mentions.test.ts (groups, chat link). Typecheck: protocol clean; server and desktop only baseline errors (cli-chat client.test, ModelSelect). forge/*.test.ts files forge, redteam2, redteam3 fail to load with an import-cycle ReferenceError (routineTools) from untouched files.
