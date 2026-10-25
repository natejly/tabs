import { AVATAR_ACCENTS, type AvatarAccessory, type AvatarEyewear, type AvatarGlyph, type AvatarHat, type AvatarSpec } from '@boathouse/protocol'
import type { ReactNode } from 'react'

// Avatar parts: small SVG fragments in the Pebble's 0..100 box. Fills use the spec accent, outlines use the body's ink.
const DARK = '#16181d'
const line = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const
const STAR = Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 3.6 : 8.4, a = (i * Math.PI) / 5 - Math.PI / 2; return `${(r * Math.cos(a)).toFixed(1)},${(r * Math.sin(a)).toFixed(1)}` }).join(' ')

/** Chest emblem: 18-unit line icon in a -9..9 box (drawn by glyphG). */
function glyphPaths(id: AvatarGlyph): ReactNode {
  switch (id) {
    case 'briefcase': return <><rect x="-8" y="-4" width="16" height="11" rx="2" /><path d="M-3,-4 V-7 H3 V-4 M-8,1 H8" /></>
    case 'envelope': return <><rect x="-8" y="-6" width="16" height="12" rx="2" /><path d="M-8,-5 L0,1 L8,-5" /></>
    case 'terminal': return <><rect x="-9" y="-7" width="18" height="14" rx="3" /><path d="M-5,-2.5 L-1.5,0 L-5,2.5 M1,3 H5" /></>
    case 'cursor': return <path d="M-5,-7 V6 L-1.5,2.5 L1.5,8 L4,7 L1,1.5 H6 Z" />
    case 'calendar': return <><rect x="-8" y="-6" width="16" height="14" rx="2" /><path d="M-8,-1 H8 M-4,-8.5 V-4 M4,-8.5 V-4" /></>
    case 'chart': return <path d="M-6,7 V1 M0,7 V-6 M6,7 V-2" strokeWidth="3.4" />
    case 'book': return <path d="M0,-5 C-3,-7 -6,-7 -8,-6 V6 C-6,5 -3,5 0,7 C3,5 6,5 8,6 V-6 C6,-7 3,-7 0,-5 Z M0,-5 V7" />
    case 'search': return <><circle cx="-2" cy="-2" r="5.5" /><path d="M2,2 L7.5,7.5" /></>
    case 'code': return <path d="M-3,-5 L-8,0 L-3,5 M3,-5 L8,0 L3,5" />
    case 'camera': return <><rect x="-8" y="-4" width="16" height="11" rx="2" /><circle cx="0" cy="1.5" r="3" /><path d="M-3,-4 L-2,-7 H2 L3,-4" /></>
    case 'music': return <><circle cx="-4.5" cy="5" r="2.5" /><circle cx="4.5" cy="3" r="2.5" /><path d="M-2,5 V-6 L7,-8 V3" /></>
    case 'heart': return <path d="M0,7 C-9,1 -8,-6 -4,-6 C-2,-6 0,-4 0,-3 C0,-4 2,-6 4,-6 C8,-6 9,1 0,7 Z" />
    case 'leaf': return <path d="M-6,6 C-8,-4 0,-8 7,-7 C8,1 3,7 -6,6 Z M-6,6 L2,-2" />
    case 'dollar': return <path d="M4,-4 C4,-7 -4,-7 -4,-2.5 C-4,2 4,1 4,5.5 C4,9 -4,9 -4,5 M0,-9 V10" />
    case 'wrench': return <path d="M-7,7 L1,-1 M-1,-3 C-1.5,-7 3,-9 6,-7 L3,-4 L4,-1 L7,-1 L8,-1 C9,3 4,4 1,1" />
    case 'chat': return <path d="M-8,-6 H8 V3 H-1 L-5,7 V3 H-8 Z" />
    case 'pen': return <path d="M-7,7 L-5,2 L4,-7 L7,-4 L-2,5 Z M2,-5 L5,-2" />
    case 'globe': return <><circle cx="0" cy="0" r="8" /><path d="M-8,0 H8" /><ellipse cx="0" cy="0" rx="3.8" ry="8" /></>
    case 'star': return <polygon points={STAR} />
    case 'home': return <path d="M-9,0 L0,-8 L9,0 M-6,-2 V7 H6 V-2 M-2,7 V2 H2 V7" />
    case 'plane': return <path d="M8,-7 L-8,-1 L-2,2 L1,8 Z M-2,2 L8,-7" />
    case 'cart': return <><path d="M-9,-6 H-5.5 L-3,3 H5 L7,-3 H-4.5" /><circle cx="-2" cy="7" r="1.2" /><circle cx="4" cy="7" r="1.2" /></>
    case 'shield': return <path d="M0,-8 L7,-5 V1 C7,5 3,7 0,9 C-3,7 -7,5 -7,1 V-5 Z" />
    default: return null
  }
}

