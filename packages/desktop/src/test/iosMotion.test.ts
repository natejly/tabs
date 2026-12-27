import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'

// The iPhone app's motion follows the desktop's. Its numbers live in Theme.swift's `Motion`; the desktop's in motion.css and styles.css.
const ios = path.join(import.meta.dirname, '../../../../ios/Boathouse')
const css = ['motion.css', 'styles.css'].map((f) => readFileSync(path.join(import.meta.dirname, '../renderer/src', f), 'utf8')).join('\n')
const theme = readFileSync(path.join(ios, 'App/Theme.swift'), 'utf8')
const fix = 'update `Motion` in ios/Boathouse/App/Theme.swift to match the desktop'

const swift = (name: string): number => {
  const m = theme.match(new RegExp(`static let [^\\n]*\\b${name}(?:: CGFloat)? = ([\\d.]+)`))
  assert.ok(m, `Motion.${name}`)
  return Number(m[1])
}
/** A token's value in seconds, as set outside Reduce Motion (the first one in the file). */
const token = (name: string): number => {
  const m = css.match(new RegExp(`${name}: ([\\d.]+)ms;`))
  assert.ok(m, name)
  return Number(m[1]) / 1000
}
const rise = (name: string): number => {
  const m = css.match(new RegExp(`@keyframes ${name} \\{ from \\{[^}]*?(\\d+)px`))
  assert.ok(m, `@keyframes ${name}`)
  return Number(m[1])
}

test('iPhone motion uses the desktop durations, distances and curve', () => {
  for (const [name, dur] of [['hover', '--dur-hover'], ['snap', '--dur-snap'], ['enter', '--dur-enter'], ['spring', '--dur-spring'], ['reveal', '--dur-reveal'], ['statusFlip', '--dur-hover']] as const) assert.equal(swift(name), token(dur), `${name}: ${fix}`)
  for (const [name, frames] of [['msgRise', 'msg-rise'], ['cardRise', 'card-rise']] as const) assert.equal(swift(name), rise(frames), `${name}: ${fix}`)
  assert.match(css, /--ease-out: cubic-bezier\(0\.23, 1, 0\.32, 1\)/, 'the desktop curve changed: change it here and in Theme.swift')
  assert.match(theme, /func easeOut\(_ d: Double\) -> Animation \{ \.timingCurve\(0\.23, 1, 0\.32, 1, duration: d\) \}/, fix)
  // The rules those tokens stand for.
  assert.match(css, /\.enter > \* \{ animation: msg-rise var\(--dur-enter\) var\(--ease-out\)/)
  assert.match(css, /\.approval\.pending \{ animation: card-rise var\(--dur-enter\) var\(--ease-out\)/)
  assert.match(css, /--dur-1: var\(--dur-hover\);/)
  assert.match(css, /\.status-flip \{[^}]*animation: status-flip var\(--dur-1\) var\(--ease-out\)/)
})

test('iPhone: a message and a waiting card arrive on the desktop curve and time', () => {
  const at = (file: string, start: string) => readFileSync(path.join(ios, file), 'utf8').split('\n').find((l) => l.includes(start))
  assert.match(at('Views/Chat/EntryRow.swift', '.entrance(rise,')!, /animation: Motion\.easeOut\(Motion\.enter\)/)
  assert.match(at('Views/Chat/ApprovalCardView.swift', '.entrance(ui.status == .pending')!, /animation: Motion\.easeOut\(Motion\.enter\)/)
})

test('iPhone: every animation asks for Reduce Motion', () => {
  const bad: string[] = []
  const guarded = new Set<string>() // `withAnimation` behind a check of its own
  for (const f of readdirSync(ios, { recursive: true, encoding: 'utf8' }).filter((x) => x.endsWith('.swift') && !x.endsWith('Theme.swift'))) {
    readFileSync(path.join(ios, f), 'utf8').split('\n').forEach((l, i) => {
      const code = l.replace(/(^|\s)\/\/.*$/, '')
      if (/\.animation\(/.test(code) && !/TimelineView\(\.animation|\.animation\(reduce(Motion)? \? nil : Motion\./.test(code)) bad.push(`${f}:${i + 1} .animation without \`reduceMotion ? nil : Motion...\``)
      if (/\bwithAnimation\b/.test(code)) {
        if (/withAnimation\(Motion\./.test(code) && f.endsWith('ChatView.swift')) guarded.add(code.trim())
        else bad.push(`${f}:${i + 1} withAnimation: use Motion.run(_:reduce:)`)
      }
    })
  }
  assert.deepEqual(bad, [])
  // ChatView's three: the send glide (`gliding` is false under Reduce Motion), the flash (its guard returns first) and the status flip (its branch is not drawn). A new one needs the same look.
  assert.equal(guarded.size, 3)
})
