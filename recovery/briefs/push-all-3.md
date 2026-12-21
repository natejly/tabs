# Brief: push all code, part 3: the 126 held-back refs (2026-12-20)

Read RULES.md first.

- **P** = /Users/natejly/Desktop/personal-agent.
- **The repository** is P/app.

Set GIT_TERMINAL_PROMPT=0 on every git command that talks to origin. Write files only with the Write tool. The repo on GitHub is private.

## Background

Part 2 (P/audit-1219/recovery/PUSHED-1220-part2.md) held back 126 refs, because blobs they reach matched the secret rules. Their list is in /private/tmp/claude-501/s/466517303421/scratchpad/excluded.txt. If that file is missing, recompute the list: the local refs under refs/boathouse/ and refs/t3/ whose sha is not reachable from any ref under refs/remotes/.

One of them, refs/boathouse/checkpoints/4608d3eb-83ea-4d4e-bb73-39cd335acd88/4-pre, holds the only copy of the notch helper's sources. Almost every match is in a test file.

**Goal:** decide for each match whether it is safe to push, without ever printing a matched value. Then push every ref whose matches are all safe.

## Steps

### 1. Find the matched blobs again

Take the blobs reachable from the 126 refs and not from --remotes. Scan them with the rules in step 3 of Part 2 of push-all-2.md (in this folder).

### 2. Classify each match

Do this in a Node script that you write with the Write tool under $TMPDIR. Node is /Users/natejly/.nvm/versions/node/v22.23.5/bin/node. The script reads blobs with git cat-file --batch and keeps each token in memory only. Give each match one of three classes:

- **"on-github":** the identical token appears in a blob reachable from refs/remotes/origin/*.
  - To get the blob ids, run git log --remotes --format= --raw --no-abbrev -- <path> for the matched paths.
  - Scan those blobs with the same rules and compare tokens inside the script.
- **"fake":** any of these is true:
  - the token or its line contains a test marker. Ignoring case, the markers are: test, fake, dummy, example, sample, mock, stub, redact, placeholder, invalid, canary, xxxx, 0000, 1234 and abcd;
  - the token is shorter than the real format;
  - its body has low variety: fewer than 10 distinct characters, or a run of 6 or more of the same character;
  - it is AKIAIOSFODNN7EXAMPLE;
  - it is a PRIVATE KEY block with fewer than 200 base64 characters.
- **"possibly-real":** everything else. In particular, a full-length token in a real format, with high variety and no marker:
  - sk-ant-api03- followed by 90 or more url-safe base64 characters;
  - sk-proj- followed by 100 or more;
  - ghp_ followed by 36;
  - xoxb- followed by three dash-separated groups;
  - AKIA followed by 16;
  - AIza followed by 35;
  - a PRIVATE KEY block with 200 or more base64 characters.

Never print a token, its line, its hash or any part of it. For each match, print only:
- the path;
- the rule;
- the token length;
- the class;
- for "fake", the reason.

### 3. Push the safe refs

Push every held-back ref whose matches are all "on-github" or "fake". Use the form <sha>:refs/backup/20261220/<rest>, as in part 2, in batches of about 100.

Hold back every ref that reaches a "possibly-real" match. List each one with its paths and rules.

### 4. Verify

1. Every pushed ref in git ls-remote must equal its local sha.
2. Run git fetch origin '+refs/backup/20261220/*:refs/remotes/origin-backup/20261220/*'.
3. git rev-list --count --all --not --remotes must print 0, or only the commits reachable solely from refs you held back. Report the number either way.

### 5. Check the notch checkpoint

Confirm that refs/boathouse/checkpoints/4608d3eb-83ea-4d4e-bb73-39cd335acd88/4-pre is on GitHub, or say why it is not.

## Never

- Push build, main or master.
- Force-push.
- Delete or change any ref, apart from the pushes and the fetch above.
- Run gc, prune or repack.
- Run builds or tests.
- Touch P/app's index, branch or working tree.
- Print a secret.

## Report

Write P/audit-1219/recovery/PUSHED-1220-part3.md with the Write tool. Include:
- the number of matches in each class;
- a table of the "possibly-real" matches (path, rule, length), if there are any;
- the refs pushed;
- the refs held back;
- the verification figures.

Return a summary of under 150 words.

## Independent verification (for the verifier agent only)

You did not do the work. Check it from git. Change nothing, and print no secrets.

1. The number of refs in git ls-remote origin 'refs/backup/20261220/*' equals 479 plus the number this part pushed. Spot-check five refs from this part: local sha equals remote sha.
2. git rev-list --count --all --not --remotes equals the number in the report.
3. Scan the blobs reachable from refs/remotes/origin-backup/* but not from the other remote refs. Use git rev-list --objects --glob='refs/remotes/origin-backup/*' --not --exclude='origin-backup/*' --remotes. Apply only the "possibly-real" test from step 2, with your own script. Report the number of "possibly-real" matches, as paths and rules only. The answer must be 0.
4. On GitHub, build is still f1961cda9 and main is still cee73f907.

Return "pass" or "changes", with one item per problem.
