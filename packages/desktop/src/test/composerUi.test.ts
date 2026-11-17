import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const src = readFileSync(new URL('../renderer/src/components/Composer.tsx', import.meta.url), 'utf8')
const editor = readFileSync(new URL('../renderer/src/components/BotEditor.tsx', import.meta.url), 'utf8')

test('composer: "+" Attach files button, no mic, no read-aloud control, no attach caps', () => {
  // With no open Browser tab the "+" is the plain file picker; with one it becomes the Attach menu (Attach files, Open pages).
  assert.match(src, /aria-label=\{pages\.length \? 'Attach' : 'Attach files'\}[\s\S]*?if \(!pages\.length\) return fileInput\.current\?\.click\(\)[\s\S]*?<Icon name="plus" \/>/)
  assert.match(src, /<Tip label=\{pages\.length \? 'Attach' : 'Attach files'\}/)
  assert.doesNotMatch(src, /MicButton|SpeakerToggle|Read replies aloud|insertDictation|stopSpeaking/)
  assert.match(src, /Hands-free voice/)
  assert.doesNotMatch(src, /mic-hint|prominent/)
  assert.match(src, /aria-pressed=\{hands\.pressed/)
  assert.match(src, /talk\.hold/)
  assert.match(src, /title=\{hands\.label\}/)
  assert.match(src, /boat-live/)
  assert.doesNotMatch(src, /MAX_ATTACHMENTS|too large|up to \d+/)
  assert.match(src, /onPaste=/) // paste attach stays
  assert.match(src, /addEventListener\('drop'/) // drag-anywhere stays
})

test('composer: trailing live-voice button when empty, Send when there is content', () => {
  assert.match(src, /trailingButton\(hasContent\) === 'voice'/)
  assert.match(src, /aria-label="Start live voice"[\s\S]*?onPointerDown=\{\(\) => \{ if \(!push\) return; talk\.hold\(true\)[\s\S]*?onPointerUp=\{\(\) => \{ if \(push\) talk\.hold\(false\)[\s\S]*?onClick=\{\(\) => \{ if \(!push\) emit\('talk:toggle', agentId\) \}\}/)
  assert.match(src, /<Icon name="wave" \/>/)
})

test('composer: permissions are set in Settings; Plan remains its own toggle button', () => {
  assert.doesNotMatch(src, /aria-label="Permissions"/)
  assert.doesNotMatch(src, /mode-step/)
  assert.doesNotMatch(src, /cycleStep/)
  const plan = src.split('\n').find((l) => l.includes('mode-plan-btn"'))!
  assert.match(plan, /<button type="button"[^>]*aria-pressed=\{plan\}[^>]*onClick=\{togglePlan\}>Plan<\/button>/)
})

test('Bot editor: permission level offers the complete Settings scale', () => {
  assert.match(editor, /<Field setting="autonomy.skip-permissions" label="Permission level">/)
  assert.match(editor, /PERMISSION_STEPS\.map/)
  assert.match(editor, /chatStepPatch/)
})
