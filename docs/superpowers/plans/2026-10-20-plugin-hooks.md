# Plugin Hooks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Plugins own their whole feature (tables, HTTP routes, prompt text, startup migrations, cleanup), so core server files contain no feature-specific code. Canvas, memory and docs move onto the hooks, and Google and code mode will be built on them next.

**Architecture:** `PluginManifest` gains optional hooks. Core calls them generically: `openDb` creates the declared tables, `createApp` mounts the routes, `buildSystem` collects guides and context blocks, `recover` runs migrations, Bot deletion and `purgeSource` fan out to every plugin. Each feature's storage hangs off a generic per-plugin store accessor instead of a named `ctx` field.

**Tech Stack:** TypeScript (strict, ESM), Hono, better-sqlite3 + `Coll`, `node:test` via tsx.

**Spec:** The owner's rule (2026-10-20): "make sure these are all plugins/hooks". Integrations must be plugins with hooks, and nothing feature-specific may be hard-wired in core. Core keeps only generic UI shells (side panel, Library). Background: `docs/V3.md` §P and `docs/superpowers/specs/2026-10-20-canvas-design.md`.

## Global Constraints

- After Task 3, `http.ts`, `db.ts`, `prompt.ts`, `snapshot.ts`, `ctx.ts` and `registry.ts` contain no reference to canvas, memory/OptMem (`mem_`, `wake`, `CANVAS_GUIDE`, `canvases`) or documents beyond generic plugin plumbing. Enforce it with a test that greps those files.
- Behaviour stays identical: HTTP paths, payloads, SSE channel names, prompt text, the order of system blocks and the cache breakpoints don't change. All existing tests stay green, and any test edits only change how they reach a feature, never what they assert.
- Protocol types and `SSE_CHANNELS` stay in `packages/protocol`, because the core UI consumes them. A plugin publishes on existing typed channels.
- No new dependencies. Terse repo style. Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Route hooks mount behind the existing auth middleware. A hook can never add an unauthenticated route.

## Review Focus

1. **A plugin disabled for a Bot:** its tools and guide disappear for that Bot's turns, but its routes and tables still serve the Library and panel. Test: a guide is absent when the plugin is off, and the route still answers.
2. **Hook throws during `migrate` at startup:** the server still boots, other plugins migrate, and the error is logged with the plugin id. Test in Task 1.
3. **System-prompt cache stability:** guides go in the persona block (stable). Context blocks such as the memory wake go after it, in plugin registration order. Test: the block order is identical to before for a Bot with memory and canvas on.
4. **Two plugins declaring the same table or route:** startup fails loudly naming both plugins, rather than one silently shadowing the other. Test in Task 1.
5. **`purgeSource(x)` with canvases and memories sourced from `x`:** every plugin's purge hook runs, and the return shape keeps the existing counts plus `plugins: Record<string, number>`. Test in Task 2.

---

### Task 1: Manifest hooks and core plumbing

**Files:**
- Modify: `packages/server/src/plugins/types.ts`. Add the hooks.
- Modify: `packages/server/src/db.ts`. `openDb(dataRoot, extra?: { colls: string[]; schema: string[] })`. It creates core plus declared `Coll` tables and runs plugin DDL. `Coll`'s allowlist becomes core `COLLS` plus the declared ones.
- Modify: `packages/server/src/ctx.ts`. Pass the plugin declarations to `openDb`. Add `ctx.store<T>(name): Coll<T>`, which returns a declared Coll and throws on an undeclared name. `recover()` calls every plugin's `migrate` in registration order, catching and logging per plugin.
- Modify: `packages/server/src/http.ts`. After the core routes, `for (const p of plugins) p.routes?.(app, ctx)` behind auth. Bot delete calls `p.onAgentDelete?.(ctx, id)` for every plugin.
- Modify: `packages/server/src/snapshot.ts` + `prompt.ts`. `PersonaExtras` becomes `{ guides: string[]; context: string[] }`.
  - `guides`: each plugin's `guide` (a static string), included when `snap.owner` has any of that plugin's tools. Appended to the persona block in registration order.
  - `context`: each plugin's `context?(ctx, agent, has: (tool) => boolean)` result. Each becomes its own block after the persona, in registration order.
