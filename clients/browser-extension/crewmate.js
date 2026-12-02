// A Bot as its Crewmate in the side panel: the desktop engine (crewmate-engine.js, generated from the app's geometry.ts + ticker.ts) draws the body and eyes;
// this file only builds the same SVG structure Crewmate.tsx renders, with DOM nodes (no innerHTML). Owner photos are not drawn in the panel: the body shape and color are the identity.
import { MATE_COLORS, createSim, mateFor, register, seedFromId, step } from './crewmate-engine.js';

const NS = 'http://www.w3.org/2000/svg';
const INK = '#111116';
const EX = '#FF5A5A';
const svgEl = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };

/** AgentStatus (idle, thinking, working, waiting) to an engine mood. */
export const STATUS_MOOD = { idle: 'idle', thinking: 'thinking', working: 'working', waiting: 'waiting' };

/** The hex of a Bot's Crewmate color (always one of the six palette values). */
export const mateColor = (agent) => MATE_COLORS[mateFor(agent?.id, agent?.avatar, agent?.isMain).color];

const mounted = new WeakMap(); // container -> { sig, off, cfg, svg }

/**
 * Draw `agent`'s Crewmate into `box`, replacing what was there. Dark themes use the outline look, light ones the solid look (as the app does).
 * Calling it again with only a different mood/theme updates the live character instead of rebuilding it.
 */
export function mountCrewmate(box, agent, { size = 28, mood = 'idle', dark = true, label } = {}) {
  const { shape, color } = mateFor(agent?.id, agent?.avatar, agent?.isMain);
  const hex = MATE_COLORS[color];
  const sig = JSON.stringify([shape, color, size]);
  const cur = mounted.get(box);
  const outline = dark;
  if (cur && cur.sig === sig) {
    cur.cfg.mood = mood;
    if (cur.cfg.outline !== outline) { cur.cfg.outline = outline; cur.eyes.forEach((e) => e.setAttribute('fill', outline ? hex : INK)); cur.body.setAttribute('fill', hex); }
    cur.svg.setAttribute('aria-label', label ?? `${agent?.name ?? 'Bot'}, ${mood}`);
    return;
  }
  cur?.off();
  const cfg = { shape, mood, size, track: size >= 32, talk: false, outline, photo: false, nudge: false, dots: undefined };
  const sim = createSim(seedFromId(agent?.id));
  const f = step(sim, { shape, mood, size, outline }, 0.016);
  const svg = svgEl('svg', { viewBox: '-120 -120 240 240', width: size, height: size, role: 'img', 'aria-label': label ?? `${agent?.name ?? 'Bot'}, ${mood}`, class: 'crewmate' });
  svg.style.cssText = 'display:block;overflow:visible;flex:none';
  const fx = svgEl('g', { 'aria-hidden': 'true' });
  for (let i = 0; i < 3; i++) fx.append(svgEl('circle', { 'data-c': `dot${i}`, r: 5, fill: hex, opacity: 0 }));
  for (let i = 0; i < 6; i++) fx.append(svgEl('circle', { 'data-c': `spark${i}`, r: 1, fill: hex, opacity: 0 }));
  for (let i = 0; i < 2; i++) { const z = svgEl('text', { 'data-c': `z${i}`, fill: hex, opacity: 0, 'text-anchor': 'middle', 'font-weight': 700, 'font-family': "system-ui, sans-serif" }); z.textContent = 'z'; fx.append(z); }
  const g = svgEl('g', { 'data-c': 'g', transform: f.tf });
  const body = svgEl('path', { 'data-c': 'body', d: f.bodyD, fill: hex, 'fill-rule': 'evenodd' });
  const tint = svgEl('path', { 'data-c': 'tint', fill: EX, opacity: 0, 'fill-rule': 'evenodd' });
  const eyeL = svgEl('path', { 'data-c': 'eyeL', d: f.eyeL, fill: outline ? hex : INK });
  const eyeR = svgEl('path', { 'data-c': 'eyeR', d: f.eyeR, fill: outline ? hex : INK });
  g.append(body, tint, svgEl('g', { 'data-c': 'eyes' }));
  g.lastChild.append(eyeL, eyeR);
  const ex = svgEl('g', { 'data-c': 'ex', transform: f.exTf, opacity: 0, 'aria-hidden': 'true' });
  ex.append(svgEl('rect', { x: -4, y: -22, width: 8, height: 26, rx: 4, fill: EX }), svgEl('circle', { cx: 0, cy: 13, r: 5, fill: EX }));
  svg.append(fx, g, ex);
  box.replaceChildren(svg);
  const off = register(svg, sim, () => cfg);
  mounted.set(box, { sig, off, cfg, svg, body, eyes: [eyeL, eyeR] });
}

/** Stop animating a Crewmate (its box is going away). */
export function unmountCrewmate(box) { mounted.get(box)?.off(); mounted.delete(box); }
