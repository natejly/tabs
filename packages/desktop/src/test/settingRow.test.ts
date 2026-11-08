import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SettingRow, rowShown, sentenceCount } from '../renderer/src/pages/settingRow'

test('setting row puts the label and one sentence on the left', () => {
  const html = renderToStaticMarkup(createElement(SettingRow, {
    label: 'Morning note',
    desc: 'A short note each morning about your day.',
  }, createElement('select', { id: 't' })))
  assert.match(html, /class="set-row"/)
  assert.match(html, /set-row-label/)
  assert.match(html, />Morning note</)
  assert.match(html, /set-row-desc/)
  assert.match(html, /A short note each morning about your day\./)
  assert.equal(html.includes('hint desc'), false)
  const bare = renderToStaticMarkup(createElement(SettingRow, { label: 'Notch' }, createElement('button')))
  assert.equal(bare.includes('set-row-desc'), false)
})

test('dev mode gates technical rows and never shows the retired web-pages setting', () => {
  // ids are registry ids (the old DEV_ONLY_ROWS / EVERYDAY_ROWS lists, now tiers in the registry)
  for (const id of ['general.notifications', 'models.default', 'autonomy.level', 'voice.speed', 'voice.wake', 'voice.mic', 'routines.morning', 'general.timezone', 'health.webhooks', 'general.dev-mode', 'voice.model', 'models.effort', 'models.reviewer']) assert.equal(rowShown(id, false), true, id)
  for (const id of ['voice.stt-engine', 'voice.transcriber', 'voice.ptt', 'voice.wake-engine', 'voice.tts-engine', 'voice.pause', 'autonomy.quick-model']) {
    assert.equal(rowShown(id, false), false, id)
    assert.equal(rowShown(id, true), true, id)
  }
  assert.equal(rowShown('web-pages', false), false)
  assert.equal(rowShown('web-pages', true), false)
  assert.equal(sentenceCount('Auto uses a saved OpenAI key, and otherwise stays on this Mac.'), 1)
  assert.equal(sentenceCount('One. Two.'), 2)
})
