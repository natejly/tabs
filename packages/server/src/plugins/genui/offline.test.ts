import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import fs from 'node:fs'
import os from 'node:os'
import { test } from 'node:test'
import '../../testutil.js'
import { findBrowser } from '../boathouse-browser/binary.js'
import { renderHtml } from './htmlpreview.js'

const browser = (() => { try { return !!findBrowser() } catch { return false } })()
const ip = Object.values(os.networkInterfaces()).flat().find((a) => a?.family === 'IPv4' && !a.internal)?.address

test('a page drawn off screen sends no WebRTC packets, even from a fresh frame, and its profile is removed', { skip: !browser || !ip }, async () => {
  let packets = 0
  const udp = dgram.createSocket('udp4').on('message', () => { packets++ })
  await new Promise<void>((r) => udp.bind(0, r))
  const tmp = process.env.TMPDIR, mine = fs.mkdtempSync(`${os.tmpdir()}/offline-test-`)
  process.env.TMPDIR = mine
  try {
    const stun = `stun:${ip}:${udp.address().port}`
    await renderHtml(`<p>a</p><script>const f=document.createElement('iframe');document.body.append(f);const p=new f.contentWindow.RTCPeerConnection({iceServers:[{urls:'${stun}'}]});p.createDataChannel('x');p.createOffer().then((o)=>p.setLocalDescription(o))</script>`, { width: 400, dark: false })
    await new Promise((r) => setTimeout(r, 1000))
    assert.equal(packets, 0)
    assert.deepEqual(fs.readdirSync(mine).filter((n) => n.startsWith('html-preview-')), [])
  } finally {
    if (tmp === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = tmp
    udp.close()
    fs.rmSync(mine, { recursive: true, force: true })
  }
})
