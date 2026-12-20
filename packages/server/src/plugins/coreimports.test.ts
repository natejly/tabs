// Architecture rule (CLAUDE.md): core never imports a specific plugin. A ratchet: the lists below hold today's violations and may only shrink.
//   (a) a file outside plugins/<id>/ imports plugins/<id>/... (static, `export ... from` or dynamic), and
//   (b) a file outside plugins/<id>/ compares against a built-in plugin id literal (=== 'selfimprove').
// A NEW violation fails, and so does an allowlisted one that no longer exists (delete its line). Fix by calling a manifest hook or slot, or by moving the
// code into the owning plugin (see plugins/types.ts and ARCHITECTURE.md > Plugins). builtin.ts is the one place that lists plugins and is exempt;
// tests and test tooling (*.test.ts, *.helper.ts, ragtest.ts, eval/, chaos/, fixtures/) are not scanned.
// Starting totals on origin/build efa9e7a8 (scanned the same way): 39 imports in 21 files, 42 id literals in 19 files
// (a prior review counted 25 imports in 13 files: it missed providers/, tools/, deck/, plugins/versioned.ts and `export ... from`).
// First burn-down: 39 -> 30 imports in 18 files, 42 -> 40 literals in 18 files (retrieval.ts and mergeLibrary moved out; suggestions.ts and the local-embed check routed through hooks).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { BUILTIN } from './builtin.js'

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const plugins = path.join(src, 'plugins')
const ids = BUILTIN.map((m) => m.id)

/** file (relative to src/) -> its current import specifiers, one entry per import statement. */
const IMPORTS: Record<string, string[]> = {
  // needs: the ntfy push behind a hook (a `notifyOwner`-style hook; owner: notify). Out of the 2-hook budget of the first burn-down.
  'budget.ts': ['./plugins/notify/push.js'],
  // needs: the no-Inbox shim posts core.notice cards; core -> core, but the ratchet scans plugins/core as a plugin. Move the shim next to the notice card when inbox.ts goes.
  'inbox.ts': ['./plugins/core/notice.js', './plugins/core/widgets.js'],
  // needs: another worker owns these files this round.
  'approvals.ts': ['./plugins/notify/push.js'],
  'claude.ts': ['./plugins/chatgpt/pay.js'],
  'context.ts': ['./plugins/core/ctxindex.js'],
  'ctx.ts': ['./plugins/routines/triggers.js'],
  'main.ts': ['./plugins/chatgpt/session.js', './plugins/local/index.js'],
  'providers/keys.ts': ['../plugins/local/index.js'],
  'providers/openai.ts': ['../plugins/chatgpt/pay.js', '../plugins/chatgpt/pay.js'],
  'providers/router.ts': ['../plugins/chatgpt/pay.js'],
  // needs: scheduler.ts and hooks.ts are routines feature code (the Scheduler, webhook routes): move them into plugins/routines (owned by another worker this round).
  'hooks.ts': ['./plugins/routines/triggers.js'],
  'scheduler.ts': ['./plugins/routines/triggers.js'],
  // needs: searchAll's file hits (label/body match, semantic file lookup) as a plugin `search` hook; not byte-identical today because RRF tie order depends on list position and the old code ignored enablement.
  'search.ts': ['./plugins/files/tools.js'],
  // needs: the tool files below belong to their plugins (documents -> canvas/files, routines, task -> agents); register them through the plugin's `tools`.
  'tools/documents.ts': ['../plugins/canvas/compile.js', '../plugins/canvas/tools.js', '../plugins/files/change.js', '../plugins/files/tools.js'],
  'tools/routines.ts': ['../plugins/routines/present.js', '../plugins/routines/triggers.js'],
  'tools/task.ts': ['../plugins/agents/exchange.js', '../plugins/agents/present.js'],
  'sandbox/sandbox.ts': ['../plugins/files/paths.js'],
  'plugins/versioned.ts': ['./packages/diff.js'],
}

/** file -> built-in plugin id -> number of comparisons. Many are provider ids or card kinds that happen to equal a plugin id; they still pin plugin knowledge in core. */
const IDS: Record<string, Record<string, number>> = {
  // 'local' / 'mac' below are enum values (Bot.runOn, Bot.codeRunsOn, the host-tool target, the provider id), not a branch on a plugin.
  'agents.ts': { 'local': 2, 'mac': 2 },
  'approvals.ts': { 'canvas': 1, 'files': 1, 'mac': 2 },
  'bridgePlacement.ts': { 'local': 1 },
  'claude.ts': { 'activity': 1 },
  'context.ts': { 'files': 1, 'memory': 2 },
  'feel.ts': { 'computer': 1 },
  'http.ts': { 'activity': 1 },
  'loop.ts': { 'computer': 1, 'mac': 1 },
  'main.ts': { 'local': 1 },
  'plugins/registry.ts': { 'computer': 1, 'mcp': 3 },
  'plugins/scope.ts': { 'agents': 1, 'vault': 1 },
  'providers/caps.ts': { 'local': 1 },
  'providers/keys.ts': { 'local': 2 },
  'providers/router.ts': { 'local': 1 },
  'search.ts': { 'canvas': 1, 'memory': 1 },
  'settings.ts': { 'local': 1 },
  'snapshot.ts': { 'agents': 1, 'local': 2 },
  'suggestions.ts': { 'core': 1, 'crew': 3 },
  'toolpipeline.ts': { 'mac': 1 },
  'usage.ts': { 'claude-code': 1, 'local': 3 },
}

