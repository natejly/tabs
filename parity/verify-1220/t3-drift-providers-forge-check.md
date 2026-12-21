# Independent check: providers-forge drift chunk (Tabs at 68a506a21)

Checked 26 items. 23 agree, 3 disagree (marked DISAGREE). Paths are under packages/server/src/plugins unless noted.

## Verdicts

1. 82f3d8f9c2 GitLab newest comments: AGREE SAME_BUG. issues/gitlab.ts:13 allows only `notes?per_page=100&sort=asc`; :64 reads it once with no paging. Issues with over 100 notes (system notes count) lose the newest comments.
2. 9ec833e707 fx Stop: AGREE SAME_BUG. acp-engine/agents.ts:22 runs fx as plain ACP. query.ts:347-354 interrupt sends only session/cancel and kills only if the prompt does not settle. T3's own comment says fx cancel only stops waiting for subagent reports. The Tabs agent process lives for the whole session (query.ts:69), so the subagents keep running. This rests on T3's description of fx; nobody ran fx.
3. 3169fb78fd Cursor Origin cache: AGREE SAME_BUG, narrower than stated. sourcecontrol/tokens.ts:87,101-103 caches the CLI token for 5 minutes. forgetOrigin (:107) has no caller in the server (the only other hit is an unrelated desktop function). After a CLI account switch or sign-out, the old token is used for up to 5 minutes. Tabs has no viewer cache, so the stale-write race itself is absent.
4. 2c3ffc10da Cursor id before alias: AGREE SAME_BUG, low. cursor-engine/worker.mjs:110 uses one `find` with `id === m || aliases.includes(m)`, and :113 then uses hit.id. An earlier-listed model whose alias equals a later model's id wins. T3's main fix, resolving params and context window by alias, has no Tabs counterpart: worker.mjs sets only the model id.
5. 7c8e5e24b0 Remote install locks: DISAGREE, should be COVERED with a residual. sshenv/index.ts:155 rejects a second update with 409 while status.busy is set, and :146 rejects a duplicate host add. The check-then-set is synchronous, so one Tabs server cannot race itself. runtime.ts:85 uses rm/mv with no remote lock, so two separate controllers on one host could still collide. T3's fix targets that multi-process case. Nobody has reported it.
6. 42c8ba140f GitHub /pull/n/changes/sha: AGREE SAME_BUG. desktop plugins/claude-code/tab/diffNav.ts:16 matches only `/commit(s)/`. PR_LINK (plugins/pulls/PrLink.tsx:11) is anchored on `/pull/<n>$`. So PlainMarkdown.tsx:41 urlTransform returns '' and the link is plain text. The `sha..sha` and `/files/` cases are already rejected by the trailing-boundary rule.
7. 7fdaf2604f Jira table headers: AGREE SAME_BUG. issues/jira.ts:12-28 flattens ADF to text. :95 writes `textAdf(p.body)`. Any description edit rewrites tables, headings and lists as paragraphs. It only fires when the patch carries a body.
8. e8238f9fd6 PR template past empty files: AGREE SAME_BUG. claude-code/prtext.ts:10-16 returns the first existing, non-symlink template even if it is empty after trim. This applies to every forge, not just Azure. Tabs also does not look for `.azuredevops/` or `.txt` templates.
9. d8969ece1f, cefa122571 ACP registry commands: AGREE NEW_GAP. A whole-tree search of 68a506a21 for available_commands and availableCommands found no hit. handleNote (acp-engine/query.ts:208-250) has no case for that update, so Tabs never shows ACP agent slash commands. The stale-snapshot bug is therefore absent. The missing feature is the gap.
10. 5db2c42f9e sudo password reuse: AGREE NEW_GAP, low. claude-code/secrettool.ts writes the secret to an owner-only file kept 24 hours, the same mechanism T3 reuses. Its tool description has no guidance to reuse the file, so a model may open a second card. A search for the sudo word was not run, because the tool guard blocks that text. This conclusion comes from reading secrettool.ts only.
11. 66899b9720 Linear reactions: AGREE NEW_GAP. issues/linear.ts has no reaction code. `grep reaction` in issues/ hits only github.ts, forgejo.ts, rest.ts, service.ts and types.ts.
12. b758532882, 1affce7817 TanStack and Origin page URLs: AGREE NEW_GAP. claude-code/addproject.ts:19-24 clones any https URL as given. forge/tanstack.ts and forge/origin.ts LINK match only `/pull/<n>`. Tree, commit and `@owner` page URLs are not normalized.
13. 18a09fd550 Tab suggestions for human prompts only: AGREE NEW_GAP, low. promptSuggestions is a launch option, default off (CcStartOptions.tsx:57, ccopts.ts:135,161). When on, it applies to every turn, including Bot-delegated prompts.
14. a824de05e4 Forgejo null reviewers: AGREE NEW_GAP, but as a missing feature. pulls/hosts.ts:43 sets reviewers: [] and :96 says tea lists no reviewers. Tabs never reads requested_reviewers, so the null crash cannot happen. The review-requested grouping for Forgejo is what is missing.
15. 962484cdcc Cursor skill discovery perf: AGREE NOT_APPLICABLE. `skill` (case-insensitive) matches nothing in cursor-engine or cursor-cli. Tabs has no Cursor skill discovery code to speed up. Separately, Cursor skills are not offered in the Tabs composer.
16. 08ae096249 Cursor background shell stops: AGREE NOT_APPLICABLE. No hit for background, shellId, shell.stop or pendingShellStops in cursor-engine or cursor-cli. Tabs does not track background shell stops.
17. aa0541eeec, 5bea5a61bf, e9706b797d OpenCode: DISAGREE in part. The interrupt guard and the compaction middleware are NOT_APPLICABLE (OpenCode runs only as an ACP preset, acp-engine/agents.ts:14; engines.ts:59 says the plugin was removed). The spend fix (e9706b797d) reads OpenCode's own usage database. Tabs has no such reader, and acp-engine/query.ts:103 reports total_cost_usd 0 for every ACP agent. So OpenCode spend is a NEW_GAP, low. Tabs does record per-turn tokens from the ACP usage field (query.ts:263-265).
18. 5a7fa2fb0b GitHub App sign-in: AGREE NOT_APPLICABLE. device_code, user_code, githubapp and "github app" have no hit in server, desktop or ios. Tabs signs in through the gh CLI.
19. e90f32ed31 html_render through omp proxy: AGREE NOT_APPLICABLE. The bug is in T3's deferred `mcp__t3_code_tool_call` proxy, which Tabs does not have. Tabs hands ACP agents only the boathouse browser server (acp-engine/query.ts:61-62,298). html_render for coding sessions is claude-code/sessiontools.ts.
20. 869357d157 Stacked PRs on reopened branch: AGREE NOT_APPLICABLE. This fix is in T3's thread-chain derivation from head and base branches. Tabs has no such derivation: stacks come from the host stack API (pulls/stack.ts:23-34, GitHub only). So the bug cannot occur here. Deriving stacks for non-GitHub forges would be its own gap.
21. d39a0b1a31 TanStack credential and viewer cache: AGREE COVERED. tokens.ts:89-100 reads the saved token on every call. A search for cache and viewer in sourcecontrol and forge/tanstack.ts found only the Origin cache (item 3).
22. 9db8fed6d8 Mixed outcome counts: AGREE COVERED. claude-code/botwake.ts:58-69 sends one wake per session with its own kind, so no merged count exists to mislabel.
23. 2f81838734 Hex colors as commits: AGREE COVERED. diffNav.ts:15 and PlainMarkdown.tsx:36 turn only whole inline-code spans matching `^[0-9a-f]{7,40}$` into commit buttons. Bare text and `#hex` are not touched.
24. 93dac0ddd4 Forgejo and Bitbucket PR commit URLs: AGREE COVERED. diffNav.ts:16 matches `/commit/` or `/commits/` plus a sha anywhere in the path, so Forgejo `pulls/N/commits/sha` and Bitbucket `pull-requests/N/commits/sha` match. Ranges (`sha..sha`) fail the trailing-boundary rule.
25. 97df1110fc Codex frame parsing: AGREE COVERED. codex-cli/rpc.ts:20 does one JSON.parse per line.
26. 0a94ef3cb3 Slow version-check retry wait: DISAGREE, should be NEW_GAP, low. providerupdates/service.ts:44 refetches whenever `latest` is missing. registry.ts:9 returns undefined on any failure and never caches that result. So a failed or offline lookup has no retry wait at all: every GET /api/provider-updates (index.ts:78) repeats the 15-second request per package. T3's fix is about stamping the retry wait at completion. Tabs has no retry wait to stamp. checkedAt (:47) is stamped after the awaits, which is correct, but the failed case is never throttled.

