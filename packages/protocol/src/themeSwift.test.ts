import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { themeSwift } from './themeSwift.js'

test('checked-in ThemeTokens.swift matches the generator', () => {
  const file = readFileSync(new URL('../../../ios/TabsKit/Sources/TabsKit/ThemeTokens.swift', import.meta.url), 'utf8')
  assert.equal(file, themeSwift(), 'stale: run `pnpm --filter @tabs/desktop exec tsx scripts/theme-swift.ts`')
})
