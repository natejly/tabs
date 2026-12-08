import type { ReactNode } from 'react'

/** A link that opens in the system browser, never inside the app. */
export function ExtLink({ href, children, label }: { href: string; children: ReactNode; label?: string }) {
  return <a className="link-btn" href={href} aria-label={label} onClick={(e) => { e.preventDefault(); void window.desktop.openExternal(href).catch(() => {}) }}>{children}</a>
}
