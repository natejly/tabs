# Claude in Chrome: research notes for Boathouse browser control

Researched 2026-10-25 from public docs, help-center articles and Anthropic blog posts. Anything not sourced is marked **Unknown**. Anthropic renamed the product from "Claude for Chrome" to "Claude in Chrome", and the help center now uses both names.

## Sources

- [S1] Claude Code docs, "Use Claude Code with Chrome": https://code.claude.com/docs/en/chrome
- [S2] Help center, "Claude in Chrome permissions guide": https://support.claude.com/en/articles/12902446
- [S3] Help center, "Getting started with Claude in Chrome": https://support.claude.com/en/articles/12012173-getting-started-with-claude-in-chrome
- [S4] Help center, "Using Claude in Chrome safely": https://support.claude.com/en/articles/12902428-using-claude-in-chrome-safely
- [S5] Launch blog, "Piloting Claude for Chrome" (Aug 2025, with later rollout updates): https://claude.com/blog/claude-for-chrome
- [S6] Anthropic research, "Mitigating the risk of prompt injections in browser use": https://www.anthropic.com/research/prompt-injection-defenses
- [S7] Blog, "Claude in Chrome is generally available": https://claude.com/blog/claude-in-chrome-generally-available
- [S8] Simon Willison's commentary on the pilot: https://simonwillison.net/2025/Aug/26/piloting-claude-for-chrome/
- [S9] First-hand: the `claude-in-chrome` MCP tool schemas exposed to this Claude Code session (2026-10-25).

## What it does

| Capability | How (per source) |
|---|---|
| Side panel chat | Opens from the toolbar icon. Claude "sees what's on the page and can act on it". It defaults to "Automatically approve" and pauses when something needs approval [S3]. |
| Tab control | The `tabs` permission lets it open, close and switch tabs [S3]. MCP tools: `tabs_context_mcp`, `tabs_create_mcp`, `tabs_close_mcp`, `switch_browser`, `select_browser` [S9]. |
| Dedicated tab group | Tabs Claude opens go into "a separate, differently colored group" via `tabGroups` [S3]. Claude Code keeps one group per session and closes it on `/clear` [S1]. Every page tool takes a `tabId` that "must be a tab in the current group" [S9]. |
| Screenshot, click, type, scroll | Done through the `debugger` permission ("clicking buttons, typing text, and taking screenshots") [S3]. The MCP `computer` tool has these actions: left/right/double/triple click, type, key, scroll, scroll_to, drag, hover, zoom, wait and screenshot, all in viewport pixels or by element `ref` [S9]. |
| Read page / DOM / a11y tree | Uses the `scripting` permission ("read text on webpages") [S3]. `read_page` returns "an accessibility tree representation" with `ref_N` ids and an optional interactive-only filter. `get_page_text` returns the page text. `find` takes a natural-language query and returns up to 20 refs [S9]. |
| Forms | `form_input` sets a value by ref. `file_upload` and `upload_image` handle upload fields [S1][S9]. |
| Navigation | `navigate(url \| back \| forward)` [S9]. |
| Dev tools | Reads console errors, network requests and DOM state [S1][S3]. |
| Other | GIF recording, saved shortcuts ("/") and scheduled shortcuts [S1][S3]. |

## Permission model

- **Modes** [S2]: *Manually approve* (formerly "Ask before acting") asks before each action. *Automatically approve* is the default: a safety check reviews each step and pauses when needed. *Skip all approvals* (formerly "Act without asking") skips the checks.
- **Per-site** [S2]: a "New permissions required" prompt offers *Allow this action* (one step), *Always allow actions on this site*, or *Decline*. Approved sites are listed under "Your approved sites" in extension settings, where they can be revoked and the history reviewed.
- **Always asks, even on an allowed site** [S2]: downloading a file, entering potentially sensitive information, granting authorizations, and changing permission settings.
- **Never does** [S2][S4]: purchases or financial transactions, creating accounts, handling card or ID data, untrusted downloads, permanent deletions, trades, CAPTCHA bypass, and "completing instructions from emails or web content".
- **Site categories** [S4][S5]: adult and pirated-content sites are blocked. It asks before accessing financial sites. Anthropic advises a separate profile for banking, health and government sites. Team and Enterprise admins can set allow and block lists [S5][S7].
- **Claude Code** [S1]: site permissions are inherited from the extension. The Claude Code prompt reads "Claude in Chrome wants to…" and can allow all actions on that site for the session. In auto mode, if the auto-mode classifier approves a call, the extension's per-site check is skipped for that call.
- **Action summaries** [S9]: click, type and key calls carry an `action_summary` field ("state the effect only… no passwords") that the approval UI and classifier can show.

## Prompt-injection defenses

