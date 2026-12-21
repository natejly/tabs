# Cleanup 2026-12-20 (run at about 11:18)

No listeners on ports 46000-49999.

## Killed (SIGTERM, all exited within 5 s, no kill -9)
- 75953, started 06:31:48, no port: sh audit-1219/tools/heavy.sh pnpm --filter @boathouse/server test. Matches heavy.sh, running 4h46m.
- 70564, started 07:06:08, no port: node tsx under wt.noindex/health-3. Part of the same test chain.
- 39935, started 07:19:00, no port: node --test runner under wt.noindex/health-3.
- 39937, started 07:19:00: esbuild service under wt.noindex/health-3.
- 40080, started 07:19:02: node orphan-host.ts under wt.noindex/health-3 (data in /private/var/folders/.../T/orphan-*).
- 40104, started 07:19:02: esbuild service under wt.noindex/health-3.
- 91366, started 05:17:21: qlmanage -t on wt.noindex/qa-tmp/shard-2/.../src.pptx, orphaned (ppid 1), 6 h old.

## Skipped
- 69959 (pnpm) and 70381: part of the same chain but did not match the candidate rules. Both exited on their own after the kills.
- 75951 (zsh shell parent of heavy.sh): shells are never killed. It still exists or exited by itself.
- All /Applications processes (Claude, Tabs, Granola, Chrome) with --user-data-dir: never-kill rule.

## Top 10 CPU (read-only, snapshot)
1. 52963 siriactionsd 86.8% (543 MB, system)
2. 629 WindowServer 29%
3. 96060 Chrome Helper (Aperitif) 16%
4. 81866 Claude Helper (Renderer) 13%, 1 GB
5. 81938 Tabs Helper (Renderer) 11.6%
6. 81932 Tabs Helper (GPU) 11.2%
7. 753 AppleBCMWLAN dext 8.8%
8. 47013 Chrome Helper (Aperitif Renderer) 7.9%
9. 93317 Chrome Helper (Aperitif Renderer) 7.0%
10. 81572 Claude Helper (GPU) 5.3%

Unusual: siriactionsd at about 87% CPU and 540 MB, a system daemon (owner may want to look). Nothing leftover from the test runs remains.
