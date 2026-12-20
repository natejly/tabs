import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { remoteBase } from './remoteurl.js'

test('remote browser address: empty is off; a Tailscale or https address is normalised; junk is off', () => {
  const at = (v: unknown) => remoteBase({ settings: { pluginSetting: () => v } } as unknown as Ctx)
  assert.equal(at(''), undefined)
  assert.equal(at(undefined), undefined)
  assert.equal(at('100.99.2.50:4000'), 'http://100.99.2.50:4000')
  assert.equal(at('https://box.tailnet.ts.net/'), 'https://box.tailnet.ts.net')
  assert.equal(at('http://example.com'), undefined)
})
