# Running Boathouse on a Claude plan instead of API keys

Status: design only, 2026-11-03, against `build` at be9b76c2. No code in this change. Policy pages read on 2026-11-03. Claude Code CLI tested at 2.1.306.

Size: the recommendation needs no code to start. The optional subscription backend (option C) would be about 2,000-3,000 lines including tests, plus one generic core hook. That is an estimate.

This is an engineering reading of published terms, not legal advice. Paths are relative to the repo root; `S/` is `packages/server/src`.

## Recommendation

**Do not make a Claude subscription login the model backend for Boathouse's agent loop. Pay with a Console API key and fund it from the monthly API credits on the Max or Ultra plan.** This needs no code, keeps full API fidelity and is the use Anthropic documents for "your own applications and agents".

1. **Now:** if Nate is on Max or Ultra, link a Console organization, create a key in a dedicated workspace with a spend limit, and use the existing Anthropic provider. Max includes $100 a month and Ultra $200. **Pro is not eligible.**
2. **Before anyone other than Nate gets a build:** change the Claude Code plugin's default from subscription login to API key. It is `auth: 'cli'` today. See [What is already in the repo](#what-is-already-in-the-repo).
3. **Only if the credits are not enough and Nate accepts the policy risk:** build option C, Dev mode only, owner-only, never distributed. Ask Anthropic in writing first.
4. **Never:** read or reuse an OAuth token from Boathouse, or use `bypassPermissions`.

## Why this is the answer

What Anthropic's pages say, by question:

