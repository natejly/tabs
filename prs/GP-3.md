# GP-3: the Bot's tools and prompt follow coding on

## What changed and why
A Bot without Claude Code sees no coding tool and no coding wording in the base prompt. A Bot that takes part in an open coding session gets the tools for that turn (stored Bot unchanged). `code_pr` refuses with a plain sentence when the Bot has no git-backed session. A Bot with coding off and a configured repo gets a one-line hint. Everything is in the claude-code plugin; prompt.ts only lost text. snapshot.ts and loop.ts are untouched.

Findings: 1 to 7 of qa/fix-GP-3.md (2 narrower than designed, 5 refuted).

## Tests
- New `plugins/claude-code/gate.test.ts` (9 tests). With prompt.ts and index.ts at the parent commit, 6 fail; with the fix all pass.
- oneguide.test.ts now pins seven tools; quickfile.test.ts pin moved off the prompt.
- Prompt budget (chars/4), claude-cli / openai: before 18126 / 18057, after 18106 / 18037. The budget test is still red because its constant (16965) was already out of date.
- toolrefs still fails only on the pre-existing "set_title" in canvas_edit.

## What the owner will notice
- Bots with coding off carry a shorter prompt and no coding tools; the hint line appears when repos exist.
- A Bot that takes part in an open session can read and steer it even with coding off.
- `code_pr` on a bare PR address with no session is now refused with an explanation.
- The guide says the owner can start a session from the Coding pane (Cmd+Shift+C).

## Golden file
snapshot.golden.json was already stale on build; regenerating it also carries the html_render and execute drift. GP-3's own hunks are the rung 7 text, the removed coding phrases and the claude-code guide sentence.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
