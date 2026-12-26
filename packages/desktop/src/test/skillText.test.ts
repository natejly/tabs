import assert from 'node:assert/strict'
import { test } from 'node:test'
import { skillBlurb, skillTitle } from '../renderer/src/lib/skillText'

test('skill ids read as names, brand included', () => {
  assert.equal(skillTitle('how-boathouse-works'), 'How Tabs works')
  assert.equal(skillTitle('pptx-edit'), 'PowerPoint edit')
})
test('skill blurb is one plain sentence without the model-facing tail', () => {
  assert.equal(skillBlurb('How the Boathouse app looks to the owner: tabs, threads. Load it when the owner asks.'), 'How the Tabs app looks to the owner')
  assert.equal(skillBlurb('Use when asked to make a deck (.pptx). Builds with deck_build.'), 'Make a deck (.pptx).')
  assert.equal(skillBlurb('Use for talk decks. Adds rules.'), 'Talk decks.')
  assert.equal(skillBlurb('How Tabs works: features, settings, commands — read when the owner asks'), 'How Tabs works')
})
