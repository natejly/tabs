import { test } from 'node:test'
import assert from 'node:assert/strict'
import { applyActivationPolicy } from './activation'

const rec = () => { const calls: string[] = []; return { calls, app: { setActivationPolicy: (p: string) => void calls.push(p) } as never } }

test('regular on darwin by default', () => { const r = rec(); applyActivationPolicy(r.app, {}, 'darwin'); assert.deepEqual(r.calls, ['regular']) })
test('accessory when NO_FOCUS', () => { const r = rec(); applyActivationPolicy(r.app, { BOATHOUSE_NO_FOCUS: '1' }, 'darwin'); assert.deepEqual(r.calls, ['accessory']) })
test('no-op off darwin', () => { const r = rec(); applyActivationPolicy(r.app, {}, 'linux'); assert.deepEqual(r.calls, []) })
