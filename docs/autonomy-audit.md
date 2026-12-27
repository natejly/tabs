# Permissions & autonomy audit

Branch `autonomy-audit`, based on `8f3d99a9` (PR #199). Audit only, no code changed. Data window for usage numbers: 2026-10-20 20:08 to 2026-10-25 13:26 (`~/.grokbot-clone/audit.jsonl`, `server.db`).

Principle (owner): reviewing a proposed action (a list of emails to delete) is no better than doing it himself. Trust agents; approve as little as possible. Recommendation codes: **AUTO** (do it, report after), **AUTO+UNDO** (do it, undo affordance for N min or naturally recoverable), **RULE** (a standing user rule decides), **KEEP-ASK** (money, send-as-owner without a rule, permanent deletion, credentials, security-sensitive account changes).

Areas marked `cc-terminal-autonomy` are being changed by another session (`plugins/claude-code/perms.ts`, `destructive.ts`); audited, not to be touched here.

---

## 0. How approval actually works today (read this first)

There are four overlapping mechanisms. Their interaction is the main finding.

1. **Surface modes** (`approvalModes`, 9 surfaces x 4 modes). `protocol/src/index.ts:5-21` (defaults), `approvals.ts:26` `decide()`, `settings.ts:235` `modeFor()`.
2. **"Let the Bot decide" + danger list** (`settings.assistant`, default `decide:true`, all 6 danger ids on). `loop.ts:1306-1316`, `feel.ts:165` `dangerHit`, `protocol/src/index.ts:116-132`. When `decide` is on and nothing forces a card, the loop logs `approval_skipped{reason:'decide'}` and never calls `approvals.gate()`. **The surface mode is not consulted at all.** So the surface selects in Settings are inert while `decide` is on (only `blocked` is honoured). The General-page "Autonomy" select (`Settings.tsx:314`) writes only `approvalModes`, so it does nothing visible either. Auto-review (reviewer model, quick checks) also never runs in this state; it only runs when `decide` is off. The owner's DB has `decide:true`, and all surfaces `always-allow` except `outbound` and `computer` (`needs-approval`) and `writes` (`auto-review`): all dead config today.
3. **Forced asks that bypass modes** (`loop.ts:1315-1316`): `askAnyway = tainted || policy==='ask' || destructive`; `force = askAnyway || outbound || (planned && hard) || (decide && dangerHit)`. Forced cards ignore `always-allow` and 'Always allow'.
4. **Model-side asking**: system prompt text and the `ask_owner` tool make the model stop and ask even when no gate exists (`prompt.ts:50,53`, `core/widgets.ts:90`). This is a separate, un-gated source of approvals and it fires on tools that are fully allowed (evidence in sec. 3).

What still asks the owner on a default install with `decide:true` (verified in code and in the audit log):
- `outbound` tools: `gmail_send`, `calendar_create` (even with no attendees), `calendar_rsvp`, `notify` (a push to his own phone), `web_fetch`/`web_search`/`vault_http` once the turn is tainted, `vault_*`.
- `destructive` tools: `gmail_modify` adding TRASH/SPAM, `calendar_delete`, `box_shell`/`host_shell` commands matching `destructive.ts`, computer-use clicks on login/payment/send controls.
- `dangerHit` (send, payment, secrets, system, force-push, delete-outside) in shell commands/tool names.
- Taint: any outbound tool after the turn read untrusted content (gmail_read, web, drive).
- Open plan + `irreversible()` (name contains send/spend/pay/purchase/delete/charge/transfer) `checkpoint.ts:79-86`.
- Claude Code tool prompts (`claude-code/perms.ts:110`, strict) `[cc-terminal-autonomy]`.
- Unattended (routine/task/heartbeat) runs: the same cards, but they expire after 10 min (`protocol:368`, `approvals.ts:262-283`) and a single denial/expiry halts the run (`loop.ts:1214`).
- Plus the model's own `ask_owner` cards and "should I...?" prose.

---

## 1. Summary table

| # | Approval point | Before | After (recommended) |
|---|---|---|---|
| A1 | Surface modes (`approvalModes`) | 9 selects, inert when `decide` on | **Collapse into one Autonomy level**; per-surface selects only under "Custom" |
| A2 | `assistant.decide` + danger list | On; 6 danger ids; Dev-mode-only UI | Becomes the "Always ask me before" list on Settings > Autonomy (not Dev mode) |
| A3 | Auto-review / quick checks | Only runs when `decide` off | AUTO engine for "Balanced" level; unchanged internals |
| A4 | Static `outbound` set | Forces a card for whole tool | **Per-call** `outbound` (attendees present, external recipient); drop for `notify` |
| A5 | `toolPolicy` ask/allow/block per tool (Apps tab) | MCP + connected-app writes default `ask` | Keep as the explicit override; defaults follow level |
| A6 | Taint gate (P5) | Every outbound after untrusted read | Keep for send-as-owner / secrets; **AUTO** for GET-only fetch |
| A7 | `destructive` hook forced ask | Trash/spam, calendar delete, risky shell | AUTO+UNDO for Trash/Spam/calendar delete; KEEP-ASK only permanent deletes |
| A8 | Plan gate `irreversible()` by tool name | Any `*delete*`/`*send*` in plan asks | Use real reversibility, not the name |
| A9 | `skipApproval` allow-lists | iMessage allowed recipients only; attended only | Generalise to a RULE hook usable unattended |
| A10 | Unattended TTL (10 min) + denial halt | 1 denial ends a routine | Rules decide before asking; unattended asks go to Inbox, no halt |
| A11 | Strict gates (vault, concierge Suggest, CC perms) | Always ask | Keep vault; concierge Suggest AUTO; CC `[cc-terminal-autonomy]` |
| A12 | Touch ID cards | Vault secrets flagged touchid | KEEP-ASK |
| A13 | Inbox inline Approve/Deny | 4 low-risk surfaces | Same, becomes rarer |
| A14 | "Always allow" button / "make rule" | Flips whole surface for that Bot | Becomes "Always allow this kind" writing a RULE |
| B1 | Prompt: "Ask before anything destructive... emails are drafts" (`prompt.ts:50`) | Model asks even when tool allowed | Rewrite: act on reversible, ask only on keep-ask list |
| B2 | Prompt: "If unsure, offer a routine and wait for a yes" (`prompt.ts:53`) | Offer + wait | Create it, say so, undo |
| B3 | `ask_owner` tool/cards (`core/widgets.ts:90`) | 13 calls in 5 days; 3 were "Archive these?" | Keep tool; add guard + prompt; real ambiguity only |
| B4 | Routine "offer with ask_owner" notices (`routines/index.ts:27,33`) | Offer + wait | AUTO+UNDO |
| B5 | Widget second-click confirm (`google.draft` Send, `google.event` RSVP) | Confirm click | Draft Send stays (send-as-owner, has 90 s hold); RSVP = RULE |
| B6 | `suggest` / `skill_propose` accept cards | Accept/Dismiss | integration/Bot/crew: keep (owner-affecting setup); skill: KEEP-ASK; routine: AUTO+UNDO |
| B7 | Onboarding "Ask me first" default (`onboarding/flow.ts:186`) | Writes all surfaces `needs-approval` | Default to High autonomy |
| B8 | CC `claude_code_start` low-memory confirm (`claude-code/tools.ts:68`) | Ask | AUTO (warn in result) `[cc-terminal-autonomy]` |
| C1 | `gmail_send` | Outbound card + 90 s hold | KEEP-ASK / RULE (recipient or thread rule); hold stays as undo |
| C2 | `gmail_draft` | write, auto (decide) | AUTO |
| C3 | `gmail_modify` archive / read / label | write, auto (decide). 3 runs, 0 asks | AUTO+UNDO |
| C4 | `gmail_modify` TRASH / SPAM | `destructive`, forced ask | **AUTO+UNDO** |
| C5 | `calendar_create` no attendees | Forced (outbound) ask: 3/3 approved | **AUTO+UNDO** |
| C6 | `calendar_create` with attendees | Forced ask | KEEP-ASK / RULE |
| C7 | `calendar_update` / `calendar_delete` own calendar | update auto; delete `destructive` ask | AUTO+UNDO |
| C8 | `calendar_rsvp` | Forced ask (emails organizer) | RULE |
| C9 | tasks/docs/sheets writes | auto (decide) | AUTO (docs_append: AUTO+UNDO via Drive history) |
| C10 | Google per-account level (Read default) + `holdSeconds` | New account = Read; archive needs "Read+draft" | Keep levels; onboarding offers Read+draft for Gmail |
| D1 | `host_*` Mac tools | auto (decide); daemon also gates | AUTO for read/write in workspace; shell with danger hit KEEP-ASK |
| D2 | iMessage `messages_send` + allowed recipients | Ask unless recipient `withoutAsking`; 90 s hold | RULE (exists); KEEP-ASK otherwise |
| D3 | `notify` (push to own phone) | Outbound forced ask | **AUTO** |
| D4 | Files `file_create/edit/move/delete` | Ungated (versions + Trash) | AUTO (already) |
| D5 | canvas / write_document / memory | Ungated | AUTO (already) |
| D6 | routines `routine_create/update/delete` | `automation_write`, auto under decide | AUTO+UNDO; add taint gate |
| D7 | MCP tools | write + policy `ask` | RULE per server after first review |
| D8 | MCP connect / package install review | Owner-initiated review | KEEP-ASK (supply chain) |
| D9 | Vault `vault_request` / `vault_use` | Strict, Touch ID optional | KEEP-ASK (credentials) |
| D10 | Computer use (`computer` surface, sensitive clicks, handoff) | Mode inert; sensitive clicks forced | AUTO; login/payment/send clicks KEEP-ASK; handoff stays |
| D11 | Chrome import / logins | Keychain dialog; tightens `computer` to ask | KEEP-ASK (credentials) |
| D12 | Coding CLIs: claude-code, codex, cursor | CC strict gate; Codex `skipPermissions` bypass switch | `[cc-terminal-autonomy]`; cursor/codex AUTO in worktree |
| D13 | `task` / `spawn_subagent` | `subagent` always-allow; 41 runs, 0 asks | AUTO |
| D14 | Bot-to-Bot + concierge "Suggest" confirm | Concierge Suggest asks per route; hop/rate limits | Suggest: AUTO; limits stay (loop safety) |
| D15 | Crew brakes + cost caps | 16 msgs/6 per Bot/5 min/$1; "say continue" | Soft stop with auto-continue inside daily budget |
| D16 | Budget caps (daily per Bot/total) | Alerts at 50/80/100%; `hardStop:false` | Keep alert-only; hard stop optional |
| D17 | Heartbeat read-only toolset | 6 read tools | Keep (proactivity is not authority) |
| D18 | Proactive (Inbox nudges) | Never sends/books | Keep |
| D19 | Devices pairing / revoke | Pair code, owner action | KEEP-ASK (security) |
| D20 | Kill switch / Halt / denyAll | Owner button | Keep |
| D21 | Local daemon permission (`localToolPermission`) | `always` on this Mac; sends need human frame | Keep; fold into level |
| E1 | Renderer `confirm()` dialogs (bot delete, memory delete, routine delete, reset, screen takeover, Chrome revoke) | Native confirm | Owner-initiated; replace reversible ones with undo toast |

---

## 2. Detailed inventory

Frequency = observed in this install over 5 days unless noted. "Risk if automated" assumes the recommendation is implemented with the undo/rule machinery in sec. 4.

### 2.1 Core policy engine

| id | where | trigger | default | frequency | risk if automated | rec | rationale |
|---|---|---|---|---|---|---|---|
| A1 | `protocol/src/index.ts:10-20` defaults; `approvals.ts:26`; `settings.ts:235`; `Settings.tsx:556` `ApprovalSection`; `Settings.tsx:314` `Autonomy` | Every gated tool call (mode per surface) | host_*/computer/outbound `needs-approval`; box_shell/automation_write/writes `auto-review`; subagent `always-allow`. Owner's DB: host_*/box/automation/subagent `always-allow`, outbound+computer `needs-approval`, writes `auto-review`; per-Bot overrides: none | 0 effect with `decide` on (79 `decide` skips since 10-24 14:22). Before that: 17 cards | Low (it is already bypassed) | AUTO | Replace 9 selects with one Autonomy level; keep modes as the "Custom" escape hatch |
| A2 | `loop.ts:1306-1316`; `feel.ts:150-178` regexes; `protocol:116-132` ids/labels; `Settings.tsx:573` `DangerList` (Dev mode only: `nav.ts:9`) | `decide` on and tool matches a danger id | decide true; all 6 ids on | 0 `danger` hits logged; `destructive_forced_approval` 0 | Medium: regexes are best-effort (`feel.ts` PAY matches the word "buy/charge" anywhere in tool name+command) | RULE | This list IS the owner's editable keep-ask list; surface it on the Autonomy page, add ids `invite`, `permanent-delete`, `account-security` |
| A3 | `approvals.ts:60-112` `autoReview`; `:53` `alwaysHuman`; `decisions.ts` `triage` (QUICK_SURE 0.95) | Mode `auto-review` AND `decide` off (or forced=false cases) | `autoReview.isEnabled` true; quick checks on (`decisions:gpt-6-luna`) | 6 auto_approved, 1 auto_blocked, all 2026-10-22/23 (before `decide` shipped). Last-3-owner-messages + low-risk checks worked: 5/5 `claude_code_start` tests approved, 1 correctly blocked | Low | AUTO | Keep as the engine for the "Balanced" level; never for host_*/outbound (H5 stays) |
| A4 | `loop.ts:1246` (`snap.outbound.has`), `plugins/google/index.ts:36`, `google/tools.ts:565` `OUTBOUND`, `notify/index.ts:37`, `registry.ts:223-226` `defaultPolicy`, `toolpipeline.ts:15` `surfaceOf` | Tool named in plugin `outbound[]` | Static: `gmail_send, calendar_create, calendar_rsvp`, `notify` | 11 outbound cards: gmail_send 4 (3 approved, 1 denied), calendar_create 3 (3 approved), web_fetch 4 (taint; 4 approved, all unattended). 94% approve rate | High only for gmail_send, invites | AUTO+UNDO / KEEP-ASK per call | Over-classified: no-attendee event and a push to his own phone are not "sending to others" |
| A5 | `registry.ts:220` `policy()`, `settings.toolPolicy`, `AppDetail.tsx:16,150` | Tool policy `ask` | `defaultPolicy` = `ask` for every MCP tool and every plugin `outbound` tool of a connected app | `toolPolicy` is `{}` on this install | Low | RULE | Keep as the per-tool override; level decides the default |
| A6 | `loop.ts:1303` taint; `toolpipeline` `outboundWhenTainted` (`web/tools.ts:120,130`, `vault/tools.ts:81`) | Outbound/gateWhenTainted tool after untrusted read | On | 5 `taint_forced_approval` (web_fetch 4, gmail_send 1) | Prompt-injection exfil via URL query or email body | KEEP-ASK for send/secrets; AUTO for GET with no query/body | 4/4 taint asks were unattended web_fetch, auto-expired risk; gate only when URL could carry data |
| A7 | `loop.ts:1291,1315`; `ToolDef.destructive` (`tools/types.ts:132`); users: `google/tools.ts:216,345`, `computer/tools.ts:39`, `mac/tools.ts:50`, `computer/tool.ts:177` | Hook returns true | Forced ask, ignores modes and 'Always allow' | `calendar_delete` 1 ask (approved). Shell destructive 0 | See per-tool rows | see C4, C7, D1, D10 | `destructive` conflates "recoverable" with "permanent": split them |
| A8 | `loop.ts:1310`; `checkpoint.ts:79-86` `irreversible`, `HARD_NAME` | Plan open and tool name matches `send/spend/pay/purchase/delete/charge/transfer` or outbound/destructive | Ask once | 16 plan skips, 0 plan-forced asks | Name-based: `file_delete` (Trash) and `routine_delete` look "irreversible" | AUTO | Drive from per-tool `reversible` flag, not regex on names |
| A9 | `loop.ts:1322`; `tools/types.ts:130` `skipApproval`; only user: `imessage/tools.ts:150` | Tool opts in; attended owner turn only; never tainted/child/vault | None enabled by default | 0 | Low | RULE | Right pattern; extend to unattended runs and more tools (gmail_send, calendar invites) |
| A10 | `approvals.ts:262-283` TTL; `protocol:368` 600 s; `loop.ts:1214` denials halt (3 consecutive / 10 total, unattended: 1) | Unattended ask; any denial | On | 7 of 17 cards were `unattended:true` (web_fetch 4, claude_code_start 1, box_shell 1, writes 1), all approved by the owner within TTL; `denials_stop` fired 1x (source task) | n/a | RULE | An unattended run should consult rules first and park the ask in the Inbox, never kill the run |
| A11 | strict gates: `vault/tools.ts:58`, `vault/resolve.ts:108`, `agents/exchange.ts:68` (`confirmRoute`), `claude-code/perms.ts:110`, `suggestions.ts:228` | `strict:true` | Always ask | CC Bash 3 (all approved) | See rows | see D9, D14, D12 | |
| A12 | `approvals.ts:132,240-268` Touch ID (nonce/verify, 2 min TTL, unattended denied) | Secret flagged touchid | Off unless set | 0 | n/a | KEEP-ASK | Credentials |
| A13 | `approvals.ts:175` `INLINE_SURFACES` | Inbox row actions | box_shell, writes, subagent, automation_write | 0 inline clicks recorded (`inbox_action` 1, a choice card) | Low | AUTO | Fine |
| A14 | `approvals.ts:327` `resolve('always')`; `makeRule` `:368`; `ApprovalCardView.tsx:226` | Owner clicks Always allow / turns an expired ask into rule | Flips whole surface for that Bot (not for forced cards) | 0 'always' in audit | A whole surface flips: too coarse | RULE | Change to "always allow this tool + params shape" -> RULE list |
| A15 | `settings.setHalted`, `approvals.denyAll`, `google/outbox.ts:150` | Kill switch | Owner action | n/a | n/a | KEEP-ASK (owner action) | Keep |
| A16 | `budget.ts`; `settings.budget` (owner: $10/Bot/day, $20 total, `hardStop:false`, ntfy on); `loop.maxRounds` 40; `subagentMaxRounds` 15 | Usage crosses 50/80/100% | Alert only | 4 `budget_alert`, 2 `budget_refusal` (a $5.00 cap on 10-2x, now $10), 6 `inline_budget` | Spend is money, but this is API spend not purchases | RULE | Daily cap is the standing rule; alert, no per-action ask |

### 2.2 Prompt-driven asking (not enforced by code, yet produces approvals)

| id | where | text / trigger | frequency | rec | rationale |
|---|---|---|---|---|---|
| B1 | `prompt.ts:50` | "Emails and messages are drafts; never send on your own... Ask before anything destructive: a force push, a delete outside the workspace, a purchase or payment, submitting a form, sending a secret out, or a system-level change. Decide safe reversible calls yourself. One ask_owner question with clickable options when it is risky or ambiguous." | "risky or ambiguous" is the loophole. Produced "Archive these three promotional emails?" and "Archive these additional marketing emails?" while `gmail_modify` had `standing` authorization | AUTO | Replace with the enumerated keep-ask list, drive it from `settings.assistant.danger` |
| B2 | `prompt.ts:43,41` | "Approval prompts... are stops, not obstacles", "If a tool call is denied... ask what to do" | Correct for forced cards | KEEP | Needed |
| B3 | `prompt.ts:53` | "If unsure, offer a routine and wait for a yes." | routine intent `offer` path | AUTO+UNDO | Create it, tell the owner, offer undo |
| B4 | `core/widgets.ts:90-109` `ask_owner`; `core/inbox.ts` | Model calls it. Description already says "Don't ask for confirmations you can decide yourself" | 13 calls (all `done`): 3 permission/setup, 1 reminder timing, 1 voice, 2 repo pick, 1 purpose, 1 which calendar, 1 which inbox, **3 archive/spam**. 12 `core.choice`, 1 `core.confirm` | RULE | Genuine ambiguity stays (which calendar, which repo); 3/13 were reversible-confirmations |
| B5 | `plugins/routines/index.ts:27,33` | `<notice>... Offer it with ask_owner... Do not create it unless they say yes.</notice>` | `routine_created` 23, offers unknown | AUTO+UNDO | |
| B6 | `plugins/google/index.ts:18,22` GUIDE; `gmail_send` / `calendar_create` / `calendar_rsvp` descriptions (`google/tools.ts:194,278,298`) | "Never send email or invite people without being asked", "ask the owner which one if not clear" (account) | Appropriate for sends | KEEP (send), AUTO (account: use default) | |
| B7 | `claude-code/tools.ts:68,170` | Free memory below 20%: "Ask the owner whether to start anyway... confirm:'yes'" | not observed | AUTO `[cc-terminal-autonomy]` | A resource warning, not authority |
| B8 | `tools/suggest.ts:28,54`; `suggestions.ts` accept; `Presentation` cards | `suggest{integration,agent,crew,routine,profile}`, `skill_propose` | `suggestion_created` 6, accepted 6 (100%) | RULE | Setup suggestions: 6/6 accepted; skill install stays KEEP-ASK (executable instructions) |
| B9 | `plugins/botintro/index.ts:70,82` | ask_owner scope questions, `propose_bot_profile` confirm/edit | 1 offer, 1 summary | REMOVED | The setup conversation was replaced by the four-screen first run |
| B10 | `plugins/types.ts:221` `confirm:true` -> `google/widgets.ts:251` (Send), `:278` (RSVP); `widgets/google/mail.tsx:98` | Second click on a widget action | 18 `widget_action`s | KEEP (Send), RULE (RSVP) | |
| B11 | `onboarding/flow.ts:12,186`; `onboarding/index.ts:192`; `chromeimport/index.ts:130` | One-tap "defaults" step sets every surface to `needs-approval` ("Ask me first"); Chrome import tightens `computer` | First-run default is the opposite of the principle | AUTO | Default = High autonomy |

### 2.3 Google (`plugins/google`)

Account levels: `client.ts:25-45` (`off/read/draft/full`; new accounts `READ_PERMS` at `client.ts:230`; `gmail_modify` needs `draft`; `gmail_send` needs `full`; `NEED` map `google/tools.ts:568`). This is already a per-account standing rule and must stay the real boundary; approvals should not duplicate it.

| id | where | trigger | default | frequency | risk if automated | rec | rationale |
|---|---|---|---|---|---|---|---|
| C1 | `google/tools.ts:193`; `outbox.ts:99-137` `holdSend`; `HOLD_MS` 90 s (per account `holdSeconds`) | `gmail_send` | outbound card -> approve -> 90 s hold with Cancel in Inbox (`heldItem`, `outbox.ts:169`) | 4 cards, 3 sent, 1 denied; 3 `google_sent` | Sends as owner; irreversible after hold | KEEP-ASK -> RULE | Two layers (approval + hold) for one send; keep hold as the undo, add RULE (thread reply to a thread the owner started / allowed recipient) |
| C2 | `google/tools.ts:170` `gmail_draft`; `google/widgets.ts:251` Send | draft | `write`, auto under decide | 0 tool_calls; drafts shown as `google.draft` cards | None (nothing sent) | AUTO | |
| C3 | `google/tools.ts:205-231` | `gmail_modify` archive/markRead/labels (<=50 ids) | `write:true`, `surface 'writes'`, auto under decide | 3 runs, 0 approvals, `authorizedBy standing` (e.g. 2, 1, ~10 ids). **Yet the model asked via `ask_owner` twice** | Low: labels reversible | AUTO+UNDO | Inverse = swap add/remove (needs pre-state) |
| C4 | `google/tools.ts:216` `destructive` = adds `TRASH`/`SPAM` | Trash/spam | forced ask | 0 observed | Gmail Trash is 30-day recoverable | AUTO+UNDO | Remove `destructive` hook; inverse = remove TRASH/SPAM. Permanent delete is not exposed (keep it that way) |
| C5 | `google/tools.ts:277` + `OUTBOUND:565` + `registry.ts:225` | `calendar_create` without attendees | forced ask (`outbound` + policy `ask`) | 3 cards, 3 approved | Own calendar | AUTO+UNDO | Dynamic outbound; inverse = delete event |
| C6 | same, attendees present (`sendUpdates:'all'`) | invites go out | forced ask | included above | Emails strangers as owner | KEEP-ASK / RULE | RULE: invite domains/people allow-list |
| C7 | `google/tools.ts:314` update; `:340-346` delete (`destructive:()=>true`, `sendUpdates:'none'`) | edit/delete event | update auto; delete forced ask | 1 delete card (approved) | Recoverable with a stored snapshot | AUTO+UNDO | Snapshot event JSON before change; undo = PATCH back / insert |
| C8 | `google/tools.ts:297`; `google/widgets.ts:278` | RSVP (emails organizer) | forced ask | 0 | Sends a reply as owner | RULE | e.g. "auto-decline conflicts" |
| C9 | `google/tools.ts:395-555` tasks/docs/sheets writes | writes | auto | 0 | Low; Drive keeps version history | AUTO | |
| C10 | `google/accounts.ts:144-156` perms/hold; `GoogleAccounts.tsx` | per-account Level and hold seconds | new=Read, hold 90 | 3 `google_connected` | Level is the real gate | KEEP | Onboarding should offer Read+draft |

### 2.4 Mac, messages, files, memory, routines

| id | where | trigger | default | frequency | rec | rationale |
|---|---|---|---|---|---|---|
| D1 | `mac/tools.ts:35-167` (`host_shell` shell, `host_read_file`, `host_list_directory`, `host_write_file`, `host_session_*`); daemon `daemon/src/permission.ts`; `Settings.tsx:520-545` "Always allow" danger panel; owner `settings.json localToolPermission:"always"` | Any host tool | surfaces host_* `needs-approval`; daemon `ask` (owner: `always`) | tool_call host_shell 72 (62 done, 8 error, 1 cancelled), host_read 35, host_write 1: **all `standing`**. 3 host_shell cards (before `decide`, approved). `local-exec-audit.jsonl`: 95 exec + 5 ls + 100 imsg, all `standing` | AUTO (+ KEEP-ASK on `dangerHit`/`destructive` shell) | Two independent gates (server + daemon) both set to allow already |
| D2 | `imessage/tools.ts:134-160` `messages_send`; `recipients.ts` `withoutAsking`; `outbox.ts` HOLD 90 s; `MessagesView.tsx`; daemon `permission.ts` `send-message` needs human-approved frame even on `always` | Text a person | ask unless listed recipient with `withoutAsking` (attended turns) | `imsg` standing 100 in local-exec (reads) | RULE (exists) | Best model of a standing rule in the codebase; copy it |
| D3 | `notify/index.ts:11,37` | `notify` tool: push to owner's own phone | `outbound` -> forced ask | 0 calls | **AUTO** | Not a send to others; remove from `outbound[]`. Has its own rate limit (`push` 'limited') |
| D4 | `files/tools.ts:260-346` (`file_create/edit/move/delete`), `files/disk.ts` (`.history` 60 versions, `.trash` TRASH_DAYS) | file ops | No `write` flag: ungated | file_* 10 reads | AUTO | Already the target design: versioned + Trash |
| D5 | `canvas/tools.ts`, `tools/documents.ts:15`, `memory/index.ts:52` (guard `OWNER_REFUSAL` when tainted), `optmem` | create/edit | ungated | write_document 5, memory_note 13, canvas ~15 | AUTO | |
| D6 | `tools/routines.ts:33,58,86` (`automation_write`); `scheduler.ts`; `suggestions.ts:225 createRoutine` gate | routine create/update/delete | auto under decide | `routine_created` 23, updated 6; 6 gated calls all `standing` | AUTO+UNDO | Inverse = delete/recreate. Add `gateWhenTainted` on create/update (a routine is persistent prompt injection) |
| D7 | `mcp/servers.ts:200` `write:true`; `registry.ts:225` default `ask`; `AppDetail.tsx` policy segmented control | any MCP tool | `ask` | 0 | RULE | Once the server's tool hash is approved (D8), default `allow` for its read-only-annotated tools |
| D8 | `mcp/servers.ts:254-269`, `mcp/index.ts:44`, `ConnectMcpDialog.tsx`; `packages/store.ts:135 install`, `packages/index.ts:78` (hash echo) | connect MCP / install plugin package | owner review | owner action | KEEP-ASK | Supply chain; owner-initiated and one-time |
| D9 | `vault/tools.ts:58-61` `vault_request`; `vault/resolve.ts:105-116` `vault_use` (`useWithoutAsking` per secret = a RULE already); `Touch ID` | secrets | strict ask unless `useWithoutAsking` and not tainted/child | 0 | KEEP-ASK | Credentials |
| D10 | `computer/tool.ts:163,177-178`; `computer/tools.ts:36-39` box_shell; `computer/handoff.ts:13` `request_handoff`; `ScreenCard.tsx:41` takeover confirm | Bot screen actions; sensitive clicks; handoff | `computer` mode `needs-approval` (inert), `_sensitive` login/payment/send forced | 55 `display_view`, 17 `display_control`, 2 `display_input`; 5 `computer.delivered` widgets; box_shell 59 `standing` + 1 approval (unattended) | AUTO; sensitive clicks KEEP-ASK; handoff KEEP (a real human-only need) | |
| D11 | `chromeimport/logins.ts:33-37`, `chromeimport/index.ts:130`, `ChromeImport.tsx:21,40,47` | Import Chrome logins | Keychain dialog + `authorizedBy:'approval'` | 3 `chrome_origins` approvals | KEEP-ASK | Credentials |
| D12 | `claude-code/perms.ts` (modes `ask/auto/allowed`, `skipPermissions`) `[cc-terminal-autonomy]`; `codex/run.ts:14-32` (`sandboxFor`, bypass only on `skipPermissions`); `cursor/run.ts` (`--force`); `claude-code/tools.ts` 6 `write:true` | CC SDK `canUseTool` -> strict gate | `mode:'ask'`, `skipPermissions:false` | claude_code.Bash 3 cards (approved); `claude_code_start` 12 calls (8 done, 1 denied, 1 error) 6 auto-reviewed; `code_merge` 3; `claude_code_merge` auto-approved 1 | `[cc-terminal-autonomy]` | Do not edit; just ensure the level maps to `CodePermissions.mode` via one setter |
| D13 | `tools/task.ts:148-201`, protocol `TOOL_SURFACES` | `task`, `spawn_subagent` | `subagent` always-allow | 41 `subagent` tool_calls, all `standing` | AUTO | |
| D14 | `agents/exchange.ts:7-42` BOT_MSG limits (maxHops 3, per-Bot/total rate), `:62-72` `confirmRoute` (strict card only when concierge = `suggest`); `crew/concierge.ts`; owner `crew.concierge:'auto'` | Bot-to-Bot messages | limits on; concierge `auto` | `bot_message` 2 | Limits KEEP (loop safety); Suggest-card AUTO | |
| D15 | `crew/floor.ts:10` `LIMITS {botMsgs:16, perBot:6, ms:300000}`, `:112-115` cost/budget brakes, `settings.crew {costCapUsd:1, botHourlyUsd:5, botGlobalHourlyUsd:10}`; Inbox "paused (budget)" `floor.ts:159` | Crew thread runaway | pause + "say continue" | `crew_brake` 1 (per-bot, $0.029) | RULE | Cap is the rule; resume automatically while under the daily total |
| D16 | see A16 | | | | | | |
| D17 | `heartbeat.ts:12` `HEARTBEAT_TOOLS` (6 read-only tools); `triage` gate `heartbeat.ts:123` | Idle heartbeat | read-only | `heartbeat` audit rows ~few | KEEP | Proactive turns have no authority to act; fine |
| D18 | `plugins/proactive/*` ("Never sends or books anything", Inbox digest, active hours) | nudges | on | `proactive_held` 18 | KEEP | Nudges, not actions |
| D19 | `devices/index.ts` pairing (5-min code, per-IP limiter), revoke | pair phone | owner action | `device_paired` 2, `device_revoked` 1 | KEEP-ASK | Security-sensitive account change |
| D20 | `cfg`/`local-exec` supervisor; `halted` | | | | KEEP | |
| D21 | `daemon/src/permission.ts:19-34`; `desktop/src/main/local-settings.ts`; `Settings.tsx:520` | host exec/ls/imsg | `ask`; sends need human frame regardless | Owner is on `always` | KEEP, folded into level | |

### 2.5 Desktop / iOS UI approval surfaces

| id | where | what | rec |
|---|---|---|---|
| UI1 | `entries/ApprovalCardView.tsx:155,176,219-227` (Approve ⌘↵, Deny Esc, Always allow, edit-before-approve) ; `ApprovalCard.tsx`; `present.ts` | The approval card itself | Keep component; card volume drops |
| UI2 | `entries/WidgetCard.tsx`, `widgets/core/index.tsx` (choice/confirm), `widgets/google/*` | ask_owner cards, mail/agenda actions | Keep |
| UI3 | `Inbox` approval rows (`approvals.ts:273`), `ios/Boathouse/Views/Chat/ApprovalCardView.swift`, `Parity/InboxView.swift`, `BoathouseKit/ApprovalButtons.swift`; ntfy "needs approval" push (`claude-code/perms.ts:117`, `devices/rules.ts:14`) | Phone/Inbox approvals | Keep; fewer pings |
| UI4 | `Settings.tsx:47-62` pages; `Settings.tsx:145` General > Autonomy; `:167` page `approvals` = ApprovalSection + DangerList + Corrections + AutoReview; `lib/nav.ts:9` `ADVANCED_PAGES` hides it unless Dev mode; `AppDetail.tsx:16` per-tool policy; `GoogleAccounts.tsx`; `MessagesView.tsx`; Claude Code app permissions | Where the owner configures approvals today: five places, three hidden behind Dev mode | Collapse (sec. 4e) |
| UI5 | `window.confirm`: `SettingsMemory.tsx:35` delete memory; `RightPane.tsx:279` reset box; `BotEditor.tsx:33,180` warn/delete Bot; `Lists.tsx:132,135,186` webhook secret/delete routine; `ScreenCard.tsx:41` take screen; `ChromeImport.tsx:21,40,47`; `Settings.tsx:543` danger panel | Owner-initiated confirms | KEEP for Bot delete/Chrome logins/reset; delete routine, delete memory -> undo toast (AUTO+UNDO) |

---

## 3. Usage stats

Queries run (read-only; `secrets.key` untouched). Window 2026-10-20 20:08 to 2026-10-25 13:26 (audit.jsonl 2,144 rows; `entries` 1,800ish).

```
python3: parse audit.jsonl; Counter by kind, by tool_call.authorizedBy/status/surface/source
sqlite3 -readonly server.db "select json_extract(data,'$.surface'), json_extract(data,'$.status'), count(*) from approvals group by 1,2"
sqlite3 -readonly server.db "select kind,count(*) from entries group by 1"
sqlite3 -readonly server.db "select json_extract(data,'$.body.surface'),json_extract(data,'$.body.status'),json_extract(data,'$.body.decidedBy'),count(*) from entries where kind='approval' group by 1,2,3"
sqlite3 -readonly server.db "select json_extract(data,'$.body.pluginId')||'.'||json_extract(data,'$.body.type'), json_extract(data,'$.body.state'), count(*) from entries where kind='widget' group by 1,2"
sqlite3 -readonly server.db "select ... from entries where kind='widget' and pluginId='core'"   -- ask_owner titles
python3: join approval_requested/approval_decided by approvalId for latency
python3: agents.data -> approvalModes overrides; settings row -> approvalModes/assistant/autoReview/toolPolicy/crew/budget
```

**Settings now** (server.db `settings`): approvalModes host_shell/host_read/host_write/box_shell/automation_write/subagent = `always-allow`; outbound = `needs-approval`; writes = `auto-review`; computer = `needs-approval`. `assistant {decide:true, danger:[all 6]}`, `autoReview {isEnabled:true, rules:[]}`, `quickChecks {enabled, decisions:gpt-6-luna}`, `toolPolicy {}`, `crew {costCapUsd:1, concierge:auto, botHourly:5, global:10}`, `budget {10/Bot, 20 total, hardStop:false, ntfy:true}`, `loop.maxRounds 40`. No per-Bot `approvalModes` overrides. Desktop `settings.json`: `localToolPermission:"always"`, `devMode:false`.

**Tool calls**: 710 audit `tool_call` rows. 248 carry a surface (i.e. were policy-gated): host_shell 72, box_shell 59, subagent 41, host_read 35, writes 23, outbound 11, automation_write 6, host_write 1. By `authorizedBy`: standing 676, approval 13, auto-review 6, owner 1, none 14. Status: done 665, error 35, cancelled 9, denied 1. By source: user 402, task 294, routine 11, agent 3.

**Human approvals actually requested: 17** (`approval_requested`), in ~5 days, i.e. 17/248 = 6.9% of gated calls (5.2% via the tool_call rows alone). Outcome: 16 approved, 1 denied (a `gmail_send`) = 94% approve. Latency to answer: median 11 s, p90 47 s, max 83 s (n=17). By tool: web_fetch 4 (taint, all unattended), gmail_send 4 (3 sent), calendar_create 3, claude_code.Bash 3, calendar_delete 1, claude_code_start 1, box_shell 1 (unattended). Unattended cards: 7/17 (expiry TTL 10 min). `denials_stop` 1.

**Before/after `decide` (it landed 2026-10-24 14:22)**: before, 13 cards (gmail_send 4, calendar_create 1, calendar_delete 1, web_fetch 1, claude_code 3...); after, 6 cards (calendar_create 2, web_fetch 3, box_shell 1, claude_code.Bash 1) plus **79 `approval_skipped{decide}`** and 15 `plan` skips. Asks that remain after `decide` are overwhelmingly forced ones: outbound (calendar_create no attendees), taint (web_fetch).

**Auto-review**: 6 `auto_approved` + 1 `auto_blocked` (all 10-22/23, `claude_code_start`/`claude_code_merge`), 0 since `decide` shipped.

**Model-initiated asks**: `ask_owner` 13 tool_calls (all `done`), 12 choice + 1 confirm widget. 3/13 were archive/spam: "Archive these three promotional emails?" (answered "Archive all three"), "Archive these additional marketing emails?" (still open), "Do you mean empty Gmail's Spam folder?" (open). `gmail_modify` itself ran 3x with `standing` auth and never needed an approval: the cards were pure prompt-driven friction. Other cards: 10 `done`, 3 `active` (stale, still waiting). Suggestions: 6 created, 6 accepted.

**Google**: `gmail_send` tool 4 (3 done, 1 cancelled); `google_send_queued` 3, `google_sent` 3; `gmail_modify` 3; `calendar_create` 3 (3 approvals); `calendar_delete` 1 (1 approval); `calendar_update/rsvp` 0. Widgets: `google.email` 38, `google.agenda` 31, `google.event` 3, `google.tasks` 2.

**Other**: `crew_brake` 1, `budget_alert` 4, `budget_refusal` 2, `inline_budget` 6, `taint_forced_approval` 5, `destructive_forced_approval` 0, `routine_created` 23, `proactive_held` 18, `widget_action` 18, `local-exec` 200 events all `standing` except 3 `chrome_origins` approvals.

Takeaways: (1) after `decide`, the tool layer is already nearly approval-free; (2) the remaining friction is **misclassified outbound/taint cards** and **model-authored confirmations**; (3) 94% approve rate and median 11 s: each avoided card saves little time but breaks unattended runs (7/17 were unattended).

---

## 4. Phase 2 implementation plan (smallest changes, file-level)

### (a) Make defaults match the recommendations

1. **One level, defaulted High.** Add `autonomy: 'high' | 'balanced' | 'careful'` to `Settings` (`protocol/src/index.ts` Settings interface ~l.84-110, `DEFAULT_SETTINGS` l.272 -> `'high'`). `server/src/settings.ts`: add `autonomy: z.enum([...])` to `patchSchema` (l.19) and merge in `get()`/`put()`. Add `applyAutonomy(level)` to `SettingsStore` that sets in one place: `high` = `assistant.decide:true` + current `danger` list, modes `always-allow`; `balanced` = `decide:true` + `writes`/`outbound`=`auto-review`; `careful` = `decide:false` + all `needs-approval`. `onboarding/flow.ts:186 autonomyPatch` and `onboarding/index.ts:192` call it with `'high'`; relabel `AUTONOMY_LABEL` (`flow.ts:12`). `chromeimport/index.ts:130`: keep the `computer` tightening only for the credential case (KEEP-ASK), but note it is inert while `decide` is on, so route through `destructive` for `_sensitive` (already so).
2. **Per-call outbound.** `tools/types.ts`: add `ToolDef.outboundIf?(input): boolean`. `loop.ts:1246`: `const outbound = (snap.outbound.has(u.name) && (def?.outboundIf?.(input) ?? true)) || ...`. `registry.ts:223-226 defaultPolicy`: apply the same (policy `ask` for an `outbound` tool only when `outboundIf` allows... needs input; simplest is to make `defaultPolicy` ignore `outbound[]` and let the loop's `outbound` force the ask, since `outbound` already forces). `google/tools.ts`: `calendar_create.outboundIf = (i) => strs(i.attendees).length > 0`; `gmail_send` always true. Remove `'notify'` from `notify/index.ts:37 outbound`.
3. **Split recoverable from permanent.** `google/tools.ts:216` delete the `destructive` line on `gmail_modify` (TRASH/SPAM recoverable); `:345` `calendar_delete` drop `destructive: () => true` once undo (d) lands. Keep `destructive` for `isDestructive` shell and computer sensitive clicks. `checkpoint.ts:79-86 irreversible()`: replace `HARD_NAME` with `def.irreversible ?? (outbound || destructive)` so `file_delete`/`routine_delete` stop asking inside plans.
4. **Web taint gate.** `web/tools.ts:120,130 outboundWhenTainted`: add `taintGate?(input): boolean` returning true only if the URL has a query string, fragment, or body (data can ride out); GET-only plain URLs run. Loop change at `loop.ts:1246` reads it.
5. **Standing rules usable unattended.** Extend `ToolDef.skipApproval` doc/behavior (`tools/types.ts:126-130`, `loop.ts:1322`): add optional `rule?(input, c): boolean` that is consulted for every `source` (not only `'user'`), still never past `tainted`, `child`, `vault`, `blocked`. Implement for `gmail_send` (reply in a thread the owner already sent in, or recipient in an allow-list modeled on `imessage/recipients.ts` `withoutAsking`) and `calendar_create` (all attendees in allow-list). Store rules in the same `allowInstructions`/`recipients` collections.
6. **Don't halt unattended runs.** `loop.ts:1214`: for `source !== 'user'` a TTL expiry should park the ask in the Inbox and continue other work instead of `denials_stop`; `approvals.ts:283` expiry path -> keep `inbox` item (`approval:<id>`) open via `makeRule` (already exists) instead of retracting.
7. **Routines.** `tools/routines.ts:33,58,86`: add `gateWhenTainted: true` (persistent prompt injection) while making them otherwise AUTO.

### (b) Stop the model emitting "Archive these emails?" cards

- `prompt.ts:50` replace with:
  `- Act, then tell. For anything reversible and in scope (archive, label, mark read, trash, draft, edit or delete your own calendar events, create files, notes, routines, tasks) do it without asking and finish with one line saying what you did; it can be undone. Never ask "should I...?" or show a confirm card for these. Ask the owner (one ask_owner) only for: money or payments, sending or inviting as the owner (unless a rule allows it), permanent deletion, passwords and keys, security or account changes, or when you truly cannot tell what they want.`
  Source the bullet from `settings.assistant.danger` via `PersonaExtras` (`prompt.ts:56`) so Settings controls the text (append a "keep-ask" line after the cache breakpoint at `prompt.ts:96` to preserve prompt cache).
- `prompt.ts:53`: drop "If unsure, offer a routine and wait for a yes" -> "Create a clear routine yourself and say so."
- `core/widgets.ts:91` `ask_owner` description: add "Never use it to confirm an archive, label, trash, draft, calendar or file change." Add a server guard in `askOwner.run` (`core/widgets.ts:101`): under `autonomy:'high'`, a `confirm`-type card whose title matches `/^(archive|trash|label|mark|move|delete|clean|file|save|create|schedule|update|add|remove)\b/i` returns the tool error `"Reversible and in scope: do it now, then say what you did."` (no card). Cheap, deterministic backstop.
- `plugins/routines/index.ts:27,33`: for `intent.action==='offer'` create it (as `'create'` does at l.32) and note it, instead of "Offer it with ask_owner".
- `plugins/google/index.ts:18` GUIDE: add "Archive, label, mark read, trash, edit your own calendar: just do it and report" next to the existing send/invite rule. `claude-code/tools.ts:68,170`: warn-and-proceed `[cc-terminal-autonomy]`.
- Update `snapshot.golden.json` (prompt text appears at its lines ~589/1146) and respect `promptbudget.test.ts` (already over 15k, pre-existing).

### (c) Prompt behavior: act, then one line with undo
Covered by the `prompt.ts:50` text above. Add to the persona tool results: tools with `undo` (d) append `\n(Undo: available N min)` to the tool output so the model's one-line summary can mention it.

### (d) Undo affordance + activity log: reuse what exists
Existing pieces (do not rebuild):
- `audit.ts` `Audit.log` + `closeCall` (`toolpipeline.ts:34`) already records every tool call with `authorizedBy`; `pages/Activity.tsx` (`api.audit`, Settings > Activity) already lists them.
- `eventline.ts eventLine()` writes "system line" chat entries with an `open` link (used for "Saved a memory", `toolpipeline.ts:37-40`): this is the "one-line report".
- `ctx.inbox.publish` with `actions[]` + plugin `inbox.act` (`inbox.ts`, `plugins/types.ts:172`): this is how Gmail's "Cancel send" works (`google/outbox.ts:169-179`, `google/index.ts` `inbox:{act}`) and how approvals get inline buttons. It is the existing undo-button pattern.
- `runOwnerTool` (`toolpipeline.ts:68`) runs any tool as an audited owner click: use it to execute the inverse.
- `checkpoint.ts rememberEffect` ledger of side effects per plan; files `.history`/`.trash`; Gmail 90 s hold.

Changes:
1. `tools/types.ts`: `ToolDef.undo?(input, output, c): { label: string; tool: string; input: Record<string, unknown>; ttlMin?: number } | undefined`. For pre-state, optional `snapshot?(input, c): Promise<unknown>` run in `prepare` stage.
2. `loop.ts` after a successful run (where `closeCall` is called, near `loop.ts:1359-1380`): when `authorizedBy` is `standing`/`auto-review` (not an approved card) and `def.undo` returns a record, `ctx.tx.update(entryId, { undo: { ...rec, expiresAt, done:false } })`, `ctx.inbox.publish({ id: 'undo:'+entryId, pluginId: owner, kind: 'info', title: 'Did: <summary>', actions:[{id:'undo',label:'Undo'}], href: chat/... })`, `ctx.audit.log('tool_undoable', ...)`; a sweep (reuse `google/outbox.ts` `setInterval` pattern, or `scheduler.ts`) retracts expired ones.
3. `plugins/core/inbox.ts` (the "inline actions of core items" handler): add `undo:` case -> `runOwnerTool(ctx, { t: targetOf(...), plugin, tool: rec.tool, input: rec.input })`, mark `done`, audit `tool_undone`. `http.ts` add `POST /api/undo/:entryId` for the chat card button.
4. `protocol/src/index.ts` (tool_call `EntryBody`, ~l.820): add `undo?: { label: string; expiresAt: number; done?: boolean }`. Renderer `entries/ToolCard.tsx`: show "Undo" until expiry. iOS `ToolCard` mirror (parity, `docs/ios-parity.md`).
5. First `undo` implementations (all inside existing files): `google/tools.ts` `gmail_modify` (snapshot labels with `format=minimal` for <=50 ids, inverse `batchModify`), `calendar_create` (delete), `calendar_update`/`calendar_delete` (GET before; PATCH/insert back), `tools/routines.ts` create/update/delete. Files and Gmail send already have Trash/history/hold: surface them through the same Undo UI only if cheap.
6. Activity: `Activity.tsx` add a filter "Automated actions" = `kind=tool_call && authorizedBy in (standing, auto-review) && write` and show the Undo button on those rows. Optionally batch several undoables from one turn into one `eventLine` ("Archived 14 emails. Undo").

### (e) One Settings > Autonomy page (reuse)
- `Settings.tsx:47-62` `PAGES`: rename id `approvals` -> `autonomy` ("Autonomy", icon `check`); `lib/nav.ts:9` remove it from `ADVANCED_PAGES`; add `approvals: 'autonomy'` to `ALIASES` (`nav.ts` ~l.27) so deep links keep working; position it second (after General) and remove the General-page `Autonomy` select (`Settings.tsx:145,314`) or make it a link.
- Contents (all reuse): (1) Level select (`High autonomy` default / `Balanced` / `Ask me first` / `Custom`), writes `settings.autonomy` and calls the server `applyAutonomy`; (2) "Always ask me before" = existing `DangerList` (`Settings.tsx:573`) with extended `DANGER_IDS`/`DANGER_LABELS` (`protocol/src/index.ts:116-125`): add `invite` (calendar with attendees, RSVP), `permanent-delete`, `account-security`, `cost` (daily cap over); (3) "Standing rules" = existing `AutoReview` editor (`Settings.tsx:625-646`, `allowInstructions`, backed by `makeRule` `approvals.ts:368`) plus links to Messages allowed recipients (`MessagesView.tsx`) and Google accounts (`GoogleAccounts.tsx`); (4) Dev mode only: the 9 per-surface selects (`ApprovalSection`, `Settings.tsx:556`), Corrections, quick checks. Apps tab per-tool Allow/Ask/Block (`AppDetail.tsx:16`) stays as the override.
- iOS: add the level picker to `ios/Boathouse/Views/Settings/AppSettingsSheet.swift` after desktop lands.

### Order of work and tests
1. (a1, a2, a3, b) smallest user-visible win: dynamic outbound, drop `destructive` on trash, prompt text, `ask_owner` guard. Tests: `approvals.test.ts`, `google-hardening.test.ts`, `google-perms.test.ts`, `snapshot.golden.test.ts` (regenerate), `quickchecks.test.ts`, `onboarding.test.ts`.
2. (d) undo ledger + `gmail_modify`/`calendar_*` inverses; then remove `destructive` on `calendar_delete`.
3. (e) Autonomy page + `applyAutonomy`; migrate stored `approvalModes`/`assistant` into `autonomy` (`custom` when they differ).
4. (a5, a6) standing rules unattended; then iOS parity.

Not touched by this plan (`cc-terminal-autonomy`): `plugins/claude-code/perms.ts`, `destructive.ts`; only a read-only note that `Settings.autonomy` should later map onto `CodeConfig.permissions.mode`.

### Architecture constraints (app/CLAUDE.md)
- Keep feature names out of `loop.ts`/`prompt.ts`/`http.ts`: the undo ledger is a generic `ToolDef.undo` hook plus a generic `POST /api/undo/:entryId`; per-tool inverses live in plugin files (`google/tools.ts`, `tools/routines.ts`). Gmail/calendar wording in the prompt belongs in the google plugin `guide` (`google/index.ts:18`), not `prompt.ts`; `prompt.ts` keeps only the generic act-then-tell rule.
- The Autonomy page should register through the Settings page registry, not a hard-coded import.
- The power-user switch is called "Dev mode" in current copy (memory: renamed from Tweaker in PR #138); CLAUDE.md still says Tweaker.
- Per-PR QA: scoped spec at `packages/desktop/e2e/pr/<slug>.spec.ts`, `pnpm typecheck && pnpm test:scoped`.

## 5. Phase 2 status

Slices: A = `6b38d22c` (defaults, per-call outbound, recoverable deletes, prompt), B = `473672e3` (Undo + Activity Automated filter), C = Settings > Autonomy page (this commit). "Not changed" rows say why.

| Approval point | Before | After (what the code does now) |
|---|---|---|
| A1 Surface modes | 9 selects, inert when `decide` on | `Settings.autonomy` (`high` default / `balanced` / `careful`); PUT applies `autonomyPatch(level)`. The Settings > Autonomy page shows one select and "Custom" when modes drifted (`displayedAutonomy`); per-surface selects are Dev mode only on that page. |
| A2 `decide` + danger list | 6 ids, Dev-mode UI | Page section "Always ask me before" (all users). Ids added: `permanent-delete` (tool `irreversible()`), `account-security` (device pair/revoke, password/2FA/token tools); `secrets` now also catches `vault_request/http/use/reveal`. Default = every id; stored lists are kept as they are. No tool declares `irreversible` yet, so `permanent-delete` is inert until one does. |
| A3 Auto-review / quick checks | Only when `decide` off | Unchanged: engine for the Balanced level. Allow/block rules editor sits under "Standing rules". |
| A4 Static `outbound` set | Whole-tool forced card | Done: `ToolDef.outboundIf`; `calendar_create` outbound only with attendees; `notify` no longer outbound. |
| A5 `toolPolicy` per tool | MCP/app writes default `ask` | Not changed: stays the explicit override (Apps tab). |
| A6 Taint gate | Every outbound after untrusted read | Done for fetch: `web` `taintGate` fires only for URLs with query/fragment/credentials. Send-as-owner and secrets still gated. |
| A7 `destructive` forced ask | Trash/spam, calendar delete | Done: `gmail_modify` TRASH/SPAM and `calendar_delete` no longer `destructive` (30-day recovery). Shell and computer sensitive clicks unchanged. |
| A8 Plan gate `irreversible()` | By tool name | Done: uses `def.irreversible`, else outbound/destructive; name regex removed. |
| A9 `skipApproval` allow-lists | iMessage recipients, attended only | Not changed (deferred): a rule hook usable for unattended runs is not built. The page links to Messages allowed recipients and Google accounts. |
| A10 Unattended TTL / denial halt | 1 denial ends a routine | Not changed (deferred with A9): needs the unattended rule hook first. |
| A11 Strict gates | Vault, concierge Suggest, CC perms | Vault unchanged. CC perms are owned by `cc-terminal-autonomy` (merged PR #205), not touched here. Concierge Suggest unchanged. |
| A12 Touch ID cards | Vault secrets | Not changed: KEEP-ASK by design. |
| A13 Inbox inline Approve/Deny | 4 low-risk surfaces | Not changed. Rarer in practice; Undo items also publish to the Inbox. |
| A14 "Always allow" / make rule | Flips whole surface | Not changed (deferred with A9: needs per-kind rules). |
| B1 Prompt "ask before destructive" | Model asks anyway | Done: act-then-tell text in `prompt.ts`. Keep-ask list text is not yet sourced from `assistant.danger`. |
| B2 "Offer a routine and wait" | Offer + wait | Done: `routines` notice creates and tells. |
| B3 `ask_owner` cards | 3 of 13 were "Archive these?" | Done: tool description + server guard for reversible confirm cards under High. |
| B4 Routine offer notices | Offer + wait | Done (see B2); `routine_create` has Undo. |
| B5 Widget second-click confirm | Draft Send, RSVP | Not changed: send keeps its 90 s hold; RSVP rule deferred with A9. |
| B6 `suggest` / `skill_propose` | Accept/Dismiss | Not changed. |
| B7 Onboarding default | "Ask me first" | Done: onboarding applies `autonomyPatch('high')`, label "High autonomy". |
| B8 CC low-memory confirm | Ask | Not changed: owned by `cc-terminal-autonomy` (PR #205). |
| C1 `gmail_send` | Outbound card + 90 s hold | Not changed: KEEP-ASK; hold stays as the undo. |
| C2 `gmail_draft` | auto | Not changed. |
| C3 `gmail_modify` archive/read/label | auto | Done: Undo (inverse label set; no pre-state snapshot). |
| C4 `gmail_modify` TRASH/SPAM | forced ask | Done: auto + Undo (see A7). |
| C5 `calendar_create`, no attendees | forced ask | Done: auto + Undo (delete by id). |
| C6 `calendar_create`, attendees | forced ask | Not changed: still asks; no undo (invites already sent). |
| C7 `calendar_update` / `delete` | update auto, delete ask | Delete no longer forced (A7). Undo for update and delete is deferred: needs a pre-state GET. |
| C8 `calendar_rsvp` | forced ask | Not changed (rule deferred with A9). |
| C9 tasks/docs/sheets writes | auto | Not changed. `docs_append` Undo not built. |
| C10 Google per-account level | New account = Read | Not changed; page links to Google accounts. |
| D1 `host_*` Mac tools | auto | Not changed; `dangerHit` still guards shell. |
| D2 iMessage send + recipients | Ask unless allowed | Not changed; page links to Messages allowed recipients. |
| D3 `notify` | forced ask | Done (A4). |
| D4 / D5 Files, canvas, memory | Ungated | Not changed. |
| D6 routines create/update/delete | auto | Undo for create and pause/resume. Taint gate (`gateWhenTainted`) not added. |
| D7 MCP tools | write + ask | Not changed (per-server rule deferred with A9). |
| D8 MCP connect / install review | Owner review | Not changed (KEEP-ASK). |
| D9 Vault | Strict | Not changed; `vault_*` now also counts as `secrets` on the danger list. |
| D10 Computer use | Sensitive clicks forced | Not changed. |
| D11 Chrome import | Keychain dialog | Not changed. |
| D12 Coding CLIs | CC strict; Codex bypass | Not changed: `cc-terminal-autonomy` (PR #205). |
| D13 `task` / subagents | always-allow | Not changed. |
| D14 Concierge Suggest / hop limits | Asks per route | Not changed. |
| D15 Crew brakes | Soft stop | Not changed. |
| D16 Budget caps | Alert-only | Removed later: Tabs has no spending limits, and crews no cost cap (D15). |
| D17 / D18 Heartbeat, proactive | Read-only / never sends | Not changed. |
| D19 Devices pairing | Owner action | Not changed; now on the `account-security` danger id by tool name. |
| D20 / D21 Kill switch, local daemon | Owner | Not changed. |
| E1 Renderer `confirm()` dialogs | Native confirm | Not changed (owner-initiated). |

iOS: no level picker. `AppSettingsSheet.swift` only holds app-local settings (voice, appearance), not the server `Settings`, so adding one needs new model plumbing and a compile check. Deferred.
