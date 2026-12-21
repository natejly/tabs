# Packages for resume round 1 (2026-12-20)

**Sources:** STATE-1220.md and RESUME-INPUTS.md (both in this folder). Read RESUME-INPUTS.md for detail on your package.

**Names used below:**
- **P** = /Users/natejly/Desktop/personal-agent.
- Worktrees live in P/wt.noindex/<name>.
- Specs live in P/audit-1219/qa/fix-<ID>.md.
- QA reviews live in P/audit-1219/qa/reviews/<ID>-<n>.md.

---

## QF-A: command safety (PR #1767)
- **Where (2026-12-20, 22:45):** branch fix/qa-qf-a at 345332096 (pushed), worktree qf-qf-a, spec fix-QF-A.md (rounds 1-9). Handoff note: P/audit-1219/handoff/QF-A.md (started in round 10).
- **Latest review:** reviews/QF-A-9.md (changes, 1 blocking). Rounds 6 to 9 ran in wf_2635d2bf-a6e and hit the review limit. The main session judged it.
- **Next:** fix round 10, from the main-session note reviews/QF-A-main10.md, then review 10. That note closes the git class (config, template, exec and hook options) and the env-assignment class in one sweep. Other new classes go to QF-A2 (section below). **Review 10 must read that note's "For review 10" section and judge by it.**
- **History.** The list below is round 6's brief, kept for reference. Rounds 6 to 9 are done.
- **Fix every blocking item in QF-A-5:**
  1. **Bot policy with git global options.** `-c`, `-C`, `--git-dir`, `--work-tree` and `--namespace` take values, and the policy must skip those values instead of reading one as the subcommand. `-c alias.*`, and `-c core.*Command|fsmonitor|pager|editor|hooksPath`, must queue as untrusted_code.
  2. **One shared git subcommand parser**, `gitSub(args)`, used by both the floors in destructive.ts and the policy. Add `--config-env`, `--attr-source`, `--exec-path` and `--super-prefix`.
  3. **xargs placeholder as the program.** `-I`, `-J` or `--replace`, with the placeholder in the program slot or a shell as the program, counts as unsure or a floor hit.
  4. **Brace-expanded program words** count as unreadable.
  5. **Interpreter inline code** in every form:
     - the attached form (`-c'..'`, `-e'..'`);
     - code fed on stdin, or through a here-string or here-doc;
     - a substitution beside the code;
     - `deno eval`;
     - `\x` escapes.

     Also treat ash, rbash, busybox ash, pwsh, nu, elvish and xonsh as shells.
  6. **g-prefixed GNU programs** (grm, gfind, gdd, gshred and the others) fold to their base names in both unwrap and policy.head.
  7. **Bot path checks:** `dd if=/of=`; attached short options such as `-C<path>` and `-o<path>`; brace lists; `$HOME/../other-bot`.
  8. **Report mode:** treat all of these as mutating:
     - `sed --in-place` and `sed 'w f'`;
     - awk `system`;
     - `find -fls` and `-okdir`;
     - `sort -o`;
     - `rg --pre`;
     - `git log --output=`;
     - the READONLY_GIT subcommands that mutate.
- **Also fix** the cheap minor items from QF-A-5.
- **Safety. This package's test data is dangerous command text, and the 12-20 incident happened in its review.** Every corpus string lives in a test file written with the Write tool and goes straight to the classifier functions. Never put one in a Bash command line, and never pass one to a shell, exec or spawn. The project's own tool guard (P/.claude/hooks/tool-guard.mjs) solves a similar problem, and you may read it for ideas. Do not import it or copy it into the app.
- **Close classes, not spellings (main session, 2026-12-20 19:00). This applies to every QF-A round from now on.** Reviews 1 to 5 each found new spellings of the same few bypass classes, so listing spellings will not converge.
  - **The fix adds one fail-closed rule, in both the floors (destructive.ts) and the Bot policy (policy.ts).** When the program word of any command in the line is not a plain literal the classifier can read, that command is never `run` at full autonomy: it asks.
    - "Not a plain literal" means the program word contains a brace, quote, variable, command substitution, glob or escape, or is an xargs or find placeholder, or comes from xargs, sh -c, eval or a here-string.
    - The same goes for interpreter inline code the classifier cannot read as a literal.
  - **Tests** cover each class with at least three spellings, all of them through the classifier functions.
  - **The review judges by class.**
    - A new spelling of a class this rule closes must already ask. If it does not, that blocks.
    - A genuinely new class goes to a follow-up package, QF-A2, and does not block. The exception is a working path to deleting owner data, or to reaching the owner's or another Bot's files at full autonomy: that blocks.

## QF-A2: command-safety follow-up classes (main session, 2026-12-20, 22:45)
- **Why.** QF-A closes its own classes under "Close classes, not spellings". Its reviews 6 to 10 list genuinely new classes as QF-A2 work, and this package closes them by the same method. The gaps exist on build today. QF-A makes things strictly better, and this package finishes the job.
- **Order: stacked on QF-A,** by the rule in the GP and INT section.
  - Create the worktree from QF-A's branch, not origin/build. Run `git -C P/app fetch origin`, then `git -C P/app worktree add P/wt.noindex/qf-qf-a2 -b fix/qa-qf-a2 origin/fix/qa-qf-a`.
  - When QF-A's branch moves, merge it in. When QF-A merges into build, merge origin/build. Never rebase.
  - The scheduler starts this package when QF-A passes review.
- **Spec first,** in qa/fix-QF-A2.md. Its inputs are the "Left out" and QF-A2 lists in fix-QF-A.md and in reviews QF-A-6.md to QF-A-10.md. The candidate classes so far:
  1. **Programs with an option that runs another program or a script:**
     - vim and nvim `-c` and `+cmd`;
     - sqlite3 `.shell` and `.system`, and psql `\!`;
     - tar `-I`, `--use-compress-program` and `-F`;
     - rsync `-e`, scp `-S`, and ssh `-o ProxyCommand` and `LocalCommand`;
     - awk `-f` and sed `-f` script files, and gawk indirect calls;
     - luajit, lua and resty `-e`, and php `-R`, `-B` and `--run`;
     - make `-C` or `-f` with a makefile from the data.
  2. **Module runners,** such as `python3 -m x`.
  3. **Wrappers, judged by the program after them:** uv, poetry, npx, `pnpm exec`, `bundle exec`, direnv, mise and `open --args`. QF-A round 6 left these out, because marking them opaque would make every pnpm and npx command ask.
  4. **Variable path operands:** `cat f > $1`, `xargs touch < l`, `cd $OTHER && touch x`, and an `rm` whose options come from a variable.
  5. **Value path checks** for `env X=<path>`, and `PATH=` assignments.
  6. **Items in the lists that QF-A round 10 leaves:** `install` over a file, `chmod -R` on an absolute home path, `. file` versus `source`, and `sed 'r'`.
- **Added by the main session at 2026-12-21 00:15, after QF-A review 11 passed at 398b27ed1.** QF-A-11.md is an input too. Classes 7 and 8 go first.
  7. **Variables set by a builtin, then used as a program,** for example GIT_PAGER, GIT_EDITOR, GIT_SSH_COMMAND, PAGER and EDITOR:
     - `printf -v`, `read` (and here-strings), `let`, `: ${X:=...}`, `declare` and `typeset` without -x followed by `export X`, and `export X` on an earlier plain assignment.
     - Today the Bot runs these at full autonomy (QF-A-10.md, minor 2). Close them at both the floors and the Bot policy.
  8. **Env values from command substitution at the floors,** such as `GIT_PAGER=$(...) git log` and the backtick form. Today the Bot policy queues them, but the floors miss them.
  9. **Dashed git binaries,** such as `git-merge-index` and `git-upload-pack`, treated like `git <sub>` in gitSub. This was QF-A-11.md's only probe miss.
  10. **Client re-pointing values on the env safe list:** DOCKER_HOST and any other `*_HOST` value that re-points a client at another daemon or host.
  11. **File-writing options at the floors:**
      - `git diff`, `log` and `show` with `--output=`;
      - `archive -o` and `format-patch -o`;
      - `bundle create`;
      - `fast-export --export-marks`;
      - `checkout-index --prefix`;
      - `credential-store --file`.

      The Bot policy already denies paths outside the Bot's home. The floors should cover the same paths.
  12. **Smaller items from reviews 10 and 11:**
      - `git push --prune` and abbreviated force options (`--forc` and other prefixes);
      - a quoted `]` inside an assignment subscript;
      - `-c safe.directory=*` on the allowlist: decide whether to keep it, and write down why.
- **QF-A's rules apply.**
  - Close classes, not spellings: one fail-closed rule per class, in both destructive.ts and policy.ts.
  - Three spellings per class in the tests. The review judges by class.
  - Test data lives only in test files written with Write, never in a Bash line.
  - Write files only with the Write and Edit tools.
- **Everyday commands stay allowed:** pnpm test, npx tsc, `python3 -m pytest`, make, git diff.
  - Where a class can only be closed by asking, the spec names what will ask, and why. That goes in the PR body.
- **Checkpoint:** QF-A2 does not hold the checkpoint install. It joins whichever merge batch it is ready for.

## QF-C1: Library and HTML content trust (PR #1770)
- **Where:** branch fix/qa-qf-c1 (origin 442346321), worktree qf-qf-c1, spec fix-QF-C1.md.
- **Backup:** on 12-20 a snapshot of the in-progress merge was pushed to backup/qf-c1-merge-wip-20261220 (a86fcfdaa). The worktree itself is unchanged and still mid-merge.
- **Latest review:** reviews/QF-C1-4.md (changes).
- **Next:** fix round 5, then review 5.
- **Step 1: finish the merge.** The worktree is in the middle of `git merge origin/build` (MERGE_HEAD f1961cda9).
  - 65 files are staged from build.
  - Three files are unmerged (UU), with hand resolutions in the working tree: packages/desktop/src/main/pageDialogs.ts, popups.ts and web.ts.
  - Check each resolution against both sides: `git show :2:<path>` (ours) and `git show :3:<path>` (theirs). Every change from build, including #1782 QF-C2 and the private-session work, must survive, and so must the branch's own changes.
  - Correct the files if needed, `git add` the three, and conclude the merge with `git commit -F <msg file>`. Do not abort the merge.
