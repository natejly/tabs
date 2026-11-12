import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MATE_SHAPES } from '@boathouse/protocol'
import { BotCrewmate } from '../renderer/src/components/crewmate/BotCrewmate'
import { Crewmate } from '../renderer/src/components/crewmate/Crewmate'

test('Crewmate server-renders a finite first frame for every shape, with an aria-label', () => {
  for (const shape of MATE_SHAPES) {
    const m = renderToStaticMarkup(h(Crewmate, { shape, color: 'mint', label: 'Scout, idle', variant: 'outline' }))
    assert.match(m, /aria-label="Scout, idle"/); assert.doesNotMatch(m, /NaN|undefined/)
  }
})

test('variant: outline draws the ring (two subpaths), solid one; photo hides the eyes and clips', () => {
  const sub = (v: 'outline' | 'solid') => (renderToStaticMarkup(h(Crewmate, { shape: 'circle', color: '#8E8CF8', variant: v })).match(/data-c="body" d="([^"]+)"/)![1].match(/M/g) ?? []).length
  assert.equal(sub('outline'), 2); assert.equal(sub('solid'), 1)
  const p = renderToStaticMarkup(h(Crewmate, { shape: 'circle', color: 'sky', photo: 'data:image/png;base64,AAAA' }))
  assert.match(p, /<image/); assert.match(p, /display="none"/)
})

test('BotCrewmate: main Bot is the lavender squircle; old Bots get a stable derived look; moods map', () => {
  const main = renderToStaticMarkup(h(BotCrewmate, { agent: { id: 'x', name: 'Boathouse', isMain: true }, mood: 'sleeping' }))
  assert.match(main, /fill="#8E8CF8"/); assert.match(main, /aria-label="Boathouse, sleepy"/)
  const a = renderToStaticMarkup(h(BotCrewmate, { agent: { id: 'b-1', name: 'A' } })), b = renderToStaticMarkup(h(BotCrewmate, { agent: { id: 'b-1', name: 'A' } }))
  assert.equal(a, b)
})
