# Computer use and browser use, December 2026

Read on 2026-12-25. "Vendor" means the number is the maker's own. "Aggregator" means a third-party board that was not checked against the original.

## What the leaders do

- **Claude** ([computer use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/computer-use-tool), [browser use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/browser-use-tool), read 2026-12-25, vendor): `computer_toolset_20260801` and `browser_toolset_20260801`. Element references plus screenshots, several actions in one reply that stop at the first failure, `form_input` by reference, a stale reference is an error and the page is read again, screenshots must be resized by the app (2576 px long edge at most) and coordinates scaled back, a screenshot after an action saves a turn, classifiers scan page text and screenshots for injected instructions.
- **Claude, injection** ([research, 2025-11-24](https://www.anthropic.com/research/prompt-injection-defenses), vendor): best-of-N attack success in browser use 1.4% for the best model then with safeguards; "1% still represents meaningful risk".
- **Playwright MCP** ([forms](https://playwright.dev/mcp/tools/forms)): accessibility snapshot with refs, `browser_fill_form` fills many fields in one call.
- **Stagehand** ([act](https://docs.stagehand.dev/v3/basics/act), [scripts](https://docs.stagehand.dev/v3/best-practices/deterministic-agent)): caches what an action resolved to and replays it without a model call. "Self-healing" after a page change is described mostly by third parties.
- **Gemini computer use** ([docs](https://ai.google.dev/gemini-api/docs/computer-use)): screenshot and coordinates on a normalized grid, a per-action safety decision that can require the person's confirmation.
- **ChatGPT Atlas** was shut down on 2026-08-09 according to [Wikipedia](https://en.wikipedia.org/wiki/ChatGPT_Atlas) (not checked further). **Comet** has had disclosed injection attacks (secondary reports only).

## Benchmarks (moving, treat as rough)

| Benchmark | Best reported | Source |
|---|---|---|
| OSWorld-Verified | about 90% (an agent framework), about 86% (a single model) | [Yutori board](https://yutori.com/leaderboards/osworld-verified), aggregator |
| Online-Mind2Web | 97% claimed | [Steel board](https://leaderboard.steel.dev/leaderboards/online-mind2web), aggregator of vendor runs, April 2026 |
| BrowseComp | about 90% | same hub, aggregator |
| WebArena | about 74% | same hub, aggregator |
| WebVoyager | skewed to easy tasks; a plain search agent solves half of a sample | [Illusion of Progress](https://arxiv.org/abs/2504.01382) |

Not studied in depth: Agent S, UI-TARS, Cua, Skyvern, OpenHands, Browser Use internals.

**What they agree on:** structure (accessibility tree) first and pixels as the fallback; references that stay valid or fail loudly; fewer model turns (batched actions, results that show what changed); wait for the page; verify each action; drop old screenshots and snapshots from history; the person confirms consequential actions; injection is reduced, not solved.

## Us, compared

| | Leaders | Us before | After this change |
|---|---|---|---|
| Accessibility tree + screenshot, refs | yes | yes | yes |
| Ref survives a re-render | Stagehand (heals), Claude (error, re-read) | no | yes, only when the element was and is the only one reading like that |
| Many fields in one call | Playwright MCP, Claude batches | no | `fill` |
| Page listed with navigation | common | no | pages with a short list |
| Scroll shows what loaded | varies | no | yes |
| Screenshot size and coordinates | resize and scale back | 2x size on a 2x display, x and y off when scaled | at most 1280 wide, x and y are picture pixels |
| Settle wait, result check, change diff | yes | yes | yes |
| Iframes, shadow DOM | yes | iframes yes; a web component looked "covered" | both |
| Dialogs, downloads, uploads, popups | yes | yes | yes |
| Canvas | screenshot + x,y | yes | yes |
| Sign-in, payment, CAPTCHA go to the person | yes | yes | yes |
| Injection | trained model + classifiers | warning, site allowlist, taint, approvals | also leaves out invisible text that gives orders |
| Memory of a site | Stagehand cache | no | no |

## Measured

The Bot's browser in the running app against local pages, driven by a scripted model (so this measures the tool, not a model's choices). Tokens are characters / 4 of the result text; screenshots are not counted. 11 pages: long form (11 fields), infinite list, modal, iframe, shadow DOM, re-rendering button, upload, download, new window, slow page, hidden text.

| | Before | After |
|---|---|---|
| Pages completed | 7 / 11 | 10 / 11 |
| Tool calls (model turns) | 58 | 32 |
| Result characters | 9,238 | 7,838 |
| Seconds | 84 | 43 |
| Approval cards | 38 | 29 |
| Long form | failed, 14 calls, 13 cards | done, 3 calls, 3 cards |

- Before, text sent to a tab nobody had clicked was dropped, so every field of the long form stayed empty. Fixed: if the field saw no input, it is clicked and the text is sent once more.
- Before, a re-rendering button could never be clicked, and a web component was refused as covered.
- The one "after" miss is the download: the file stayed "waiting for the owner" after the test allowed it. Cause and fix: pausing does not stop a small file, so it could finish before the owner answered, and the finish was only listened for after the Allow. The finish is now listened for from the start, the bytes wait in a holding folder, and only an Allow moves them where the Bot can read them. The download page alone, 10 downloads each: 5 saved before, 10 after; 10 denied left no file.
- The hidden-text page: before, the model saw text at opacity 0, off screen, at size 0 and white on white. After, none of it.

## Models

The browser tool is the app's own tool, so it works with every engine; no model or tool version setting was changed. Adopting Anthropic's toolsets would be Claude-only and a larger change.

## The Bot's own computer (box screen tool)

Read from the code; no container or VM was started, so none of this ran on a real screen.

Already in place: 1280x800 screen and picture, so x and y match one to one; all the click kinds, drag with a path, scroll with modifiers, key chords, hold, wait, zoom into a region; a screenshot and a "what changed" note after each action; only the newest two screenshots stay in history; typed text is kept out of the audit log; password fields are refused.

Fixed now (tested with fakes):

- The mouse pointer was not in the picture. It is now; change detection uses a second picture without it.
- `xdotool type` ran with no locale, where it is known to refuse non-ASCII text. It now runs with `C.UTF-8`. Not reproduced here.
- A screenshot asked for with `max_width` was smaller than the screen while clicks stayed in screen pixels, and nothing said so. The result now says what to multiply by.

Left, ranked:

1. No batching: each action is one model turn.
2. A drag jumps from start to end with no steps between; pages that use drag and drop may not see it.
3. The settle wait is a fixed 0.4 s, not "until the screen stops changing".
4. Page maps from older steps stay in history; only screenshots are trimmed.
5. `expect`, `evidence` and `label` go to the audit log as written, so a model could repeat a typed secret there.
6. `wait` and `mouse_move` return no picture.

The Mac desktop helper in `packages/daemon` (the owner's computer, a different tool) was not reviewed.

## What is left, ranked

1. Run a real benchmark subset (Online-Mind2Web) with a real model. Nothing here measures task success.
2. A classifier over page text for injected instructions; the phrase list is easy to evade.
3. Offer `browser_toolset_20260801` / `computer_toolset_20260801` to Claude models and compare on the same tasks.
4. Per-site memory (what worked last time on this site).
5. `zoom` for the Bot browser, and a screenshot attached after a click on pages the tree cannot describe.
6. `fill` for coding sessions' browser tools.
7. Run the box computer tool on the same kind of pages, on a real box; it was not exercised here.
