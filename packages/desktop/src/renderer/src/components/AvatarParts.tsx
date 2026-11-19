import { AVATAR_ACCENTS, type AvatarAccessory, type AvatarBackground, type AvatarBadge, type AvatarEyewear, type AvatarGlyph, type AvatarHat, type AvatarOutfit, type AvatarProp, type FullAvatar } from '@boathouse/protocol'
import type { ReactNode } from 'react'

// Avatar parts: small SVG fragments in the Pebble's 0..100 box. Fills use the spec accent, outlines use the body's ink.
const DARK = '#16181d'
const line = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const
const STAR = Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 3.6 : 8.4, a = (i * Math.PI) / 5 - Math.PI / 2; return `${(r * Math.cos(a)).toFixed(1)},${(r * Math.sin(a)).toFixed(1)}` }).join(' ')

/** Chest emblem: 18-unit line icon in a -9..9 box (drawn by glyphG). */
export function glyphPaths(id: AvatarGlyph): ReactNode {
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
const glyphSpot = (acc: AvatarAccessory, prop: AvatarProp): [number, number, number] | null => {
  if (prop !== 'none') return acc === 'none' || acc === 'bowtie' || acc === 'scarf' || acc === 'pencil' || acc === 'mug' ? [37, 77, 0.8] : null // the held prop owns the right side; crowded chests drop the emblem
  return acc === 'tie' ? [69, 75, 0.78] : acc === 'badge' || acc === 'lanyard' ? [31, 75, 0.78] : [50, 74, 1]
}
export const glyphG = (id: AvatarGlyph, acc: AvatarAccessory, ink: string, prop: AvatarProp = 'none') => {
  const p = id === 'none' ? null : glyphPaths(id)
  const spot = glyphSpot(acc, prop)
  if (!p || !spot) return null
  const [x, y, k] = spot
  return <g className="av-glyph" transform={`translate(${x} ${y}) scale(${k})`} stroke={ink} strokeWidth="2.3" opacity=".62" {...line}>{p}</g>
}

const o = (ink: string, w = 2) => ({ stroke: ink, strokeWidth: w, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const })

// Hats are drawn small at the top edge, then scaled up and settled onto the head (headphones span the sides, so they stay put).
export const hatG = (id: AvatarHat, ac: string, ink: string): ReactNode => {
  const h = hatShape(id, ac, ink)
  return h && (id === 'headphones' || id === 'headset' || id === 'hood' ? h : <g className="av-hat" transform="translate(0 3) translate(50 14) scale(1.15) translate(-50 -14)">{h}</g>)
}
/** The soft hood behind the head: wraps over the top and down the sides past the body edge, so it reads as a hoodie hood, not a cap. Drawn before the body; hatShape draws the rim over the forehead. */
export const hatBackG = (avatar: FullAvatar, ink: string): ReactNode => avatar.hat === 'hood' && !avatar.photo ? <g className="av-hood-back"><path d="M5,72 C0,22 24,2 50,2 C76,2 100,22 95,72 C90,62 86,64 80,70 L20,70 C14,64 10,62 5,72 Z" fill={AVATAR_ACCENTS[avatar.colors.accent]} stroke={ink} strokeWidth="2" strokeLinejoin="round" /></g> : null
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
    case 'visor': return <g><path d="M27,19 H73 L81,28 C66,34 34,34 19,28 Z" fill={ac} fillOpacity=".92" {...o(ink)} /><rect x="26" y="15" width="48" height="6.4" rx="3.2" {...f} /></g>
    case 'headset': return <g><path d="M21,42 C19,-4 81,-4 79,42" fill="none" stroke={ink} strokeWidth="6.4" strokeLinecap="round" /><path d="M21,42 C19,-4 81,-4 79,42" fill="none" stroke={ac} strokeWidth="3.4" strokeLinecap="round" /><rect x="13" y="34" width="12" height="20" rx="5.5" {...f} /><rect x="75" y="34" width="12" height="20" rx="5.5" {...f} /><path d="M81,53 C81,65 72,66 63.5,63" fill="none" stroke={ink} strokeWidth="2.2" strokeLinecap="round" /><circle cx="62" cy="63" r="3.4" {...f} /></g>
    case 'hood': return <g className="av-hood"><path d="M8.5,54 C7,20 26,6 50,6 C74,6 93,20 91.5,54 C89,33 74,26 50,26 C26,26 11,33 8.5,54 Z" {...f} /><path d="M22,18 C34,13 66,13 78,18" fill="none" stroke={ink} strokeWidth="1.4" strokeLinecap="round" opacity=".4" /></g>
    default: return null
  }
}