// cli-chat is plugin code, not core: the chat client shared by the cursor-cli and grok-cli plugins (only they import it), so like a plugin folder it may import other plugins.
const skipDir = new Set(['node_modules', 'eval', 'chaos', 'fixtures'])
const pluginLib = new Set(['cli-chat'])
const skipFile = (f: string) => /\.(test|helper)\.ts$/.test(f) || f === 'ragtest.ts' || f === 'testutil.ts' || f === path.join('plugins', 'builtin.ts')

function scanFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return (dir === plugins && (ids.includes(e.name) || pluginLib.has(e.name))) || skipDir.has(e.name) ? [] : scanFiles(p)
    return e.name.endsWith('.ts') && !skipFile(path.relative(src, p)) ? [p] : []
  })
}

const IMPORT = /(?:from|import\s*\()\s*['"](\.[^'"]*)['"]/g
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')
const CMP = new RegExp(`(?:[!=]==?\\s*'(${ids.map(esc).join('|')})'(?![\\w:-]))|(?:'(${ids.map(esc).join('|')})'\\s*[!=]==?)`, 'g')

function scan(): { imports: Record<string, string[]>; literals: Record<string, Record<string, number>> } {
  const imports: Record<string, string[]> = {}, literals: Record<string, Record<string, number>> = {}
  for (const f of scanFiles(src)) {
    const rel = path.relative(src, f), text = fs.readFileSync(f, 'utf8')
    for (const m of text.matchAll(IMPORT)) {
      const r = path.relative(plugins, path.resolve(path.dirname(f), m[1]!)).split(path.sep)
      if (r[0] !== '..' && r.length > 1 && ids.includes(r[0]!)) (imports[rel] ??= []).push(m[1]!)
    }
    for (const m of text.matchAll(CMP)) {
      const id = (m[1] ?? m[2])!, c = (literals[rel] ??= {})
      c[id] = (c[id] ?? 0) + 1
    }
  }
  return { imports, literals }
}

const lines = (imports: Record<string, string[]>, literals: Record<string, Record<string, number>>): string[] => [
  ...Object.entries(imports).flatMap(([f, v]) => v.map((s) => `${f} imports ${s}`)),
  ...Object.entries(literals).flatMap(([f, v]) => Object.entries(v).map(([id, n]) => `${f} compares to '${id}' x${n}`)),
].sort()

test('core imports no specific plugin and compares to no plugin id (ratchet: the allowlist may only shrink)', () => {
  const { imports, literals } = scan()
  const have = lines(imports, literals), want = lines(Object.fromEntries(Object.entries(IMPORTS).map(([f, v]) => [f, [...v]])), IDS)
  const added = have.filter((l) => !want.includes(l)), gone = want.filter((l) => !have.includes(l))
  assert.deepEqual(added, [], `New core -> plugin dependency. Core never imports a specific plugin: add a manifest hook or slot (plugins/types.ts) that the plugin implements, or move the code into the plugin.\n`)
  assert.deepEqual(gone, [], `Allowlisted violation is gone: delete it from IMPORTS / IDS in plugins/coreimports.test.ts so the list keeps shrinking.\n`)
  // duplicates count too (the same specifier imported twice)
  for (const [f, v] of Object.entries(IMPORTS)) assert.equal((imports[f] ?? []).length, v.length, `${f}: import count changed`)
})

test('the ratchet sees what it should: a real violation shape is matched, builtin.ts and plugin folders are exempt', () => {
  assert.ok(ids.includes('selfimprove') && ids.includes('claude-code'))
  assert.ok([...`x === 'selfimprove'`.matchAll(CMP)].length === 1 && [...`'mac' !== y`.matchAll(CMP)].length === 1 && [...`k.startsWith('mcp:')`.matchAll(CMP)].length === 0)
  const files = scanFiles(src).map((f) => path.relative(src, f))
  assert.ok(files.includes('loop.ts') && files.includes(path.join('providers', 'keys.ts')) && files.includes(path.join('plugins', 'registry.ts')))
  assert.ok(!files.includes(path.join('plugins', 'builtin.ts')) && !files.some((f) => /^plugins\/[a-z-]+\//.test(f.split(path.sep).join('/'))))
})
