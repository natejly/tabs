import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildSnapshot } from '../../snapshot.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import computer, { screenMode } from './index.js'
import { computerFor, computerTool, TREE_ACTIONS } from './tool.js'

const here = path.dirname(fileURLToPath(import.meta.url))

test('screenMode: capability data decides, never a provider name', () => {
  assert.equal(screenMode('openai', 'openai:gpt-6.1-terra').mode, 'full')
  assert.equal(screenMode('local', 'local:llava-1.6').mode, 'full')
  assert.equal(screenMode('local', 'local:llama-3-8b').mode, 'tree')
  assert.equal(screenMode('claude-cli', 'claude-cli:claude-opus-5-5').mode, 'full')
  assert.equal(screenMode('claude-cli').mode, 'full') // no model named: the provider's own row
  assert.equal(screenMode('anthropic').mode, 'full')
  assert.equal(screenMode('cursor', 'cursor:auto').mode, 'tree')
  assert.equal(screenMode('grok', 'grok:default').mode, 'tree')
  assert.equal(screenMode('openai').mode, 'tree') // a non-Claude provider with no model: the text path, which is harmless
})

test('screenMode: the look budget follows the context window', () => {
  assert.equal(screenMode('local', 'local:llama-3-8b').budget, 1638) // 32768-token local default
  assert.equal(screenMode('anthropic', 'anthropic:claude-opus-5-5').budget, 8000)
})

test('tool lists: every model gets `computer`; a blind one gets the tree version without box_view_image', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const defs = (model?: string, provider?: string) => buildSnapshot(ctx, main, { provider: (provider ?? model?.split(':')[0] ?? 'anthropic') as any, model }).defs
    const of = (model?: string, provider?: string) => { const d = defs(model, provider); return { names: d.map((x) => x.name), computer: d.find((x) => x.name === 'computer') } }
    for (const m of ['openai:gpt-6.1-terra', 'local:llava-1.6', 'local:llama-3-8b', 'local:default', 'cursor:auto', 'grok:default']) assert.ok(of(m).names.includes('computer'), m)
    assert.ok(of(undefined, 'openai').names.includes('computer'))
    for (const m of ['local:llama-3-8b', 'cursor:auto', 'grok:default']) {
      const { names, computer: c } = of(m)
      assert.ok(!names.includes('box_view_image'), m)
      assert.ok(names.includes('computer_window') && names.includes('box_shell'), m)
      assert.ok(c!.description.includes('as text') && !('coordinate' in c!.properties) && 'query' in c!.properties, m)
    }
    for (const m of ['openai:gpt-6.1-terra', 'local:llava-1.6']) {
      const { names, computer: c } = of(m)
      assert.ok(names.includes('box_view_image'), m)
      assert.ok('coordinate' in c!.properties && !('query' in c!.properties), m)
    }
    // An owner vision flag moves a local model to full; one that cannot take images in results moves it back.
    ctx.settings.put({ modelOverrides: { 'local:llama-3-8b': { vision: true } } }, 'owner')
    assert.ok('coordinate' in of('local:llama-3-8b').computer!.properties)
    ctx.settings.put({ modelOverrides: { 'local:llama-3-8b': { vision: true, imageResults: false } } }, 'owner')
    assert.ok(!('coordinate' in of('local:llama-3-8b').computer!.properties))
    // Cursor and grok stay text unless the owner takes responsibility for both flags.
    ctx.settings.put({ modelOverrides: { 'cursor:auto': { vision: true } } }, 'owner')
    assert.ok(!('coordinate' in of('cursor:auto').computer!.properties))
    ctx.settings.put({ modelOverrides: { 'cursor:auto': { vision: true, imageResults: true } } }, 'owner')
    assert.ok('coordinate' in of('cursor:auto').computer!.properties)
    assert.ok(buildSnapshot(ctx, main).untrusted.has('computer'))
    assert.ok(buildSnapshot(ctx, main, { provider: 'local' as any, model: 'local:llama-3-8b' }).untrusted.has('computer'))
  } finally { cleanup() }
})

test('the same tool object comes back for the same mode and budget (a stable snapshot key)', () => {
  assert.equal(computerFor('tree', 1638), computerFor('tree', 1638))
  assert.notEqual(computerFor('tree', 1638), computerFor('tree', 3000))
  assert.equal(computerFor('full'), computerTool)
  assert.ok(computer.tools.some((t) => t.name === 'computer'))
})

test('full mode is unchanged: the schema and description of the full tool equal the parent commit', () => {
  const t = computerTool
  const hash = createHash('sha256').update(JSON.stringify({ name: t.name, description: t.description, properties: t.properties, required: t.required })).digest('hex')
  assert.equal(hash, '8b0fd329c240ee4dbec61bd86fc3c93260d5ca6e9b88c4b1a7ccfb131eccc2f0')
})

test('the tree tool takes no coordinates, regions, widths, buttons or modifiers', () => {
  const t = computerFor('tree', 1638)
  for (const k of ['coordinate', 'start_coordinate', 'path', 'region', 'max_width', 'button', 'modifiers']) assert.ok(!(k in t.properties), k)
  assert.deepEqual((t.properties.action as { enum: string[] }).enum, [...TREE_ACTIONS])
  assert.ok(!(TREE_ACTIONS as readonly string[]).some((a) => /click$|drag|zoom|screenshot|mouse/.test(a) && a !== 'click_element'))
})

test('plugins/computer has no provider name or model id in a comparison, and never gates on capsOf().tools', () => {
  const files = fs.readdirSync(here).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  assert.ok(files.length > 10)
  // A quoted provider or model-family word next to a comparison, or a provider-named `case`.
  const word = '(anthropic|claude-cli|openai|cursor|grok|fireworks|local|gpt-|llava|gemma|llama)'
  const compared = new RegExp(`(===|!==|\\.includes\\(|\\.startsWith\\(|case\\s)\\s*['"\`]${word}['"\`:-]|['"\`]${word}['"\`]\\s*(===|!==)`, 'i')
  for (const f of files) {
    const src = fs.readFileSync(path.join(here, f), 'utf8')
    src.split('\n').forEach((line, n) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return
      assert.ok(!compared.test(line), `${f}:${n + 1} compares to a provider or model name: ${line.trim()}`)
    })
    assert.ok(!/capsOf\([^)]*\)\.tools/.test(src), `${f} gates on capsOf().tools`)
  }
})
