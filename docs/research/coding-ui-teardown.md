# Coding tab UI teardown: T3 Code and Claude Code

2026-12-13. What two references do in their coding-agent GUIs, how Tabs' Coding tab compares, and what to adopt.
Sources: T3 Code (pingdotgg/t3code, MIT) read from a shallow clone of `main`, nothing run. Claude Code from code.claude.com docs (docs.claude.com redirects there) and the CHANGELOG.
T3 paths are relative to `apps/web/src/components/chat/` unless noted.

## T3 Code

| Element | How T3 does it | Source |
|---|---|---|
| Timeline + virtualization | `@legendapp/list` with `initialScrollAtEnd`, `maintainScrollAtEnd`, `maintainVisibleContentPosition`; rows are a typed union (message, work, work-live, work-toggle, turn-fold, proposed-plan, …) from a pure logic module | `MessagesTimeline.tsx:1854`, `MessagesTimeline.logic.ts:579` |
| Streaming isolation | Streamed text reaches only its own row (`useAssistantMessageText`); rows are reused by id so memoized rows don't re-render per token | `ThreadTimeline.tsx:14`, `useTimelineRows.ts:51-135` |
| Streaming markdown | Splits text at blank lines that close every open block (fences, lists, headings); only the last block re-parses; new block children fade in (`@starting-style`, 600ms) and never replay | `markdownStreamBlocks.ts:53`, `ChatMarkdown.tsx:2368`, `index.css:2448` |
| Work grouping | Consecutive work merges into one summary line ("Read 3 files and ran 2 commands, performed N other actions", at most two clauses); nothing visible when collapsed; the live group shows only the latest active entry | `pkg/client-runtime/src/work-log/presentation.ts:843`, `MessagesTimeline.logic.ts:2446` |
| Turn fold | A settled turn's work sits behind "Worked for 1m 3s" (also "You stopped after…", "Continued for…") | `MessagesTimeline.logic.ts:1510` |
| Live timer | "Working for 12s"; text written through a DOM ref on a shared 1s tick (no React re-render) | `TimelineWorkGroupRows.tsx:394`, `AgentElapsed.tsx` |
| Tool rows | 24px icon slot + truncated muted label; icon per kind (Eye, SquarePen, Terminal, Globe, Search, Brain, Bot, Wrench); running label shimmers in `steps(30)`; failed = red tint + trailing X | `WorkLog.tsx:59`, `TimelineWorkEntryRow.logic.ts:14` |
| Diffs | `DiffStatLabel`: mono tabular `+N -M`, compacted (1.2k); expanded file change shows paths, counts and an **Open diff** button into a side panel (`@pierre/diffs`) | `DiffStatLabel.tsx:20`, `V2ItemInspector.tsx:444`, `components/DiffPanel.tsx` |
| Thinking | Brain icon + "Thinking" shimmer; the live row shows a 4-line preview of the latest thought | `TimelineWorkGroupRows.tsx:498,669` |
| Approvals | In the timeline: a bordered card replaces the live row (shield icon, command, Decline / Approve, more options in a menu) | `TimelinePendingApprovalRow.tsx:30`, `ComposerPendingApprovalActions.tsx` |
| Plan / tasks | Plan card collapses past 900 chars / 20 lines with a gradient fade; tasks are a compact line ("Tasks · current step · 2/5") that opens to a checklist | `ProposedPlanCard.tsx:101`, `ThreadDetailsTasks.tsx` |
| Stick to bottom | Follow state machine; 40px re-arm threshold; wheel-up / scrollbar press / touch release it; "Scroll to end" glass button shows after a 150ms debounce, smooth unless reduced motion | `timelineViewport.ts:89-325`, `TimelineOverlays.tsx:27`, `useTimelineFollow.ts:68` |
| Motion | `AnimatedHeight` (ResizeObserver, 200ms ease-out height, clipped only while moving); `step-in` keyframe (opacity + 4px); off-screen animations paused; shimmers use `steps()` to save compositor work | `components/AnimatedHeight.tsx`, `index.css:315,644`, `lib/visibleAnimation.ts` |
| Composer | Floating glass surface; model picker popover with effort; runtime-mode segmented control (Supervised / Auto-accept edits / Auto / Full access); overflowing controls move to a menu | `ComposerSurface.tsx`, `ComposerControlsBar.tsx:170`, `runtimeModeConfig.ts` |
| Sidebar | Status pill by priority (Pending Approval amber, Awaiting Input indigo, Working sky + pulse, Completed-unseen emerald, …) | `components/Sidebar.logic.ts:1272`, `ThreadStatusIndicators.tsx:1201` |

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

