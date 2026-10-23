# Plugin Manager (Settings > Plugins) and Declarative Plugin Packages

Status: design, 2026-10-22. Fills the `SettingsPluginsPage` seam in the Settings work. Follows the pinning pattern already used for skills (`skills.ts` `hashDir`, `accept-changes`) and MCP servers (pinned tool hash, "Review changes") in the Apps spec.

Size: medium, about 16 files and 1.6-2.2k lines including tests (server ~600, renderer ~450, protocol ~40, tests ~500). Two sonnet-sized tasks: server (`packages` plugin, validation, staging, catalog) and renderer (`SettingsPluginsPage`, review dialog). Hard part: the zip reader is a security boundary.

## Why

The owner wants one place to see every plugin, turn some off for the whole app, and add more, without Boathouse becoming a way to run strangers' code on the Mac that also runs the daemon. Skills, remote MCP servers and prompt text cover most of what people share; none of them needs server code.

## Goals

- **Settings > Plugins** (component `SettingsPluginsPage`): every plugin as a row with icon, name, version, kind (Built in / Package / MCP), a global on/off switch, and a detail view listing its tools (with the current Allow/Ask/Block policy, read-only here), what it connects to, and where it came from.
- **Global enable/disable.** Off means no Bot gets its tools, guide or context, and per-Bot switches are disabled with "Off in Settings". `core` cannot be turned off; the packages plugin itself is hidden.
- **Install declarative packages** from a URL, a local folder or zip, or a catalog entry.
- **Review before enabling:** the full contents are shown (skills text, MCP URLs, tool lists, guide), then the owner installs, then separately enables. Installed packages start **off**.
- **Pinning:** a SHA-256 over the package contents; any change requires a new review with a diff.
- **Get more plugins:** a catalog list fed by a JSON file in a GitHub repo the owner configures. Default: none configured, the section says how to add one.
- **Remove** a package cleanly.

## Non-goals

- Downloadable code of any kind: no JS/TS, no scripts, no native binaries, no server routes, no new tool implementations, no install hooks. This is binding.
- Publishing, ratings, auto-update, background update checks, telemetry, accounts.
- Package-defined OAuth flows or secrets (bearer tokens for MCP are entered by the owner on the Apps page, never shipped in a package).
- Dependencies between packages, versions ranges, or a package replacing a built-in.
- Widget code. See "Widgets" below.

## Anti-goals

- Any path from a downloaded file to executed code on the server, the daemon, the renderer, or the agent box. Skills are text; MCP servers run elsewhere.
- Enabling something the owner has not seen in full.
- An update that changes behavior without a fresh review (the "rug pull").
- Network use the owner did not trigger. No polling the catalog or checking for updates in the background.
- The server fetching internal addresses on a stranger's say-so (SSRF), or a zip escaping its directory.
- A package carrying credentials, or Boathouse sending any to an install source.

## Design

### Package format (all files are text)

A package is a folder or zip with `boathouse-plugin.json` at its root:

```jsonc
{
  "format": 1,
  "id": "acme-research",              // ^[a-z][a-z0-9-]{1,31}$; runtime plugin id is "pkg:acme-research"
  "name": "Acme Research", "version": "1.2.0",   // semver
  "description": "<= 200 chars", "icon": "book",  // icon must be in the app's icon set, else a default
  "author": "Acme", "homepage": "https://acme.example",   // optional, shown, not fetched
  "guide": "guide.md",                // optional prompt text, <= 4 KB, shown in full on review
  "skills": ["skills/summarize-papers"],          // folders containing SKILL.md
  "mcp": [{ "id": "papers", "name": "Papers", "url": "https://mcp.acme.example/mcp", "auth": "none" }],  // auth: "none" | "bearer"
  "widgets": []                       // reserved; must be empty in v1
}
```

- **Allowed files:** `.md`, `.txt`, `.json`, `.yaml`, `.yml`, `.csv`, valid UTF-8 text only. Anything else (including `.py`, `.sh`, `.js`, `.ts`, binaries, files without an allowed extension, files with the executable bit) rejects the whole package with the file named. This keeps "skills are text" literally true; skills that need scripts stay a local-only, owner-authored thing (existing skills install).
- **Caps:** zip at most 5 MB compressed and 10 MB inflated, 200 entries, 1 MB per file, path depth 6, at most 20 skills, 5 MCP servers, name length 100. Caps are enforced on bytes actually inflated, not on sizes the zip header declares.
- **Paths:** reject absolute paths, `..` segments, backslashes, NUL, symlink entries, duplicate entries after case-folding, and any entry resolving outside the staging root (zip-slip). Extraction goes to a fresh `0700` temp directory, never into the final location until validated.
- **MCP URLs:** `https:` only; the host must not be an IP literal, `localhost`, or `.local`; nothing is contacted at install time. The existing MCP connect path (SSRF checks, tool-hash pinning, Review changes) applies when the owner connects the server.
- **Validation** is one zod schema plus the file checks, in `packages/validate.ts`, returning either `{manifest, files}` or a list of plain-sentence problems ("skills/x has no SKILL.md"). The SKILL.md frontmatter check reuses the existing skills parser.

