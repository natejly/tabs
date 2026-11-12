// Regenerates build/icon.{svg,png,icns} and build/tray<State>Template{,@2x}.png (+ .svg):
// `pnpm exec tsx --tsconfig tsconfig.web.json scripts/brand-icons.ts` (needs rsvg-convert + iconutil, both macOS/brew).
// The app icon draws the Pebble (squircle, idle, solid) from the crewmate geometry module; the tray glyphs follow the 18-grid SVGs in the Brand-Icons mockup.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync, copyFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSim, step } from '../src/renderer/src/components/crewmate/geometry'

const build = join(dirname(fileURLToPath(import.meta.url)), '../build')
const png = (svg: string, out: string, px: number) => execFileSync('rsvg-convert', ['-w', String(px), '-h', String(px), '-o', out, svg])

// ---- app icon: 824 tile on the 1024 canvas (macOS grid), radius 22.4%, plain fills, character 62% of the tile
const f = step(createSim(3), { shape: 'squircle', mood: 'idle', size: 240 }, 0.016)
const TILE = 824, OFF = 100, CHAR = TILE * 0.62, k = CHAR / 240
const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <filter id="s" x="-10%" y="-10%" width="120%" height="130%"><feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000" flood-opacity="0.28"/></filter>
  <rect x="${OFF}" y="${OFF}" width="${TILE}" height="${TILE}" rx="${(TILE * 0.224).toFixed(1)}" fill="#8E8CF8" filter="url(#s)"/>
  <g transform="translate(512 512) scale(${k.toFixed(4)})"><g transform="${f.tf}">
    <path d="${f.bodyD}" fill="#F6F5F2" fill-rule="evenodd"/>
    <path d="${f.eyeL}" fill="#111116"/><path d="${f.eyeR}" fill="#111116"/>
  </g></g>
</svg>
`
mkdirSync(build, { recursive: true })
writeFileSync(join(build, 'icon.svg'), icon)
png(join(build, 'icon.svg'), join(build, 'icon.png'), 1024)

const tmp = mkdtempSync(join(tmpdir(), 'brand-icons-'))
const set = join(tmp, 'icon.iconset')
mkdirSync(set)
for (const s of [16, 32, 128, 256, 512]) {
  png(join(build, 'icon.svg'), join(set, `icon_${s}x${s}.png`), s)
  png(join(build, 'icon.svg'), join(set, `icon_${s}x${s}@2x.png`), s * 2)
}
execFileSync('iconutil', ['-c', 'icns', set, '-o', join(build, 'icon.icns')])
// standalone renditions (512/256/128/64/32/16)
const sizes = join(build, 'icon-sizes')
mkdirSync(sizes, { recursive: true })
for (const s of [512, 256, 128, 64, 32, 16]) png(join(build, 'icon.svg'), join(sizes, `icon-${s}.png`), s)
rmSync(tmp, { recursive: true })

// ---- tray: 16pt monochrome template per state, black on transparent, @1x 16px and @2x 32px
const BODY = 'M6.5,1H11.5A5.5,5.5 0 0 1 17,6.5V11.5A5.5,5.5 0 0 1 11.5,17H6.5A5.5,5.5 0 0 1 1,11.5V6.5A5.5,5.5 0 0 1 6.5,1Z M6.9,2.9A4,4 0 0 0 2.9,6.9V11.1A4,4 0 0 0 6.9,15.1H11.1A4,4 0 0 0 15.1,11.1V6.9A4,4 0 0 0 11.1,2.9Z'
const pill = '<ellipse cx="6.4" cy="9" rx="1.2" ry="1.8"/><ellipse cx="11.6" cy="9" rx="1.2" ry="1.8"/>'
const GLYPHS: Record<string, string> = {
  idle: pill,
  working: '<rect x="5" y="8.4" width="3.2" height="1.8" rx="0.9"/><rect x="9.8" y="8.4" width="3.2" height="1.8" rx="0.9"/>',
  needs: pill + '<circle cx="15" cy="3" r="3.2"/>',
  done: '<path d="M4.8,10.4Q6.5,7.4 8.2,10.4L7.3,10.9Q6.5,9.4 5.7,10.9Z"/><path d="M9.8,10.4Q11.5,7.4 13.2,10.4L12.3,10.9Q11.5,9.4 10.7,10.9Z"/>',
}
for (const [name, eyes] of Object.entries(GLYPHS)) {
  const base = 'tray' + name[0].toUpperCase() + name.slice(1)
  const svg = join(build, `${base}Template.svg`)
  writeFileSync(svg, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18" width="18" height="18" fill="#000"><path d="${BODY}"/>${eyes}</svg>\n`)
  png(svg, join(build, `${base}Template.png`), 16)
  png(svg, join(build, `${base}Template@2x.png`), 32)
}
