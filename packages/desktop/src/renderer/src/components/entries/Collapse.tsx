import { useRef, type ReactNode } from 'react'

/** Animated disclosure body: grid rows 0fr to 1fr. Closed content is `inert` and visibility:hidden, so Tab and screen readers skip it. `lazy` mounts the children on first open, then keeps them. */
export function Collapse({ open, id, lazy, className, children }: { open: boolean; id?: string; lazy?: boolean; className?: string; children: ReactNode }) {
  const seen = useRef(false)
  if (open) seen.current = true
  const hidden = open ? {} : { inert: '' } // React 18 has no `inert` prop
  return (
    <div id={id} className={`collapse${open ? ' open' : ''}${className ? ` ${className}` : ''}`} {...hidden}>
      <div className="collapse-in">{lazy && !seen.current ? null : children}</div>
    </div>
  )
}
