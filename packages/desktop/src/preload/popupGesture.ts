// Session preload for Browser tabs and their popups (owner and Bot): tells main when the person (or a driver's real input) pressed, clicked or typed, so main can tell a window.open from a click
// from one a page opened on its own. Only trusted events count: a script cannot fake them. Nothing is exposed to the page. Imports nothing local (sandboxed preloads cannot require chunks).
import { ipcRenderer } from 'electron'

let last = 0
const note = (e: Event) => {
  if (!e.isTrusted) return
  const now = Date.now()
  if (now - last < 250) return
  last = now
  ipcRenderer.send('web:gesture')
}
for (const t of ['pointerdown', 'mousedown', 'mouseup', 'pointerup', 'click', 'keydown', 'touchstart', 'touchend']) addEventListener(t, note, true)

// Whether a text field has focus, so main leaves ⌘I/U/K (italic, underline, link) to the page while one does.
const field = () => { const a = document.activeElement as HTMLElement | null; return !!a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) }
let was = false
const report = () => setTimeout(() => { const now = field(); if (now !== was) { was = now; ipcRenderer.send('web:editing', now) } }, 0)
addEventListener('focusin', report, true); addEventListener('focusout', report, true)
