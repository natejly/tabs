import assert from 'node:assert/strict'
import { mock, test } from 'node:test'

const here = (p: string) => new URL(p, import.meta.url).href
const calls: string[] = []
const R = '../renderer/src/'
mock.module(here(`${R}plugins/claude-code/api.ts`), { namedExports: { codeApi: { config: async () => ({ repos: [] }), session: async () => null } } })
mock.module(here(`${R}components/NewTabCoding.tsx`), { namedExports: { pickStartRepo: (id: string) => { calls.push(`pick:${id}`) } } })
mock.module(here(`${R}lib/bus.ts`), { namedExports: { emit: () => undefined, requestCodeComposer: (b: string) => { calls.push(`compose:${b}`) } } })
mock.module(here(`${R}plugins/claude-code/sessions/front.ts`), { namedExports: { frontSessionId: () => null } })
mock.module(here(`${R}plugins/claude-code/tab/api.ts`), { namedExports: { tabApi: {} } })
mock.module(here(`${R}plugins/claude-code/tab/SideChat.tsx`), { namedExports: { startHere: async () => undefined } })
mock.module(here(`${R}plugins/claude-code/sessions/actions.ts`), { namedExports: { copyPr: async () => undefined } })

;(globalThis as unknown as { window: unknown }).window = { getSelection: () => null }

const env = (o: { agentId?: string; homeBotId?: string } = {}) => {
  const log: string[] = []
  return { log, env: { ...o, select: (id: string) => log.push(`select:${id}`), navigate: (to: string) => log.push(`nav:${to}`), toast: (m: string) => log.push(`toast:${m}`), openBeside() {}, settings: {}, patchSettings: async () => undefined } as never }
}

test('⌘K always has "Start a coding session…" first, even with no project', async () => {
  const { paletteActions } = await import('../renderer/src/plugins/claude-code/palette')
  const rows = await paletteActions()
  assert.equal(rows[0]!.id, 'cc-start')
  assert.equal(rows[0]!.label, 'Start a coding session…')
  assert.ok(rows.some((r) => r.id === 'cc-new-scratch'))
})

test('cc-start opens the start box for the open Bot with no repo preselected; with no Bot it toasts', async () => {
  const { paletteActions } = await import('../renderer/src/plugins/claude-code/palette')
  const row = (await paletteActions())[0]!
  calls.length = 0
  const a = env({ agentId: 'bot1', homeBotId: 'home' })
  await row.run(a.env)
  assert.deepEqual(a.log, ['select:bot1', 'nav:chat'])
  assert.deepEqual(calls, []) // asked for after ⌘K has closed and handed focus back
  await new Promise((r) => setTimeout(r, 400))
  assert.deepEqual(calls, ['compose:bot1']) // no pick: no repo preselected
  calls.length = 0
  const b = env()
  await row.run(b.env)
  assert.deepEqual(b.log, ['toast:Add a Bot first'])
  assert.deepEqual(calls, [])
})
