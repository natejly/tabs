import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AppRow } from '@boathouse/protocol'
import { ConnectCard } from '../renderer/src/plugins/core/widgets'
import { connectableApps } from '../renderer/src/components/onboarding/appsList'
import { nextStep, STEPS, stepText } from '../renderer/src/components/onboarding/steps'
import { decisionWidget } from '../renderer/src/lib/visibility'
import type { WidgetProps } from '../renderer/src/widgets/kit'

const html = (data: unknown, state: WidgetProps['state'] = 'active') => renderToStaticMarkup(createElement(ConnectCard, { data, state, createdAt: 1, act: async () => true }))

test('connect card: name, the plugin\'s own sentence and ONE button while waiting', () => {
  const h = html({ pluginId: 'google', name: 'Google', hint: 'Sign in to Google.' })
  assert.match(h, /Connect Google/)
  assert.match(h, /Sign in to Google\./)
  assert.equal((h.match(/<button/g) ?? []).length, 1)
  assert.match(h, />Connect</)
})

test('connect card: an app that is not on for the Bot turns on and connects in one tap', () => {
  const h = html({ pluginId: 'imessage', name: 'Messages', enable: true })
  assert.equal((h.match(/<button/g) ?? []).length, 1)
  assert.match(h, /Turn on and connect/)
})

test('connect card: connected state has no button, and neither does a settled card', () => {
  const c = html({ pluginId: 'google', name: 'Google', connected: true }, 'done')
  assert.match(c, /Google is connected/)
  assert.equal(c.includes('<button'), false)
  assert.equal(html({ pluginId: 'google', name: 'Google' }, 'done').includes('<button'), false)
})

test('connect card: is a decision card, so the simple chat shows it', () => {
  assert.equal(decisionWidget('core.connect'), true)
})

test('onboarding step order: welcome, model, browser, apps, bot; apps is the one before "Meet your first Bot"', () => {
  assert.deepEqual([...STEPS], ['welcome', 'model', 'browser', 'apps', 'bot'])
  assert.equal(nextStep('browser'), 'apps')
  assert.equal(nextStep('apps'), 'bot')
  assert.equal(stepText('apps'), 'Step 4 of 5')
})

test('connect your apps lists what reports a connect descriptor and connected accounts, never core or always-on rows', () => {
  const row = (o: Partial<AppRow>): AppRow => ({ id: 'x', name: 'X', icon: 'i', description: '', kind: 'builtin', state: 'ready', usedBy: [], tools: [], version: '1', enabledGlobally: true, ...o }) as AppRow
  const rows = [
    row({ id: 'google', kind: 'account', state: 'needs_connection', connect: { kind: 'oauth' } }),
    row({ id: 'gdone', kind: 'account', state: 'ready' }),
    row({ id: 'phone', state: 'needs_connection', connect: { kind: 'open', target: 'app' } }),
    row({ id: 'core', alwaysOn: true, connect: { kind: 'oauth' } }),
    row({ id: 'plain' }),
  ]
  assert.deepEqual(connectableApps(rows).map((r) => r.id), ['google', 'gdone', 'phone'])
})
