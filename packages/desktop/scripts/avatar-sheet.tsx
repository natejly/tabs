// Renders the avatar sample sheet to a PNG: `pnpm exec tsx --tsconfig tsconfig.web.json scripts/avatar-sheet.tsx [out.png]`.
/** @jsxRuntime automatic */
/** @jsxImportSource react */
import { chromium } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { AVATAR_ACCENTS, AVATAR_ACCESSORIES, AVATAR_EYEWEAR, AVATAR_GLYPHS, AVATAR_HATS, AVATAR_LABELS, fallbackAvatar, type AgentStatus, type AvatarSpec } from '@boathouse/protocol'
import { Pebble } from '../src/renderer/src/components/Pebble'
import { COLORS } from '../src/renderer/src/lib/bean'

const out = process.argv[2] ?? '/Users/natejly/Desktop/personal-agent/mobile-ref/avatars.png'
const colors = Object.keys(COLORS)
const none: AvatarSpec = { glyph: 'none', hat: 'none', eyewear: 'none', accessory: 'none', colors: { accent: 'blue' } }
const bots = [['Recruiting', 'Hiring and candidate screens'], ['Inbox Keeper', 'Email triage'], ['Claude Code', 'Terminal coding sessions'], ['Cursor', ''], ['Researcher', 'Look things up'], ['Chef', 'Recipes and meals'], ['Tutor', 'Homework help'], ['Handyman', 'Fix and build things'], ['DJ', 'Music and playlists'], ['Budget', 'Finance and expenses']]
const P = (id: string, avatar: AvatarSpec, size: number, status: AgentStatus = 'idle', i = 0) => <Pebble agent={{ id, name: id, color: COLORS[colors[i % colors.length] as keyof typeof COLORS], avatar }} status={status} size={size} />
const cell = (n: React.ReactNode, label: string) => <figure>{n}<figcaption>{label}</figcaption></figure>
const family = (title: string, ids: readonly string[], mk: (id: string) => AvatarSpec) => <section><h2>{title}</h2><div className="row">{ids.map((id, i) => cell(P(id, mk(id), 56, 'idle', i + 3), AVATAR_LABELS[id]))}</div></section>

const page = (
  <>
    <section><h2>Example Bots (rules + hash fallback) at 28 / 40 / 64 px</h2>
      <div className="row">{bots.map(([name, role], i) => { const a = fallbackAvatar({ name, role }); return <figure key={name}><div className="stack">{[28, 40, 64].map((s) => P(name, a, s, 'idle', i))}</div><figcaption>{name}<br />{a.glyph}/{a.hat}/{a.eyewear}/{a.accessory}</figcaption></figure> })}</div></section>
    <section><h2>Status variants (same Bot, 64 / 28 px)</h2>
      <div className="row">{(['idle', 'thinking', 'working', 'waiting'] as const).map((s) => cell(<div className="stack">{P('Researcher', { ...none, glyph: 'search', hat: 'beret', eyewear: 'round', accessory: 'bowtie', colors: { accent: 'red' } }, 64, s, 4)}{P('Researcher', { ...none, glyph: 'search', hat: 'beret', eyewear: 'round', accessory: 'bowtie', colors: { accent: 'red' } }, 28, s, 4)}</div>, s))}</div></section>
    {family('Glyphs', AVATAR_GLYPHS.slice(1), (id) => ({ ...none, glyph: id as AvatarSpec['glyph'] }))}
    {family('Hats (accent gold)', AVATAR_HATS.slice(1), (id) => ({ ...none, hat: id as AvatarSpec['hat'], colors: { accent: 'gold' } }))}
    {family('Eyewear (accent red)', AVATAR_EYEWEAR.slice(1), (id) => ({ ...none, eyewear: id as AvatarSpec['eyewear'], colors: { accent: 'red' } }))}
    {family('Accessories (accent green, glyph star)', AVATAR_ACCESSORIES.slice(1), (id) => ({ ...none, glyph: 'star', accessory: id as AvatarSpec['accessory'], colors: { accent: 'green' } }))}
    {family('Accents (crown + bowtie)', Object.keys(AVATAR_ACCENTS), (id) => ({ ...none, hat: 'crown', accessory: 'bowtie', colors: { accent: id as AvatarSpec['colors']['accent'] } }))}
    <section><h2>Hats at 28 px on every color</h2><div className="row">{colors.map((c, i) => <div key={c} className="stack">{P(c, { ...none, hat: AVATAR_HATS[1 + (i % 11)], eyewear: AVATAR_EYEWEAR[1 + (i % 5)], colors: { accent: 'gold' } }, 28, 'idle', i)}</div>)}</div></section>
  </>
)

const css = readFileSync(new URL('../src/renderer/src/styles.css', import.meta.url), 'utf8')
const html = `<!doctype html><meta charset=utf-8><style>${css}</style><style>*{animation:none!important}html,body{height:auto!important;overflow:visible!important}body{background:#f4f1ea;color:#222;font:12px system-ui;margin:20px}h2{font-size:13px;margin:18px 0 8px}.row{display:flex;flex-wrap:wrap;gap:14px}.stack{display:flex;gap:8px;align-items:center}figure{margin:0;text-align:center;display:flex;flex-direction:column;align-items:center;gap:4px;min-width:64px}figcaption{font-size:10px;color:#555}</style><body>${renderToStaticMarkup(page)}`
writeFileSync('/tmp/avatar-sheet.html', html)
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
const pg = await browser.newPage({ viewport: { width: 1000, height: 600 }, deviceScaleFactor: 2 })
await pg.goto('file:///tmp/avatar-sheet.html')
await pg.screenshot({ path: out, fullPage: true })
await browser.close()
console.log(out)