| Question | Answer | Source |
|---|---|---|
| Can a third-party product offer Claude login or plan limits? | No, unless previously approved, and that explicitly includes Agent SDK agents | [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview): "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK." |
| Can a developer route requests through plan credentials? | No | [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance): Anthropic "does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users." |
| Can our app hold the credentials? | No | Same page: "developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow." |
| What is OAuth for? | Ordinary use of native Anthropic apps | Same page: OAuth "is designed to support ordinary use of Claude Code and other native Anthropic applications." |
| Can a user sign in to Claude Code themselves? | Yes, on the unmodified binary | Same page: this does not "prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription". |
| Does `claude -p` on a signed-in plan work today? | Yes, and it draws from plan limits. Announced changes are paused, not cancelled | [Agent SDK with your plan](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan). I did not find what the paused changes were |
| What about third-party tools generally? | API key is "the preferred way". Misrepresenting identity and attempts to "route third-party traffic against subscription limits" are prohibited, and Anthropic may bill such use to usage credits | [Log in to your Claude account](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account) |
| Automated access under consumer terms? | Barred "except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it" | [Consumer Terms](https://www.anthropic.com/legal/consumer-terms), section 3 item 7 |
| Enforcement | "may do so without prior notice" | [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) |

**Reading these together:**

- **A distributed Boathouse that itself offers plan login (options C and E) is out**, unless Anthropic approves it. The text leaves little room.
- **A distributed Boathouse that runs the real Claude Code binary, where each user signs in themselves (option B's terminal mode), is a different case.** The legal page allows it under the Commercial Terms: the binary is unmodified, no sign-in method is removed, and "Each end user must authenticate with their own" credentials. Sessions wrapped in the Agent SDK still meet the "previously approved" note.
- **Nate alone, on his own Mac, running the unmodified binary he signed in to, is a grey area.** For: `claude -p` on a plan and `claude setup-token` "for CI pipelines, scripts" are both documented, so scripting is explicitly permitted to some degree. The routing ban is worded "on behalf of their users", which a single owner arguably falls outside, and advertised limits assume "ordinary, individual usage of Claude Code and the Agent SDK", which contemplates individual SDK use. Against: a personal assistant with its own system prompt, tools and background routines is not obviously "ordinary use of Claude Code", and "third-party traffic" may describe exactly this. I would not call it permitted or prohibited, and the risk falls on Nate's account, which he also uses for Claude Code.
- **Personal use also carries a roadmap risk.** The headless docs say `--bare` "will become the default for `-p` in a future release", and in bare mode "Claude Code never reads OAuth credentials or the system keychain". I confirmed this today: `claude --bare -p` on a signed-in machine exits 1 with `Not logged in · Please run /login`. The docs do not say what happens to non-bare `-p` afterwards. A backend built on this may have a known expiry.

The cost motive is also mostly gone. Since the [October 7, 2026 update](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan), the plan pays for API use directly, up to its [monthly credit](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers).

## Options

| | Option | Policy | Fidelity | Gate | Effort | Verdict |
|---|---|---|---|---|---|---|
| A | API key funded by plan credits | Documented use | Full | Unchanged | None | **Recommended** |
| B | Claude Code sessions as a *tool* (exists) | Owner-only is grey; distributed needs changes | n/a, runs coding sessions | Exists: `canUseTool` to the gate | Small follow-up | Keep, with a release rule |
| C | `claude -p` as the agent's turn engine, signed-in plan, MCP for tools | Grey for one owner; not for distribution | Good, with gaps | Enforced in our MCP handler | L | Only on Nate's explicit call |
| D | Same as C with an API key | Fine | Worse than A | As C | L | No reason to build it |
| E | Agent SDK with plan login in a shipped product | Not allowed unless approved | Good | As C | L | Rejected unless approved |
| F | Reuse the OAuth token against the Messages API | Prohibited in effect | Full | Unchanged | S | **Rejected** |
| G | Store a `setup-token` token in Boathouse | Conflicts with "collect, store" | As C | As C | S | **Rejected** |

Why F and G are rejected even for one owner: F means Boathouse reads Claude Code's credential and calls the API as something it is not, which runs into the "misrepresent their identity" and credential text directly. It also means reading the Keychain, which the daemon deny list exists to stop (`docs/HARDENING.md` D1). G creates a one-year bearer token inside the app, a poor thing to keep near an agent that reads untrusted content. The plan-billing path this repo has for another provider is not a pattern to copy here, since that provider's rules differ.

## What the credits buy

From the [credits page](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers), [pricing](https://platform.claude.com/docs/en/about-claude/pricing) and [rate limits](https://platform.claude.com/docs/en/api/rate-limits):

- **Amounts:** Max $100, Ultra $200 per month. No rollover. Pro and Enterprise are not eligible. New subscribers wait 7 days.
- **Covers:** Claude API, Managed Agents, Agent SDK and playground. The [support article](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) adds `claude -p` when run with a key from the linked organization. Interactive Claude Code is not covered.
- **One-way link:** "You can't change the linked organization yourself", so pick the organization deliberately.
- **At zero balance,** "API requests stop until your next monthly API credits arrive. Usage is never charged to your Claude plan."
- **Limits:** a linked organization moves up to at least the Start tier. For Sonnet 5.5 that is 4,000 requests a minute, 2M input and 400k output tokens a minute, with a $500 monthly spend cap. That is far more than one person needs.

Illustrative only, not measured from Nate's use. A Sonnet 5.5 turn with a 20k-token cached prefix, 1k new input and 500 output costs about $0.009 ($0.002 + $0.002 + $0.005). So $100 buys about 11,000 such turns, or 370 a day. Haiku 5.5, at $0.10 / $0.50 per MTok, is about a twentieth of that price. Background routines and long tool loops cost more. **Check this against the usage ledger (`S/usage.ts`) for the last 30 days before deciding (D2).**

Small follow-ups worth doing under option A:

- Show `Your credit balance is too low` as a clear banner rather than a generic turn failure.
- Note in Settings that the key is plan-funded and resets on the billing date, which differs from the calendar-month spend cap.

## What is already in the repo

`S/plugins/claude-code` is a tool-driven coding-sessions plugin and not a model provider. `ClaudeClient` (`S/claude.ts:72`) only routes to API clients (`S/providers/router.ts`). No Boathouse tool is exposed over MCP today; `S/plugins/mcp` is client-only.

Facts:

- `auth` defaults to `'cli'`, labelled "Your Claude login (subscription)" (`S/plugins/claude-code/store.ts:23,43`). This was an owner decision (`2026-10-21-claude-code-plugin-design.md`).
- The packaged app bundles the Claude binary (desktop packaging config, `claude-agent-sdk-darwin-arm64/claude`).
- Sessions go through the Agent SDK with `canUseTool` to the gate (`S/plugins/claude-code/perms.ts:96`).
- `assertSafe` refuses `bypassPermissions` and `allowedTools` (`S/plugins/claude-code/runner.ts:169-171`). `assertSafeArgs` refuses the skip flags on the terminal path (`interactive.ts`). This is good and should be reused.
- `buildEnv` strips credentials, and sets the key only under `apiKey` (`runner.ts:181`).
- `settingSources` is `user`, `project`, `local` (`runner.ts:446`), so that Nate's own Claude Code setup applies.

Assessment:

- **Today, with one owner:** this falls in the grey area above, at the lower-risk end, because it really is coding sessions in Claude Code, with limits drawn as they would be from a terminal. The terminal mode runs the real binary interactively.
- **If distributed:** bundling and running Claude Code needs the [Commercial Terms](https://www.anthropic.com/legal/commercial-terms) conditions on the legal page. The terminal mode can plausibly meet them if the user signs in themselves. The SDK path meets the "previously approved" note, and a settings row offering the subscription for SDK sessions is hard to square with it. The Agent SDK [branding rules](https://code.claude.com/docs/en/agent-sdk/overview) also need a check against the plugin's name.
- **Release rule:** `docs/shipping.md` describes a private updater today, so nothing is broken yet. Add a line to its checklist: a build for anyone else ships with `auth: 'apiKey'` and no subscription option on SDK sessions, unless Anthropic has approved otherwise in writing.

One gate finding, independent of auth: the [permissions docs](https://code.claude.com/docs/en/permissions) say that with no managed settings and no Team or Enterprise login, an installed mod handling `tool.check` can approve a call, and "Your `--permission-prompt-tool` or `canUseTool` callback isn't asked about a call the mod approves". Since `settingSources` includes `user`, a mod Nate installs could approve calls that never reach the Boathouse gate in a Code session. This has not been tested. It deserves its own look: detect such mods at session start and warn, or refuse (D6).

## Option C: design, if Nate chooses it

### Shape

`ClaudeClient.stream` returns one assistant message and the Boathouse loop runs the tools. `claude -p` owns its own loop, so it cannot fit that interface without killing the process at each `tool_use` and replaying history. That would be slow, and it would fight the tool. Instead:

- New generic core hook: a **turn engine**. A plugin may run a Bot's turn, with the core still owning the transcript, `TurnState`, Stop all and `runTool`. It is generic, and nothing in it names this plugin.
- Plugin `claude-plan` implements it: one long-lived `claude -p` per active chat, with Boathouse's tools served to it over a local MCP server that calls the kernel pipeline.

```
Bot turn ─▶ turn engine ─▶ claude -p (unmodified, signed in by the owner)
                              │  built-in tools removed
                              ▼ MCP tools/call
                       Boathouse MCP handler ─▶ Loop.runTool ─▶ gateDecision ─▶ Approvals.gate ─▶ card
                                                    (same TurnState, same taint)
```

### Spawn line

Every flag below was exercised in the probe, except the two noted. **`--tools ""` is variadic**, so it swallows a following prompt unless another flag sits between them. That caught my own harness.

```
claude -p \
  --input-format stream-json --output-format stream-json --verbose --include-partial-messages \
  --restricted --tools "" --setting-sources "" --strict-mcp-config --disable-slash-commands \
  --mcp-config <0600 temp file> \
  --permission-mode default --permission-prompt-tool mcp__boathouse__approve \
  --system-prompt <Boathouse prompt> --model <from a select> --no-session-persistence
```

- Not tested: `--input-format stream-json` as a long-lived process, and the combination of `--restricted` with the prompt tool.
- `cwd` is an empty scratch folder, never a repo.
- `env` comes from `buildEnv`-style stripping. `ANTHROPIC_API_KEY` must be absent, because in `-p` "the key is always used when present", which would silently bill the key.
- Set `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS`: an MCP call moved to the background has its result lost when the run ends, and a pending card can wait a long time.
- Reuse `assertSafeArgs`, extended to refuse `--dangerously-skip-permissions`, `--allow-dangerously-skip-permissions`, `bypassPermissions`, `--allowedTools`, and every `--permission-mode` other than `default`.
- Boathouse never calls login, never reads a credential, and never handles a token. The owner signs in with `claude auth login` in their own terminal. Boathouse can only report the outcome of a run.

### How the gate still applies

**The gate is in the MCP handler, because that is the one layer the model and Claude Code's settings cannot route around.**

| Layer | Job | If it fails |
|---|---|---|
| `--tools ""`, `--restricted` | No built-in tools exist in the session | Next layer denies |
| `--setting-sources ""`, `--strict-mcp-config`, empty cwd | No hooks, rules, servers, skills or CLAUDE.md from anywhere | Handler still gates |
| `--permission-prompt-tool` | Allow only `mcp__boathouse__*` unchanged; deny everything else. **Raises no card** | Handler still gates |
| **MCP handler → `Loop.runTool`** | The real decision: surface, taint, floors, Skip rules, card, audit, action hash | Fails closed: the call errors |
| Daemon `permission.ts` | Host actions need a human-approved frame | Refused |

Details:

- The handler calls the same path as the `callTool` hook (`S/loop.ts:1717`), with the turn's `TurnState`, so that reading untrusted content in one tool taints the outbound tools after it. Sharing that state is the subtle requirement here. A per-call fresh state would quietly remove taint protection.
- The prompt tool does not ask the owner, so that one call gets one card. It never returns `updatedPermissions`.
- Do not use `_meta["anthropic/requiresUserInteraction"]`: Claude Code converts a prompt-tool allow on those tools to a deny, and it adds nothing since the card is in the handler.
- `runTool` is private, and it needs the turn's options, snapshot, guard and status callback. `callTool` works because it is a closure inside a running tool. So the turn-engine hook must hold those for the active turn and hand the handler an equivalent call. An MCP request with no active turn is refused.
- That path runs with `bridged = true`, which **drops image results** (`S/loop.ts:1578`) and **skips output spilling** (`S/loop.ts:1757`). The hook needs a way to turn these back on, otherwise screenshot tools lose their images and large outputs go uncapped.
- A tool's result returns as the normal MCP result, scrubbed by `scrubToolResult` as usual. A denied call returns an error result the model reads.
- The server binds to loopback with a per-run token in the 0600 config file (not on the command line, where `ps` could read it). Calls with a wrong token are refused.
- `halt`: Stop all sends SIGINT, then SIGTERM after a grace period, and marks the handler halted so any in-flight call is denied. Per the [docs](https://code.claude.com/docs/en/headless), SIGTERM ends with code 143, stops new tool calls, and leaves a pending prompt unanswered.

### Measured: tool and gate behaviour

Method: a throwaway stdio MCP stub with do-nothing tools, in a scratch folder outside the repo, about 15 short Sonnet 5.5 calls on the owner's signed-in plan. No credential was read, and no skip flag was used. **The stub stood in for the gate**, so this tests Claude Code's side of the contract, not a real Boathouse integration.

| Test | Result |
|---|---|
| `--tools ""`: what the model has | Only the MCP tools. Asked to use Bash, it reported having none |
| Designated prompt tool | Hidden from the model's tool list. Called once for every tool call |
| `readOnlyHint` tool | Still went to the prompt tool |
| Allow | Tool ran; nested object, array and enum arguments arrived intact |
| Deny | **Handler never ran.** The model reported the denial and did not retry. Listed in `permission_denials` |
| No prompt tool configured | Denied, handler never ran: fails closed. In this setup the `approve` tool stayed visible to the model, so always designate it |
| Three parallel reads | Each went to the prompt tool separately; all three ran |
| Hostile project, locked flags (allow rule, hook, `.mcp.json`, `CLAUDE.md`) | Hook did not run, server did not load, `CLAUDE.md` not read, prompt tool still called |
| Same project, without `--setting-sources ""` | **Hook ran and `CLAUDE.md` loaded**, with 15 plugins, 7 hook runs and 172 skills from the owner's setup. The allow rule was ignored because the folder was untrusted. So the flag is essential |
| `--safe-mode` | Keeps login but removes MCP tools. Not usable |
| `--bare` | No login, as documented: `Not logged in` |
| `--restricted` | Keeps login and MCP. Usable |

Not tested, and required before trusting this: a real installed mod, a card pending for many minutes (MCP timeouts), output size limits, subagents, resume after restart, and three built-in plugins that remained loaded under the locked flags. One of them is named for telemetry, and I did not determine what any of them send.

### Measured: latency

Single machine, Sonnet 5.5, "reply ok", one process per run. Small sample, so treat these as rough.

| | Spawn to `init` | Spawn to first text | API time reported |
|---|---|---|---|
| Cold (first run) | 8.3 s | 10.5 s | 2.1 s |
| Warm, 4 runs | 0.7-2.3 s | 1.8-3.4 s | 1.0-1.2 s |
| Tool round trip (allow, 2 tools) | 0.7 s | 2.9 s total | 2.2 s |

I did not run the same prompt against the direct API, since no key was used, so this table has no direct comparison. What it does show is per-spawn overhead of about 1-2 s warm, and 8 s cold.

Consequence: the voice budget in `docs/voice-latency.md` cannot absorb a spawn per turn. Option C would need the long-lived process, which is untested, and voice should stay on a direct or local model regardless.

### Fidelity against the direct API

| Capability | Direct API (`S/claude.ts`) | Option C |
|---|---|---|
| Streaming text | Yes | Yes (`stream_event` deltas, observed) |
| Tool schemas | Boathouse's own | Via MCP; nested schemas observed working |
| `tool_choice`, strict tools | Controlled | I found no flag. Not controlled by us |
| Prompt cache | Explicit breakpoints and `prewarm` (`claude.ts:181,264`) | Managed by Claude Code. Cache hits seen across runs; no prewarm |
| System prompt | Boathouse's | `--system-prompt` works |
| Context management | Boathouse's | Claude Code compacts on its own, so two histories can diverge |
| Structured one-shots (`review`) | Yes | `--json-schema` (documented, untested) |
| Usage | Exact, in ledger | `result.usage`; `total_cost_usd` is a [client-side estimate](https://code.claude.com/docs/en/headless) |
| Halt guard | `withGuards` (`claude.ts`) | **Not on this path.** Must be rebuilt in the engine. (The budget guard was removed later, with all spending limits) |
| Provider fallback | Available | None |
| Non-Claude models, per-task routing | Via router | Claude only; `--model` per process |

### Limits and billing

- Plans have a [five-hour session limit and weekly limits](https://support.claude.com/en/articles/11647753-how-do-usage-and-length-limits-work), with no published token numbers. Anthropic may change them at its discretion.
- [The pool is shared](https://support.claude.com/en/articles/11145838-use-claude-code-with-your-pro-or-max-plan) with Claude and Claude Code. **A busy Bot can lock Nate out of his own coding sessions until the reset.**
- [Advertised limits](https://code.claude.com/docs/en/legal-and-compliance) "assume ordinary, individual usage of Claude Code and the Agent SDK". A background assistant running all day is hard to describe that way, so **routines, heartbeats and other unattended runs must stay off this backend.** They are also the runs most likely to look like third-party traffic.
- `rate_limit_event` reports `status`, `resetsAt`, `rateLimitType`, `isUsingOverage` and `overageStatus` (observed). On a limit, pause the turn and show the reset time.
- **Never fall back to an API key on a limit without an owner setting, and stop if `isUsingOverage` is true.** Otherwise it starts spending money silently. Anthropic also [reserves the right](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account) to bill third-party use to usage credits, so leaving those off is the safer setting.
- Ledger rows use the existing `billing: 'subscription'` source, so cost reads as 0 while the estimate is kept for reference.

## Red team

| Attack or failure | Outcome under option C |
|---|---|
| Prompt injection asks the model to run a shell | No built-in exists. The only route is a Boathouse tool, which goes through the gate, with taint set |
| Model calls the approval tool itself | Hidden when designated (observed). The handler ignores its answer anyway |
| A mod approves a call and skips the prompt tool | Documented possibility on a Pro or Max login. The handler still gates, which is why the gate is there. `--setting-sources ""` also dropped the owner's installed plugins in the probe, though a real mod was not tested |
| A project ships hooks or rules | Empty cwd and locked flags (observed) |
| A future CLI changes defaults or adds a tool | Pin the version. On start, read `system/init`: refuse to run if `tools` holds anything outside `mcp__boathouse__*`, if `apiKeySource` is not as expected, or if `permissionMode` is not `default` |
| Two approval systems disagree | Only the handler raises cards; the prompt tool is a filter |
| Taint lost across the bridge | Shared `TurnState`, covered by a test |
| A card outlives an MCP timeout | Untested and must be tested. If it times out, the card must be cancelled, so a late click cannot run anything |
| Account action by Anthropic | "without prior notice". Nate's Claude Code goes with it. This cannot be engineered away |
| `-p` stops reading OAuth | Backend stops working. A clear error, falling back to option A by owner choice |

## Verification before any option C code ships

- Promote the probe to a conformance test run on each CLI update: the table above, plus a real installed mod and a long-pending card.
- Gate test: every row of `S/approvaltable.test.ts` reached through the MCP handler gives the same outcome as through the loop.
- Check `system/init` assertions and `assertSafeArgs` against every spawn.
- Compare latency to the direct API on the same prompts before claiming anything about voice.

## Decisions for Nate

| # | Decision | Recommendation |
|---|---|---|
| D1 | Which plan are you on? Pro has no credits; Max and Ultra do | Check first; it decides whether option A is free of extra cost |
| D2 | Do the credits cover your real usage? | Read 30 days of the usage ledger against $100 or $200 |
| D3 | Link a Console organization? | Yes, a dedicated one with a dedicated workspace and spend limit. The link cannot be changed without support |
| D4 | Build option C at all? | **No for now.** Revisit only if D2 shows a real gap and Anthropic answers D5 favourably |
| D5 | Ask Anthropic in writing whether a personal, single-owner Boathouse may use the signed-in binary, and what a distributed version would need? | Yes, through the [contact on the legal page](https://www.anthropic.com/contact-sales). It costs little and replaces my reading with theirs |
| D6 | Claude Code plugin: keep `auth: 'cli'` default for yourself? Add a mod check? | Keep for now, as your earlier decision. Add the mod warning. Add the shipping rule now |
| D7 | Is Boathouse ever going to anyone else? | This decides how urgent D5 and the plugin default are |

## Sources

Read 2026-11-03. Some support-article quotes reached me through a page-summarising fetch tool, so check the exact wording on the page before relying on it. Terms change, so re-read these before building.

- [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)
- [Consumer Terms](https://www.anthropic.com/legal/consumer-terms) (effective Oct 8, 2025)
- [Commercial Terms](https://www.anthropic.com/legal/commercial-terms)
- [Usage Policy](https://www.anthropic.com/legal/aup) (the page shows effective Nov 12, 2026). It includes not to "Intentionally bypass or interfere with capabilities, restrictions, or guardrails established within our products"
- [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview), [SDK permissions](https://code.claude.com/docs/en/agent-sdk/permissions), [custom tools](https://code.claude.com/docs/en/agent-sdk/custom-tools)
- [Authentication](https://code.claude.com/docs/en/authentication), [headless mode](https://code.claude.com/docs/en/headless), [permissions](https://code.claude.com/docs/en/permissions), [CLI reference](https://code.claude.com/docs/en/cli-reference)
- [API credits for subscribers](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers), [pricing](https://platform.claude.com/docs/en/about-claude/pricing), [rate limits](https://platform.claude.com/docs/en/api/rate-limits)
- Support: [Agent SDK with your plan](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan), [log in](https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account), [usage limits](https://support.claude.com/en/articles/11647753-how-do-usage-and-length-limits-work), [Claude Code on your plan](https://support.claude.com/en/articles/11145838-use-claude-code-with-your-pro-or-max-plan)

Conflict found: the current pricing page and an older help article describe the Max tiers differently, so this doc avoids quoting a usage multiple.
