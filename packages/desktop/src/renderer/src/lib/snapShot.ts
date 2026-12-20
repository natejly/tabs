import type { SnapShotCapture } from '@boathouse/protocol'
import { emit } from './bus'

/** The window's text as a small file for the composer's document chips (uploaded like any attachment). */
export function snapShotTextFile(c: Pick<SnapShotCapture, 'appName' | 'windowTitle' | 'text'>): File | null {
  if (!c.text) return null
  const head = `Text on screen in ${c.appName}${c.windowTitle ? `: ${c.windowTitle}` : ''}\n\n`
  const name = `${(c.appName || 'window').replace(/[^\w .-]+/g, '').trim() || 'window'} text.txt`
  return new File([head + c.text], name, { type: 'text/plain' })
}

/** A short flight of the capture into the composer: a clone of the image shrinks toward the bottom centre. Skipped for reduced motion. */
export function flyToComposer(c: Pick<SnapShotCapture, 'image'>): void {
  if (typeof document === 'undefined' || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const img = document.createElement('img')
  img.src = `data:${c.image.mediaType};base64,${c.image.dataBase64}`
  img.setAttribute('aria-hidden', 'true')
  const w = Math.min(360, innerWidth * 0.5)
  Object.assign(img.style, { position: 'fixed', left: `${(innerWidth - w) / 2}px`, top: `${innerHeight * 0.25}px`, width: `${w}px`, borderRadius: '8px', pointerEvents: 'none', zIndex: '9999', boxShadow: '0 8px 30px rgba(0,0,0,.35)', transformOrigin: 'center' })
  document.body.appendChild(img)
  const dy = innerHeight * 0.75 - innerHeight * 0.25
  img.animate([{ transform: 'translateY(0) scale(1)', opacity: 1 }, { transform: `translateY(${dy}px) scale(.12)`, opacity: 0.2 }], { duration: 380, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' }).finished.finally(() => img.remove())
}

/** Puts a capture into the draft of `agentId`: the image, then (when asked for) its text as a file. Returns a note to toast when the text is missing. */
export function ingestSnapShot(agentId: string, c: SnapShotCapture): string | undefined {
  if (c.animation) flyToComposer(c)
  emit('composer-add-image', { agentId, image: c.image })
  const f = snapShotTextFile(c)
  if (f) emit('composer-add-files', { agentId, files: [f] })
  return c.textNote
}
