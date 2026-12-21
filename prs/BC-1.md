# BC-1: the screen tool for every vision model

## What changed and why
The `computer` tool (a Bot seeing and using its Bot computer's screen) was offered only on the `anthropic` and `claude-cli` providers. It is a plain function tool and the wire already carries screenshots to OpenAI as `input_image`, so it is now gated on the turn's model vision flag (`capsOf(model).vision`). Claude is unchanged. Cursor and grok stay out, even with an owner vision override. The `box_shell` description follows the same decision.

The only core change is plumbing: `forProvider` gets an optional fifth `model` parameter, passed from `buildSnapshot` (`SnapshotOpts.model`) by its callers in loop.ts, context.ts and ctxpanel/system.ts. No feature logic in core.

Findings: BC1-1 (openai), BC1-2 (local vision), BC1-3 (comment), BC1-4 (box_shell text).

## Tests
- `plugins/computer/computer-tool.test.ts`: provider test and box_shell description test. Both fail with the six source files restored to the parent commit.
- `providers/openai.test.ts`: a screenshot reaches OpenAI as `input_image` after its `function_call_output`.
- Server typecheck and the full server suite, run through heavy.sh.

## Behaviour the owner will notice
Bots with their computer on that run on OpenAI or a local vision model now get the screen on update. The approval card, untrusted taint, `gateWhenTainted` and the 60-action cap are provider-independent and unchanged. Custom OpenAI-compatible endpoints follow the per-model vision flag, which the owner can correct in Settings.

Manual check for QA: an openai Bot with its computer on takes a screenshot and clicks through a simple page (needs the owner's ChatGPT sign-in).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
