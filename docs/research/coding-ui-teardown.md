# Coding tab UI teardown

2026-12-13. What Claude Code does in its coding-agent GUI, how Tabs' Coding tab compares, and what to adopt.
Sources: Claude Code from code.claude.com docs (docs.claude.com redirects there) and the CHANGELOG.

## Claude Code (desktop, web, VS Code, CLI)

| Element | How Claude Code does it | Source |
|---|---|---|
| Tool use | Normal / Thinking / Verbose views (Ctrl+O): Normal collapses tool calls into summaries; repeats merge ("Called slack 3 times", "Read 1 file"); verbs change tense ("Reading…" → "Read") | code.claude.com/docs/en/desktop#switch-view-modes, /interactive-mode, CHANGELOG |
| Diffs | Desktop/web **Changes** card showing `+12 -1`, opening a file-by-file diff with line comments; CLI `/diff` lists files with +/- counts, filterable by turn; VS Code shows native diffs with per-hunk accept/reject | /desktop#review-changes-with-diff-view, /claude-code-on-the-web#review-changes, /interactive-mode#diff-panel, /vs-code-guide |
| Todos / plan | Checklist with pending / in progress / done, up to five shown, Ctrl+T toggles; plan mode in the footer ("⏸ plan mode on"); plan approval offers auto / manual / keep planning | /interactive-mode#task-list, /permission-modes |
| Thinking | Hidden in Normal view; a click opens one block, Ctrl+O all (VS Code) | /desktop, /vs-code-guide |
| Permissions | Shift+Tab cycles default → acceptEdits → plan; mode label in the composer; tab dots (blue = needs permission, orange = finished unseen) | /permission-modes, /vs-code-guide#run-multiple-conversations |
| Status | Spinner verb + elapsed time + live token count ("Deciphering… (10m 27s · ↓ 5.5k tokens)"); Esc interrupts; context % past half | /costs, /settings-reference#spinnerverbs, /vs-code-guide |
| Composer | Attach, `/` menu, model + effort picker, selection chip, mode, send ↔ Stop; mid-turn messages queue in grey | /vs-code-guide#use-the-prompt-box, /interactive-mode#queue-messages-while-claude-works |
| Sessions | Sidebar list, Cmd+N, side-by-side, worktree per session; VS Code filters by Needs input / Working / Completed | /desktop, /vs-code-guide#manage-sessions |
| Scroll / rewind | Jump-to-bottom pill; pinned prompt (VS Code); every prompt a checkpoint, hover a message to rewind code or fork | CHANGELOG, /checkpointing |

## Tabs today (before this PR)

Tabs' Coding tab (`packages/desktop/src/renderer/src/plugins/claude-code/tab/`) already had the basics: `timeline.ts` groups work runs with two-clause summaries, folds settled turns behind "Worked for 22s", keeps one live row with the shared text shimmer, draws subagent cards and groups, folds approval notes into their call, and `Transcript.tsx` has follow-the-bottom (`lib/followScroll.ts`) with a Jump to latest button, a 300-row window, rewind and fork on turn ends. A todo line sits above the composer, and approvals are a card under the transcript.

The gaps:
- Every disclosure (group, fold, entry body, live list, subagent card, todos) popped open instantly, although the app already has an animated `Collapse` (Bot chat).
- New rows popped in with no entry motion.
- Each streamed token re-rendered the whole transcript (inline callbacks from the parent broke any memo), and re-parsed the whole partial markdown.
- There was no turn-level view of what changed. +/- counts existed only on a single edit row, and there was no route from the transcript to the Diff view.
- A running turn showed no elapsed time.
- The fold line did not say how much work was inside it.

## What Tabs should adopt (ranked by impact ÷ effort)

| # | Item | From | Impact | Effort | Status |
|---|---|---|---|---|---|
| 1 | Animated disclosures (grid-rows Collapse) + short row stagger for every timeline expand and the todo list | Tabs' own `Collapse` | High | Low | **Built** |
| 2 | Streaming without jank: memoize drawn rows behind ref-stable callbacks, split the partial into settled blocks (memoized) + live tail, fade new blocks in | Streaming isolation, block splitting | High | Medium | **Built** |
| 3 | Turn **Changes card**: "N files changed +A -D", file rows (relative path) that open the turn's edits, **Open diff** into the Diff view | Claude Code Changes card | High | Medium | **Built** |
| 4 | Diff counts on group rows ("Changed 2 files … +12 -4") and call count on the fold ("Worked for 22s · 7 tool calls") | Claude Code "Edited 3 files +12 −4" | Medium | Low | **Built** |
| 5 | Live elapsed clock on the running row, counted from the prompt that started the turn | Claude Code spinner time | Medium | Low | **Built** |
| 6 | Rise-in for rows that arrive while the tab is open (opacity + 4px), never for rows present on open or paged in; fade only under reduced motion; Jump to latest fades in | Entry motion | Medium | Low | **Built** |
| 7 | Live output-token count beside the clock | Claude Code | Medium | Medium (needs per-turn token deltas in the protocol) | Later |
| 8 | View modes (Normal / Thinking / Verbose) on one shortcut | Claude Code | Medium | Medium (touches window shortcuts, which another session owns now) | Later |
| 9 | Per-line comments in the diff, sent back as one message | Claude Code desktop | High | High | Later |
| 10 | Virtualized timeline (replace the 300-row window) | Performance | Medium | High | Later |
| 11 | Session-list status dots by priority (needs you / working / finished unseen) | Claude Code tab dots | Medium | Medium | Later (separate surface) |
| 12 | Clock text via DOM ref on a shared tick (no re-render) | Performance | Low | Low | Later: `useNow` re-renders only the live row |

## Implementation notes (built here)

- `tab/timeline.ts`: `changesOf()` (per-file totals, finished edits only, subagents' included), `callCount()`, `group.add/del`, `fold.calls`, a `changes` item after a settled turn's last words, and `live.since` (`turnStart`).
- `tab/streamBlocks.ts`: splits only at a blank line outside a fence whose next line starts flush left, so a settled block never changes as the text grows (tested char by char).
- `tab/fresh.ts`: which items rise in. Nothing rises on the first draw, on "Show earlier", or for in-place swaps (text replacing its partial, owner bubble replacing its outbox copy, fold, approval).
- `tab/WorkRows.tsx`: `Collapse lazy` everywhere, so collapsed bodies stay unmounted until the first open, then are kept `inert`. Also adds `Counts`, `ChangesCard`, and the live clock.
- `tab/Transcript.tsx`: the rows are memoized and callbacks go through refs, so a streamed token re-renders only the partial row.
- CSS: motion tokens only (`--dur-reveal`, `--dur-snap`, `--ease-out`), transform and opacity only. Reduced motion keeps fades and drops movement. Keyboard-driven opens don't stagger.
