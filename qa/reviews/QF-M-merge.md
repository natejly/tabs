# QF-M merge-round note (fix/qa-qf-m, f2eca387d)
Verdict: changes.

The main session wrote this note on 2026-12-21 at about 03:45.

QF-M passed review 2 at f2eca387d (qa/reviews/QF-M-2.md), but it no longer merges with build. Build is now 05f2bb194; QF-M is 132 commits behind.

## Blocking

1. **Merge origin/build 05f2bb194.**
   - Run `git fetch origin`, then merge origin/build with a merge commit. Never rebase.
   - `git merge-tree --write-tree --name-only origin/build f2eca387d` reports conflicts in six files:
     - packages/server/src/http.ts
     - packages/server/src/plugins/contract.test.ts
     - packages/server/src/plugins/devicepanel/backends.ts
     - packages/server/src/plugins/devicepanel/index.ts
     - packages/server/src/plugins/devicepanel/routes.ts
     - packages/server/src/plugins/scope.ts
   - The build side of these files comes from:
     - QF-E2: the plugins-core hardening in devicepanel, scope.ts and contract.test.ts;
     - QF-F1: in http.ts, the streaming body cap, relayedAsPhone auth, and the OWNER_SETTINGS_KEYS check with autoUpdateProviders and providerUpdateChecks;
     - INT-1: the registry hooks in http.ts.
   - List the build-side commits with `git log --oneline $(git merge-base origin/build f2eca387d)..origin/build -- <file>`.
   - Keep both sides' behaviour. Read what each side's hunks do before you combine them. Name every combined hunk in the handoff note.

2. **sec-4-02 is now a duplicate. Build already has one shared owner-fields module, so keep build's and port only what QF-M adds.**
   - **The two modules:**
     - Build has `packages/protocol/src/ownerKeys.ts`, with OWNER_SETTINGS_KEYS, OWNER_LOOP_KEYS, OWNER_ASSISTANT_KEYS, OWNER_AGENT_TRUST_FIELDS, OWNER_AGENT_CONFIG_FIELDS and OWNER_AGENT_FIELDS. http.ts and scope.ts already use it, and `plugins/scopeowner.test.ts` tests it.
     - QF-M added `packages/protocol/src/ownerFields.ts`, with SETTINGS_OWNER_FIELDS, SETTINGS_OWNER_SUBFIELDS, SETTINGS_PLUGIN_ALLOW and AGENT_OWNER_FIELDS, for the same purpose.
   - **Leave one module only:** build's ownerKeys.ts.
     - Remove ownerFields.ts and its export from the protocol index.
     - Point every QF-M use at the ownerKeys names: http.ts, scope.ts, and contract.test.ts lines 7, 134 and 233–234 at f2eca387d.
   - **Keep build's policy split:**
     - OWNER_AGENT_TRUST_FIELDS: a plugin never writes these.
     - OWNER_AGENT_CONFIG_FIELDS (plugins, codeRunsOn, codingEngine, codingModel): plugins legitimately migrate these.

     QF-M's AGENT_OWNER_FIELDS blocks plugins from all of them. Do not bring that back: built-in plugins migrate those fields on build.
   - **Port only what build lacks**, each with a test that fails without it:
     - `capabilities` is in QF-M's list. Build adds it in scope.ts as `[...OWNER_SETTINGS_KEYS, 'capabilities']`; check that the HTTP side covers it too.
     - The nested keys. Build has OWNER_LOOP_KEYS and OWNER_ASSISTANT_KEYS; check that both layers refuse them.
     - The per-plugin allow `packages → pluginCatalog`. Find how build lets the packages plugin write pluginCatalog (rawCtx or otherwise); keep one way.
   - In the handoff note, say for each sec-4-02 item whether build already covered it, or what you ported and which test proves it.

3. **Keep the other five findings working on the merged head.**
   - The five findings, which are QF-M's own:
     - sec-4-06: device tools never install helpers;
     - sec-4-07: an audit row and a rate limit on phone input;
     - sec-7-07: project scripts pinned by hash;
     - sec-7-08: creating or updating a schedule asks first;
     - sec-7-09: the mission card shows the workspace, and workspaces are checked.
   - Each finding's tests must pass on the merged head. Re-prove two of them, sec-4-07 and sec-7-08, failing with the fix's source reverted in a scratch copy, as round 1 did.

4. **On the merged head, prove that nothing was lost:**
   - every test file the branch adds or changes passes, as do scopeowner.test.ts and routeclass.test.ts;
   - contract.test.ts passes, or fails only where it fails on build 05f2bb194 (run it on both and compare);
   - the server and protocol typechecks pass;
   - `pnpm test:scoped --no-e2e` passes.

   For any red test, show that the same test fails on build 05f2bb194.

## Also

- Write or update the handoff note `P/audit-1219/handoff/QF-M.md`.
- Add a "Merge round 3" line to `P/audit-1219/prs/QF-M.md`, or create that file if it does not exist.
- Write files only with the Write and Edit tools.

## For review 3

- Check the conflict resolution hunk by hunk against both parents, and run contract.test.ts and scopeowner.test.ts on the head.
- Confirm that only one owner-fields module is left, and that build's TRUST/CONFIG split is unchanged.
- When QF-M passes, it joins the next merge batch.