- **Step 2: blocker 1.** The hand resolution adds `noteCancelled(wc)`, which hooks `wc.once('destroyed')` and is used by confirmFileLink. Add the wiring test: the confirmFileLink path prunes the cancelled map when the page is destroyed.
- **Step 3: blocker 2.** htmlPages.ts line 203 calls shut on will-navigate and will-redirect. That removes network access from a net-on page after a navigation that was prevented. Shut only on did-start-navigation, or restore access when a navigation is prevented. Test: a net-on page clicks a link, the navigation is prevented, and the page still has network.
- **Minor:**
  - Deflake e2e feat-html-files-as-pages: the -3 ERR_ABORTED console error and the 7 s upload timeout.
  - Add coverage for switching a page from net-on to net-off, if that is cheap.

## QF-F2: iOS pairing and lock screen (PR #1780)
- **Where:** branch fix/qa-qf-f2 at df38666a2, worktree qf-qf-f2 (clean), spec fix-QF-F2.md.
- **Latest review:** reviews/QF-F2-1.md (changes). The round 1 fixes are pushed but were never re-reviewed.
- **Next:** fix round 2, then review 2.
- **Merge origin/build** first. It is 29 commits behind; merge-tree is clean.
- **Re-check the round 1 fixes** for the four blocking items in QF-F2-1, after the merge.
- **New: detailCut on pending approvals.** The Home pending list and the notification Approve button use PendingApproval, and the server sends no detailCut on it. Add detailCut, and the fields the card needs, to the server's pending-approval payload, and make every approve path in the iOS app deny-only for cut cards. Add a server test and a Swift test.
- **ATS decision, made by the main session:**
  - keep ATS tight, with NSAllowsLocalNetworking and the ts.net exception;
  - the server lists its https serve name first;
  - the app warns clearly about a raw http tailnet address;
  - never restore NSAllowsArbitraryLoads.

  Record this decision in the spec.
- **Building iOS:** use swift test for BoathouseKit, plus a simulator build of the app, as the spec did. If the app target fails to build only because of the existing compile error at WorkflowsView.swift:19, fix that error minimally and note it in the spec. Never sign anything and never use a real device.

## QF-G: capture, secrets and voice (no PR yet)
- **Where:** branch fix/qa-qf-g at 5b5f0f81c, worktree qf-qf-g (clean), spec fix-QF-G.md.
- **Next:** review 1. Any fixes are round 2.
- **Review notes:**
  - The spec asks whether the web side panel uses voice. If it does, that use now gets a 403. Find out whether any web side-panel code path uses voice. If none does, close the item; otherwise, make it a blocking item.
  - There is no test for sec-8-05 (iOS, build only) or sec-8-06. Judge whether a test is feasible.

## QF-F1: relayed phones, device proof and limits (no PR yet)
- **Passed (2026-12-20, 22:45):** review 4 at efc799676 (pushed), reviews/QF-F1-4.md.
  - Clean against build. Conflicts with the INT-1223 tree in packages/server/src/http.ts.
  - **Next:** once INT-1223 merges, a merge round from reviews/QF-F1-merge.md (the main session writes it then), then INT-1224.
  - The history below is kept for reference.
- **Where:** branch fix/qa-qf-f1, worktree qf-qf-f1, spec fix-QF-F1.md.
- **The work is in one WIP snapshot commit:** on 12-20 its 44 changed files were committed as 612ae4430 and pushed to origin/fix/qa-qf-f1.
- **Next:** fix round 1, which finishes the package, then review 1.
- **Steps:**
  1. Check that every file in the WIP snapshot belongs to QF-F1, according to the spec. If temp files, logs or anything clearly stray got in, remove them in a follow-up commit and report them.
  2. Merge origin/build. It is 5 commits behind, and packages/server/src/plugins/sshenv/tunnel.ts overlaps; keep both sides' intent.
  3. Run the typecheck and the suites, then push.
- **Behaviour changes** to record in the spec and the PR body:
  - `pnpm pair` codes now need `--phone` to create an iPhone;
  - linked servers that have not been updated still treat relayed phones as the owner.

## QF-E2: plugins core (no PR, no spec yet)
- **Where:** branch fix/qa-qf-e2, worktree qf-qf-e2. On 12-20 its 38 changed files were committed as one WIP snapshot (d20337f89) and pushed.
- **Next:** fix round 1, then review 1.
- **What the diff implements:** r2-plugins-core items 01-12 and V1 (P/audit-1219/qa/r2-plugins-core.reverified.md). The diff also has extras:
  - device-panel phone input is audited and rate-limited (PHONE_INPUTS_PER_MINUTE = 120 per device);
  - SSH sources install helpers only from owner routes (`backendFor(ctx, id, mayInstall)`);
  - the manifest gains `collections: ['device_sources']`.