Tabs' Coding tab (`packages/desktop/src/renderer/src/plugins/claude-code/tab/`) had already adopted much of T3's model: `timeline.ts` groups work runs with T3's two-clause summaries, folds settled turns behind "Worked for 22s", keeps one live row with the shared text shimmer, draws subagent cards and groups, folds approval notes into their call, and `Transcript.tsx` has follow-the-bottom (`lib/followScroll.ts`) with a Jump to latest button, a 300-row window, rewind and fork on turn ends. A todo line sits above the composer, and approvals are a card under the transcript.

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
| 1 | Animated disclosures (grid-rows Collapse) + short row stagger for every timeline expand and the todo list | T3 `AnimatedHeight`; Tabs' own `Collapse` | High | Low | **Built** |
| 2 | Streaming without jank: memoize drawn rows behind ref-stable callbacks, split the partial into settled blocks (memoized) + live tail, fade new blocks in | T3 streaming isolation + `markdownStreamBlocks` | High | Medium | **Built** |
| 3 | Turn **Changes card**: "N files changed +A -D", file rows (relative path) that open the turn's edits, **Open diff** into the Diff view | Claude Code Changes card; T3 Open diff | High | Medium | **Built** |
| 4 | Diff counts on group rows ("Changed 2 files … +12 -4") and call count on the fold ("Worked for 22s · 7 tool calls") | Claude Code "Edited 3 files +12 −4"; T3 DiffStatLabel | Medium | Low | **Built** |
| 5 | Live elapsed clock on the running row, counted from the prompt that started the turn | T3 "Working for"; Claude Code spinner time | Medium | Low | **Built** |
| 6 | Rise-in for rows that arrive while the tab is open (opacity + 4px), never for rows present on open or paged in; fade only under reduced motion; Jump to latest fades in | T3 `step-in` | Medium | Low | **Built** |
| 7 | Live output-token count beside the clock | Claude Code | Medium | Medium (needs per-turn token deltas in the protocol) | Later |
| 8 | View modes (Normal / Thinking / Verbose) on one shortcut | Claude Code | Medium | Medium (touches window shortcuts, which another session owns now) | Later |
| 9 | Per-line comments in the diff, sent back as one message | Claude Code desktop | High | High | Later |
| 10 | Virtualized timeline (replace the 300-row window) | T3 LegendList | Medium | High | Later |
| 11 | Session-list status dots by priority (needs you / working / finished unseen) | T3 pills, Claude Code tab dots | Medium | Medium | Later (separate surface) |
| 12 | Clock text via DOM ref on a shared tick (no re-render) | T3 `tickTextContent` | Low | Low | Later: `useNow` re-renders only the live row |

## Implementation notes (built here)

- `tab/timeline.ts`: `changesOf()` (per-file totals, finished edits only, subagents' included), `callCount()`, `group.add/del`, `fold.calls`, a `changes` item after a settled turn's last words, and `live.since` (`turnStart`).
- `tab/streamBlocks.ts`: splits only at a blank line outside a fence whose next line starts flush left, so a settled block never changes as the text grows (tested char by char).
- `tab/fresh.ts`: which items rise in. Nothing rises on the first draw, on "Show earlier", or for in-place swaps (text replacing its partial, owner bubble replacing its outbox copy, fold, approval).
- `tab/WorkRows.tsx`: `Collapse lazy` everywhere, so collapsed bodies stay unmounted until the first open, then are kept `inert`. Also adds `Counts`, `ChangesCard`, and the live clock.
- `tab/Transcript.tsx`: the rows are memoized and callbacks go through refs, so a streamed token re-renders only the partial row.
- CSS: motion tokens only (`--dur-reveal`, `--dur-snap`, `--ease-out`), transform and opacity only. Reduced motion keeps fades and drops movement. Keyboard-driven opens don't stagger.