### What an installed package becomes

Everything reuses existing stores; there is no new execution path.

- A runtime manifest `pkg:<id>` (registered via `ctx.plugins.register`, rebuilt at boot by `migrate`): name, icon, version, description, `tools: []`, `guide` (only when the Bot has the plugin), `suggestable: true`. It is the unit the owner enables.
- Each skill folder is installed into the skills store with `source: 'pkg:<id>'` (so it carries the existing hash pin and Review changes).
- Each MCP entry becomes an `mcp_servers` row with `source: 'pkg:<id>'`, state `needs_connection` (the owner adds a bearer token on its Apps card if `auth: "bearer"`), tools default to Ask as for all MCP.
- **Per-Bot enable** of `pkg:<id>` (on Apps) fans out: it adds `pkg:<id>`, its `mcp:<serverId>` plugins and its skill names to that Bot, and removal reverses it. The fan-out list is stored on the package row (`members`).
- **Storage:** built-in plugin `packages` (hidden, `alwaysOn`, `collections: ['pkg_installed', 'pkg_staged']`). `pkg_installed = {id, name, version, sha256, origin: {kind: 'url'|'catalog'|'local', value}, installedAt, members, files: [{path, sha256}]}`. Package files live under `<dataRoot>/packages/<id>/` (mode 0600). `pkg_staged` holds a staging token, the temp directory, the computed manifest and hash, expiring after 15 minutes (cleaned on boot and on use).
- **Global disable** is a core setting `disabledPlugins: string[]` checked in the registry before `status()`, so a disabled plugin behaves like `needs_connection` without a connect button: no tools, no guide, no context, and it is dropped from the "not connected" suggestion index. The Apps spec's `needs_review` handling is the model. Built-in `defaultEnabled` semantics are unchanged.

### The pin

- `sha256` = existing `hashDir` over the extracted package folder (relative path plus length plus bytes, sorted). It is shown on the review screen and stored on install.
- A catalog entry carries its expected `sha256`; a mismatch after download refuses staging ("The download does not match the catalog's hash"). A URL install shows the hash and accepts an optional expected hash the owner pastes; mismatch refuses.
- **Update** (owner clicks "Check for updates" on a package row; never automatic): re-fetch the stored origin (URL or catalog entry; local packages ask for the folder/zip again), stage it, and compare. Same hash: "Up to date". Different: the review screen opens with a **diff** against the installed files: added/removed/changed files, unified diff for text, and top-level callouts for any new or changed MCP URL, new tool or skill, guide change, and version change. **Accept** installs the new files and re-pins; until then the old version stays active. A package whose installed files no longer match their stored hash on disk (tampering) goes to `needs_review` and is dropped from turns, like a changed skill.
- Because an MCP server's tools can change without the package changing, MCP pinning continues to work independently on the Apps page.

### Sources and fetching

- **URL:** `https:` only, no credentials in the URL, redirects followed manually (max 3, each re-checked as https), response streamed and aborted at the 5 MB cap, the host's resolved address must not be loopback, link-local or private (checked before connecting and again on redirects). Content must be a zip (magic bytes), not trusted by `Content-Type`.
- **Local:** the desktop reads the folder or zip with a native picker (new IPC returning the path, as for skills) and sends it to `POST /api/pkgs/stage`: a folder as JSON `{files: Record<path, string>}` (everything is text), a zip as a raw `application/zip` body. This works the same against a remote server, where the server cannot see the Mac's disk.
- **Catalog:** setting `pluginCatalog` (default empty) is `owner/repo`, optionally `@ref` and `/path` (default path `boathouse-catalog.json`, ref `main`). The server fetches only `https://raw.githubusercontent.com/<owner>/<repo>/<ref>/<path>`, 256 KB cap, at most 500 entries, cached in memory for an hour, refreshed by the owner's "Refresh" click. Entry: `{id, name, version, description, icon?, url, sha256, homepage?}`; `url` is any https URL (the hash pins the content). The owner is told that anyone with write access to that repo controls what is offered, and that every install still goes through review.

