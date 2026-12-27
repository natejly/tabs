import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { MAX_BOT_DOWNLOADS, addBotDownload, botDownloadPrompt, capBotDownload, type BotDownload } from '../shared/botDownloads'

const d = (n: number): BotDownload => ({ name: `f${n}`, path: `/x/f${n}`, size: n, host: 'a.example', at: n })
test('the Bot download list is newest first and capped', () => {
  let l: BotDownload[] = []
  for (let i = 0; i < MAX_BOT_DOWNLOADS + 5; i++) l = addBotDownload(l, d(i))
  assert.equal(l.length, MAX_BOT_DOWNLOADS)
  assert.equal(l[0]!.name, `f${MAX_BOT_DOWNLOADS + 4}`)
})
test('the prompt names file, site and size', () => {
  const p = botDownloadPrompt('r.pdf', 'a.example', 3 * 1024 ** 2)
  assert.match(p.message, /r\.pdf/)
  assert.match(p.detail, /a\.example.*3\.0 MB/)
})

// sec-1-10 / sec-2-06: a download of unknown (0) or understated size is cut when the bytes written pass the cap.
test('a download of unknown size is cancelled once the received bytes pass 1 GiB', () => {
  let received = 0, cancelled = 0, fire = () => {}
  const why: string[] = []
  capBotDownload({ on: (_ev, cb) => { fire = cb }, getReceivedBytes: () => received, cancel: () => { cancelled++ } }, 0, () => true, (w) => why.push(w))
  received = 1024 ** 3; fire(); assert.equal(cancelled, 0, 'exactly at the cap is fine')
  received = 1024 ** 3 + 1; fire(); fire(); assert.equal(cancelled, 1)
  assert.deepEqual(why, ['size'])
})
test('a download that said how big it is may be that big and no bigger, while the disk has room', () => {
  let received = 0, cancelled = 0, fire = () => {}, room = true
  const why: string[] = [], total = 5 * 1024 ** 3
  const start = () => capBotDownload({ on: (_ev, cb) => { fire = cb }, getReceivedBytes: () => received, cancel: () => { cancelled++ } }, total, () => room, (w) => why.push(w))
  start(); received = total; fire(); assert.equal(cancelled, 0)
  received = total + 1; fire(); assert.equal(cancelled, 1)
  start(); received = 10; room = false; fire(); assert.equal(cancelled, 2)
  assert.deepEqual(why, ['size', 'disk'])
})

test('the Bot download handler wires capBotDownload (sec-1-10)', () => {
  assert.match(readFileSync(new URL('../main/botDownloads.ts', import.meta.url), 'utf8'), /capBotDownload\(item, total,/)
})
