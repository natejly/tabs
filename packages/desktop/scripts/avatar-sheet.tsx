// Renders the avatar archetype gallery to a PNG: `pnpm exec tsx --tsconfig tsconfig.web.json scripts/avatar-sheet.tsx [out.png]`.
/** @jsxRuntime automatic */
/** @jsxImportSource react */
import { chromium } from '@playwright/test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { ARCHETYPES, AVATAR_BACKGROUNDS, AVATAR_BADGES, AVATAR_EXPRESSIONS, AVATAR_HATS, AVATAR_LABELS, AVATAR_OUTFITS, AVATAR_PROPS, AVATAR_SHAPE_LABELS, AVATAR_SHAPES, archetypeAvatar, cleanAvatar, type AgentStatus, type AvatarSpec } from '@boathouse/protocol'
import { Pebble } from '../src/renderer/src/components/Pebble'
import { COLORS } from '../src/renderer/src/lib/bean'

const out = process.argv[2] ?? '/Users/natejly/Desktop/personal-agent/mobile-ref/avatars.png'
const colors = Object.keys(COLORS) as (keyof typeof COLORS)[]
const none = cleanAvatar({ colors: { accent: 'blue' } })!
const P = (id: string, avatar: AvatarSpec, size: number, status: AgentStatus = 'idle', i = 0) => <Pebble key={`${id}${size}${status}`} agent={{ id, name: id, color: COLORS[colors[i % colors.length]], avatar }} status={status} size={size} />
const cell = (n: React.ReactNode, label: string) => <figure key={label}>{n}<figcaption>{label}</figcaption></figure>
const family = (title: string, ids: readonly string[], mk: (id: string) => AvatarSpec, labels: Record<string, string> = AVATAR_LABELS, size = 64) => <section><h2>{title}</h2><div className="row">{ids.map((id, i) => cell(P(id, mk(id), size, 'idle', i + 3), labels[id] ?? id))}</div></section>
// the generalist varies by hash; show a bare one, which is the common case
const bareId = (a: string) => { for (let i = 0; ; i++) { const s = archetypeAvatar(a, { id: `${a}-${i}`, name: a }); if (a !== 'generalist' || (s.hat === 'none' && s.eyewear === 'none' && s.accessory === 'none')) return `${a}-${i}` } }
const sample = (a: { id: string; label: string }) => { const id = bareId(a.id); return { id, name: a.label, spec: archetypeAvatar(a.id, { id, name: a.label }) } }
const arch = [...ARCHETYPES.slice(0, 16), { id: 'generalist', label: 'Generalist' }]
const archRow = (title: string) => <section><h2>{title}</h2><div className="row">{arch.map((a, i) => { const s = sample(a); return <figure key={a.id}><div className="stack">{[96, 48, 28].map((px) => P(s.id, s.spec, px, 'idle', i))}</div><figcaption>{a.label}</figcaption></figure> })}</div></section>

const demo = archetypeAvatar('researcher', { name: 'Researcher' })
const page = (
  <>
    {archRow('Archetypes at 96 / 48 / 28 px')}
    {family('Expressions (idle face only, 64 px)', AVATAR_EXPRESSIONS, (id) => ({ ...none, expression: id as AvatarSpec['expression'] }))}
    {family('Shapes (hat + glasses to check fit)', AVATAR_SHAPES, (id) => ({ ...none, shape: id as AvatarSpec['shape'], hat: 'beret', eyewear: 'round', colors: { accent: 'red' } }), AVATAR_SHAPE_LABELS)}
    {family('Props', AVATAR_PROPS.slice(1), (id) => ({ ...none, prop: id as AvatarSpec['prop'], colors: { accent: 'gold' } }))}
    {family('Outfits (with a bowtie / tie on top)', AVATAR_OUTFITS.slice(1), (id) => ({ ...none, outfit: id as AvatarSpec['outfit'], accessory: id === 'apron' ? 'none' : 'bowtie', colors: { accent: id === 'labcoat' ? 'green' : 'blue' } }))}
    {family('Badges', AVATAR_BADGES.slice(1), (id) => ({ ...none, badge: id as AvatarSpec['badge'] }))}
    {family('Backgrounds (detail sizes only)', AVATAR_BACKGROUNDS.slice(1), (id) => ({ ...demo, background: id as AvatarSpec['background'] }), AVATAR_LABELS, 72)}
    {family('Hats (accent gold)', AVATAR_HATS.slice(1), (id) => ({ ...none, hat: id as AvatarSpec['hat'], colors: { accent: 'gold' } }), AVATAR_LABELS, 56)}
    <section><h2>Status faces (same Bot, 64 / 28 px)</h2>
      <div className="row">{(['idle', 'thinking', 'working', 'waiting'] as const).map((s) => cell(<div className="stack">{P('Researcher', demo, 64, s, 4)}{P('Researcher', demo, 28, s, 4)}</div>, s))}</div></section>
    <section><h2>Archetype presets on every Bot color (28 px)</h2><div className="row">{colors.map((c, i) => { const a = arch[i % arch.length]; return <div key={c} className="stack">{P(c, sample(a).spec, 28, 'idle', i)}</div> })}</div></section>
    <section><h2>Bare face on every color (64 px, blush check)</h2><div className="row">{colors.map((c, i) => cell(P(c, none, 64, 'idle', i), c))}</div></section>
    <div className="dark">{archRow('Dark background: archetypes at 96 / 48 / 28 px')}
      {family('Dark: backgrounds + badges + props', ['dots', 'halo', 'star', 'laptop'], (id) => id === 'dots' || id === 'halo' ? { ...demo, background: id as AvatarSpec['background'] } : id === 'star' ? { ...none, badge: 'star' } : { ...none, prop: 'laptop' }, AVATAR_LABELS, 72)}</div>
  </>
)

const css = readFileSync(new URL('../src/renderer/src/styles.css', import.meta.url), 'utf8')
const html = `<!doctype html><meta charset=utf-8><style>${css}</style><style>*{animation:none!important}html,body{height:auto!important;overflow:visible!important}body{background:#f4f1ea;color:#222;font:12px system-ui;margin:20px}h2{font-size:13px;margin:18px 0 8px}.row{display:flex;flex-wrap:wrap;gap:14px}.stack{display:flex;gap:8px;align-items:flex-end}figure{margin:0;text-align:center;display:flex;flex-direction:column;align-items:center;gap:4px;min-width:64px}figcaption{font-size:10px;color:#555}.dark{background:#15171b;color:#ddd;margin:20px -20px -20px;padding:4px 20px 20px}.dark figcaption{color:#aaa}</style><body>${renderToStaticMarkup(page)}`
writeFileSync('/tmp/avatar-sheet.html', html)
mkdirSync(dirname(out), { recursive: true })
const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
const pg = await browser.newPage({ viewport: { width: 1400, height: 600 }, deviceScaleFactor: 2 })
await pg.goto('file:///tmp/avatar-sheet.html')
await pg.screenshot({ path: out, fullPage: true })
await browser.close()
console.log(out)