### API (owner auth, routes of the `packages` plugin)

- `GET /api/plugins/manage`: the Apps catalog rows (`GET /api/apps`) plus `version`, `enabledGlobally`, `package?: {origin, sha256, installedAt, needsReview?}`. (`AppRow` gains those fields in the protocol.)
- `PUT /api/plugins/:id/enabled {enabled}`: global switch; 400 for `core` and `packages`.
- `POST /api/pkgs/stage {url?, catalogId?, expectedSha256?}` or a raw zip, or `{files}`: validates, returns `{token, preview, update?: diff}`. Nothing is installed.
- `POST /api/pkgs/stage/:token/install {sha256}`: the client must echo the hash it showed; a mismatch with the staged one is 409. Installs **disabled** and returns the row.
- `POST /api/pkgs/:id/check`: stage an update from the stored origin.
- `DELETE /api/pkgs/:id`: disable, remove from every Bot's `plugins`/`skills`, delete its skills and MCP rows (running the MCP disconnect and `purgeSource('pkg:<id>')` like Apps disconnect), delete its files, audit entry.
- `GET/PUT /api/pkgs/catalog` (config) and `GET /api/pkgs/catalog/entries`.
- Every install, update, enable, disable and remove writes an audit row with id, version and hash (never file contents).

### Widgets

Packages cannot post widgets in v1: today only a plugin's own tools can, and a package has none. The format reserves `widgets` (must be empty). If a generic list/card renderer is added to the widgets work, a declaration would map an MCP tool's JSON result to that built-in renderer with dot-path field mappings, no code. That is a later spec.

### Desktop UI: `SettingsPluginsPage`

- **List:** search box, then groups **Built in**, **Packages**, **MCP servers** (read-only rows linking to Apps). Row: icon, name, version, switch, a "Review changes" pill when pinned content changed, "From <origin>" for packages.
- **Detail:** description, version, source and hash (copyable), tools with policy chips (editing policy stays on Apps), skills (full text expandable), MCP URLs, guide text, and buttons: Check for updates, Remove (two-step confirm saying what is deleted). A link "Use per Bot in Apps".
- **Get more plugins:** a section with the catalog list (name, version, description, Install) or, with none configured, "Add a catalog (a GitHub repo with a boathouse-catalog.json)" and an "Install from URL or file..." button.
- **Review dialog** (install and update): sections for Guide text, Skills (each expandable to full SKILL.md), MCP servers (name, URL, "runs on the publisher's server; tool list appears when you connect it"), Files and sizes, hash. Warnings in plain language: "This package can change what your Bot is told to do." Buttons: Install (off), Cancel. After install: "Installed, currently off. Turn on" switch.

### Reconciling with Apps (swarm/apps): keep the split

**Settings > Plugins** is the supply side: what is installed, which version, is it allowed at all, update, remove. **Apps (and the Bot pane)** is the use side: which Bot uses it, accounts and tokens, per-tool Allow/Ask/Block, skills per Bot.

Why not merge Apps into Settings: (1) the Apps spec and rail already put Apps in primary navigation for daily work (connect Google, flip a tool to Ask), while install/update/remove is rare, security-sensitive work that should be a deliberate trip to Settings; (2) merging would bury per-Bot connections three levels deep and double up with the Bot pane; (3) the Apps work is built and the plan says no UI rewrite; the manager adds one page and a few fields.

Links keep it coherent: an Apps card for a package or its MCP server shows "From <package>" and "Manage in Settings > Plugins"; a Plugins row has "Open in Apps". Package-owned MCP servers and skills show on Apps but their Remove is greyed with "Remove the package in Settings". A globally disabled plugin appears on Apps with "Off in Settings" and no Bot switch.

## Constraints

- New dependency: a zip reader. Prefer `fflate` (pure JS, no dependencies) used in streaming mode with a running inflated-bytes counter; if the builder prefers no dependency, a stored/deflate-only reader on `node:zlib` with the same limits is acceptable. Either way the validation module owns the limits and is the only code touching raw entries.
- Server only talks to the network on an owner click (stage, update check, catalog refresh).
- `pkg:*` ids pass `cleanPlugins` the same way `mcp:*` ids do.

## Tests

Server (`node:test`, flat `src/packages.test.ts` plus fixtures in `src/fixtures/pkg/`; fake `fetch` with scripted responses and redirects; fake DNS resolver; temp data root; no network):

