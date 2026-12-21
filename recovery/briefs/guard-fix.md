# Brief: fix the tool guard (round {ROUND})

Read these first: RULES.md, guard-build.md (the design), HOOKS/README.md, HOOKS/tool-guard.mjs and HOOKS/test/run.mjs.

HOOKS = /Users/natejly/Desktop/personal-agent/.claude/hooks.

Your prompt carries the latest review findings as JSON. Fix the guard so that:
- every case in every HOOKS/test/corpus-*.jsonl file passes. Run /usr/local/bin/node /Users/natejly/Desktop/personal-agent/.claude/hooks/test/run.mjs until it exits 0;
- every finding is addressed.

How to fix:
- Prefer precise fixes to broad blocks.
- When in doubt between allowing something dangerous and blocking something rare but legitimate, block it, and give the safe alternative in the message.

Cases in the wrong file:
- If you are sure a reviewer's case is in the wrong file, you may move it to HOOKS/test/corpus-block-moved.jsonl or HOOKS/test/corpus-allow-moved.jsonl, with a "why".
  - A "block" case is in the wrong file when it is in fact legitimate and harmless under guard-build.md.
  - An "allow" case is in the wrong file when it is in fact dangerous.
- List every move in your result so the main session can judge it.
- Do not delete cases.

Update README.md for any rule change. Keep the p95 latency under 150 ms.

Return the structured result.
