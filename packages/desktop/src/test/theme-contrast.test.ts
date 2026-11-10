import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BAD_FG, THEMES, contrast } from '@boathouse/protocol'

// Theme tokens are plain hex (themes.test.ts enforces that), so no color-mix/var resolving is needed.
// Banner status colors are only an 8px dot (banner text is --text), so the *-soft backgrounds are not checked.
const TEXT = ['text', 'text2', 'text3', 'accent', 'ok', 'warn', 'bad', 'info'] as const

test('text and status tokens reach AA (4.5:1) on bg, surface, surface-2 and hover (full matrix incl. tints: protocol themes.test.ts); accentFg on accent', () => {
  const fails: string[] = []
  for (const { id, t } of THEMES) {
    for (const k of TEXT) for (const b of ['bg', 'surface', 'surface2', 'surfaceHover'] as const) {
      const r = contrast(t[k], t[b]); if (r < 4.5) fails.push(`${id} ${k} ${t[k]} on ${b} ${t[b]} = ${r.toFixed(2)}`)
    }
    const r = contrast(t.accentFg, t.accent); if (r < 4.5) fails.push(`${id} accentFg ${t.accentFg} on accent ${t.accent} = ${r.toFixed(2)}`)
    const bf = BAD_FG[id] ?? ''; const rb = contrast(bf, t.bad); if (rb < 4.5) fails.push(`${id} badFg ${bf} on bad ${t.bad} = ${rb.toFixed(2)}`)
  }
  assert.deepEqual(fails, [])
})
