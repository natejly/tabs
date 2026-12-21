# Push all code, part 3: the 126 held-back refs (2026-12-20)

## Scan and classification

- Blobs reachable from the 126 refs and not from --remotes: 9741 scanned. Path-rule hits: 0.
- Content matches: 468, which is 380 distinct (blob, rule, token) matches. 1131 blobs on origin were scanned for the same paths to compare tokens.
- Classes (distinct matches): on-github 380, fake 0, possibly-real 0.
- on-github by rule: sk-ant- 255, sk-proj- 11, ghp_ 69, xoxb- 6, AKIA 22, github_pat_ 8, PRIVATE KEY 9.
- Every token was compared in memory by the classifier script (scratchpad/classify3.js). No token, line or hash was printed. The identical token is already in a blob reachable from refs/remotes/origin/*, so pushing the refs exposes nothing new.

## possibly-real matches

None. The table is empty.

## Pushed

All 126 refs, as <sha>:refs/backup/20261220/<rest>, in 2 batches of 63. None rejected. This includes refs/boathouse/checkpoints/* and refs/t3/orchestration-v2/*.

## Held back

None.

## Verification

- git ls-remote origin 'refs/backup/20261220/*': 605 refs (479 + 126). All 126 pushed refs equal their local sha (0 mismatches).
- Fetched into refs/remotes/origin-backup/20261220/*.
- git rev-list --count --all --not --remotes prints 3. None of these commits is reachable from a held ref (nothing was held). They are the detached HEADs of local worktrees, not refs: 0eceef2e3 (wt.noindex/int-1220), 19474e8f4 ("Merge commit '5181a048f' into HEAD") and b559229f3 ("Merge commit '750802b5e' into HEAD"). They are local merge commits, not part of this backup.
- On GitHub: build is f1961cda9 and main is cee73f907, both unchanged.

## Notch checkpoint

refs/boathouse/checkpoints/4608d3eb-83ea-4d4e-bb73-39cd335acd88/4-pre (9e9a070299ce9048517a6b739c47891c82c031c5) is on GitHub as refs/backup/20261220/boathouse/checkpoints/4608d3eb-83ea-4d4e-bb73-39cd335acd88/4-pre, with the same sha.
