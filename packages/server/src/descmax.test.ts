import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DESC_MAX } from './snapshot.js'
import { FakeClaude, makeCtx } from './testutil.js'

/** The snapshot clips each property description to DESC_MAX, so a longer built-in one silently loses its tail. */
test('built-in property descriptions fit DESC_MAX', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const long: string[] = []
    const walk = (where: string, props: unknown): void => {
      if (!props || typeof props !== 'object') return
      for (const [k, v] of Object.entries(props as Record<string, { description?: unknown; properties?: unknown; items?: { properties?: unknown } }>)) {
        if (typeof v?.description === 'string' && v.description.length > DESC_MAX) long.push(`${where}.${k} (${v.description.length})`)
        walk(`${where}.${k}`, v?.properties)
        walk(`${where}.${k}[]`, v?.items?.properties)
      }
    }
    for (const m of ctx.plugins.list()) for (const t of m.tools) walk(`${m.id}/${t.name}`, t.properties)
    assert.deepEqual(long, [])
  } finally { cleanup() }
})