/** Where the chest glyph sits: moves aside for a center tie or a side badge so the two never overlap. */
const glyphSpot = (acc: AvatarAccessory): [number, number, number] => acc === 'tie' ? [69, 75, 0.78] : acc === 'badge' || acc === 'lanyard' ? [31, 75, 0.78] : [50, 74, 1]
export const glyphG = (id: AvatarGlyph, acc: AvatarAccessory, ink: string) => {
  const p = id === 'none' ? null : glyphPaths(id)
  if (!p) return null
  const [x, y, k] = glyphSpot(acc)
  return <g className="av-glyph" transform={`translate(${x} ${y}) scale(${k})`} stroke={ink} strokeWidth="2.3" opacity=".62" {...line}>{p}</g>
}

const o = (ink: string, w = 2) => ({ stroke: ink, strokeWidth: w, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const })

// Hats are drawn small at the top edge, then scaled up and settled onto the head (headphones span the sides, so they stay put).
export const hatG = (id: AvatarHat, ac: string, ink: string): ReactNode => {
  const h = hatShape(id, ac, ink)
  return h && (id === 'headphones' ? h : <g className="av-hat" transform="translate(0 3) translate(50 14) scale(1.15) translate(-50 -14)">{h}</g>)
}
function hatShape(id: AvatarHat, ac: string, ink: string): ReactNode {
  const f = { fill: ac, ...o(ink) }
  switch (id) {
    case 'cap': return <g><path d="M30,18 C30,3 70,3 70,18 Z" {...f} /><path d="M58,16 H80 C82,16 82,20.5 79,20.5 H58 Z" {...f} /><circle cx="50" cy="5.6" r="1.6" fill={ink} stroke="none" /></g>
    case 'beanie': return <g><circle cx="50" cy="4.2" r="3.4" {...f} /><path d="M30,17 C30,5 70,5 70,17 Z" {...f} /><rect x="27" y="15" width="46" height="7.5" rx="3.7" {...f} /></g>
    case 'tophat': return <g><rect x="34" y="1.5" width="32" height="17" rx="2.5" {...f} /><rect x="34" y="12" width="32" height="5.5" fill={ink} stroke="none" /><rect x="25" y="17" width="50" height="5" rx="2.5" {...f} /></g>
    case 'hardhat': return <g><path d="M28,20 C28,3 72,3 72,20 Z" {...f} /><path d="M50,5 V19" stroke={ink} strokeWidth="2" /><rect x="23" y="18" width="54" height="5.5" rx="2.7" {...f} /></g>
    case 'chef': return <g><g {...o(ink)} fill={ac}><circle cx="36" cy="12" r="8" /><circle cx="64" cy="12" r="8" /><circle cx="50" cy="9" r="9" /></g><g fill={ac}><circle cx="36" cy="12" r="6.6" /><circle cx="64" cy="12" r="6.6" /><circle cx="50" cy="9" r="7.6" /><rect x="36" y="14" width="28" height="6" /></g><rect x="35" y="17" width="30" height="8" rx="2" {...f} /></g>
    case 'gradcap': return <g><path d="M36,17 V25 C43,29 57,29 64,25 V17" {...f} /><path d="M50,3 L84,14 L50,25 L16,14 Z" {...f} /><path d="M76,16 V25" stroke={ink} strokeWidth="2" /><circle cx="76" cy="26.5" r="2.4" fill={ink} stroke="none" /></g>
    case 'headphones': return <g><path d="M21,42 C19,-4 81,-4 79,42" fill="none" stroke={ink} strokeWidth="6.4" strokeLinecap="round" /><path d="M21,42 C19,-4 81,-4 79,42" fill="none" stroke={ac} strokeWidth="3.4" strokeLinecap="round" /><rect x="13" y="34" width="12" height="20" rx="5.5" {...f} /><rect x="75" y="34" width="12" height="20" rx="5.5" {...f} /></g>
    case 'beret': return <g><path d="M24,19 C20,6 46,1 68,6 C82,9 80,19 70,20 Z" {...f} /><path d="M47,4 L47,0.8" stroke={ink} strokeWidth="2.6" /></g>
    case 'crown': return <g><path d="M29,23 L30,7 L40,15 L50,4 L60,15 L70,7 L71,23 Z" {...f} /><path d="M29,19 H71" stroke={ink} strokeWidth="1.6" /><circle cx="30" cy="6.6" r="1.9" fill={ink} stroke="none" /><circle cx="50" cy="3.6" r="1.9" fill={ink} stroke="none" /><circle cx="70" cy="6.6" r="1.9" fill={ink} stroke="none" /></g>
    case 'party': return <g><path d="M35,22 L50,2 L65,22 Z" {...f} /><circle cx="50" cy="2.8" r="2.7" fill={ink} stroke="none" /><circle cx="47" cy="13" r="1.6" fill={ink} stroke="none" /><circle cx="54" cy="16.5" r="1.6" fill={ink} stroke="none" /><circle cx="44" cy="19" r="1.3" fill={ink} stroke="none" /></g>
    case 'cowboy': return <g><path d="M33,19 C31,8 36,2 42,6 C46,8 54,8 58,6 C64,2 69,8 67,19 Z" {...f} /><path d="M13,13 C20,22 34,20 50,20 C66,20 80,22 87,13 C87,12 82,17 74,17.5 H26 C18,17 13,12 13,13 Z" {...f} /><path d="M33,15 H67" stroke={ink} strokeWidth="1.6" /></g>
    default: return null
  }
}