- Modify: `packages/server/src/plugins/registry.ts`. `purgeSource(pluginId)` keeps the generic memories/documents/outputs handling for now (Tasks 2–3 move it out), then calls every plugin's `purgeSource?(ctx, pluginId)` and returns `{ ...existing, plugins: Record<string, number> }`. Also add duplicate detection for `collections`, `schema` table names and route `method path` across plugins, throwing at startup.
- Test: `packages/server/src/hooks.test.ts`

**Interfaces:**
- Produces (in `plugins/types.ts`):
  ```ts
  interface PluginManifest {
    // ...existing
    collections?: string[]                       // Coll tables this plugin owns
    schema?: string[]                             // raw CREATE TABLE IF NOT EXISTS statements this plugin owns
    routes?(app: Hono, ctx: Ctx): void            // mounted after core routes, behind auth
    guide?: string                                // persona text, only when the turn has one of this plugin's tools
    context?(ctx: Ctx, agent: Agent, has: (tool: string) => boolean): string | undefined  // own system block after persona
    migrate?(ctx: Ctx): void | Promise<void>      // every boot, idempotent, errors logged not fatal
    onAgentDelete?(ctx: Ctx, agentId: string): void
    purgeSource?(ctx: Ctx, sourcePluginId: string): number  // delete what came from that source; return count
  }
  // ctx: store<T extends object>(name: string): Coll<T>
  ```
- Collect `collections`/`schema` from the static `BUILTIN` list before the DB opens (in `ctx.ts`; plugin manifests are plain imports).

- [ ] **Step 1: Write failing tests in `hooks.test.ts`.** Use a fake plugin registered into a `makeCtx`-built context (add a `makeCtx` option for extra manifests if needed). Each test:
  - `collections` creates a table usable via `ctx.store('x')`, and `ctx.store('undeclared')` throws.
  - The `routes` hook answers through `createApp` with the bearer token, and returns 401 without it.
  - A `guide` appears in the persona when the Bot has the plugin's tool and is absent otherwise.
  - A `context` block appears after the persona, as its own block.
  - A `migrate` that throws doesn't stop boot, and the next plugin's `migrate` still runs.
  - Bot delete calls `onAgentDelete` with the id.
  - `purgeSource('web')` calls each plugin's `purgeSource` and returns `plugins: { fake: n }`.
  - A duplicate table across two plugins throws naming both ids.
- [ ] **Step 2:** Run `pnpm --filter ./packages/server test`. Expect FAIL.
- [ ] **Step 3:** Implement the plumbing. Existing hard-wired canvas/memory code keeps working untouched in this task.
- [ ] **Step 4:** Run `pnpm typecheck && pnpm test`. Expect PASS (update the `purgeSource` deepEqual in `v3.test.ts` and `canvas.test.ts` for the added `plugins` key).
- [ ] **Step 5:** Commit `server: plugin hooks (collections, schema, routes, guide, context, migrate, onAgentDelete, purgeSource)`.

### Task 2: Canvas onto hooks

**Files:**
- Move `packages/server/src/canvas.ts` into `packages/server/src/plugins/canvas/` (e.g. `store.ts` + `tools.ts`, or keep one file). Update imports.
- Plugin `canvas` declares:
  - `collections: ['canvases','canvas_versions']`;
  - `routes`, the six `/api/canvases…` routes moved verbatim from `http.ts:214-233`;
  - `guide: CANVAS_GUIDE`;
  - `migrate`, the current `migrateCanvas`;
  - `onAgentDelete`, which deletes that Bot's canvases and versions;
  - `purgeSource`, which deletes canvases with `source === sourcePluginId` plus their versions and returns the count.