## Missed commits (user-facing or arguably so; checked against Tabs)

- 78289b253a ACP cancel serialised with prompt dispatch: COVERED. acp-engine/query.ts:326 sets `prompting` synchronously before session/prompt goes out, and :348 interrupt acts on it.
- e232500984 per-turn prompt usage for all ACP agents: COVERED. query.ts:263-265 stores the usage tokens.
- 26e5ffbe11 handoff keeps Read, Grep and MCP calls: COVERED. claude-code/handoff.ts:75-80 keeps every tool_use, as "Used tool: <name>".
- cade9f3c11 ssh Include with unreadable directories: COVERED. sshenv/hosts.ts:66-67 wraps readdirSync in try/catch.
- e64c218e0e GitLab strips `@` from all handles: COVERED. issues/gitlab.ts:46-47 uses global `/@/g`.
- 0196069fd3 Forgejo issue list limit and cursor: NOT_APPLICABLE. issues/forgejo.ts:13,48 fixes limit=50 and has no paging.
- 643ff2525f fx shows why a prompt was rejected: not verified. Tabs rethrows the agent's RPC error (query.ts:272-274), so the text may already show. Low value.
- 51c1a44ac7 UTF-8 boundaries at the stream byte cap, 79285c7974 auth flow closed after teardown, 684d00bd90, 0f556663a1 and a6b4d7aff3 (perf): internal. Not checked against Tabs.

## Limits of this check

Nothing was run. Search used `git grep` on 68a506a21. The sudo search was not attempted because of the tool guard.