export function eyewearG(id: AvatarEyewear, ac: string, ink: string): ReactNode {
  const L = 40.6, R = 59.4, y = 46
  const lens = { fill: '#fff', fillOpacity: 0.16, ...o(ink, 2.2) }
  switch (id) {
    case 'round': return <g><circle cx={L} cy={y} r="7.6" {...lens} /><circle cx={R} cy={y} r="7.6" {...lens} /><path d="M48,45 Q50,43 52,45 M33,44.5 L27,42 M67,44.5 L73,42" fill="none" {...o(ink, 2)} /></g>
    case 'shades': return <g><rect x="32" y="40.5" width="17" height="11.5" rx="4.2" fill={DARK} fillOpacity=".62" {...o(ink, 2.2)} /><rect x="51" y="40.5" width="17" height="11.5" rx="4.2" fill={DARK} fillOpacity=".62" {...o(ink, 2.2)} /><path d="M49,43.5 H51 M32,43 L27,41.5 M68,43 L73,41.5" fill="none" {...o(ink, 2)} /><path d="M35,43.5 L38,43.5 M54,43.5 L57,43.5" stroke="#fff" strokeOpacity=".7" strokeWidth="1.4" strokeLinecap="round" /></g>
    case 'monocle': return <g><circle cx={R} cy={y} r="8.2" {...lens} stroke={ac === AVATAR_ACCENTS.white ? ink : ac} /><circle cx={R} cy={y} r="8.2" fill="none" stroke={ink} strokeWidth=".9" /><path d="M65,52.5 C69,58 68,64 64,69" fill="none" {...o(ink, 1.3)} /></g>
    case 'goggles': return <g><path d="M7,46 H93" stroke={ink} strokeWidth="6.2" strokeLinecap="round" /><path d="M7,46 H93" stroke={ac} strokeWidth="3.6" strokeLinecap="round" /><circle cx={L} cy={y} r="8.6" fill="#fff" fillOpacity=".26" stroke={ink} strokeWidth="5.2" /><circle cx={R} cy={y} r="8.6" fill="#fff" fillOpacity=".26" stroke={ink} strokeWidth="5.2" /><circle cx={L} cy={y} r="8.6" fill="none" stroke={ac} strokeWidth="2.8" /><circle cx={R} cy={y} r="8.6" fill="none" stroke={ac} strokeWidth="2.8" /></g>
    case 'square': return <g><rect x="32" y="40.2" width="17" height="12.4" rx="2.6" {...lens} /><rect x="51" y="40.2" width="17" height="12.4" rx="2.6" {...lens} /><path d="M49,44 H51 M32,43.5 L27,41.5 M68,43.5 L73,41.5" fill="none" {...o(ink, 2)} /></g>
    default: return null
  }
}

