import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const src = readFileSync(new URL('../renderer/src/components/Composer.tsx', import.meta.url), 'utf8')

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

test('composer: mode label is a plain-text button that cycles the mode', () => {
  const line = src.split('\n').find((l) => l.includes('className="mode-label"'))!
  assert.ok(line)
  assert.match(line, /<button type="button" className="mode-label"/)
  assert.match(line, /onClick=\{cycleMode\}/)
  assert.match(line, /aria-label=/)
  assert.doesNotMatch(src, /<span className="mode-label"/)
  assert.doesNotMatch(line, /<Icon/)
})

test('modeLabel: Normal reads Ask with the autonomy posture in the tooltip', async () => {
  const { modeLabel } = await import('../renderer/src/lib/commands')
  const n = modeLabel('normal', 'high', true)
  assert.equal(n.text, 'Ask')
  assert.match(n.title, /^Ask · Autonomy: Act on its own, asks before risky things\. Shift\+Tab or ⌘⇧M cycles/)
  assert.match(modeLabel('normal', 'careful', false).title, /Asks before every write.*Ctrl\+Shift\+M/)
  assert.equal(modeLabel('plan', 'high', true).text, 'Plan')
  assert.doesNotMatch(modeLabel('plan', 'high', true).title, /Autonomy/)
})
