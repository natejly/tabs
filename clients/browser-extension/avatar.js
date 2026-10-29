// A Bot's own avatar as an SVG string, a port of iOS BotAvatar/PebbleArt (which draws the generated AvatarArt tables). Pure: no DOM.
// Only fragments from avatar-art.js plus colors validated as #rrggbb ever land in the string, so the caller may set it as innerHTML.
import { AvatarArt as A } from './avatar-art.js';

const NAMES = Object.keys(A.bladeColors);
const own = (o, k) => (typeof k === 'string' && Object.hasOwn(o, k) ? o[k] : '');
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
const lin = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const lum = (h) => { const [r, g, b] = rgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const mix = (h, to, t) => hex(rgb(h).map((v) => v * (1 - t) + to * t));

/** The Bot's palette color if it has one, else FNV-1a of its id (iOS Bean.base). Always one of the palette's #rrggbb values. */
export function beanBase(a) {
  const hit = NAMES.find((n) => A.bladeColors[n].toLowerCase() === String(a?.color ?? '').toLowerCase());
  if (hit) return A.bladeColors[hit];
  let h = 2166136261;
  for (const ch of a?.id ?? a?.name ?? 'bot') h = Math.imul(h ^ (ch.codePointAt(0) & 0xffff), 16777619) >>> 0;
  return A.bladeColors[NAMES[(h >>> 4) % NAMES.length]];
}

const r = (x, y, w, h) => `M${x},${y}h${w}v${h}h${-w}z`;
const PATTERNS = {
  stripes: () => [14, 34, 54, 74].map((x) => r(x, 0, 10, 100)).join(''),
  hoops: () => [8, 66, 82].map((y) => r(0, y, 100, 10)).join(''),
  chevron: () => 'M0,56 L50,82 L100,56 L100,70 L50,96 L0,70 Z',
  quarters: () => r(0, 0, 50, 50) + r(50, 50, 50, 50),
  spots: () => [[20, 22], [80, 22], [14, 70], [86, 70], [50, 80], [32, 92], [68, 92]].map(([x, y]) => `M${x - 7},${y}a7,7 0 1,0 14,0a7,7 0 1,0 -14,0z`).join(''),
  cross: () => r(44, 0, 12, 100) + r(0, 68, 100, 12),
  diagonal: () => [-40, -10, 20, 50, 80].map((x) => `M${x},100 L${x + 100},0 L${x + 112},0 L${x + 12},100 Z`).join(''),
  checks: () => Array.from({ length: 64 }, (_, i) => [i % 8, i >> 3]).filter(([c, row]) => (row + c) % 2).map(([c, row]) => r(c * 12.5, row * 12.5, 12.5, 12.5)).join(''),
};
const RIGHT = ['badge', 'lanyard', 'pencil', 'mug', 'scarf'];
const glyphSpot = (acc, prop) => prop !== 'none' ? (['none', 'bowtie', 'scarf', 'pencil', 'mug'].includes(acc) ? [37, 77, 0.8] : null) : acc === 'tie' ? [69, 75, 0.78] : acc === 'badge' || acc === 'lanyard' ? [31, 75, 0.78] : [50, 74, 1];
const PHOTO = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
let uid = 0;

/** Pebble: the Bot's character (body, blade pattern, outfit, face, hat, prop...) in a 100-unit viewBox. `detail` false drops the small parts, as for tiny sizes. */
export function pebbleSvg(agent, { detail = true, status = '' } = {}) {
  const base = beanBase(agent), sp = agent?.avatar ?? {};
  const id = `pb${uid++}`;
  const part = (table, key) => own(A[table], key);
  const accent = own(A.accents, sp.colors?.accent || sp.accent) || A.accents.ink;
  const ink = lum(base) < 0.25 ? '#f7f5ee' : '#1b1d22';
  const fill = (t) => t.replaceAll('@AC@', accent).replaceAll('@INK@', ink).replaceAll('@RING@', base).replaceAll('@BASE@', base).replaceAll('@HI@', ink === '#f7f5ee' ? base : '#ffffff').replaceAll('@DECO@', hex(rgb(base).map((v) => Math.floor(v * 0.7))));
  const shape = own(A.shapes, sp.shape) || A.shapes.pebble;
  const photo = typeof sp.photo === 'string' && PHOTO.test(sp.photo) ? sp.photo : '';
  const bg = detail && part('backgrounds', sp.background) && !photo;
  const edge = mix(base, 0, 0.2);
  const pat = typeof agent?.blade === 'string' && Object.hasOwn(PATTERNS, agent.blade) ? agent.blade : '';
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true" focusable="false"><defs><clipPath id="${id}c"><path d="${shape}"/></clipPath><linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient><filter id="${id}f" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="2.5"/></filter><mask id="${id}m" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100"><rect width="100" height="100" fill="#fff"/><rect x="22" y="33" width="56" height="34" rx="17" fill="#000" filter="url(#${id}f)"/></mask></defs>`;
  if (bg) s += fill(part('backgrounds', sp.background)) + '<g transform="translate(50 53) scale(.84) translate(-50 -53)">';
  if (sp.hat === 'hood' && !photo) s += fill(A.hoodBack);
  s += `<path d="${shape}" fill="${base}"/>`;
  if (photo) {
    s += `<image href="${photo}" x="6" y="6" width="88" height="88" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id}c)"/><path d="${shape}" fill="none" stroke="${edge}" stroke-width="1"/>`;
    if (detail) s += fill(part('badges', sp.badge));
  } else {
    if (pat) s += `<g clip-path="url(#${id}c)"><g mask="url(#${id}m)"><path d="${PATTERNS[pat]()}" fill="${lum(base) >= 0.2 ? mix(base, 0, 0.3) : mix(base, 255, 0.45)}"/></g></g>`;
    s += `<path d="${shape}" fill="url(#${id}g)"/><path d="${shape}" fill="none" stroke="${edge}" stroke-width="1"/>`;
    if (detail) {
      if (part('outfits', sp.outfit)) s += `<g clip-path="url(#${id}c)">${fill(part('outfits', sp.outfit))}</g>`;
      const spot = glyphSpot(sp.accessory || 'none', sp.prop || 'none'), g = part('glyphs', sp.glyph);
      if (g && spot) s += fill(`<g transform="translate(${spot[0]} ${spot[1]}) scale(${spot[2]})" stroke="@INK@" stroke-width="2.3" opacity=".62" fill="none" stroke-linecap="round" stroke-linejoin="round">${g}</g>`);
      const mirrored = (sp.prop || 'none') !== 'none' && RIGHT.includes(sp.accessory);
      s += fill(part(mirrored ? 'accessoriesMirrored' : 'accessories', sp.accessory));
      if (sp.blush !== false) s += '<g fill="#ff6f8f" opacity=".5"><ellipse cx="30.5" cy="56" rx="5.6" ry="3.4"/><ellipse cx="69.5" cy="56" rx="5.6" ry="3.4"/></g>';
    }
    const idle = 'idle:' + (own(A.faces, 'idle:' + sp.expression) ? sp.expression : 'auto');
    s += fill(own(A.faces, (detail ? '' : 'nd:') + (['thinking', 'working', 'waiting'].includes(status) ? status : idle)));
    s += sp.eyewear === 'monocle' && (sp.colors?.accent || sp.accent) === 'white' ? fill(A.monocleWhite) : fill(part('eyewear', sp.eyewear));
    s += fill(part('hats', sp.hat));
    if (detail) s += fill(part('props', sp.prop)) + fill(part('badges', sp.badge));
  }
  if (bg) s += '</g>';
  return s + '</svg>';
}

/** The main Bot's mark: an outline pebble with closed eyes, drawn in the theme accent (the SVG carries class "mark"; the page styles its stroke). */
export const markSvg = () => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true" focusable="false" class="mark"><path d="M50,10 C82,10 90,18 90,50 C90,82 82,90 50,90 C18,90 10,82 10,50 C10,18 18,10 50,10 Z"/><path d="M33 47q5-5 10 0M57 47q5-5 10 0"/></svg>';

/** SVG for any Bot: the Boathouse mark for the main Bot, else its own Pebble. */
export const avatarSvg = (agent, opts) => (agent?.isMain ? markSvg() : pebbleSvg(agent, opts));