export function accessoryG(id: AvatarAccessory, ac: string, ink: string): ReactNode {
  const f = { fill: ac, ...o(ink) }
  switch (id) {
    case 'tie': return <g><path d="M46.5,56 H53.5 L54.8,60.5 H45.2 Z" {...f} /><path d="M45.2,60.5 H54.8 L57.5,82 L50,88.5 L42.5,82 Z" {...f} /></g>
    case 'bowtie': return <g><path d="M50,60 L36,54.5 V65.5 Z" {...f} /><path d="M50,60 L64,54.5 V65.5 Z" {...f} /><rect x="46.2" y="56.2" width="7.6" height="7.6" rx="2.2" {...f} /></g>
    case 'scarf': return <g><path d="M64,62 L68,82 L79,79 L74,60 Z" {...f} /><path d="M21,54.5 Q50,66 79,54.5 V61.5 Q50,73 21,61.5 Z" {...f} /></g>
    case 'badge': return <g><rect x="62" y="65" width="17" height="13" rx="2.6" {...f} /><path d="M65.5,70 H75.5 M65.5,73.6 H71.5" stroke={ink} strokeWidth="1.7" strokeLinecap="round" /></g>
    case 'lanyard': return <g><path d="M50,52 L70,69 M88,52 L70,69" fill="none" stroke={ac} strokeWidth="2.6" strokeLinecap="round" /><rect x="63" y="68" width="14" height="16" rx="2.6" fill="#fff" fillOpacity=".92" {...o(ink)} /><path d="M66,74 H74 M66,78 H71" stroke={ink} strokeWidth="1.6" strokeLinecap="round" /></g>
    case 'pencil': return <g transform="translate(73 74) rotate(24)"><rect x="-3" y="-14" width="6" height="22" rx="1" {...f} /><path d="M-3,8 L0,14 L3,8 Z" fill="#f1d9b0" {...o(ink, 1.8)} /><rect x="-3" y="-14" width="6" height="4" rx="1" fill={ink} stroke="none" /></g>
    case 'mug': return <g><path d="M78,71 h2.6 a3.6,3.6 0 0 1 0,7.2 H78" fill="none" {...o(ink, 2.2)} /><rect x="65" y="68" width="14" height="16" rx="2.6" {...f} /><path d="M69,64 q-1.6,-2 0,-4 M74,64 q-1.6,-2 0,-4" fill="none" stroke={ink} strokeWidth="1.5" strokeLinecap="round" opacity=".7" /></g>
    case 'flower': return <g transform="translate(25 70)"><path d="M0,0 V15" stroke="#3f9b5a" strokeWidth="2.6" strokeLinecap="round" /><path d="M0,10 q6,-1 7,-6 q-6,0 -7,6" fill="#3f9b5a" /><g {...f} strokeWidth="1.4">{[0, 72, 144, 216, 288].map(a => <circle key={a} cx={4.6 * Math.sin((a * Math.PI) / 180)} cy={-4.6 * Math.cos((a * Math.PI) / 180)} r="3.2" />)}</g><circle r="2.5" fill="#f4d35e" stroke={ink} strokeWidth="1.2" /></g>
    case 'mic': return <g transform="translate(26 74) rotate(-24)"><path d="M0,-2 V10" stroke={ink} strokeWidth="3.6" strokeLinecap="round" /><rect x="-4.4" y="-13" width="8.8" height="12.5" rx="4.4" {...f} /><path d="M-4.4,-8 H4.4" stroke={ink} strokeWidth="1.4" /></g>
    default: return null
  }
}

/** Parts drawn under the eyes: glyph, then accessory. */
export function AvatarBack({ avatar, ink }: { avatar: AvatarSpec; ink: string }) {
  const ac = AVATAR_ACCENTS[avatar.colors.accent]
  return <>{glyphG(avatar.glyph, avatar.accessory, ink)}{accessoryG(avatar.accessory, ac, ink)}</>
}
/** Parts drawn over the eyes: eyewear, then hat. */
export function AvatarFront({ avatar, ink }: { avatar: AvatarSpec; ink: string }) {
  const ac = AVATAR_ACCENTS[avatar.colors.accent]
  return <>{eyewearG(avatar.eyewear, ac, ink)}{hatG(avatar.hat, ac, ink)}</>
}
