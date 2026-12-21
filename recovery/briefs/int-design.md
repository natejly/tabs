# Integrations: design (2026-12-20)

P = /Users/natejly/Desktop/personal-agent. CODE = P/wt.noindex/int-base-1220 (origin/build f1961cda9). CODE is read only.

The owner asked: "also can we add integrations to slack, notion, linear, etc?" The main session's direction is yes. Build one-click integrations on the MCP support Tabs already has.

## Read first
- P/audit-1219/design/integrations-1220/1-today.md (the audit) and 2-research.md (the research). Check any code claim you rely on against CODE.
- The repo CLAUDE.md and docs/ui/REFERENCE.md in CODE.
- P/audit-1219/DECISIONS.md and P/audit-1219/recovery/PACKAGES-R1.md (in-flight packages).
- P/audit-1219/design/general-purpose.md, if it exists yet. Integrations are general-purpose tools, not coding-only.

## Fixed constraints
- **Plugins first:** a plugin and a data file. No feature code in loop.ts, http.ts, db.ts, prompt.ts or snapshot.ts. A missing generic hook is added first, in its own commit.
- **No pasted secrets where OAuth exists.** A service that only offers tokens is a separate owner decision.
- **Model agnostic:** no provider or model-name gates.
- **Safety stops stay:**
  - tool calls that send, post, delete, invite, pay or change sharing need per-action approval by default;
  - classify them from MCP tool annotations plus a per-integration override table, and treat a missing annotation as a write;
  - integration results are untrusted content (taint), as fetched pages are;
  - sign-ins are the owner's own action: agents and tests never log in to real accounts.
- **Tokens stay sealed** and owner-only. Disconnect revokes them where the service allows, and deletes them.
- **Tests run on fakes:** a fake MCP server with fake OAuth. Anything real is a manual QA line in the spec.

## Write P/audit-1219/design/integrations.md
It covers:
- **The catalog:**
  - each entry has id, name, icon, description, server URL, transport, auth kind, docs link, the default tool set and the risky tools;
  - where the list comes from. A bundled curated list, updated with releases, is the default. The MCP Registry is only an optional, checked source.
  - the "custom server" path stays.
  - which services are in the first release. Include only those a third-party client can connect to today without a partnership, according to the research. Every other service gets a status line and a fallback, listed as an owner decision.
- **The connect flow:**
  - OAuth in the system browser, per RFC 8252, with PKCE, the redirect method and client registration (CIMD or DCR as the server supports);
  - refresh, expiry, reconnect and disconnect;
  - the account shown in the UI.
- **Where integrations are available:**
  - per Bot, with a default for new Bots, in general chats and coding tabs alike;
  - whether a Bot's computer can use them (tools run in the app, not in the box);
  - iOS status display.
- **The UI:**
  - Settings > Integrations, with cards: icon, name, Connect, status, account and tool toggles;
  - the per-Bot toggles;
  - an in-chat prompt when the agent needs an integration that is not connected.

  Follow REFERENCE.md and the Liquid Glass rules, and use selects for known option sets.
- **Packages INT-1, INT-2, …,** each small enough for one review. Each package gives:
  - Findings with file:line;
  - Required change;
  - Tests;
  - Blocking in review;
  - Depends on;
  - Files touched;
  - the worktree and branch: int-<n> and feat/int-<n>-<slug>.

  The worktree name int-<n> must not clash with P/wt.noindex/int-1220 or int-base-1220, so use intg-<n> instead.
- **Owner decisions,** each with your recommended default, for example registering vendor apps where hosted MCP is closed.

Return the structured result.
