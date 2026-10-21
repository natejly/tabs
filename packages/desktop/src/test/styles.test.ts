import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const css = readFileSync(new URL('../renderer/src/styles.css', import.meta.url), 'utf8')

// Regression: ISSUE-003 — .list/.add-routine margin shorthand cancelled .page > * centering on the Routines page
// Found by /qa on 2026-10-21
test('.list and .add-routine do not reset inline margins (keeps .page > * centered)', () => {
  for (const sel of ['.list', '.add-routine']) {
    const body = css.match(new RegExp(`^\\${sel}\\s*\\{([^}]*)\\}`, 'm'))?.[1]
    assert.ok(body, `${sel} rule exists`)
    assert.doesNotMatch(body, /(^|[;\s])margin\s*:/, `${sel} must use margin-block, not margin shorthand`)
  }
})
