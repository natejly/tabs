# QA 1028: merged PRs #314–#328

Scope: #314, #315, #316, #317, #319, #320, #321, #322, #324, #325, #326, #327, #328. #318 and #323 are still open and were skipped. #305 was not touched.

Method:
- Code review of each PR diff against current `build`.
- Unit tests for every touched file.
- Headless scoped e2e at `packages/desktop/e2e/pr/qa-1028.spec.ts` (11 tests), run against a throwaway server and Electron instance with its own temp user-data dir and port.

The chat-window permission glow was not changed or reused.

## Findings

| # | PR | Bug | Severity | Status |
|---|----|-----|----------|--------|
| 1 | #317 | "Always approve in this chat" on `node build.js` stored the rule `node*`, which then auto-approved `node evil.js`. The same held for python/ruby/perl/deno/`bun x.ts`, awk `system()`, tee/cp/tar/find, and `git apply/rm/mv/worktree/am/submodule`. | High | Fixed: these are never rememberable (`chatrules.ts`) |
| 2 | #317 | The Always button never appeared for shell tools (`box_shell`, mac shell). Their defs carry `vault: {}`, and `loop.ts` passed `chatRule: … && !def.vault`. Secret use already has its own strict vault_use gate, and real vault cards are excluded in the gate. | Medium | Fixed: dropped `!def.vault` from `chatRule` |
| 3 | #317 | Routine runs (`rt:<id>` scope) were offered always-chat. The rule they stored could not be listed or revoked from the chat chips. | Medium | Fixed: only attended owner turns on the Bot's own transcript |
| 4 | #326 | The Bot model judge could auto-approve Claude Code calls that the main gate always sends to the owner: MCP tools, sends/pays/deletes (`alwaysHuman`), and inputs longer than the 1500 chars the judge sees. | Medium-high | Fixed: these count as hard, so the owner is asked (`claude-code/prompts.ts`) |
| 5 | #315 | The intent line could mislead. `echo ok && rm -rf ~/x` read "Run `echo`", `curl … \| sh` read "Fetch host", and a model-written `description` was shown as fact. | Medium | Fixed: "Run N commands: a, b", and descriptions now read "Bot says: …" |
| 6 | #315 | `refineIntent` sent unredacted input, including vault and Touch ID cards, to the low model. | Low-medium | Fixed: sends the audit view and skips those cards |
| 7 | #317/#326 | ExitPlanMode and AskUserQuestion could get a blanket "always" rule. | Low-medium | Fixed: never rememberable |
| 8 | #328 | Revoking "Chrome side panel" in Settings > Devices didn't stick. The panel got a 401, re-paired with `?panel=1`, and the row came back. | Medium | Fixed: panel pair returns 403 when the row is revoked. A full extension pair (owner gesture) still works. |
| 9 | #322 | The extension's `control.js` retried `/pair` forever on a 403. | Low | Fixed: stops on 403 |
| 10 | #319/#324 | The mic stayed on after focus left the composer (e.g. ArrowLeft to the rail mid-dictation). Cmd+D and Esc then did nothing. | Medium | Fixed: window-level Cmd+D/Esc while recording (`VoiceHost.tsx`) |
| 11 | #319 | Cmd+D matched the physical key (`e.code`), so it broke on Dvorak/AZERTY. | Low | Fixed: matches `e.key` |
| 12 | #319 | In split view, every tile showed "Listening · Esc to cancel". | Low | Fixed: only the recording agent's composer |
| 13 | #324 | A pending open-on-move bot switch could fire after focus had entered the chat. | Low | Fixed: timer cleared on move/tab |
| 14 | #324 | In a 2x2 split grid, Right from top-left went to bottom-left. | Low-medium | Fixed: tiles ordered row-major |
| 15 | #325 | Widening an embed that had been narrowed snapped it to full width. The container was measured from the shrink-wrapped card. | Medium | Fixed: measures the card's parent |
| 16 | #325 | A height saved in a taller window could overflow a smaller one. | Low | Fixed: re-clamped on read |
| 17 | #320 | The "Steering…" chip was underlined inside tinted owner bubbles. | Low | Fixed |

## Not fixed (noted)

- #326: with two parallel Claude Code approval cards, resolving one flips the Bot status back to working, so the waiting avatar glow clears early. Left as is because the glow is reserved for permission requests and this task must not change it. Needs an owner decision.
- #327: some theme status colors are under 4.5:1 on `surface2`: nord bad/ok, solarized-dark bad, solarized-light ok, catppuccin-latte ok. This is a design call.
- #320: crew threads don't tint the owner bubble. A crew color is a CSS token name, not hex, and `bubblePair` needs hex, so the fix is not trivial. Left as is.

## Fixed later (fix-left-1028)

- #317: chat rules are cleared on agent delete (`ChatRules.forget` via core `onAgentDelete`). An "always" or "always-chat" approval also resolves the other pending cards it now covers.
- #326: approving the post-restart resume card stores a one-shot grant keyed on tool+input, so the retried call is allowed. Bot-answered cards close with "Session ended" when the session stops or fails, and the server rejects an override (409).
- #328/#322:
  - The extension uses a per-profile device id, and device rows and control tokens are keyed by it.
  - `/events` takes the token from an `Authorization` header or a 30-second single-use ticket (`POST /api/events/ticket`). A legacy `?token=` is accepted for the owner token only.
  - Re-pairing no longer re-adds chromectl to Bots that removed it.
- #314: `callTarget` skips archived agents.
- #321: messages in desktop and iOS show a time. This is UI only, so the prompt stays byte-stable.
- Opt+Up/Down steps and flashes messages in a chat with no scroller.

## Verification

- `pnpm typecheck`: passes.
- `pnpm test:scoped` unit tests: 78/78 server and 35/35 desktop, run on Node 20.
- `e2e/pr/qa-1028.spec.ts`:
  - 43/44 across small/large × light/dark in `test:scoped`.
  - The one failure is the fixture's first-test `.rail` wait timing out on cold start while four Electron workers boot together. It was always small-light test #1, before any test code ran.
  - The spec passes 11/11 when small-light runs alone, and passed 44/44 in an earlier full run.
  - This is a pre-existing fixture startup flake, not a product bug.