export function eyewearG(id: AvatarEyewear, ac: string, ink: string): ReactNode {
  const g = eyewearShape(id, ac, ink)
  return g && <g className="av-eyewear" transform="translate(0 2)">{g}</g> // the face sits 2 units lower than the original drawing
}
function eyewearShape(id: AvatarEyewear, ac: string, ink: string): ReactNode {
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

const RIGHT_SIDE: AvatarAccessory[] = ['badge', 'lanyard', 'pencil', 'mug', 'scarf']
/** Neck/chest slot: shrunk and set lower so it never meets the mouth; mirrored to the left when a prop is held on the right. */
export function accessoryG(id: AvatarAccessory, ac: string, ink: string, prop: AvatarProp = 'none'): ReactNode {
  const g = accessoryShape(id, ac, ink)
  if (!g) return null
  const m = prop !== 'none' && RIGHT_SIDE.includes(id) ? 'translate(100 0) scale(-1 1) ' : ''
  return <g className="av-acc" transform={`${m}translate(50 66) scale(.86) translate(-50 -60)`}>{g}</g>
}
function accessoryShape(id: AvatarAccessory, ac: string, ink: string): ReactNode {
  const f = { fill: ac, ...o(ink) }
  switch (id) {
    case 'tie': return <g><path d="M46.5,56 H53.5 L54.8,60.5 H45.2 Z" {...f} /><path d="M45.2,60.5 H54.8 L57.5,82 L50,88.5 L42.5,82 Z" {...f} /></g>
    case 'bowtie': return <g><path d="M50,60 L36,54.5 V65.5 Z" {...f} /><path d="M50,60 L64,54.5 V65.5 Z" {...f} /><rect x="46.2" y="56.2" width="7.6" height="7.6" rx="2.2" {...f} /></g>
    case 'scarf': return <g><path d="M64,62 L68,82 L79,79 L74,60 Z" {...f} /><path d="M21,54.5 Q50,66 79,54.5 V61.5 Q50,73 21,61.5 Z" {...f} /></g>
    case 'badge': return <g><rect x="62" y="65" width="17" height="13" rx="2.6" {...f} /><path d="M65.5,70 H75.5 M65.5,73.6 H71.5" stroke={ink} strokeWidth="1.7" strokeLinecap="round" /></g>
    case 'lanyard': return <g><path d="M40,54 L70,69 M88,52 L70,69" fill="none" stroke={ac} strokeWidth="2.6" strokeLinecap="round" /><rect x="63" y="68" width="14" height="16" rx="2.6" fill="#fff" fillOpacity=".92" {...o(ink)} /><path d="M66,74 H74 M66,78 H71" stroke={ink} strokeWidth="1.6" strokeLinecap="round" /></g>
    case 'pencil': return <g transform="translate(73 74) rotate(24)"><rect x="-3" y="-14" width="6" height="22" rx="1" {...f} /><path d="M-3,8 L0,14 L3,8 Z" fill="#f1d9b0" {...o(ink, 1.8)} /><rect x="-3" y="-14" width="6" height="4" rx="1" fill={ink} stroke="none" /></g>
    case 'mug': return <g><path d="M78,71 h2.6 a3.6,3.6 0 0 1 0,7.2 H78" fill="none" {...o(ink, 2.2)} /><rect x="65" y="68" width="14" height="16" rx="2.6" {...f} /><path d="M69,64 q-1.6,-2 0,-4 M74,64 q-1.6,-2 0,-4" fill="none" stroke={ink} strokeWidth="1.5" strokeLinecap="round" opacity=".7" /></g>
    case 'flower': return <g transform="translate(25 70)"><path d="M0,0 V15" stroke="#3f9b5a" strokeWidth="2.6" strokeLinecap="round" /><path d="M0,10 q6,-1 7,-6 q-6,0 -7,6" fill="#3f9b5a" /><g {...f} strokeWidth="1.4">{[0, 72, 144, 216, 288].map(a => <circle key={a} cx={4.6 * Math.sin((a * Math.PI) / 180)} cy={-4.6 * Math.cos((a * Math.PI) / 180)} r="3.2" />)}</g><circle r="2.5" fill="#f4d35e" stroke={ink} strokeWidth="1.2" /></g>
    case 'mic': return <g transform="translate(26 74) rotate(-24)"><path d="M0,-2 V10" stroke={ink} strokeWidth="3.6" strokeLinecap="round" /><rect x="-4.4" y="-13" width="8.8" height="12.5" rx="4.4" {...f} /><path d="M-4.4,-8 H4.4" stroke={ink} strokeWidth="1.4" /></g>
    default: return null
  }
}

// ---- outfit: drawn on the lower body, clipped to the body shape by the caller ----
const WHITE = '#f7f5ee'
export function outfitG(id: AvatarOutfit, ac: string, ink: string): ReactNode {
  const f = { fill: ac, ...o(ink) }
  switch (id) {
    case 'hoodie': return <g className="av-outfit"><path d="M-4,73 Q50,64 104,73 V104 H-4 Z" {...f} /><path d="M33,69.5 Q50,86 67,69.5" fill="none" {...o(ink, 2.2)} /><path d="M45,77 V85 M55,77 V85" fill="none" {...o(ink, 2)} /><path d="M30,91 Q50,85 70,91" fill="none" {...o(ink, 1.8)} /></g>
    case 'labcoat': return <g className="av-outfit"><path d="M-4,72 Q50,66 104,72 V104 H-4 Z" fill={WHITE} {...o(ink)} /><path d="M38,68 L50,88 L62,68 Z" fill="#e6e2d6" {...o(ink, 1.8)} /><path d="M50,88 V100" fill="none" {...o(ink, 1.8)} /><rect x="64" y="82" width="11" height="9" rx="2" fill="none" {...o(ink, 1.7)} /><path d="M69.5,82 V77" fill="none" stroke={ac} strokeWidth="2.6" strokeLinecap="round" /></g>
    case 'apron': return <g className="av-outfit"><path d="M36,67 Q50,62 64,67 L71,100 H29 Z" {...f} /><rect x="41" y="80" width="18" height="8" rx="2.4" fill="#fff" fillOpacity=".35" {...o(ink, 1.7)} /></g>
    case 'vest': return <g className="av-outfit"><path d="M-4,73 L38,67 L47,100 H-4 Z" {...f} /><path d="M104,73 L62,67 L53,100 H104 Z" {...f} /><circle cx="42" cy="80" r="1.5" fill={ink} /><circle cx="44" cy="88" r="1.5" fill={ink} /></g>
    default: return null
  }
}

// ---- props: ~22-unit stubby items centered on 0,0, set at the lower right of the body ----
export function propG(id: AvatarProp, ac: string, ink: string): ReactNode {
  const f = { fill: ac, ...o(ink) }, w = { fill: WHITE, ...o(ink) }
  let g: ReactNode = null
  switch (id) {
    case 'laptop': g = <><rect x="-9" y="-9" width="18" height="13" rx="2.8" {...w} /><circle cx="0" cy="-2.5" r="2" fill={ac} stroke="none" /><path d="M-12.5,4 H12.5 C12.5,8 10.5,9.5 9,9.5 H-9 C-10.5,9.5 -12.5,8 -12.5,4 Z" {...f} /></>; break
    case 'clipboard': g = <><rect x="-8" y="-10.5" width="16" height="21" rx="3.2" fill="#e8c98f" {...o(ink)} /><rect x="-5.4" y="-6.6" width="10.8" height="14.6" rx="1.4" fill="#fff" {...o(ink, 1.4)} /><rect x="-3.6" y="-12.4" width="7.2" height="5" rx="1.8" {...f} /><path d="M-2.8,-1.4 H2.8 M-2.8,2.6 H2.8" stroke={ink} strokeWidth="1.5" strokeLinecap="round" /></>; break
    case 'magnifier': g = <><path d="M3.5,3.5 L9.5,9.5" stroke={ink} strokeWidth="5.8" strokeLinecap="round" /><path d="M3.5,3.5 L9.5,9.5" stroke={ac} strokeWidth="3" strokeLinecap="round" /><circle cx="-2.5" cy="-2.5" r="7.6" fill="#fff" fillOpacity=".6" {...o(ink, 2.4)} /><path d="M-6.4,-4.4 Q-5,-7.2 -2,-7.4" fill="none" stroke={ink} strokeWidth="1.4" strokeLinecap="round" opacity=".55" /></>; break
    case 'calculator': g = <><rect x="-8" y="-10.5" width="16" height="21" rx="3.2" {...f} /><rect x="-5.2" y="-7.6" width="10.4" height="6" rx="1.6" fill="#d9f2df" stroke={ink} strokeWidth="1.4" /><g fill={WHITE}>{[-3.8, 0, 3.8].flatMap((x) => [2, 6.4].map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.5" />))}</g></>; break
    case 'quill': g = <><path d="M-9,10 C-12,-3 1,-11 10,-11 C10,-2 3,6 -9,10 Z" {...f} /><path d="M-9,10 L5,-6" fill="none" {...o(ink, 1.7)} /></>; break
    case 'planner': g = <><rect x="-9" y="-10" width="18" height="20" rx="2.8" {...f} /><rect x="-5.6" y="-7" width="13" height="14" rx="1.4" fill="#fff" stroke="none" /><path d="M-3.4,-3 H4.4 M-3.4,0.6 H4.4 M-3.4,4.2 H1" stroke={ink} strokeWidth="1.4" strokeLinecap="round" fill="none" />{[-5, 0, 5].map((y) => <circle key={y} cx="-9" cy={y} r="1.8" fill={WHITE} {...o(ink, 1.3)} />)}</>; break
    case 'palette': g = <><path d="M-11,0 C-11,-9 -3,-11.5 4,-10.5 C11.5,-9 12.5,-1 8.5,2.5 C5.5,5 2.5,2 -0.5,5.5 C-3.5,9.5 -11,8.5 -11,0 Z" fill="#f1d9b0" {...o(ink)} /><circle cx="-5.4" cy="-3" r="2" fill="#d9534f" /><circle cx="0" cy="-6.4" r="2" fill="#3b7dd8" /><circle cx="5.6" cy="-3.6" r="2" fill="#e0a526" /><circle cx="-5" cy="3.4" r="2" fill="#3f9b5a" /></>; break
    case 'wrench': g = <><path d="M-7,8 L3,-2" stroke={ink} strokeWidth="6.6" strokeLinecap="round" /><path d="M-7,8 L3,-2" stroke={ac} strokeWidth="3.6" strokeLinecap="round" /><circle cx="5" cy="-5" r="5.8" {...f} /><path d="M4.4,-4.4 L10.4,-10.4" stroke={ink} strokeWidth="3.8" strokeLinecap="round" /></>; break
    case 'lightbulb': g = <><circle cx="0" cy="-3" r="7.8" fill="#ffe27a" {...o(ink)} /><path d="M-3.4,3.6 H3.4 L2.6,6.8 H-2.6 Z" fill={WHITE} {...o(ink, 1.6)} /><rect x="-3" y="6.8" width="6" height="3.6" rx="1.6" {...f} strokeWidth="1.6" /><path d="M-2.4,-1.2 L0,-4.4 L2.4,-1.2" fill="none" stroke={ink} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /><path d="M-11.4,-9 L-9.6,-7.6 M11.4,-9 L9.6,-7.6 M0,-14.6 V-12.4" stroke={ink} strokeWidth="1.8" strokeLinecap="round" /></>; break
    case 'envelope': g = <><rect x="-11" y="-7.5" width="22" height="15" rx="3" {...w} /><path d="M-10.4,-5.6 L0,2.6 L10.4,-5.6" fill="none" {...o(ink, 1.8)} /><circle cx="0" cy="3.6" r="2" fill={ac} stroke="none" /></>; break
    case 'clock': g = <><circle cx="-6.8" cy="-8.6" r="2.8" {...f} strokeWidth="1.6" /><circle cx="6.8" cy="-8.6" r="2.8" {...f} strokeWidth="1.6" /><circle cx="0" cy="0.5" r="10" {...w} /><path d="M0,0.5 V-5 M0,0.5 L4,3" fill="none" {...o(ink, 2)} /><circle cx="0" cy="0.5" r="1.3" fill={ink} stroke="none" /></>; break
    case 'book': g = <><rect x="-9" y="-10.5" width="18" height="21" rx="2.8" {...f} /><path d="M-4.8,-10.5 V10.5" stroke={ink} strokeWidth="1.6" /><path d="M-1.4,-5.4 H5.4 M-1.4,-1.6 H4" stroke={WHITE} strokeWidth="1.8" strokeLinecap="round" /><rect x="-7.4" y="7" width="15" height="2.6" rx="1.3" fill={WHITE} stroke="none" /></>; break
    case 'mic': g = <><rect x="-2.8" y="0" width="5.6" height="11" rx="2.8" fill="#2a2f3a" {...o(ink, 1.6)} /><circle cx="0" cy="-5" r="6" {...f} /><path d="M-6,-5 H6 M0,-11 V1" stroke={ink} strokeWidth="1.2" opacity=".55" /></>; break
    default: return null
  }
  return <g className="av-prop" transform="translate(76 77)">{g}</g>
}

// ---- badge: tiny corner disc at the lower left, readable on both themes (colored disc, white mark) ----
const BADGE_FILL: Record<Exclude<AvatarBadge, 'none'>, string> = { star: '#e0a526', check: '#3f9b5a', heart: '#d9534f', bolt: '#3b7dd8', sparkle: '#7a5cc7' }
export function badgeG(id: AvatarBadge): ReactNode {
  if (id === 'none') return null
  const mark = { fill: '#fff', stroke: 'none' }
  const m = id === 'star' ? <polygon points={STAR} transform="scale(.62)" {...mark} />
    : id === 'check' ? <path d="M-3.6,0.4 L-1,3 L3.8,-2.8" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      : id === 'heart' ? <path d="M0,4.4 C-6,0.4 -5,-3.8 -2.6,-3.8 C-1.2,-3.8 0,-2.6 0,-1.8 C0,-2.6 1.2,-3.8 2.6,-3.8 C5,-3.8 6,0.4 0,4.4 Z" {...mark} />
        : id === 'bolt' ? <path d="M1.6,-5 L-3.2,1 H-0.2 L-1.6,5 L3.4,-1.2 H0.4 Z" {...mark} />
          : <path d="M0,-5.2 Q0.8,-0.8 5.2,0 Q0.8,0.8 0,5.2 Q-0.8,0.8 -5.2,0 Q-0.8,-0.8 0,-5.2 Z" {...mark} />
  return <g className="av-badge" transform="translate(15.5 84.5)"><circle r="8" fill={BADGE_FILL[id]} stroke="#1b1d22" strokeWidth="1.8" />{m}</g>
}

// ---- background: a soft tinted tile behind a slightly smaller body; ornaments use the body color so it works on any page ----
export const BG_SCALE = 'translate(50 53) scale(.84) translate(-50 -53)'
export function backgroundG(id: AvatarBackground, base: string, clipId: string): ReactNode {
  if (id === 'none') return null
  const deco = `color-mix(in srgb, ${base} 70%, #000)`
  const d = { fill: 'none', stroke: deco, strokeWidth: 2, strokeLinecap: 'round' as const, opacity: 0.4 }
  let art: ReactNode = null
  if (id === 'dots') art = <g fill={deco} opacity=".4">{[0, 1, 2, 3, 4, 5].flatMap((r) => [0, 1, 2, 3, 4, 5].map((c) => <circle key={`${r}${c}`} cx={9 + c * 16.4 + (r % 2) * 8} cy={9 + r * 16.4} r="1.9" />))}</g>
  else if (id === 'sparkles') art = <g fill={deco} opacity=".5">{[[14, 16, 1], [86, 24, 0.7], [90, 74, 1.1], [12, 66, 0.7], [70, 8, 0.6], [30, 92, 0.6]].map(([x, y, k], i) => <path key={i} transform={`translate(${x} ${y}) scale(${k})`} d="M0,-7 Q1,-1 7,0 Q1,1 0,7 Q-1,1 -7,0 Q-1,-1 0,-7 Z" />)}</g>
  else if (id === 'stripes') art = <path {...d} strokeWidth="5" d="M-10,30 L30,-10 M-10,64 L64,-10 M-10,98 L98,-10 M24,110 L110,24 M58,110 L110,58" />
  else if (id === 'halo') art = <g {...d}><circle cx="50" cy="52" r="41" /><circle cx="50" cy="52" r="48" opacity=".6" /></g>
  else art = <g {...d} strokeWidth="2.6"><path d="M-4,78 Q10,70 24,78 T52,78 T80,78 T108,78" /><path d="M-4,90 Q10,82 24,90 T52,90 T80,90 T108,90" opacity=".7" /><path d="M-4,18 Q10,10 24,18 T52,18" opacity=".5" /></g>
  return <g className="av-bg"><rect x="1" y="1" width="98" height="98" rx="29" fill={base} fillOpacity=".24" /><g clipPath={`url(#${clipId})`}>{art}</g></g>
}

/** Parts drawn under the face: outfit, glyph, then accessory. */
export function AvatarBack({ avatar, ink, outfitClip }: { avatar: FullAvatar; ink: string; outfitClip?: string }) {
  const ac = AVATAR_ACCENTS[avatar.colors.accent]
  return <>{avatar.outfit !== 'none' && <g clipPath={outfitClip ? `url(#${outfitClip})` : undefined}>{outfitG(avatar.outfit, ac, ink)}</g>}{glyphG(avatar.glyph, avatar.accessory, ink, avatar.prop)}{accessoryG(avatar.accessory, ac, ink, avatar.prop)}</>
}
/** Parts drawn over the face: eyewear, hat, held prop, corner badge. */
export function AvatarFront({ avatar, ink, detail = true }: { avatar: FullAvatar; ink: string; detail?: boolean }) {
  const ac = AVATAR_ACCENTS[avatar.colors.accent]
  return <>{eyewearG(avatar.eyewear, ac, ink)}{hatG(avatar.hat, ac, ink)}{detail && propG(avatar.prop, ac, ink)}{detail && badgeG(avatar.badge)}</>
}