- **Steps:**
  1. Write fix-QF-E2.md and map each change to its finding id. Search the audit reports (qa/*.verified.md and qa/r2-*.reverified.md) for the extras' ids. Keep an extra that no finding covers only if it is a clear safety improvement with a test, and say so in the spec.
  2. Check whether the alwaysOn change in offTest alters the counts in the Apps UI. Fix it if it does.
  3. Finish the work on top of the WIP snapshot.
  4. This package touches the plugin registry, the scope guard, owner-key lists and MCP sessions, so it has a wide blast radius. Run the typecheck plus the full server and desktop unit suites.
  5. Push.

## QF-B: agent internals (no PR, no spec yet)
- **Where:** branch fix/qa-qf-b, worktree qf-qf-b. On 12-20 its 13 changed files were committed as one WIP snapshot (df2e808c4) and pushed.
- **Next:** fix round 1, then review 1.
- **What the diff implements:** r2-agent-internals items 03, 04, 09, 10 and 11 (P/audit-1219/qa/r2-agent-internals.reverified.md).
- **Missing:**
  - tests for item 03 (optmem) and item 09 (the local key);
  - item 12 (chatprefs `onAgentDelete` only).
- **Also:**
  - The router signature changed to `key(p, model)`. Check every createRouter and createFireworks caller.
  - Item 11 notes that HEARTBEAT_TOOLS still includes web_fetch and web_search. Decide per the finding.
- **Steps:** write fix-QF-B.md, commit, finish, run the typecheck and the suites, and push.

## BH-3: build-health drift fixes (no PR, no spec)
- **Where:** branch fix/build-health-3, worktree health-3. On 12-20 its 17 changed files were committed on top of 3155534f6 as one WIP snapshot (def30fb86) and pushed.
- **Next:** fix round 1, then review 1.
- **What the diff contains:**
  - en.json and es.json key changes;
  - webGuard test accepts Ctrl+Mod;
  - a new shortcuts row;
  - GroupBubble uses useDismiss;
  - class renames;
  - a token fix in stage.css;
  - `enabled: useStreamActive()` for useEvents in SpokenToolHost, WorkflowTab and WorkflowsPage;
  - SETTINGS_PATHS in error text;
  - the composerUi test.
- **Steps:**
  1. Start from the WIP snapshot commit.
  2. Merge origin/build.
  3. Drop anything build already fixed. Keep only changes that are still needed: show that the test each one targets fails on build without it.
  4. Leave packages/desktop/i18n/en.json and the locales' es.json out of this branch. The i18n branch carries the same keys and merges first; if a test needs them, say so.
  5. Write a short fix-BH-3.md, then push.

## NM-A2: native Mac key state, time format, accessibility (no PR yet)
- **Where:** branch feat/native-mac-nm-a2 at 021c4255f, worktree nm-a2 (clean).
- **Spec:** P/audit-1219/native-mac/NATIVE-MAC.md, section "#### NM-A2" (around line 1019). It covers NM-005, NM-059 and NM-060.
- **PR body:** P/audit-1219/native-mac/shots/NM-A2/PR-BODY.md. Keep it there rather than in prs/.
- **Shots:** P/audit-1219/native-mac/shots/NM-A2/before and after.
- **Next:** fix round 2: merge origin/build (12 behind, clean) and re-capture the after shots. Then review 1.
- **Fix steps:**
  1. Merge build.
  2. Run the desktop typecheck, the desktop unit suite, and native-mac-guards.test.ts.
  3. Re-capture the after shots for this package's surfaces with the capture tool (tools/README.md): `--only` for its surfaces, both glass variants, `--reduce-transparency` and `--increase-contrast` where they apply. Use ports 46100-46149 and a data root inside an nm-capture-* temp folder.
  4. Push.
- **Review notes:**
  - Write the review to P/audit-1219/native-mac/reviews/NM-A2-<n>.md.
  - Judge the work against NM-005, NM-059 and NM-060, and against REFERENCE-HIG.md.
  - Compare the before and after PNGs yourself with the Read tool.
  - Check:
    - the inactive-window state;
    - 12-hour and 24-hour times and regional formats, by forcing a locale and the hour12 setting in tests;
    - Reduce Transparency and Increase Contrast across every blur layer.

## I18N: nine more interface languages (no PR yet)
- **Where:** branch feat/i18n-languages at 35e4b47b4, worktree i18n-langs (clean).
- **Spec:** P/audit-1219/i18n/LAYOUT.md. Translations are in P/audit-1219/i18n/out.
- **PR body:** /private/tmp/claude-501/s/466517303421/scratchpad/pr.md. Copy it to P/audit-1219/prs/I18N.md and keep it there.
- **Next:** review 1. Any fixes are round 2.
- **Review notes:**
  - Write the review to P/audit-1219/i18n/reviews/I18N-<n>.md.
  - Run node scripts/i18n.mjs release-check and pnpm i18n:check from the worktree root.
  - Validate placeholders, tags and plural forms per locale with P/audit-1219/i18n/tools/check.mjs, on samples.
  - Confirm that catalogs load lazily and that a missing key falls back to English.
  - Spot-check translation quality in each language against the glossaries (i18n/terms.json and glossary-<lang>.json).
  - Boot ja and de with the capture tool's language mode (tools/capture-lang.mjs) and look for clipping, such as "Einstellungen durchsuchen".
- **Out of scope for this review:** the known follow-ups (Spanish wording, wrapping the remaining English strings, German clipping). They belong to a later i18n-gaps package. List any new findings as minor.

## New packages (spec first, then build)

Each one starts with pkg-spec.md. That creates the worktree P/wt.noindex/<worktree> on a new branch from origin/build. Then come fix round 1 and review 1.

- **QF-I: memory and usage.**
  - Findings: P/audit-1219/qa/r2-memory-usage.reverified.md, items 01-12 (13 is already fixed).
  - Worktree qf-qf-i, branch fix/qa-qf-i.
- **QF-J: integrations.**
  - Findings: P/audit-1219/qa/r2-integrations.reverified.md, items 02-11 and 13 (01 is fixed; 12 was refuted).
  - Worktree qf-qf-j, branch fix/qa-qf-j.
- **QF-K: shipping.**
  - Findings: P/audit-1219/qa/r2-ship.reverified.md, items ship-02 to ship-14 and V2 (ship-01 and V1 are fixed).
  - Worktree qf-qf-k, branch fix/qa-qf-k.
  - These touch the packaging, install and release scripts. Never run pnpm package or pnpm install-local, never touch /Applications, and test the scripts with dry runs or unit tests only.
- **QF-L: CLI.**
  - Findings: P/audit-1219/qa/audit-cli.verified.md, cli-01 to cli-11.
  - Worktree qf-qf-l, branch fix/qa-qf-l.
- **QF-M: security stragglers.**
  - Findings:
    - sec-4-02, in P/audit-1219/qa/sec-4.verified.md;
    - sec-7-07, sec-7-08 and sec-7-09, in sec-7.verified.md;
    - sec-4-06 and sec-4-07 too, if they are still open.
  - Worktree qf-qf-m, branch fix/qa-qf-m.
- **LG-RAIL: the Bot rail with Apple glass styling (owner, 2026-12-20).**
  - **Decision:** DECISIONS.md, "Rail and tabs (owner, 2026-12-20)". It replaces the Messages-style Bot rows that PR #1571 (feat/liquid-glass-sidebar, merge 565f8b9b2) added for Liquid Glass mode, in Sidebar.tsx, liquid-sidebar.css and lib/railTime.ts with railTime.test.ts. Read that PR's diff (git diff 565f8b9b2^1 565f8b9b2) to see exactly what changed.
  - **Reference:** P/audit-1219/design/owner-rail-ref-1220.webp, the owner's screenshot of the classic rail (dark theme, Liquid Glass off). It shows the owner's private messages. Use it for the rail's structure only. Never copy it into the repo, a PR body, a log or a review, and never quote its text.
  - **Styling sources:** design/imessage-ref.webp, design/liquid-glass-spec.md, design/apple-glass.md and design/electron-glass.md, plus the glass rules in DECISIONS.md.
  - **Findings to check, as ids:**
    - LGR-1: with Liquid Glass on, the left side shows Messages-style rows (circular avatar, name, preview line, time and separators; 304 wide, 78 tall) instead of the narrow Bot icon rail.
    - LGR-2: in glass mode, each Bot must show its own icon, as the Grok bot does in the reference, not an initials avatar.
    - LGR-3: the rail's glass styling: native vibrancy edge to edge; glass circular buttons with the specular rim and sheen; the selected Bot's plate as glass with the rim.
    - LGR-4: in both modes, a Bot's name shows on hover through the Tip component (never a native title) and serves as its accessible label.
    - LGR-5: dead code the Messages rows leave behind: row CSS, railTime.ts if nothing else uses it, and tests for behaviour that is removed.
    - LGR-6: with Liquid Glass off, the rail renders exactly as today. Reduce Transparency and Increase Contrast still apply to it. **Except the foot** (LGR-7).
    - LGR-7 (owner, 2026-12-20 about 21:05): the foot shows only +, Library and Settings, with glass on and off. Search, the footer links, Update, the `rail-nav` plugin slot and More leave the foot, and each gets a home. The spec's "Owner change: the foot has three buttons" has the details. This takes over GP-4's footer part. **Merge only after GP-5.**
  - **Worktree** lg-rail, **branch** feat/lg-rail. **Spec:** P/audit-1219/qa/fix-LG-RAIL.md.
  - **Running at the same time:** NM-A2 changes liquid-sidebar.css and the time format, and I18N wraps Sidebar.tsx strings in t(). When you merge build after either of them lands, keep their changes wherever the rail still uses them.
  - **Shots:** take before and after shots with the native-Mac capture tool (P/audit-1219/native-mac/tools/README.md). Use ports 46100-46149 and a data root inside an nm-capture-* temp folder.
    - chat-main and chat-main-narrow in glass-light, glass-dark and solid-dark, plus a zoom crop of the rail;
    - glass-dark with --reduce-transparency, and again with --increase-contrast.

    Put them in P/audit-1219/native-mac/shots/LG-RAIL/before and after. Keep the PR body at P/audit-1219/native-mac/shots/LG-RAIL/PR-BODY.md.
  - **Review notes:**
    - Write reviews to P/audit-1219/native-mac/reviews/LG-RAIL-<n>.md.
    - Compare the after shots, with the Read tool, against the reference's structure and against the glass rules.
    - Blocking: a rail that shows names, previews or times; a rail that drops a Bot's own icon; any change to the look with Liquid Glass off.
- **LG-TABS: tabs with Apple glass styling (owner, 2026-12-20).**
  - **Decision:** DECISIONS.md, "Rail and tabs (owner, 2026-12-20)", item 4. It replaces the 2026-12-19 rule that kept Chrome's solid tab strip in glass mode, where only the omnibox was a glass capsule (PR #1519 set Chrome's metrics).
  - **Styling sources:** as for LG-RAIL. For the tab look, use Safari on macOS 27 as described in design/apple-glass.md and liquid-glass-spec.md. Do not use the owner's screenshot.
  - **Findings to check, as ids:**
    - LGT-1: inventory every tab strip and how it looks in glass mode: the browser tabs, plus any stage, coding, terminal or panel tabs.
    - LGT-2: in glass mode, each strip gets the Apple styling. The strip sits on the glass material. The active tab is raised as glass with the specular rim and sheen. Inactive tabs are text on glass. The close and new-tab buttons are glass. Type is the system font at HIG sizes, and the focus ring and hover follow NATIVE-MAC.md.
    - LGT-3: Chrome's tab behaviour stays: drag to reorder, sizing and overflow, pinned tabs, the close and new-tab buttons, audio and loading indicators, shortcuts, and the omnibox capsule. The existing browser unit and e2e tests must still pass.
    - LGT-4: with Liquid Glass off, tabs render exactly as today. Reduce Transparency and Increase Contrast apply.
  - **Worktree** lg-tabs, **branch** feat/lg-tabs. **Spec:** P/audit-1219/qa/fix-LG-TABS.md.
  - **Shots:** before and after, with the same capture tool and ports as LG-RAIL:
    - the browser with at least five tabs: one pinned, one loading, and one playing audio if the fake provider allows it;
    - every other tab strip found in LGT-1;
    - each in glass-light, glass-dark and solid-dark, plus glass-dark with --reduce-transparency and with --increase-contrast.

    Put them in P/audit-1219/native-mac/shots/LG-TABS/before and after, with the PR body at shots/LG-TABS/PR-BODY.md.
  - **Review notes:**
    - Write reviews to P/audit-1219/native-mac/reviews/LG-TABS-<n>.md.
    - Check behaviour as well as looks: drag to reorder, overflow, closing tabs and pinned tabs.
    - Compare the shots with the Read tool.
    - Any change to the look with Liquid Glass off is blocking.
- **BC-1: the screen tool for every vision model (2026-12-20).**
  - **Background:** only Bots on the `anthropic` and `claude-cli` providers get the `computer` tool, which lets a Bot see and use its Bot computer's screen (packages/server/src/plugins/computer/index.ts:77). Read P/audit-1219/design/computer-tool-providers.md first. The check is a conservative default from commit a80cf2f06, and its stated reason ("Claude-shaped" schema) no longer holds: the tool is a plain function tool, and providers/caps.ts has a per-model vision flag, `capsOf(model).vision`.
  - **Findings to check, as ids:**
    - BC1-1: a Bot on the openai provider (the ChatGPT login, whose models see images) with its computer on gets no `computer` tool, so it cannot see its screen.
    - BC1-2: a Bot on a local model that reports vision gets no `computer` tool.
    - BC1-3: the comment at computer/index.ts:75-76 contradicts itself ("Claude-shaped" next to "ordinary function tool").
    - BC1-4: the `box_shell` description that changes with the tool (computer/tools.ts:29) must follow the same rule.
  - **Required change:**
    - Gate the tool on `capsOf(model).vision` instead of the provider name. Claude Bots keep it unconditionally.
    - Cursor and grok stay out: their vision flag is false, and nothing shows that their CLIs pass images to the model.
    - The hook needs the turn's model. Pass it through the existing hook plumbing with the smallest possible core change: a parameter only, with no feature logic in loop.ts or snapshot.ts (repo CLAUDE.md rule). If the hook can already reach the model another way, use that instead.
  - **Tests:**
    - flip the openai exclusion at computer-tool.test.ts:145-155;
    - add an openai case to the `box_shell` description test;
    - add a wire test that a screenshot reaches OpenAI as `input_image`;
    - add tests that a non-vision local model, cursor and grok still get no `computer` tool, and that Claude Bots are unchanged.
  - **Manual check for the QA round:** an openai Bot with its computer on takes a screenshot and clicks through a simple page. This needs the owner's ChatGPT sign-in, so it can't run in an isolated test data root.
  - **Worktree** bc-1, **branch** feat/bc-1-vision-screen. **Spec:** P/audit-1219/qa/fix-BC-1.md. Reviews go to P/audit-1219/qa/reviews/BC-1-<n>.md.
  - **Review notes.** Each of these is blocking:
    - feature logic in a core file;
    - a model without vision gaining the tool;
    - cursor or grok gaining it;
    - any change for Claude Bots.

## Model agnostic and full control of Bot computers (owner, 2026-12-20)
- **Source.** The owner's calls are in DECISIONS.md under "Bot computers and models". The designs are P/audit-1219/design/model-agnostic.md (MA-1 to MA-6) and P/audit-1219/design/bot-full-control.md (BC-2 to BC-6). Both were built from the checked audit in P/audit-1219/design/agnostic-1220/, against origin/build f1961cda9.
- **How to read a package here.** A package's Findings, Required change, Tests, Blocking in review and Depends on are the matching section of its design. The changes listed below win over the design. The findings to check are that section's Findings bullets, numbered in order as <ID>-1, <ID>-2 and so on. Check them against current origin/build: lines may have moved since f1961cda9.
- **Common to all of them:**
  - the repo rules: plugins first; no feature code in loop.ts, http.ts, db.ts, prompt.ts or snapshot.ts; generic hooks only, each in its own commit;
  - no provider or model-name test outside caps.ts and the wire clients;
  - tests on fakes first; anything that needs a real sign-in, a real model or real Docker is a gated test or a manual QA line in the spec;
  - reviews go to P/audit-1219/qa/reviews/<ID>-<n>.md.
- **Order:**
  - Wave A starts 2026-12-20: MA-1, MA-2 and BC-2.
  - **Stacked since 2026-12-20 night (main session).** The later packages follow the rule "Order: stacked" in the GP and INT section below: a package starts as soon as each dependency has passed review, branches from the dependency heads, merges them again if they move, and merges origin/build once they merge. Never rebase. BC-1, MA-1 and BC-2 have passed review, so MA-3 and BC-3 start now. MA-3 branches from feat/bc-1-vision-screen and merges feat/ma-1-any-route. BC-3 branches from feat/bc-2-argv-refusals and merges feat/bc-1-vision-screen. All three are in the INT-1222 merge batch, so expect to merge origin/build soon after.
  - BC-5 waits for MA-3 as well as BC-4, so "if it is ready" below is a firm dependency.
  - Later packages start when their dependencies pass review:
    - MA-3 and BC-3 after BC-1 (MA-3 also after MA-1);
    - MA-4 after MA-3, and BC-4 after BC-3;
    - MA-5 after MA-1, MA-2 and MA-3;
    - BC-5 after BC-4 (and after MA-3 if it is ready);
    - MA-6 after MA-3 and BC-5, and BC-6 after BC-5.
- **MA-1: a first chat works with any connected route.**
  - The design's section MA-1 as written.
  - **Worktree** ma-1, **branch** feat/ma-1-any-route. **Spec:** P/audit-1219/qa/fix-MA-1.md.
- **MA-2: hosted OpenAI-compatible servers through the existing "Other server" route.** This narrows the design's MA-2.
  - **Keep the 2026-11-28 feature cut** (PR #1263, "no pasted API keys"): no new provider plugin, no list of several endpoints, no provider-registry hook, and no change to splitModel or the router. Several endpoints at once is an open owner question.
  - **Scope.** The Local route's "Other server" already takes any http(s) URL and a sealed key (plugins/local/index.ts:17-36,204). Make it work with hosted endpoints such as OpenRouter, Gemini's OpenAI-compatible endpoint, DeepSeek, Groq and Together:
    - send the key as `Authorization: Bearer` on the models request (runtime.ts:52-64 sends none);
    - use the base URL as typed. A saved base that worked before falls back to base + /v1, so existing local setups keep working (runtime.ts:95-100);
    - let the owner type model ids by hand, merged with the listed ones;
    - add a preset select (OpenRouter, Gemini, DeepSeek, Groq, Together, Custom) that only fills in the URL;
    - make the listed models reach `noteModels`, so their caps are used (keys.ts:46,59).
  - **Keep:** the key sealed, with only last4 returned; owner-only routes (denyNonOwner); no key in logs (rememberSecret).
  - **Tests:** the design's fake-server tests that still apply:
    - Bearer required on the models and chat requests;
    - the base used as typed, including .../v1beta/openai;
    - the /v1 fallback for an old saved base;
    - the key never returned;
    - non-owner calls refused;
    - hand-typed ids listed;
    - caps filled from the list.
  - **Blocking in review:**
    - any new pasted-key provider, endpoint list, or router or splitModel change;
    - a key printed, logged or returned;
    - code for one host beyond its preset URL;
    - breaking an existing saved local server.
  - **Worktree** ma-2, **branch** feat/ma-2-other-server. **Spec:** P/audit-1219/qa/fix-MA-2.md.
- **MA-3: capabilities from data, one source, and the owner can correct them.**
  - The design's section MA-3. The "Test this model" button is Dev mode only and never runs on its own.
  - **Worktree** ma-3, **branch** feat/ma-3-caps. **Spec:** qa/fix-MA-3.md. **Waits for:** BC-1 and MA-1.
- **MA-4: tool lists and tool results follow capability, and the owner is told.**
  - The design's section MA-4. For web search, add the hint only, with no keyless search source.
  - **Worktree** ma-4, **branch** feat/ma-4-tool-caps. **Spec:** qa/fix-MA-4.md. **Waits for:** MA-3.
- **MA-5: background work runs on any model.**
  - The design's section MA-5.
  - **Worktree** ma-5, **branch** feat/ma-5-background. **Spec:** qa/fix-MA-5.md. **Waits for:** MA-1, MA-2 and MA-3.
- **MA-6: small windows and long loops.**
  - The design's section MA-6, minus its pagemap.ts budget bullet, because BC-5 owns the page map and tree budget.
  - **Worktree** ma-6, **branch** feat/ma-6-small-windows. **Spec:** qa/fix-MA-6.md. **Waits for:** MA-3 and BC-5.
- **BC-2: an argv exec slot and hard refusals for the Bot.**
  - The design's section BC-2. D1 is decided: yes, a login click by the computer tool under Skip is refused, with a pointer to request_handoff.
  - **Worktree** bc-2, **branch** feat/bc-2-argv-refusals. **Spec:** qa/fix-BC-2.md.
  - It starts from origin/build now. BC-1 merges first; if the two then conflict, BC-2 merges build in a fix round. computer/tools.ts lines 29 and 33 are close together.
- **BC-3: input, windows and clipboard, plus image :3.**
  - The design's section BC-3.
  - D2 is decided: the Bot gets no root path. It installs only in user space, and the image carries the common tools.
  - D3 is decided: no GUI LibreOffice.
  - **Worktree** bc-3, **branch** feat/bc-3-input-windows. **Spec:** qa/fix-BC-3.md. **Waits for:** BC-2 and BC-1.
- **BC-4: read any app through accessibility, act by element, image :4.**
  - The design's section BC-4.
  - **Worktree** bc-4, **branch** feat/bc-4-a11y. **Spec:** qa/fix-BC-4.md. **Waits for:** BC-3.
- **BC-5: any tool-calling model drives the computer.**
  - The design's section BC-5, with D4 decided: no named exclusion. Cursor and grok get tree mode from their caps like any other model (vision false; with MA-3, imageResults false). So the grep test allows no provider-name comparison at all in plugins/computer/.
  - Their live tree-mode round trip is a manual QA line.
  - **Worktree** bc-5, **branch** feat/bc-5-tree-mode. **Spec:** qa/fix-BC-5.md. **Waits for:** BC-4.
- **BC-6: an owner-opened drive grant and a higher action cap.**
  - The design's section BC-6. D5 is decided: the design's minutes (5, 15, 30, 60) and caps (60, 150, 300, 600, with a ceiling of 1000) stand.
  - **Worktree** bc-6, **branch** feat/bc-6-grant. **Spec:** qa/fix-BC-6.md. **Waits for:** BC-5.

## QF-H: files, archives and git hardening (PR #1775), fix round 6 (2026-12-20)
- **Why it is back.** Review 5 passed, but the integration check found a regression: remote session diffs return no patch. P/audit-1219/qa/reviews/QF-H-int1.md is this round's review. Do everything it lists.
- **Build moved.** origin/build is now 2548415c6, with QF-E1 #1769 and QF-D1 #1784 merged. Merge it into fix/qa-qf-h, and keep both sides of packages/server/src/plugins/claude-code/runner.ts.
- **Keep** every round-1-to-5 hardening that review 5 passed. The fix restores remote diffs without reopening a hardened git path.
- **Reviews continue at QF-H-6.md.** Review 6 must:
  - re-run remotefiles.test.ts and every claude-code plugin test file;
  - re-check the round-5 git hardening;
  - read the build merge, including runner.ts.

## NM-D1: window behaviour (PR #1785), fix round 2 (2026-12-20)
- Review 1 passed (native-mac/reviews/NM-D1-1.md). Since then the branch has taken two build merges that were resolved by hand.
- **This round:**
  - merge the current origin/build (2548415c6, with QF-E1 and QF-D1);
  - resolve any conflicts and list every file resolved by hand;
  - push.

  QF-H #1775 is not merged yet. Do not pull fix/qa-qf-h: its ipc.ts conflict is settled by whichever of the two PRs merges second.
- **Review 2** reads all three build merges on the branch, the two earlier ones and this one, as if they were new code. It re-runs the NM-D1 acceptance checks and the scoped tests.

## KB-1: ⌘B shown again for the sidebar (owner, 2026-12-20)
- **Source.** The owner asked: "did you make the change that we should keep the old command b tab?"
- **On origin/build today:**
  - ⌘B still hides and shows the sidebar (appChords.ts:8, `sidebar: 'Mod+B'`). It is an alias of `sidebar2`, `Ctrl+Mod+S`.
  - Since NM-C #1777, the View menu item shows ⌃⌘S instead (main/appMenu.ts:67 and :145).
  - docs/guide/BOATHOUSE.md:221 still says ⌘B steps full, icons and hidden. That cycle was removed by e4c450af4 on 2026-11-26.
- **Change:**
  - View > Hide/Show Sidebar shows ⌘B as its key again (Ctrl+B off the Mac).
  - ⌃⌘S and ⌘\ keep working as second keys that the menu does not show.
  - Settings > Shortcuts, the shortcuts sheet and BOATHOUSE.md all describe today's behaviour in the same words.
  - Shortcuts stay in appChords.ts.
- **Keep:**
  - ⌘B stays the app's key inside web pages (the A25 owner decision).
  - The menu has no duplicate accelerators (the NM-C review rule).
- **Tests:**
  - the appMenu unit test expects ⌘B on view.sidebar;
  - ⌃⌘S and ⌘\ still toggle the sidebar;
  - the menu has no duplicate accelerators;
  - the e2e spec packages/desktop/e2e/pr/fix-kb-1-cmd-b-menu.spec.ts.
- **Blocking in review:**
  - ⌘B does anything other than hide and show the sidebar;
  - a second key stops working;
  - a duplicate accelerator;
  - a chord defined outside appChords.ts.
- **Worktree** kb-1, **branch** fix/kb-1-cmd-b-menu. **Spec:** P/audit-1219/qa/fix-KB-1.md.

## General purpose by default, and integrations (owner, 2026-12-20 evening)
- **Source.**
  - The owner's words and the main session's calls are in DECISIONS.md, under "General purpose by default, integrations, ⌘B" and "GP and INT design calls".
  - The designs are P/audit-1219/design/general-purpose.md (GP-1 to GP-8) and P/audit-1219/design/integrations.md (INT-1 to INT-9). Both were fact-checked and revised: gp-1220/2-check.md, integrations-1220/3-check.md, and each design's "Changes after check" section. Both were built against origin/build f1961cda9, which has since moved to 2548415c6 (QF-E1 and QF-D1 merged).
- **How to read a package here.**
  - A package's Findings, Required change, Tests, Blocking in review, Depends on and Files touched are its section of the design, as revised.
  - The notes below win over the design.
  - Check each finding against the current origin/build first, because lines may have moved.
  - Findings marked UNVERIFIED in the design are the package's first task.
- **Common to all of them:**
  - the repo rules: plugins first; no feature code in loop.ts, http.ts, db.ts, prompt.ts or snapshot.ts; a new generic hook in its own commit;
  - no provider or model-name test;
  - tests on fakes; no real sign-in anywhere; a real service is a manual QA line in the spec;
  - every UI package adds before and after screenshots of its surfaces, taken from its own test window only;
  - new strings go through t();
  - reviews go to P/audit-1219/qa/reviews/<ID>-<n>.md.
- **Baselines.**
  - The prompt-budget test and the desktop locale-parity test already fail on origin/build.
  - Record a baseline failure first. A package passes on "no new failure".
  - For GP-3, the budget number must also go down against the recorded baseline.
- **Order: stacked (main session, 2026-12-20 18:55, to save time).** A package starts as soon as each of its dependencies has passed review. It does not wait for them to merge.
  - **Base.** Branch from the dependency's branch head, not from origin/build. With two dependencies, branch from one and merge the other in.
  - **When a dependency's branch moves** (a fix round or a build merge), merge that branch into yours before your review.
  - **When the dependency merges into build,** merge origin/build in. Never rebase.
  - **The PR** targets build and is merged only after its dependencies have merged.
  - **Review** reads the package's own commits (`git log <dependency>..<head> --no-merges`) and checks how each merge commit resolved its conflicts.
  - GP-1 and GP-3 started on 12-20.
  - GP-2 and INT-1 start now, stacked on fix/qa-qf-e2.
  - GP-5 follows GP-1, and GP-4 follows GP-5.
  - GP-6a follows GP-1 and GP-2.
  - GP-6b follows GP-6a and QF-J. It no longer waits for INT-6: INT-6 now waits for GP-6b, and takes GP-6b's changes to the onboarding app list. That way the general-purpose work does not wait for the whole integrations chain.
  - GP-7 follows GP-6a. GP-8 is last.
  - The INT chain:
    - INT-2 follows INT-1;
    - INT-3a follows INT-2, and INT-3b follows 3a;
    - INT-4 follows INT-3b and QF-J;
    - INT-5a follows INT-4;
    - INT-5b follows 5a, and INT-6 follows 5a and GP-6b;
    - INT-7 and INT-8 follow INT-5b and INT-6.
  - INT-9 is deferred (decision D10) and not queued.
- **GP-1: the coding scope hook.** The design's GP-1, as revised: session-id checks stay exact through frontSessionId(), and scope serves page-level rows only. **Worktree** gp-1, **branch** feat/gp-1-coding-scope. **Spec:** qa/fix-GP-1.md.
- **GP-2: new Bots start general.**
  - The design's GP-2:
    - the generic optIn manifest flag;
    - defaultOn returns false for optIn;
    - existing Bots untouched;
    - a one-time "Make Tabby general" toast that the owner clicks, which rewrites nothing silently. The toast itself is GP-6b's.
  - **Worktree** gp-2, **branch** feat/gp-2-general-default. **Spec:** qa/fix-GP-2.md. **Waits for:** QF-E2's review. It is stacked: branch from fix/qa-qf-e2, and merge that branch again before review if it has moved.
- **GP-3: the Bot's tools and prompt follow coding on.** The design's GP-3, as revised:
  - code_pr is gated with denyTool, not `when`;
  - snapshot.golden.json and toolrefs.test.ts are in scope;
  - a tool-gated context hint says coding is off.

  **Worktree** gp-3, **branch** feat/gp-3-coding-tools-gate. **Spec:** qa/fix-GP-3.md.
- **GP-4: PR surfaces leave the places that are not coding tabs.** The design's GP-4. Coding tabs keep the PR link hover through the prLinks flag. The footer links are no longer GP-4's: LG-RAIL removes them with the rest of the foot (owner, 2026-12-20 about 21:05). **Worktree** gp-4, **branch** feat/gp-4-prs-out-of-chat. **Spec:** qa/fix-GP-4.md. **Waits for:** GP-5.
- **GP-5: the PR and Issues pages live in the coding place.** The design's GP-5, including lifting the Dev-mode gate on the per-session Pull request view (owner question 2, decided yes). **Worktree** gp-5, **branch** feat/gp-5-prs-in-coding. **Spec:** qa/fix-GP-5.md. **Waits for:** GP-1.
- **GP-6a and GP-6b: coding entry points stay quiet until coding is in use.**
  - The design's GP-6a and GP-6b. The onboarding filter keys on optIn carried on AppRow, not on ids.
  - **Worktrees** gp-6a and gp-6b, **branches** feat/gp-6a-quiet-coding and feat/gp-6b-quiet-onboarding. **Specs:** qa/fix-GP-6a.md and qa/fix-GP-6b.md.
  - **Waits for:** 6a waits for GP-1 and GP-2. 6b waits for GP-6a and QF-J. INT-6 now follows 6b, not the other way round.
- **GP-7: iOS shows coding only where coding is.** The design's GP-7. It hides the rows only and keeps the Work tab (owner question 3, decided). **Worktree** gp-7, **branch** feat/gp-7-ios-quiet-coding. **Spec:** qa/fix-GP-7.md. **Waits for:** GP-6a.
- **GP-8: copy and docs follow.** The design's GP-8. **Worktree** gp-8, **branch** feat/gp-8-gp-copy. **Spec:** qa/fix-GP-8.md. **Waits for:** GP-2 to GP-7.
- **INT-1: two generic registry hooks.** The design's INT-1 (readOnly defaults to Allow; autoEnable:false), one commit each. **Worktree** intg-1, **branch** feat/int-1-registry-hooks. **Spec:** qa/fix-INT-1.md. **Waits for:** QF-E2's review. It is stacked: branch from fix/qa-qf-e2, and merge that branch again before review if it has moved.
- **INT-2: MCP tool risk.** The design's INT-2, as revised:
  - hashTools is unchanged;
  - annotations get their own labels hash;
  - tightening a label applies at once, and loosening parks the labels only;
  - the server refuses Allow on a risky tool;
  - it includes the shared fake MCP and fake OAuth test kit.

  **Worktree** intg-2, **branch** feat/int-2-tool-risk. **Spec:** qa/fix-INT-2.md. **Waits for:** INT-1.
- **INT-3a and INT-3b: the catalog plugin and entry-driven connect.**
  - 3a is the design's 3a bullets, and 3b its 3b bullets, including adopting servers the owner already added, by normalized URL.
  - **Release 1 catalog:**
    - Notion, Linear, Sentry and Airtable, labelled Unverified until the owner's manual QA;
    - Context7 and DeepWiki, which need no sign-in;
    - Slack as a bring-your-own-app entry (D1).
  - **Worktrees** intg-3a and intg-3b, **branches** feat/int-3a-catalog and feat/int-3b-connect. **Specs:** qa/fix-INT-3a.md and qa/fix-INT-3b.md.
- **INT-4: client strategies and the connection lifecycle.**
  - The design's INT-4:
    - static public client, CIMD, DCR, and bring your own app;
    - scopes with step-up, the account label, revoke, Disconnect, refresh, and the lapse notice.
  - Until the owner hosts a client metadata document (D2), CIMD is built and tested on fakes, and the real services use DCR.
  - The Slack bring-your-own-app card ships with a Slack app manifest the owner pastes into Slack's own "create app" page. The client secret is sealed.
  - **Worktree** intg-4, **branch** feat/int-4-oauth-life. **Spec:** qa/fix-INT-4.md. **Waits for:** INT-3b and QF-J.
- **INT-5a and INT-5b: the Settings > Integrations page.** The design's 5a and 5b. **Worktrees** intg-5a and intg-5b, **branches** feat/int-5a-ui and feat/int-5b-ui. **Specs:** qa/fix-INT-5a.md and qa/fix-INT-5b.md.
- **INT-6: availability, defaults and the in-chat prompt.** The design's INT-6 (D8: an explicit "Turn on for" choice; New Bots starts Off). **Worktree** intg-6, **branch** feat/int-6-availability. **Spec:** qa/fix-INT-6.md. **Waits for:** INT-5a and GP-6b. It takes GP-6b's changes to the onboarding app list.
- **INT-7: coding tabs through the gateway.** The design's INT-7 (D9: off by default, reads only). **Worktree** intg-7, **branch** feat/int-7-coding. **Spec:** qa/fix-INT-7.md.
- **INT-8: iOS status.** The design's INT-8 (D12: status only, plus a "Sign in on your Mac" request). **Worktree** intg-8, **branch** feat/int-8-ios. **Spec:** qa/fix-INT-8.md.

## The native-Mac chain: NM-S1 to NM-K (main session, 2026-12-20 19:10)
- **Source.**
  - P/audit-1219/native-mac/NATIVE-MAC.md section 4: the package table in 4.1, then each package's section, with its rows, "Files owned" and "Before/after screenshots".
  - A package's spec is its own section plus the full text of its rows in section 2.
  - The plan predates the 12-20 merges, so check each row against the current origin/build first.
- **The owner's words.** "I also want UI fixes so it looks like a native Mac app." Follow DECISIONS.md, including "Rail and tabs": Liquid Glass is on by default, and each Bot keeps its own icon in the rail.
- **Order.** Follow the 4.1 table, and run it stacked by the same rule as the GP and INT section above.
  - A package starts when each dependency has passed review, and branches from the dependency heads.
  - When a dependency branch moves, merge it in again. After a dependency merges into build, merge origin/build in. Never rebase.
  - PRs merge in the order 4.1 gives.
- **Common to every NM package:**
  - before and after screenshots from its own test window only, each with Liquid Glass on and off, in light and dark;
  - typecheck and `pnpm test:scoped --no-e2e`, plus the uiRatchet guard file and its baselines from NM-0;
  - no feature code in core files;
  - reviews go to P/audit-1219/native-mac/reviews/<ID>-<n>.md.
- **NM-S1: the CSS value sweep.**
  - **Resume from the WIP snapshot** on feat/native-mac-nm-s1 (896fd2b85, cut from f1961cda9). Read it and keep only what is right.
  - **Stacked:** merge NM-D1's branch (feat/native-mac-nm-d1, fix round 3 running) and NM-A2's branch (feat/native-mac-nm-a2, passed review), then origin/build.
  - **Make the sweep reproducible:** a codemod script under scripts/, with a test, that applies every value change in the rows. After any later merge from build or another branch, re-run the script instead of hand-merging CSS. In-flight CSS packages (LG-RAIL, LG-TABS, the GP and INT UI work) will make it move.
  - The review checks the codemod's output against the rows on a sample of files, and confirms no visual change beyond the rows, using the screenshots.
- **NM-S2, NM-B2, NM-E, NM-F1, NM-F3, NM-F2, NM-D2, NM-G1, NM-G2, NM-I2, NM-I1, NM-H1, NM-H3, NM-H2, NM-J1, NM-J2 and NM-K.**
  - Each is its own section of NATIVE-MAC.md 4.2, and starts when its 4.1 dependencies have passed review.
  - **Worktree** nm-<x> and **branch** feat/native-mac-nm-<x>, where x is the lowercase id (s2, b2, e, f1 and so on).
  - NM-K is the last migration package, on one branch.
- **NM-S1b: status colours (main session, 2026-12-21 about 01:50).**
  - This is NM-007 item 1, split from NM-S1. Its spec is the NATIVE-MAC.md section "NM-S1b".
  - It runs after NM-K, the last package of the chain. Its worktree is nm-s1b and its branch feat/native-mac-nm-s1b.
  - It runs after NM-K so the long chain is not delayed, and no other package has to merge over its many text-use changes. The reasons are in native-mac/reviews/NM-S1-main5.md.
- **Layout problems from NM-S1 review 4.** NM-S1 found clipping at 760x480 that was already there before it. Each problem is now listed in the NATIVE-MAC.md section of the package that will fix it: NM-E, NM-G1, NM-G2, NM-H3 or NM-J1.
  - Those packages fix their problem and show it fixed in their 760x480 shots.
  - NM-F1 also adds `:focus-within` rings, then drops those fields from NM-S1's G-06 allowlist.

## Tab completion: TAB-1 to TAB-10 (owner, 2026-12-20 night)
- **Source.** The owner: "can we also add the tab auto complete function for like the next line please".
  - The design is P/audit-1219/design/tab-complete.md. It was fact-checked (design/tab-1220/3-check.md) and revised, and the main session accepted it with the calls in DECISIONS.md "Tab completion calls".
  - The code facts are in design/tab-1220/1-today.md and the outside facts in 2-research.md.
- **How to read a package here.** A package's "Findings to confirm", "Required change", "Tests", "Blocks in review", "Files touched" and "Depends on" are its section in tab-complete.md section 10. Read sections 3 to 9 for the behaviour they implement.
  - **The changes below and the DECISIONS.md calls win over the design.** The design was written at 68a506a21, so check each file and line against the current origin/build first.
- **Common to every TAB package:**
  - the repo rules: plugins first; no feature code in loop.ts, http.ts, db.ts, prompt.ts or snapshot.ts; generic hooks only, each in its own commit, with no feature name ("inline-complete", "ghost", "completion") in a core file;
  - field-scoped keys go only in D/shared/fieldChords.ts (DECISIONS.md call 9); window-level chords stay in appChords.ts;
  - controls from ui.tsx and docs/ui/REFERENCE.md: no opacity dimming, no raw buttons, selects or Combobox for known option sets, "Dev mode" wording;
  - every user-visible string goes through `t()` into `i18n/en.json`, and the package runs `pnpm i18n:check`;
  - no test names a provider or a model;
  - tests run on fakes: the FakeCompletionEndpoint helper of section 9.1, an injected Clock, and ephemeral ports, never 4000;
  - typecheck adds no errors over origin/build;
  - `pnpm test:scoped --no-e2e`, plus only the package's own new e2e spec files, run through heavy.sh with their own PORT, BOATHOUSE_DATA_ROOT and --user-data-dir and BOATHOUSE_NO_FOCUS=1. Never run the whole e2e suite;
  - reviews go to P/audit-1219/qa/reviews/<ID>-<n>.md.
- **Order: stacked**, by the rule in the GP and INT section ("Order: stacked"). Never rebase: wherever the design says "rebase", merge instead. The scheduler (recovery/workflows/dag-r1.js) starts each package when its dependencies pass review.
  - **TAB-1 starts now.** It has no dependency.
    - It touches R/glass.css (one selector), which NM-S1 and LG-RAIL also touch. Merge origin/build before review and keep both sides.
    - It also adds the type-level `place: 'chat'` on SettingsContribution if pluginHost.ts lacks it.
  - **TAB-2 starts now, stacked on fix/qa-qf-i,** which has passed review and also edits claude.ts. It is in the INT-1222 batch, so merge origin/build after that batch lands.
    - **Its scope is narrowed** (DECISIONS.md call 7):
      - the CompletionRequest, complete? and canComplete? contract on the client interface;
      - the withGuards wiring;
      - SILENT_BUDGET_SOURCES;
      - ctx.claude.complete and canComplete;
      - complete() for the clients that need nothing from MA-2;
      - a chat-completions complete() for the local client, in the new sibling S/plugins/local/complete.ts. It reuses today's helpers and does not edit runtime.ts.
    - **There is no owner-run latency spike** (call 5). The ChatGPT-login client reports "slow" until real use or the Dev mode "Test this model" button measures it.
  - **TAB-2b: native fill-in-the-middle for local runtimes.** The design's TAB-2 items for Ollama `suffix`, llama.cpp `/infill` and `/v1/completions` with `suffix`.
    - They go in S/plugins/local/complete.ts, probed from the base that MA-2's `resolveBase` returns: probe only, with no new config field and no hard-coded FIM tokens.
    - Read the pinned llama.cpp server README first; its parameters are UNVERIFIED.
    - It follows TAB-2 and MA-2 (feat/ma-2-other-server, still in review). Branch from TAB-2's head and merge MA-2's branch.
    - Tests: each wire body on the fake endpoint (suffix, stop, max tokens, no tools); fallback to chat completions on a 400 or "unsupported".
    - **Worktree** tab-2b, **branch** feat/tab-2b-local-fim. **Spec:** qa/fix-TAB-2b.md.
  - **TAB-3** follows TAB-2. Its plugin registration line also overlaps QF-E2 and BC-1, so merge origin/build before review.
  - **TAB-4** follows TAB-1 and TAB-3. **TAB-5** follows TAB-1 and TAB-4.
  - **TAB-6 follows TAB-3 and TAB-4 only** (call 8). It does not wait for the Settings owners. Merge origin/build before review, and resolve Settings.tsx and settings-registry.ts conflicts by keeping every side's rows.
  - **TAB-7** follows TAB-5 and TAB-6. **TAB-8** follows TAB-1 and TAB-6.
  - **TAB-10** follows TAB-2b, TAB-5, TAB-6, TAB-7 and TAB-8. It also writes the short help page on running a small local code model, which the "off" state links to (call 6).
  - **TAB-9 is deferred and not queued** (call 10).

## Base green: BG-E2E, BG-DD, BG-DL, BG-SV1, BG-SV2, BG-SV3 (main session, 2026-12-20 night)
- **Why.** Build is red.
  - At origin/build 68a506a21, 34 desktop unit tests, 77 server unit tests and 1 daemon test fail. These are INT-1221's merged-tree results, which is the same tree as origin/build.
  - e2e specs that import settingsNav do not load under Node 22.23.5. This is the QF-J fix agent's report: a locale JSON import needs an import attribute.
  - With that many failures, every review has to compare failure names, and real regressions hide in the noise.
  - The 12-19 base-green run was stopped during the QA skip, and its transcripts were lost in the 12-20 incident. Its unfinished work survives as four "WIP snapshot" commits.
- **Inputs.**
  - **The failing names** are in P/audit-1219/baseline/build-68a506a21/: i21-m-desktop.names and i21-m-server.names. The split lists are bg-dd.names, bg-dl.names, bg-sv1.names, bg-sv2.names and bg-sv3.names. Each package owns exactly the names in its list.
  - **The older logs** are in P/audit-1219/baseline/ (from fcaede318).
  - **The WIP snapshots**, where a package names one. Read the diff, keep what is still right against origin/build, and drop the rest.
- **Rule for each owned test.** First find why it fails at origin/build: run its file alone (through heavy.sh where the suite is heavy), with its own PORT, data root and TMPDIR. Then classify it:
  - **Product bug:** the product broke the rule the test states. Fix the product, not the test.
  - **Stale test:** a later decision changed the product on purpose. Update the test to the decision, and cite the DECISIONS.md line or the merged PR, in a test comment and in the spec.
  - **Environment:** the test depends on the machine, such as a CLI on PATH, Docker, `container`, Quick Look, or the owner's own CLI sign-in. Make it hermetic, with a fake PATH, a fake CLI or an injected probe. Where that is impossible, skip it only on a precisely detected condition, with a reason that names it. Never skip on a blanket flag.
  - **Load flake:** it passes alone and fails under load. Fix the wait: an injected clock, or waiting for an event instead of a timer. A longer per-test timeout is allowed only where the test is legitimately slow.
  - **Owned elsewhere:** a branch of a package still open in resume-r1.js PKGS already fixes it. Check with `git log origin/build..<branch> -- <test file>`. Mark it "owned by <ID>" in the spec and leave it.
  - **GP-3 owns the two prompt-budget tests.** They are in no BG list.
- **Every BG package.**
  - **Spec step.** Create the worktree (from the WIP head where one is named, otherwise origin/build). Merge origin/build into it: in this section that merge is allowed in the spec step, because it is not a product change. Then run the owned tests at that tree and classify each one.
  - **Pass criteria:**
    - every owned name passes, or is recorded as owned elsewhere or precisely skipped;
    - the full suite of the package's area (desktop, server or daemon unit) has no new failure against origin/build;
    - the typecheck is clean.
  - **Blocks in review:**
    - a deleted test;
    - a weakened assertion, or a raised ratchet or golden number, without a cited decision;
    - a skip without a detected condition;
    - product behaviour changed only to satisfy a stale test;
    - a regenerated golden file without each changed line explained in the spec;
    - a non-generic fix in a core file (loop.ts, http.ts, db.ts, prompt.ts, snapshot.ts);
    - a test that depends on the owner's real CLI sign-in, real data folders or port 4000.
  - **Reviews** go to P/audit-1219/qa/reviews/<ID>-<n>.md.
- **BG-E2E: every e2e spec loads.**
  - **Base:** the fix/e2e-genui-tool WIP head fa42f51cc.
  - **Findings to confirm:**
    1. At origin/build, the e2e loader fails on every spec that imports settingsNav, because a locale JSON import lacks the import attribute Node 22.23.5 requires. Prove it with Playwright's `--list` on the desktop e2e config: count the spec files and tests that load, and capture the load errors.
    2. What the genui WIP changes, and whether it is still needed.
  - **Required:** fix the import, or the loader config, so that Playwright, Vite and the Electron build all load the catalogs. Then `--list` loads every spec file, with no load error.
  - **Tests:**
    - `--list` counts before and after, recorded in the spec;
    - the i18n tests and the desktop typecheck;
    - up to 15 specs that import settingsNav, chosen across areas, plus the genui spec. Run them through heavy.sh, each run with its own PORT, BOATHOUSE_DATA_ROOT and --user-data-dir and BOATHOUSE_NO_FOCUS=1. Record pass or fail per spec.
    - **Do not run the whole e2e suite.** Record any failure beyond loading in the spec as an inventory, without fixing it.
  - **Worktree** bg-e2e, **branch** fix/bg-e2e-load. **Spec:** qa/fix-BG-E2E.md.
- **BG-DD: desktop design and guard tests** (bg-dd.names, 12 names).
  - **Base:** the fix/base-green-desktop-design WIP head cbc13a977.
  - **These tests are the UI rules.** Where the product breaks a rule, fix the product to the rule, using tokens, ui.tsx controls and docs/ui/REFERENCE.md. Never loosen a guard.
  - **Owner decisions** answer the composer test ("no mic button", and so on). Check DECISIONS.md and the native-Mac decisions before treating it as stale.
  - **Worktree** bg-dd, **branch** fix/bg-desktop-design. **Spec:** qa/fix-BG-DD.md.
- **BG-DL: other desktop unit tests** (bg-dl.names, 22 names).
  - **Base:** the fix/base-green-desktop-logic WIP head 17695d66b.
  - **Check the overlaps first.** The app-chord tests overlap KB-1 (fix/kb-1-cmd-b-menu). The settings-page tests overlap NM-S1, NM-A2, NM-D1, QF-E2 and QF-M.
  - **Worktree** bg-dl, **branch** fix/bg-desktop-logic. **Spec:** qa/fix-BG-DL.md.
- **BG-SV1: server sign-in, CLI, container and engine tests** (bg-sv1.names, 36 names).
  - **Base:** the fix/base-green-server-coding WIP head 8804189e7.
  - **Most are expected to be environment failures** from the real CLIs on this machine's PATH. Make them hermetic.
  - **Never read, print or copy** the CLIs' auth or config files, and never call a real CLI's sign-in.
  - **Worktree** bg-sv1, **branch** fix/bg-server-engines-cli. **Spec:** qa/fix-BG-SV1.md.
- **BG-SV2: server safety tests** (bg-sv2.names, 17 names).
  - **Base:** origin/build.
  - **Treat every test as a possible security regression until the cause is shown.** These tests guard plugin scopes, approvals, the shell policy, owner-only writes, taint and the MCP wiring.
  - **Product fixes come first.** A golden change needs each changed outcome justified, line by line.
  - **Worktree** bg-sv2, **branch** fix/bg-server-safety. **Spec:** qa/fix-BG-SV2.md.
- **BG-SV3: server plugin, ratchet, migration, memory and golden tests, and the one daemon test** (bg-sv3.names, 23 names).
  - **Base:** origin/build.
  - **A ratchet allowlist may only shrink.**
  - **Worktree** bg-sv3, **branch** fix/bg-server-plugins. **Spec:** qa/fix-BG-SV3.md.
- **Order.** All six start now, independent of each other. They touch test files that in-flight packages may also touch, so each merges origin/build before every review. The INT runs check the combination.
- **Worktrees** tab-1 to tab-10 and tab-2b. **Branches** as in the design (feat/tab-1-field-hooks, feat/tab-2-server-hooks, feat/tab-3-complete-server, feat/tab-4-engine-editors, feat/tab-5-composers, feat/tab-6-settings, feat/tab-7-next-prompt, feat/tab-8-term-history, feat/tab-10-docs) and feat/tab-2b-local-fim. **Specs** qa/fix-TAB-<n>.md.

## BG-TS: test:scoped runs each package's tests with that package's own flags (main session, 2026-12-21, about 00:19)
- **Why.**
  - scripts/test-scoped.mjs:27 gives desktop tests only `--tsconfig tsconfig.web.json`. The desktop package's own test script (packages/desktop/package.json:12) also passes `--experimental-test-module-mocks`.
  - Two desktop test files use `mock.module`: privateAllow.test.ts and privatePopupAllow.test.ts. On any branch that touches them, `pnpm test:scoped` exits 1 with "mock.module is not a function", while `pnpm test` passes (NM-D1-4.md, minor 1).
  - Reviewers then have to explain away a false failure, and the parity plan has many reviews still to run.
- **What.**
  - test-scoped runs each package's tests with the node and tsx flags that package's own `test` script uses, so the two cannot drift apart again. A shared constant or reading the script both work; the spec decides.
  - The server's `--test-timeout=120000` stays.
  - A small test proves that test-scoped's desktop flags include every flag of the desktop `test` script. It fails on build.
- **Base:** origin/build. **Worktree** bg-ts, **branch** fix/bg-test-scoped-flags. **Spec:** qa/fix-BG-TS.md.
- **Order.** Independent of everything else. It touches scripts/test-scoped.mjs and its new test only. It merges origin/build before every review.
- **Rules.**
  - No core file, and no change to which tests test-scoped picks.
  - Write files only with the Write and Edit tools.
  - Heavy jobs go through heavy.sh.

## Parity fix plan: 161 packages (main session, 2026-12-20, about 23:30)
- **What.** The T3 Code and Chrome parity fixes from the strict check: 123 fix, 34 test and 4 precursor packages (PRC-1 to PRC-4), in 14 waves. The plan was accepted after revision 3 (DECISIONS, "Parity fix plan accepted after revision 3").
- **Where.** Everything is in P/audit-1219/parity/fix-design:
  - plan.json: ids, rows, drift items, files and waitsFor;
  - PLAN.md: the rules block (F1 to F15), the change log, the soft files, the wave table and the revisions;
  - precursors.md: the contracts;
  - the 8 group files: each package's full section, under "### <ID>: <title>";
  - waves.json.
- **Handoff notes.** The plan's note is P/audit-1219/handoff/parity-plan.md. Each package has its own note at P/audit-1219/handoff/<ID>.md, as pkg-common.md says.
- **What a spec agent reads:**
  - its own section;
  - PLAN.md's rules block;
  - precursors.md, if the package uses a contract;
  - DECISIONS: the owner rules and the parity calls;
  - pkg-common.md.
- **Files are re-derived at spec time.**
  - Each spec re-derives its files and tests at its start commit.
  - If it adds a hard file that plan.json does not list for it, it says so on a "Files added" line.
  - The main session then re-runs `node P/audit-1219/tools/waves.mjs <plan.json> <current in-flight list> <waves.json> --cap 14` before the fix round. It holds the package if another unmerged package holds that file.
- **Precursors come first.**
  - The four are PRC-1 (composer parts), PRC-2 (web tab parts), PRC-3 (web main parts) and PRC-4 (the settings-key extension point).
  - Each waits for every in-flight package that touches its files.
  - Their reviews check the items in item 3 of DECISIONS "accepted after revision 3". Each ships a fake-part test for every slot its dependents use.
  - No dependent package starts before its precursor merges.
- **Reviews judge by class,** as item 3 of DECISIONS "after revision 2" says.
- **Base and order.**
  - A package branches from origin/build when its wave's gates clear, or from a dependency's branch head under the "Order: stacked" rule.
  - It merges origin/build before every review.
  - Its PR targets build, uses a merge commit, and merges only after its dependencies have merged.
- **Names.** The worktree is `par2-<id in lower case>` (for example par2-pco-1); the old par-p worktrees are a different series. The branch is `parity2/<id in lower case>`. The spec is `qa/fix-<ID>.md`.
- **When.**
  - New parity packages start when the machine has room: heavy.sh's free-memory gate, and at most 8 agents per workflow. Until then the checkpoint queue goes first.
  - The main session adds them to PKGS in resume-r1.js wave by wave, and runs them through dag-r1 with their waits.
- **Owner-only items** stay in plan.json's ownerOptions and ownerQA lists, for the final report.

## MOS: models and orchestration settings (owner ask 2026-12-20; design accepted 2026-12-21, about 00:42)

- **Design.** P/audit-1219/design/models-orchestration-settings.md, revision 9.
  - The main-session calls are in design/models-orchestration-settings-calls-11.md and the earlier calls files.
  - The final check is design/models-orchestration-settings-verify-9.md.
  - The design's section 13 lists the corrections the applier made.
- **Packages,** one per design section:
  - MOS-0, the whole-boot quiet-background rig: first;
  - MOS-0a, MOS-0b, MOS-0c, MOS-0d, MOS-0e, MOS-0f, MOS-0g;
  - MOS-1a, then MOS-2 (the one pacing package), then MOS-1c;
  - MOS-3 to MOS-10.
- **Spec.** `design/models-orchestration-settings.md (section <ID>)`. The worktree is `mos-<id in lower case>` and the branch is `feat/mos-<id in lower case>`.
- **Order.**
  - Follow the design's section 4.1 (file leases) and each package's waits.
  - Re-check them against origin/build when each package starts. The design's line references are at 4f97144ae.
- **When.**
  - After the checkpoint install. The packages are not in PKGS until then.
  - Then they start when the machine has room, through dag-r1 with their waits.
- **Reviews** check the calls by class (Rules for all, design line 400). A test or route table the design did not name is a spec-round finding, not a reason to block.
- **Final report** must name the CLI-update manifest fetch, and that the idle SDK probe may start the owner's MCP servers (calls 14, 8a-7).

## CORE-1: core stops naming plugins; the coreimports ratchet goes green (main session, 2026-12-21, about 06:18)
- **Why.**
  - packages/server/src/plugins/coreimports.test.ts ("core imports no specific plugin and compares to no plugin id") has failed on build for days. A red test cannot catch a new violation, and three got in. INT-1226 (P/audit-1219/recovery/INT-1226.md, section "Failures", the coreimports bullet) lists exactly these three on its merged tree, which matches build 64e5c75a4 for the server.
  - **CORE-1-01.** inbox.ts:82 compares `p.pluginId === 'botcomputer' && p.kind === 'approval'` twice. A Bot-computer approval card gets a 5000-character summary with newlines kept, where every other card gets 300. QF-A added this (PR #1767) so the owner sees the whole command they approve.
  - **CORE-1-02.** providers/router.ts:4 imports `../plugins/local/complete.js`, and lines 37 and 42 compare to `'local'`. TAB-2 added them (e39d0daf6, PR #1807). The `'local'` comparison at line 29 is the one the allowlist already holds (`'providers/router.ts': { 'local': 1 }`, test line 60).
  - **CORE-1-03.** Once the test is green, every integration run catches a new violation as a regression. Prove it at the end: the test passes on the branch.
- **What.**
  - **The hook comes first, in its own commit.**
    - A plugin can say that its approval cards need a longer summary: a manifest field or a field on the inbox post (the spec decides).
    - Core keeps the default of 300 and a hard ceiling of 5000. Only approval cards may use the longer limit.
    - Decide in the spec whether a third-party plugin may raise it. The safe default is built-in plugins only.
  - **botcomputer then uses the hook.** Its approval cards keep exactly today's behaviour: the whole command up to 5000 characters, with newlines kept.
    - A test fails if a Bot-computer approval summary is cut at 300.
    - A test shows a card that is not an approval, or a plugin that may not raise the limit, still gets 300.
  - **router.ts.**
    - The local completer reaches the router through a hook or by injection, not by importing plugins/local. builtin.ts may wire it, since builtin.ts is exempt.
    - The two new `'local'` comparisons go.
    - If line 29's comparison goes too, delete its allowlist line (the test also fails on a stale allowlist line).
    - Completions behave the same: TAB-2's completion tests and the router tests pass.
  - **coreimports.test.ts passes, and its allowlist only shrinks.**
- **Base:** origin/build. **Worktree** core-1, **branch** fix/core-1-plugin-hooks. **Spec:** qa/fix-CORE-1.md. The findings are CORE-1-01 to CORE-1-03 above; their source is INT-1226.md.
- **Overlaps** (three-dot diffs against build, checked 2026-12-21):
  - TAB-3 and TAB-4 change plugins/local/complete.ts and builtin.ts, but not router.ts.
  - MA-3 changes plugins/local/index.ts and runtime.ts.
  - INT-3a, INT-3b and INT-4 change builtin.ts. QF-A2 changes botcomputer/policy.ts.
  - Keep your edits to those files small. Leave the exported API of plugins/local/complete.ts as it is, so TAB-3 and TAB-4 still merge cleanly.
  - Merge origin/build before every review.
- **Rules.**
  - inbox.ts and router.ts are core. No feature code goes in them; only the generic hook, in its own commit.
  - router.ts is shared plumbing, so run the full server suite once at the end, with --test-timeout=120000. Compare its failures with build's list (/private/tmp/claude-501/i25-m-server.names, and INT-1226's merged results).
  - Write files only with the Write and Edit tools. Heavy jobs go through heavy.sh.
- **Outcome (main session, 2026-12-21, 07:48).** CORE-1 passed review 1 at 69ec29dd9 (qa/reviews/CORE-1-1.md) and joined INT-1227.
- **Follow-up for TAB-3.** Review 1 left a minor item: the router memoises a missing completer as null for the life of the router, so a completer registered after the router is built is never used.
  - This does no harm today, because builtin.ts registers local at module load.
  - TAB-3 owns the completion path. In its first merge round after CORE-1 lands:
    - keep CORE-1's registration in builtin.ts working with its own complete.ts changes;
    - stop memoising a miss;
    - add a test that a completer registered after the router is built gets used.

## UI-1: small build UI bugs found by BG-DD, LG-TABS and QF-M (main session, 2026-12-21, about 07:06; items 04 and 05 added later)
- **Why.** BG-DD's fixers and reviewers found these on build, outside BG-DD's scope (qa/reviews/BG-DD-5.md and BG-DD-6.md; handoff/BG-DD.md). The fixer asked the owner whether to fix them. That is the main session's call: they are plain defects, so yes.
  - **UI-1-01.** The model chip's fallback link "Use …" (`.ct-fallback-use`, plugins/claude-code/tab/tab.css:263) is white on the light theme, so it is invisible.
    - Cause: the legacy alias `--accent-text: var(--accent-fg)` (styles.css:1255). `--accent-fg` is the text colour that goes *on* an accent fill, not accent-coloured text.
    - Find every use of `--accent-text` and decide per use: fix the alias (and check every user in light and dark), or point the call sites at the right token. The alias is marked "remove once migrated", so migrating its users is the better fix.
  - **UI-1-02.** The stash toast truncates at 760x480. It must show its whole message, or wrap, at the smallest window.
  - **UI-1-03.** At 760x480 with the PR panel open, the selected sidebar row is cut off. Check it again after LG-RAIL lands, which changes the sidebar, and fix it if it is still there.
  - **UI-1-04** (added 2026-12-21, 07:48). In a small window, the coding session's chat drawer stays open over the stage when a new tab opens, and covers the New Tab page and its Start coding button.
    - The drawer is `.chat-stage[data-narrow] .cs-chat.over` (components/stage.css:20).
    - LG-TABS round 6 found this from Playwright call logs (native-mac/reviews/LG-TABS-6.md). Its e2e test now switches to the Full layout with Cmd+O first. No one has measured it yet.
    - First reproduce it on build at 760x480 by measurement: with the drawer open, check `elementFromPoint` at the button's centre.
    - Then read why the narrow chat overlays the stage at all (`git log -S 'cs-chat.over'`). Choose the fix that matches that intent: opening a new tab (or anything that needs the stage) closes the drawer, or the stage content lays out clear of it.
    - **Test:** an e2e check clicks Start coding at 760x480 with the drawer open and without Cmd+O. Then remove the Cmd+O step from feat-lg-tabs-surfaces.spec.ts, so that test covers the default layout again.
  - **UI-1-05** (added 2026-12-21, 08:12). In Settings > Projects, the Repositories row runs a repository's name straight into the next text with no gap, for example "qfm-large-darkthe project folder".
    - QF-M's review 6 saw it in QF-M's own shots (qa/reviews/QF-M-6.md, Minor).
    - Reproduce it on build first, then fix the spacing or the separator. Add a test that the name and the text after it are separated, and before and after shots.
  - **UI-1-06** (added 2026-12-21, 08:20). At 760x480, the floating side-chat tile touches the composer's send button by about 2 px. GP-5's review 6 saw it with glass on, and in the light glass-off shot (qa/reviews/GP-5-6.md, Minor).
    - Reproduce it on build by measuring the gap between the two boxes, then fix it.
    - Add an e2e geometry check that the gap stays at least the spacing token at 760x480, with glass on and off.
  - **UI-1-07** (added 2026-12-21, 08:20). In a coding session, a transcript timestamp draws over the "Config dir" line. GP-5's review 5 saw it (qa/reviews/GP-5-5.md, Minor) and said it is older than GP-5.
    - Find the surface, reproduce it on build, fix the overlap, and add a geometry check.
- **Base:** origin/build. **Worktree** ui-1, **branch** fix/ui-1-build-ui-bugs. **Spec:** qa/fix-UI-1.md.
- **When.** Start it only after NM-S1, GP-5, LG-RAIL and BG-DD have landed. All four change styles.css, tab.css or the sidebar, so starting earlier means redoing the work.
- **Tests.**
  - A design-tokens style check fails on build for UI-1-01: no text colour may resolve to `--accent-fg` outside an accent fill.
  - UI-1-02 and UI-1-03 each get a layout test or an e2e check at 760x480, plus before and after shots in light and dark, with glass on and off.
- **Rules.** pkg-common.md. Regenerate REFERENCE.md if styles.css changes. Write files only with the Write and Edit tools.
