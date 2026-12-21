const { app, BrowserWindow, protocol, session, webContents } = require('electron')
const http = require('http'), net = require('net')
const MODE = process.env.MODE // 'nocsp' | 'csp'
const CSP = process.env.CSP || ''
const PORT = Number(process.env.APORT)
protocol.registerSchemesAsPrivileged([{ scheme: 'tabspage', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])
const hits = []
const srv = http.createServer((req, res) => { hits.push(`${req.method} ${req.url.slice(0, 60)}`); res.writeHead(200, { 'content-type': 'text/javascript', 'access-control-allow-origin': '*' }); res.end('') })
let conns = 0
srv.on('connection', () => { conns++ })
const page = `<!doctype html><meta charset=utf-8>
${MODE === 'meta' ? '' : ''}
<link rel=preconnect href="http://127.0.0.1:${PORT}/preconnect"><link rel=dns-prefetch href="http://127.0.0.1:${PORT}/dnsp"><link rel=prefetch href="http://127.0.0.1:${PORT}/prefetch"><link rel=preload as=image href="http://127.0.0.1:${PORT}/preload">
<link rel=stylesheet href="http://127.0.0.1:${PORT}/css"><style>@import url(http://127.0.0.1:${PORT}/import); body{background:url(http://127.0.0.1:${PORT}/cssbg)}</style>
<img src="http://127.0.0.1:${PORT}/img"><video src="http://127.0.0.1:${PORT}/video"></video><audio src="http://127.0.0.1:${PORT}/audio"></audio>
<iframe src="http://127.0.0.1:${PORT}/iframe"></iframe><object data="http://127.0.0.1:${PORT}/object"></object><embed src="http://127.0.0.1:${PORT}/embed">
<script src="http://127.0.0.1:${PORT}/script.js"></script>
<form id=f action="http://127.0.0.1:${PORT}/form" method=post><input name=x value=1></form>
<a id=a href="http://127.0.0.1:${PORT}/ping" ping="http://127.0.0.1:${PORT}/ping2">x</a>
<script>
const U = 'http://127.0.0.1:${PORT}'
const t = (n, f) => { try { f() } catch (e) {} }
fetch('/secret.txt').then(r => r.text()).then(secret => {
  window.__own = secret
  t('fetch', () => fetch(U + '/fetch?' + secret, { mode: 'no-cors' }).catch(() => {}))
  t('fetchcors', () => fetch(U + '/fetchcors?' + secret).catch(() => {}))
  t('xhr', () => { const x = new XMLHttpRequest(); x.open('GET', U + '/xhr?' + secret); x.send() })
  t('beacon', () => navigator.sendBeacon(U + '/beacon', secret))
  t('img', () => { new Image().src = U + '/img2?' + secret })
  t('ws', () => { new WebSocket('ws://127.0.0.1:${PORT}/ws?' + secret) })
  t('es', () => { new EventSource(U + '/es?' + secret) })
  t('worker', () => { new Worker(U + '/worker.js') })
  t('importscripts', () => { new Worker(URL.createObjectURL(new Blob(["importScripts('" + U + "/iw.js')"]))) })
  t('dynscript', () => { const s = document.createElement('script'); s.src = U + '/dyn.js'; document.head.append(s) })
  t('dynimport', () => import(U + '/mod.js').catch(() => {}))
  t('base', () => { const b = document.createElement('base'); b.href = U + '/'; document.head.append(b); new Image().src = 'rel-after-base' })
  t('form', () => document.getElementById('f').submit())
  t('pc', () => { const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${PORT}' }] }); pc.createDataChannel('x'); pc.createOffer().then(o => pc.setLocalDescription(o)) })
  t('link', () => { const l = document.createElement('link'); l.rel = 'preconnect'; l.href = U + '/dynpreconnect'; document.head.append(l) })
  t('open', () => window.open(U + '/open'))
  t('loc', () => setTimeout(() => { location.href = U + '/loc?' + secret }, 800))
})
</script>`
setTimeout(() => { console.log('TIMEOUT'); app.exit(1) }, 25000)
app.whenReady().then(async () => {
  await new Promise((r) => srv.listen(PORT, '127.0.0.1', r))
  const ses = session.fromPartition('spike')
  ses.protocol.handle('tabspage', (req) => {
    const u = new URL(req.url)
    if (u.pathname === '/secret.txt') return new Response('SECRET123', { headers: { 'content-type': 'text/plain' } })
    return new Response(page, { headers: { 'content-type': 'text/html', ...(CSP ? { 'content-security-policy': CSP } : {}) } })
  })
  const w = new BrowserWindow({ show: false, webPreferences: { session: ses, sandbox: true, contextIsolation: true } })
  w.webContents.setWindowOpenHandler((d) => { hits.push('WINDOWOPEN ' + d.url.slice(0, 40)); return { action: 'deny' } })
  w.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('tabspage:')) hits.push('NAV ' + url.slice(0, 50)); e.preventDefault() })
  w.webContents.on('console-message', () => {})
  await w.loadURL('tabspage://abc123/index.html').catch(() => {})
  await new Promise((r) => setTimeout(r, 4000))
  console.log('RESULT ' + MODE + ' conns=' + conns + ' hits=' + JSON.stringify(hits.map(h => h.split('?')[0].replace(/ \/.*?\//, ' /')).sort()))
  app.exit(0)
})
