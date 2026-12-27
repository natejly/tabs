import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ToolParam } from './claude.js'
import { appSkillFiles } from './plugins/core/appskill.js'
import { PRODUCT_PROMPT } from './prompt.js'
import { FakeClaude, makeCtx } from './testutil.js'
import { LOAD_TOOLS_NAME, LOCAL_SEARCH_NAME } from './toolsearch.js'
import { TOOL_SEARCH_NAME } from './snapshot.js'
import type { ToolDef } from './tools/types.js'

/** Names the model is told about that no plugin manifest lists: synthesized search/load tools, provider-side web tools, per-run extras. */
const SYNTHESIZED = [LOAD_TOOLS_NAME, LOCAL_SEARCH_NAME, TOOL_SEARCH_NAME, 'web_search', 'web_fetch', 'routine_report', 'pass']
/** Words that look like tool names but are not tools. Keep short; say what each is. */
const NOT_TOOLS = new Set([
  'NO_REPLY', // the silent-reply sentinel
  'str_replace', // an op of file_edit, canvas_edit and ui_edit, not a tool
  'set_title', // an op (versioned titleOp) of canvas_edit and ui_edit, not a tool
])
const IDENT = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)*_\*|\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g

/** Every tool name (any provider), every app event name, every parameter name and enum value (a prompt may say `from` or `read_page`), and the first word of each tool name. */
function known() {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const tools = new Set<string>(SYNTHESIZED)
    const words = new Set<string>()
    const texts: { where: string; text: string }[] = [{ where: 'PRODUCT_PROMPT', text: PRODUCT_PROMPT }]
    for (const [f, text] of Object.entries(appSkillFiles())) texts.push({ where: `skill how-boathouse-works/${f}`, text })
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(walk)
      if (!n || typeof n !== 'object') return
      for (const [k, v] of Object.entries(n)) {
        if (k === 'properties' && v && typeof v === 'object') for (const p of Object.keys(v)) words.add(p)
        if (k === 'enum' && Array.isArray(v)) for (const e of v) if (typeof e === 'string') words.add(e)
        walk(v)
      }
    }
    for (const m of ctx.plugins.list()) {
      if (m.guide) texts.push({ where: `guide of plugin ${m.id}`, text: m.guide })
      for (const e of m.triggers ?? []) for (const w of e.event.match(IDENT) ?? []) words.add(w) // an app event a routine can start on (gmail.new_mail): it must be one a plugin declares
      const sets: { tools?: ToolDef[]; serverTools?: ToolParam[] }[] = [{ tools: m.tools, serverTools: m.serverTools }]
      for (const p of ['anthropic', 'openai', 'fireworks', 'claude-cli', 'local']) sets.push(m.forProvider?.(p, ctx, ctx.agents.ensureMain()) ?? {})
      for (const s of sets) {
        for (const t of s.tools ?? []) {
          tools.add(t.name)
          texts.push({ where: `description of tool ${t.name}`, text: t.description })
          for (const p of Object.keys(t.properties)) words.add(p)
          walk(t.properties)
          walk(t.inputSchema)
        }
        for (const t of s.serverTools ?? []) if (typeof (t as { name?: unknown }).name === 'string') tools.add((t as { name: string }).name)
      }
    }
    return { tools, words, texts }
  } finally { cleanup() }
}

// Known blind spots (accepted): single-word tool names (task, skill, react-style words) have no underscore to match; a stale name that equals a
// parameter or enum value elsewhere passes as known; parameter description strings are not scanned; strings built in the loop or feel.ts are not scanned.
test('every tool the prompt, a guide or a tool description names exists', () => {
  const { tools, words, texts } = known()
  const prefixes = new Set([...tools].map((n) => n.split('_')[0]!))
  const isTool = (id: string) => tools.has(id) || id.startsWith('mcp_') || NOT_TOOLS.has(id) || (id.endsWith('_*') && [...tools].some((n) => n.startsWith(id.slice(0, -1))))
  const bad = new Set<string>()
  for (const { where, text } of texts) {
    const prose = !where.startsWith('description of tool') // a prompt or guide: every underscore name must resolve; a description also names its own actions and params, so only names that look like a tool (a known tool's first word) must resolve
    for (const id of new Set(text.match(IDENT) ?? [])) {
      if (isTool(id) || words.has(id)) continue
      if (!prose && !prefixes.has(id.split('_')[0]!)) continue
      bad.add(`"${id}" in the ${where}`)
    }
  }
  assert.deepEqual([...bad], [], `Names that are not tools (rename the reference, or add a comment-justified entry to NOT_TOOLS):\n${[...bad].join('\n')}`)
})