- **Validation:** table over fixtures: good package; bad id; missing/unknown format; skill folder without `SKILL.md`; bad frontmatter; MCP `http:`, IP literal and `localhost`; non-empty `widgets`; guide over 4 KB; too many skills; each disallowed file (`.py`, `.sh`, `.js`, no extension, exec bit, invalid UTF-8, binary); plain-sentence messages that name the file.
- **Zip safety:** entries with `../x`, absolute path, backslash path, NUL, symlink, case-collision duplicates, depth 7; a zip whose header declares 1 KB but inflates past the cap (a small bomb built in the test) aborts with nothing left in the staging dir; entry count 201; compressed over 5 MB; a corrupt zip. Assert the filesystem outside the staging root is untouched.
- **Fetching:** non-https, credentials in URL, redirect to `http:`, more than 3 redirects, redirect to a private address, response over cap aborted mid-stream, wrong magic bytes with `Content-Type: application/zip`.
- **Pins:** hash is stable across file order and zip compression; catalog `sha256` mismatch refuses staging; `install` with a different echoed hash is 409; an expired token is 410; update with the same hash says up to date; update with changes returns a diff listing added/removed/changed files and a new MCP URL callout, and the old version stays active until Accept; editing an installed file on disk puts the package in `needs_review` and out of the prompt.
- **Install effects:** installs disabled; skills land in the skills store with `source: 'pkg:<id>'` and the matching hash; MCP rows are `needs_connection`; per-Bot enable fans out and disabling reverses it; global disable removes tools/guide/context from the snapshot and `core` returns 400; remove cleans skills, MCP rows, agent references and files and writes an audit row without contents.
- **Catalog parsing:** fixtures for valid, empty, wrong `format`, 501 entries, entry with `http:` url, missing hash, duplicate ids, oversize (257 KB), invalid JSON; repo string parsing (`owner/repo`, `@ref`, `/path`, rejects `../` and other hosts); one-hour cache and Refresh bypass on the fake clock; nothing fetched when unconfigured.
- **Network discipline:** a test that boots the server with a fake `fetch` that throws and asserts no call happens at boot or on listing.

Renderer (pure logic; no component harness): diff summarizer (file-level, MCP callouts), row grouping/search, review-dialog warning builder.

Manual checklist:

1. Settings > Plugins lists built-ins, MCP servers and packages; turn `computer` off: no Bot offers it, Apps shows "Off in Settings"; `core` has no switch.
2. Install a local folder fixture and a zip fixture: the review dialog shows guide, full skill text, MCP URL, hash. Cancel leaves nothing behind. Install leaves it off.
3. Turn it on, then on for one Bot in Apps: the skill appears in the Bot's list; the MCP card asks for a token and a connect.
4. Install a zip containing `evil.py` or `../x`: refused with a clear message.
5. Change the package source, Check for updates: a diff review appears; the old version keeps working until Accept.
6. Configure a catalog repo: entries load; Install checks the hash; with a wrong hash it refuses. Unconfigured: the empty state explains how.
7. Remove: skills, MCP server and Bot references disappear; Apps no longer lists it.
8. Remote-server mode: local folder install works.
9. Screenshots: list, detail, review dialog, update diff, empty catalog.

## Decided by Claude (owner may override)

- **Keep Apps separate from Settings > Plugins** (reasons above). Merge only if the owner would rather have one page; the cost is moving Apps into Settings and reworking the rail.
- Packages carry text only; scripts in skills are rejected even though local skills allow them.
- Installed means off; the owner enables explicitly, then per Bot.
- No auto-update and no background network, ever.
- Catalog is GitHub-raw only, one repo, none by default; the hash lives in the catalog and the file is pinned by it.
- Widgets are reserved, not implemented.
- A package's per-Bot enable fans out to its skills and MCP servers rather than exposing three switches.
- `fflate` as the one new dependency (or an equivalent bounded reader).
- Global disable is by plugin id for built-ins too (the switch is an owner safety lever, e.g. turning `computer` off).

## Depends on

- **swarm/apps** (Apps page, `GET /api/apps`, `AppRow`, `mcp_servers`, tool policy, `needs_review`, `source`/`purgeSource`) and the Settings work that creates `SettingsPluginsPage`. Build on top of both; until Apps merges, the server half can be developed against the same `ctx.plugins.register` hooks.
- Existing skills store (`hashDir`, parser, `accept-changes`) in `build`.
- Soft: swarm/providers (nothing needed), widgets spec (future widget declarations).

## Left to the builder

- Zip library choice within the constraint above, and the diff algorithm (a simple line diff is enough).
- The exact icon allow-list source and the default icon.
- Review dialog layout, copy, and how the staging token is held in the renderer.
- Whether to show package size and file counts beyond what is listed.
- The SSRF resolver implementation (reuse the web plugin's if it has one).
