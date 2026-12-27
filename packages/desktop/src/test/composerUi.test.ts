import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const src = readFileSync(new URL('../renderer/src/components/Composer.tsx', import.meta.url), 'utf8')
const editor = readFileSync(new URL('../renderer/src/components/BotEditor.tsx', import.meta.url), 'utf8')

test('composer: "+" Attach files button, no mic button, no talk mode, no read-aloud control, no attach caps', () => {
  // With no open Browser tab the "+" is the plain file picker; with one it becomes the Attach menu (Attach files, Open pages).
  // The labels are wrapped in t() for the interface language (P131, 2554dfa18); the source is t('Attach') / t('Attach files').
  // A simple Bot chat keeps mode, model and context in the same menu, and the label says so.
  assert.match(src, /pages\.length \? t\('Attach'\) : t\('Attach files'\)[\s\S]*?<Tip label=\{plusLabel\}/)
  assert.match(src, /aria-label=\{plusLabel\}[\s\S]*?if \(!plusMenu\) return fileInput\.current\?\.click\(\)[\s\S]*?<Icon name="plus" \/>/)
  assert.doesNotMatch(src, /MicButton|SpeakerToggle|Read replies aloud|insertDictation|stopSpeaking/)
  assert.doesNotMatch(src, /Hands-free voice|voice-mic|talk\.hold|talk:toggle|usePttRecording|useTalk|boat-live|name="mic"|name="wave"/i)
  assert.doesNotMatch(src, /mic-hint|prominent/)
  assert.doesNotMatch(src, /MAX_ATTACHMENTS|too large|up to \d+/)
  assert.match(src, /onPaste=/) // paste attach stays
  assert.match(src, /addEventListener\('drop'/) // drag-anywhere stays
})

test('composer: Send is the only trailing button when the box is empty (voice was archived)', () => {
  assert.doesNotMatch(src, /trailingButton|Start live voice/)
  assert.match(src, /aria-label=\{failed \? t\('Remove or retry the failed file'\)/) // wrapped in t() for the interface language (P131)
})

test('composer: one mode chip replaces the Plan button; the cycle key is not Shift+Tab', () => {
  assert.doesNotMatch(src, /aria-label="Permissions"|mode-step|mode-plan-btn/)
  assert.match(src, /<ComposerMode mode=\{mode\} plan=\{plan\}/)
  assert.match(src, /isModeCycleKey\(e, mac\)/)
  assert.doesNotMatch(readFileSync(new URL('../renderer/src/lib/composerMode.ts', import.meta.url), 'utf8'), /'Tab'/)
})

test('Bot editor: permission mode offers the chat menu choices, saved as the Bot\'s own value', () => {
  assert.match(editor, /<Field setting="autonomy.skip-permissions" label=\{t\('Permission mode'\)\}>/)
  assert.match(editor, /LEVEL_ITEMS\.map/)
  assert.match(editor, /modePatch\(next\), lasting: true/)
})
