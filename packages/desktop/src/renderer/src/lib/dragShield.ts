/**
 * A pointer drag that sets pointer capture (Stage dividers, the chat resize handles, tab and window drags) loses every move once the cursor crosses
 * a <webview> or an out-of-process iframe: the guest is its own surface and swallows the events, capture or not. So the divider sticks after a few pixels.
 * While any element holds pointer capture, `data-dragging` is on <html> and guests ignore the pointer (CSS in structure.css); the host gets the moves.
 */
export function initDragShield(): void {
  const root = document.documentElement
  const end = () => root.removeAttribute('data-dragging')
  addEventListener('pointerdown', (e) => {
    // The handlers (React's root listener) set capture during this dispatch: look once it is over.
    setTimeout(() => {
      for (let el = e.target as Element | null; el; el = el.parentElement) {
        if (el.hasPointerCapture?.(e.pointerId)) { root.setAttribute('data-dragging', ''); return }
      }
    }, 0)
  }, true)
  for (const t of ['pointerup', 'pointercancel'] as const) addEventListener(t, end, true)
  addEventListener('blur', end) // the window lost the pointer mid-drag (bubble phase: element blurs do not reach here)
}