- Remove from core: `ctx.canvases`/`ctx.canvasVersions` (use `ctx.store` inside the plugin), the `http.ts` routes and cascade, the `snapshot.ts`/`prompt.ts` `canvasGuide`, `migrateCanvas` in `ctx.ts`, the canvas branch in `registry.purgeSource`, and `'canvases','canvas_versions'` from core `COLLS`.
- Test: `packages/server/src/canvas.test.ts` (adjust only how state is reached), plus the core-cleanliness grep test from Global Constraints, scoped to canvas tokens.

**Interfaces:**
- Consumes: the Task 1 hooks and `ctx.store`.
- Produces: no change to HTTP or SSE behaviour. `purgeSource` returns `plugins.canvas = <count>` instead of the top-level `canvases` key. Update the two deepEquals.

- [ ] **Step 1:** Add the cleanliness test: core files contain none of `canvas`, `Canvas`, `CANVAS_GUIDE` (case-sensitive word match, comments included). Expect FAIL.
- [ ] **Step 2:** Move the code onto hooks as listed.
- [ ] **Step 3:** Run `pnpm typecheck && pnpm test`. Expect PASS, with all 12+ canvas tests green.
- [ ] **Step 4:** Commit `server: canvas is a self-contained plugin`.

### Task 3: Memory and docs onto hooks

**Files:**
- Memory: move `packages/server/src/memory.ts` into `plugins/memory/`.
  - `schema` holds the two `mem_log`/`mem_tree` DDL statements from `db.ts:16-17`, verbatim.
  - `routes` holds `GET /api/memories` and `DELETE /api/memories/:id`, moved verbatim from `http.ts:197-201`.
  - `context` returns the OptMem wake text when `has('memory_recall')`, with the nap request only when `has('memory_nap')`. This replaces `snapshot.ts:100-103`, keeping the same block position.
  - `guide` holds the memory paragraph moved out of `PRODUCT_PROMPT` (`prompt.ts:13`). It must still render in the same place for Bots with memory. If moving it would change the cached product prompt for all Bots, keep the text byte-identical and accept that it now sits in the persona: record that as a ruling in your report.
  - `migrate` is `migrateMemory`.
  - `onAgentDelete` replaces `ctx.mem.delByAgent` and the legacy `ctx.memories.delByAgent`.
  - `purgeSource` moves the memory branch out of `registry.purgeSource`.
  - `ctx.mem` is replaced by a plugin-local accessor. Update heartbeat/loop callers to go through the plugin module rather than `ctx`.
- Docs: plugin `docs` declares:
  - `collections: ['documents']`;
  - `routes` holds the `/api/documents` routes moved from `http.ts:203-212`;
  - `purgeSource` moves the documents branch;
  - `guide` holds the `write_document` line from `PRODUCT_PROMPT`, under the same byte-identical rule.
- Remove the now-empty generic branches from `registry.purgeSource` (keep outputs if they are core). Remove the moved tables from core `COLLS`/`SCHEMA`. The legacy `memories` Coll stays core only if something non-memory still reads it; otherwise the memory plugin declares it.
- Extend the cleanliness test to memory and docs tokens: `mem_`, `OptMem`, `wake`, `ctx.mem`, `documents`, `ctx.docs`.

**Interfaces:**
- Consumes: the Task 1 hooks.
- Produces: identical HTTP, SSE and prompt behaviour.
  - Add a test asserting `buildSystem` output (block count, order and text) for a Bot with memory, canvas and docs. Snapshot it before the move, inline as an expected string, then assert it is unchanged after.
  - The `purgeSource` shape becomes `{ outputs?, plugins }`. Update the deepEquals.

- [ ] **Step 1:** Write the `buildSystem` before/after equality test on the pre-move code and see it PASS. Extend the cleanliness test and see it FAIL.
- [ ] **Step 2:** Move memory, then docs.
- [ ] **Step 3:** Run `pnpm typecheck && pnpm test`. Expect PASS, including the unchanged `buildSystem` snapshot and all memory tests.
- [ ] **Step 4:** Commit `server: memory and docs are self-contained plugins`.