- **Measured risk**: the pilot's red team ran 123 cases across 29 scenarios. Attack success fell from 23.6% to 11.2% with the launch mitigations, and a browser-specific challenge set fell from 35.7% to 0% [S5]. Against an adaptive best-of-N attacker, Opus 4.5 with the improved safeguards scored 1.4% [S6]. The GA post reports 0 successes for current models with probes plus the action classifier, and 0.3% for one model [S7]. Simon Willison argued that 11% is still catastrophic [S8].
- **Mechanisms**:
  1. RL training on injected web content [S6][S7].
  2. Probes and classifiers that scan every tool result (page content) before Claude acts. They flag hidden text, manipulated images and deceptive UI, then make Claude suspicious or ask the user [S6][S7].
  3. An **action classifier** that compares each action (navigate, type, …) with the user's original request and blocks mismatches. It is the same mechanism as Claude Code auto mode [S7].
  4. Confirmations for high-risk actions (publishing, purchasing, sharing personal data) [S5].
  5. Site permissions and blocked categories [S5].
  6. A system prompt covering sensitive data [S5].
- **Attack vectors Anthropic names**: hidden form fields in the DOM, URL text, tab titles, and a phishing email that asked for the inbox to be deleted [S5].
- **User guidance**: start with trusted sites, avoid user-generated content from unknown sources, and stop the task if Claude behaves unexpectedly [S4].

## How Claude Code connects

- Claude Code is started with `claude --chrome`, or with `/chrome` set to "Enabled by default". Claude Code exposes the tools as an MCP server named `claude-in-chrome` [S1].
- **Native messaging**: on first enable, Claude Code writes a host manifest at `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.anthropic.claude_code_browser_extension.json` (macOS). Chrome reads it only at startup, hence "restart Chrome" in the troubleshooting steps [S1].
- **Bridge**: error text names `bridge.claudeusercontent.com`, which suggests a relay. Both sides must be signed in to the same claude.ai account and organization [S1]. **Unknown**: how native messaging and the bridge split the work. The docs show only that both exist.
- The MV3 service worker going idle breaks the connection, and the fix is "Reconnect extension" [S1].
- A project's own `.claude/settings.json` cannot turn Chrome on, because a checked-out repo must not be able to connect Claude to your browser [S1].

## Unknowns

- Which visible indicator, if any, appears beyond the colored tab group and Chrome's own "started debugging this browser" bar. None of the help pages describe a stop button or banner [S3][S4]. The debugger infobar is standard Chrome behavior for `chrome.debugger.attach`, but no Anthropic source mentions it.
- The internal protocol between extension, native host and bridge, and the probe and classifier models.
- Whether reading a page (as opposed to acting on it) needs a site permission. The docs say "browse, click, and type" are controlled per site [S1] but give no detail.

## What Boathouse borrows, and where it differs

| Claude in Chrome | Boathouse "Your Chrome" (`chromectl` plugin + Boathouse extension) |
|---|---|
| Dedicated, colored tab group; tools reject tabs outside it | Same: a "Boathouse" group (orange). Commands for tabs outside it are refused. |
| `debugger` for input and screenshots, `scripting` for reading | Same split. Trusted CDP input events, and `executeScript` for read_page, find and get_text. |
| A11y tree with `ref_N` ids, `find` by natural language | A tree of interactive elements with refs. `find` is a substring match (no LLM call). |
| Per-site allow: once, always, or decline | Server-side allowlist of registrable domains. Acting on, or navigating to, a site not on the list goes to Boathouse's approval card, and approving adds the site. The extension popup can allow or remove sites. |
| Always asks: sensitive input, downloads, authorizations | Always asks (`destructive`): clicks classified as payment, send or login, and typing into a password field. This reuses and extends `classifyControl` from the computer plugin. |
| Autonomy modes | Boathouse's existing surface modes on a new `browser` surface. `skipApproval` waives the card on allowed sites only on attended owner turns. The core loop still asks on routines, subagents and tainted cases. |
| Probes on tool results | A heuristic guard (`ponytail:`) flags instruction-like page text, adds a warning and writes to the audit log. Page content also taints the turn (`untrusted`), so outbound tools such as email asks the owner afterwards. Hidden and aria-hidden elements and password values are left out of reads. |
| Action classifier vs original request | Not built. Boathouse's auto-review and the danger list cover part of this. Possible follow-up. |
| Native messaging + bridge for Claude Code | The extension holds an authenticated WebSocket to the Boathouse server (capture token), so no native host is needed. Claude Code reaches the same tool through an owner-only MCP endpoint (`/api/chromectl/mcp`). Asks for MCP calls appear in an extension-owned popup window, which the page cannot click. |
| Side panel chat | Built (`clients/browser-extension/sidepanel.js`). Chat uses the same transcript; and the extension side panel has chat, connection state, Stop/Resume and site controls. |
| Stop | A trusted-click "Stop" pill in each controlled tab (closed shadow root), plus Stop in the popup. Stopped refuses every command until Resume. |
